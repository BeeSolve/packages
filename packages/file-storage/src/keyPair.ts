import { generateKeyPairSync } from "node:crypto";

import {
  CloudFrontClient,
  CreatePublicKeyCommand,
  DeletePublicKeyCommand,
  GetPublicKeyCommand,
} from "@aws-sdk/client-cloudfront";
import { PutSecretValueCommand, SecretsManagerClient } from "@aws-sdk/client-secrets-manager";
import * as v from "valibot";

const cloudFront = new CloudFrontClient({});
const secrets = new SecretsManagerClient({});

const eventSchema = v.variant("RequestType", [
  v.object({
    RequestType: v.literal("Create"),
    RequestId: v.string(),
    ResourceProperties: v.object({ SecretArn: v.string(), NamePrefix: v.string() }),
  }),
  v.object({ RequestType: v.literal("Update"), PhysicalResourceId: v.string() }),
  v.object({ RequestType: v.literal("Delete"), PhysicalResourceId: v.string() }),
]);

const missingKeySchema = v.object({ name: v.literal("NoSuchPublicKey") });

interface KeyPairResult {
  PhysicalResourceId: string;
  Data?: { PublicKeyId: string };
}

export async function handler(event: unknown): Promise<KeyPairResult> {
  const parsed = v.parse(eventSchema, event);
  if (parsed.RequestType === "Create") return create(parsed);
  if (parsed.RequestType === "Update") {
    return {
      PhysicalResourceId: parsed.PhysicalResourceId,
      Data: { PublicKeyId: parsed.PhysicalResourceId },
    };
  }
  await deletePublicKey(parsed.PhysicalResourceId);
  return { PhysicalResourceId: parsed.PhysicalResourceId };
}

async function create(event: {
  RequestId: string;
  ResourceProperties: { SecretArn: string; NamePrefix: string };
}): Promise<KeyPairResult> {
  const { publicKey, privateKey } = generateKeyPairSync("rsa", {
    modulusLength: 2048,
    publicKeyEncoding: { type: "spki", format: "pem" },
    privateKeyEncoding: { type: "pkcs8", format: "pem" },
  });
  const created = await cloudFront.send(
    new CreatePublicKeyCommand({
      PublicKeyConfig: {
        CallerReference: event.RequestId,
        Name: `${event.ResourceProperties.NamePrefix}-${event.RequestId.slice(0, 8)}`,
        EncodedKey: publicKey,
      },
    }),
  );
  const publicKeyId = created.PublicKey?.Id;
  if (publicKeyId == null) throw new Error("CloudFront returned no public key id");
  try {
    await secrets.send(
      new PutSecretValueCommand({
        SecretId: event.ResourceProperties.SecretArn,
        SecretString: privateKey,
      }),
    );
  } catch (error) {
    await deletePublicKey(publicKeyId);
    throw error;
  }
  return { PhysicalResourceId: publicKeyId, Data: { PublicKeyId: publicKeyId } };
}

async function deletePublicKey(id: string): Promise<void> {
  const existing = await cloudFront.send(new GetPublicKeyCommand({ Id: id })).catch((error) => {
    if (v.is(missingKeySchema, error)) return undefined;
    throw error;
  });
  if (existing == null) return;
  await cloudFront.send(new DeletePublicKeyCommand({ Id: id, IfMatch: existing.ETag }));
}
