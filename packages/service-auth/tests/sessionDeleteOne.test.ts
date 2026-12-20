import { describe, expect, it } from "bun:test";
import { createHash } from "node:crypto";

import { NotFoundError } from "../src/errors.ts";
import { Sessions } from "../src/session.ts";

function setup(props: { readonly storedIds: Array<string>; readonly hashIds?: boolean }) {
  const deleted: Array<string> = [];
  const dynamo = {
    send: (command: { constructor: { name: string }; input: Record<string, unknown> }) => {
      if (command.constructor.name === "QueryCommand") {
        return Promise.resolve({
          Items: props.storedIds.map((id) => ({ id, userId: "user-1" })),
        });
      }
      if (command.constructor.name === "DeleteCommand") {
        // oxlint-disable-next-line typescript/no-unsafe-type-assertion
        deleted.push((command.input["Key"] as { id: string }).id);
        return Promise.resolve({});
      }
      throw new Error(`Unexpected command ${command.constructor.name}`);
    },
  };
  const sessions = new Sessions({
    dynamo,
    tableName: "Sessions",
    userIdIndexName: "userIdGsi",
    hashIds: props.hashIds,
  });

  return { sessions, deleted };
}

describe("Sessions.deleteOneForUser", () => {
  it("deletes only the requested session of the user", async () => {
    const { sessions, deleted } = setup({ storedIds: ["a", "b"] });

    await sessions.deleteOneForUser({ userId: "user-1", sessionId: "b" });

    expect(deleted).toEqual(["b"]);
  });

  it("accepts the raw session id when ids are stored hashed", async () => {
    const hashed = createHash("sha256").update("raw").digest("base64url");
    const { sessions, deleted } = setup({ storedIds: [hashed, "other"], hashIds: true });

    await sessions.deleteOneForUser({ userId: "user-1", sessionId: "raw" });

    expect(deleted).toEqual([hashed]);
  });

  it("accepts the stored (hashed) id returned by sessionList", async () => {
    const hashed = createHash("sha256").update("raw").digest("base64url");
    const { sessions, deleted } = setup({ storedIds: [hashed], hashIds: true });

    await sessions.deleteOneForUser({ userId: "user-1", sessionId: hashed });

    expect(deleted).toEqual([hashed]);
  });

  it("rejects a session that does not belong to the user", async () => {
    const { sessions, deleted } = setup({ storedIds: ["a"] });

    expect(
      sessions.deleteOneForUser({ userId: "user-1", sessionId: "foreign" }),
    ).rejects.toBeInstanceOf(NotFoundError);
    expect(deleted).toEqual([]);
  });
});
