import type { PolicyDocument } from "aws-lambda";

export const maxPolicyDocuments = 10;
export const maxPolicyDocumentLength = 2048;

export interface BuildPolicyProps {
  readonly scope: string;
  readonly region: string;
  readonly account: string;
  readonly groups: ReadonlyArray<string>;
}

interface PolicyStatement {
  readonly Effect: "Allow";
  readonly Action: Array<string>;
  readonly Resource: Array<string>;
}

interface DraftDocument {
  readonly base: ReadonlyArray<PolicyStatement>;
  readonly receive: Array<string>;
}

/**
 * Builds the IoT policy documents for a connection, or `null` when the groups do not fit into
 * 10 documents of 2048 characters each.
 */
export function buildPolicyDocuments(props: BuildPolicyProps): Array<PolicyDocument> | null {
  const prefix = `arn:aws:iot:${props.region}:${props.account}:`;
  const drafts: Array<DraftDocument> = [
    {
      base: [
        statement("iot:Connect", ["*"]),
        statement("iot:Subscribe", [`${prefix}topicfilter/${props.scope}/*`]),
      ],
      receive: [],
    },
  ];

  for (const group of props.groups) {
    const resource = `${prefix}topic/${props.scope}/${group}/*`;
    const target = drafts.find((draft) => fits(draft, resource));
    if (target != null) {
      target.receive.push(resource);
      continue;
    }
    const created: DraftDocument = { base: [], receive: [] };
    if (drafts.length >= maxPolicyDocuments || !fits(created, resource)) return null;
    created.receive.push(resource);
    drafts.push(created);
  }
  return drafts.map(toDocument);
}

function fits(draft: DraftDocument, resource: string): boolean {
  const candidate = toDocument({ base: draft.base, receive: [...draft.receive, resource] });
  return JSON.stringify(candidate).length <= maxPolicyDocumentLength;
}

function toDocument(draft: DraftDocument): PolicyDocument {
  const statements = [...draft.base];
  if (draft.receive.length > 0) {
    statements.push(statement("iot:Receive", draft.receive));
  }
  return { Version: "2012-10-17", Statement: statements };
}

function statement(action: string, resources: ReadonlyArray<string>): PolicyStatement {
  return { Effect: "Allow", Action: [action], Resource: [...resources] };
}
