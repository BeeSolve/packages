import { getAwsLambdaAuthorizerContext } from "@beesolve/lambda-fetch-api";
import * as v from "valibot";

const authorizerContextSchema = v.object({
  session: v.pipe(
    v.string(),
    v.transform((value) => JSON.parse(value) as unknown),
    v.object({
      type: v.string(),
      validSession: v.optional(v.object({ userId: v.string() })),
    }),
  ),
});

export async function getUserId(): Promise<string | undefined> {
  const context = await getAwsLambdaAuthorizerContext(authorizerContextSchema);
  if (context.session.type !== "valid") return undefined;
  return context.session.validSession?.userId;
}
