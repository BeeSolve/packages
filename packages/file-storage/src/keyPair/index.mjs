import { generateKeyPairSync } from "node:crypto";

import {
  CloudFrontClient,
  CreatePublicKeyCommand,
  DeletePublicKeyCommand,
  GetPublicKeyCommand,
} from "@aws-sdk/client-cloudfront";
import { PutSecretValueCommand, SecretsManagerClient } from "@aws-sdk/client-secrets-manager";

const cloudFront = new CloudFrontClient({});
const secrets = new SecretsManagerClient({});

export async function handler(event) {
  if (event.RequestType === "Create") return create(event);
  if (event.RequestType === "Update") {
    return {
      PhysicalResourceId: event.PhysicalResourceId,
      Data: { PublicKeyId: event.PhysicalResourceId },
    };
  }
  return remove(event);
}

async function create(event) {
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
  try {
    await secrets.send(
      new PutSecretValueCommand({
        SecretId: event.ResourceProperties.SecretArn,
        SecretString: privateKey,
      }),
    );
  } catch (error) {
    await deletePublicKey(created.PublicKey.Id);
    throw error;
  }
  return {
    PhysicalResourceId: created.PublicKey.Id,
    Data: { PublicKeyId: created.PublicKey.Id },
  };
}

async function remove(event) {
  await deletePublicKey(event.PhysicalResourceId);
  return { PhysicalResourceId: event.PhysicalResourceId };
}

async function deletePublicKey(id) {
  const existing = await cloudFront.send(new GetPublicKeyCommand({ Id: id })).catch((error) => {
    if (error.name === "NoSuchPublicKey") return undefined;
    throw error;
  });
  if (existing == null) return;
  await cloudFront.send(new DeletePublicKeyCommand({ Id: id, IfMatch: existing.ETag }));
}
