import type { PolicyDocument } from "aws-lambda";

export function receiveResources(documents: ReadonlyArray<PolicyDocument>): Array<string> {
  return documents.flatMap((document) =>
    document.Statement.flatMap((entry) =>
      "Action" in entry &&
      "Resource" in entry &&
      Array.isArray(entry.Action) &&
      Array.isArray(entry.Resource) &&
      entry.Action[0] === "iot:Receive"
        ? entry.Resource
        : [],
    ),
  );
}
