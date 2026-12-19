import { describe, expect, test } from "bun:test";

import { ConditionalCheckFailedException } from "@aws-sdk/client-dynamodb";

import { Accounts, toPasskeySummary } from "../src/account.ts";
import { BadRequestError } from "../src/errors.ts";

const now = "2026-01-01T00:00:00.000Z";

type Item = Record<string, unknown>;

function createDynamo(items: Array<Item>) {
  return {
    send: (command: { constructor: { name: string }; input: Record<string, unknown> }) => {
      const name = command.constructor.name;
      if (name === "QueryCommand") {
        // oxlint-disable-next-line typescript/no-unsafe-type-assertion
        const id = (command.input["ExpressionAttributeValues"] as Record<string, string>)[":id"];
        return Promise.resolve({ Items: items.filter((item) => item["id"] === id) });
      }
      if (name === "DeleteCommand") {
        // oxlint-disable-next-line typescript/no-unsafe-type-assertion
        const key = command.input["Key"] as { id: string; username: string };
        const index = items.findIndex(
          (item) =>
            item["id"] === key.id &&
            item["username"] === key.username &&
            item["type"] === "passkey",
        );
        if (index === -1) {
          return Promise.reject(
            new ConditionalCheckFailedException({
              message: "failed",
              $metadata: {},
            }),
          );
        }
        items.splice(index, 1);
        return Promise.resolve({});
      }
      throw new Error(`Unexpected command ${name}`);
    },
  };
}

function passkey(id: string, credentialId: string): Item {
  return {
    id,
    username: credentialId,
    type: "passkey",
    publicKey: "secret-key",
    counter: 7,
    transports: ["internal"],
    aaguid: "aaguid",
    backedUp: true,
    algorithm: -7,
    createdAt: now,
    updatedAt: now,
  };
}

function setup() {
  const items: Array<Item> = [
    { id: "acc1", username: "a@example.com", type: "email", createdAt: now, updatedAt: now },
    passkey("acc1", "cred1"),
    passkey("acc2", "cred2"),
  ];
  const accounts = new Accounts({
    dynamo: createDynamo(items),
    tableName: "Accounts",
    reverseIndexName: "reverse",
  });
  return { items, accounts };
}

describe("passkey management", () => {
  test("list returns only passkeys without key material", async () => {
    const { accounts } = setup();
    const list = (await accounts.getPasskeysByUserId("acc1")).map((entry) =>
      toPasskeySummary(entry),
    );

    expect(list).toEqual([
      {
        credentialId: "cred1",
        createdAt: now,
        updatedAt: now,
        backedUp: true,
        transports: ["internal"],
        aaguid: "aaguid",
      },
    ]);
    expect(JSON.stringify(list)).not.toContain("secret-key");
  });

  test("delete removes only that credential", async () => {
    const { accounts, items } = setup();
    await accounts.deletePasskey({ userId: "acc1", credentialId: "cred1" });

    expect(items.map((item) => item["username"])).toEqual(["a@example.com", "cred2"]);
  });

  test("delete cannot remove an email account", async () => {
    const { accounts, items } = setup();

    expect(
      accounts.deletePasskey({ userId: "acc1", credentialId: "a@example.com" }),
    ).rejects.toBeInstanceOf(BadRequestError);
    expect(items).toHaveLength(3);
  });

  test("delete cannot remove a credential of another account", async () => {
    const { accounts, items } = setup();

    expect(
      accounts.deletePasskey({ userId: "acc1", credentialId: "cred2" }),
    ).rejects.toBeInstanceOf(BadRequestError);
    expect(items).toHaveLength(3);
  });
});
