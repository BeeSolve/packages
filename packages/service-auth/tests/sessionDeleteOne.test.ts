import { describe, expect, it } from "bun:test";

import { ConditionalCheckFailedException } from "@aws-sdk/client-dynamodb";

import { NotFoundError } from "../src/errors.ts";
import { Sessions } from "../src/session.ts";

type Item = { id: string; userId: string };

function setup(items: Array<Item>) {
  const inputs: Array<Record<string, unknown>> = [];
  const dynamo = {
    send: (command: { constructor: { name: string }; input: Record<string, unknown> }) => {
      if (command.constructor.name !== "DeleteCommand") {
        throw new Error(`Unexpected command ${command.constructor.name}`);
      }
      inputs.push(command.input);
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion
      const key = command.input["Key"] as { id: string };
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion
      const values = command.input["ExpressionAttributeValues"] as Record<string, string>;
      const index = items.findIndex(
        (item) => item.id === key.id && item.userId === values[":userId"],
      );
      if (index === -1) {
        return Promise.reject(
          new ConditionalCheckFailedException({ message: "failed", $metadata: {} }),
        );
      }
      items.splice(index, 1);

      return Promise.resolve({});
    },
  };

  return {
    sessions: new Sessions({ dynamo, tableName: "Sessions", userIdIndexName: "userIdGsi" }),
    items,
    inputs,
  };
}

describe("Sessions.deleteOneForUser", () => {
  it("deletes the session with one conditional delete and no read", async () => {
    const { sessions, items, inputs } = setup([
      { id: "a", userId: "user-1" },
      { id: "b", userId: "user-1" },
    ]);

    await sessions.deleteOneForUser({ userId: "user-1", sessionId: "b" });

    expect(items.map((item) => item.id)).toEqual(["a"]);
    expect(inputs).toHaveLength(1);
    expect(inputs[0]?.["Key"]).toEqual({ id: "b" });
    expect(inputs[0]?.["ConditionExpression"]).toBe("#userId = :userId");
  });

  it("rejects a session of another user and keeps it", async () => {
    const { sessions, items } = setup([{ id: "a", userId: "user-2" }]);

    expect(sessions.deleteOneForUser({ userId: "user-1", sessionId: "a" })).rejects.toBeInstanceOf(
      NotFoundError,
    );
    expect(items).toHaveLength(1);
  });

  it("rejects an unknown session without creating it", async () => {
    const { sessions, items } = setup([]);

    expect(
      sessions.deleteOneForUser({ userId: "user-1", sessionId: "missing" }),
    ).rejects.toBeInstanceOf(NotFoundError);
    expect(items).toHaveLength(0);
  });
});
