import { SessionAuthorizer } from "@beesolve/auth-service/sessionAuthorizer";
import type { PolicyDocument } from "aws-lambda";

const scope = process.env.REALTIME_SCOPE ?? "spike";
const sessionSeconds = Number(process.env.REALTIME_REFRESH ?? "300");
const sessions = new SessionAuthorizer();

interface IotEvent {
  readonly protocolData: {
    readonly http?: { readonly headers: Record<string, string>; readonly queryString: string };
  };
}

export async function handler(event: IotEvent) {
  const headers = event.protocolData.http?.headers ?? {};
  console.log(JSON.stringify({ msg: "authorizer", hasCookie: headers.cookie != null }));
  const result = await sessions.verify({ cookieHeader: headers.cookie });
  console.log(JSON.stringify({ msg: "verify", type: result.type }));

  if (result.type !== "valid") {
    return {
      isAuthenticated: false,
      principalId: "anonymous",
      policyDocuments: [],
      disconnectAfterInSeconds: 300,
      refreshAfterInSeconds: 300,
    };
  }

  const userId = result.validSession.userId;
  const prefix = "arn:aws:iot:*:*:";
  const policy: PolicyDocument = {
    Version: "2012-10-17",
    Statement: [
      { Effect: "Allow", Action: ["iot:Connect"], Resource: ["*"] },
      { Effect: "Allow", Action: ["iot:Subscribe"], Resource: [`${prefix}topicfilter/${scope}/*`] },
      {
        Effect: "Allow",
        Action: ["iot:Receive"],
        Resource: [`${prefix}topic/${scope}/${userId}/*`, `${prefix}topic/${scope}/__all__/*`],
      },
    ],
  };
  return {
    isAuthenticated: true,
    principalId: userId.replace(/[^a-zA-Z0-9]/g, ""),
    policyDocuments: [policy],
    disconnectAfterInSeconds: 3600,
    refreshAfterInSeconds: sessionSeconds,
  };
}
