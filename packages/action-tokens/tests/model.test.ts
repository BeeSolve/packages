import { describe, expect, mock, test } from "bun:test";
import { createHmac } from "node:crypto";

import {
  ConditionalCheckFailedException,
  TransactionCanceledException,
} from "@aws-sdk/client-dynamodb";
import {
  DeleteCommand,
  type DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  QueryCommand,
  TransactWriteCommand,
  UpdateCommand,
} from "@aws-sdk/lib-dynamodb";

import {
  ActionTokens,
  ExpiredTokenError,
  MalformedTokenError,
  TokenAlreadyExistsError,
  TokenAlreadyUsedUpError,
  TokenDoesNotExistError,
  TokenInvalidError,
  TokenThrottledError,
  UnexpectedError,
} from "../model.ts";

function makeRawToken(overrides: Record<string, unknown> = {}) {
  return {
    owner: "user-1",
    action: "verify-email",
    value: "tok-abc",
    remainingUses: 5,
    createdAt: new Date().toISOString(),
    expiresAt: Math.round((Date.now() + 60_000) / 1000),
    ...overrides,
  };
}

type MockSend = ReturnType<typeof mock<(command: unknown) => Promise<unknown>>>;

function getCommand<T>(
  send: MockSend,
  CommandClass: new (...args: Array<never>) => T,
  index = 0,
): T {
  const call = send.mock.calls[index]?.[0];
  if (!(call instanceof CommandClass)) {
    throw new Error(`Expected call[${index}] to be instance of ${CommandClass.name}`);
  }
  return call;
}

function findCommand<T>(send: MockSend, CommandClass: new (...args: Array<never>) => T): T {
  const call = send.mock.calls.find(([c]) => c instanceof CommandClass)?.[0];
  if (!(call instanceof CommandClass)) {
    throw new Error(`No call found matching ${CommandClass.name}`);
  }
  return call;
}

function makeClient(send: (command: unknown) => Promise<unknown>) {
  return new ActionTokens({
    dynamo: { send } as Pick<DynamoDBDocumentClient, "send">,
    tableName: "tokens",
    valueIndexName: "value-index",
  });
}

describe("ActionTokens.createNew", () => {
  test("returns a parsed token with correct field types", async () => {
    const send = mock(async (_command: unknown) => ({}));
    const client = makeClient(send);
    const expiresAt = new Date(Date.now() + 60_000);

    const token = await client.createNew({
      owner: "user-1",
      action: "verify-email",
      value: "tok-abc",
      remainingUses: 3,
      expiresAt,
      data: undefined,
      overwrite: false,
    });

    expect(token.owner).toBe("user-1");
    expect(token.action).toBe("verify-email");
    expect(token.value).toBe("tok-abc");
    expect(token.remainingUses).toBe(3);
    expect(token.expiresAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(token.createdAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  });

  test("without overwrite: PutCommand includes attribute_not_exists condition", async () => {
    const send = mock(async (_command: unknown) => ({}));
    const client = makeClient(send);

    await client.createNew({
      owner: "user-1",
      action: "verify-email",
      value: "tok-abc",
      remainingUses: 1,
      expiresAt: new Date(Date.now() + 60_000),
      data: undefined,
      overwrite: false,
    });

    const command = getCommand(send, PutCommand);
    expect(command.input.ConditionExpression).toContain("attribute_not_exists");
  });

  test("with overwrite: PutCommand has no ConditionExpression", async () => {
    const send = mock(async (_command: unknown) => ({}));
    const client = makeClient(send);

    await client.createNew({
      owner: "user-1",
      action: "verify-email",
      value: "tok-abc",
      remainingUses: 1,
      expiresAt: new Date(Date.now() + 60_000),
      data: undefined,
      overwrite: true,
    });

    const command = getCommand(send, PutCommand);
    expect(command.input.ConditionExpression).toBeUndefined();
  });

  test("passes data through to the DynamoDB item", async () => {
    const send = mock(async (_command: unknown) => ({}));
    const client = makeClient(send);
    const data = { userId: "u-99", role: "admin" };

    await client.createNew({
      owner: "user-1",
      action: "verify-email",
      value: "tok-abc",
      remainingUses: 1,
      expiresAt: new Date(Date.now() + 60_000),
      data,
      overwrite: false,
    });

    const command = getCommand(send, PutCommand);
    expect(command.input.Item?.data).toEqual(data);
  });

  test("stores expiresAt as Unix seconds (number), not a Date", async () => {
    const send = mock(async (_command: unknown) => ({}));
    const client = makeClient(send);
    const expiresAt = new Date(Date.now() + 60_000);

    await client.createNew({
      owner: "user-1",
      action: "verify-email",
      value: "tok-abc",
      remainingUses: 1,
      expiresAt,
      data: undefined,
      overwrite: false,
    });

    const command = getCommand(send, PutCommand);
    expect(typeof command.input.Item?.expiresAt).toBe("number");
    expect(command.input.Item?.expiresAt).toBe(Math.round(expiresAt.getTime() / 1000));
  });
});

describe("ActionTokens.use — owner provided (GetCommand path)", () => {
  test("happy path: calls GetCommand then UpdateCommand and returns the updated token", async () => {
    const raw = makeRawToken();
    const send = mock(async (command: unknown) => {
      if (command instanceof GetCommand) return { Item: raw };
      if (command instanceof UpdateCommand) return { Attributes: raw };
      return {};
    });
    const client = makeClient(send);

    const token = await client.use({
      owner: "user-1",
      action: "verify-email",
      value: "tok-abc",
      drainWhenValid: false,
    });

    expect(send).toHaveBeenCalledTimes(2);
    expect(token.owner).toBe(raw.owner);
    expect(token.expiresAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  });

  test("drainWhenValid true: UpdateCommand sets newRemainingUses to 0", async () => {
    const raw = makeRawToken({ remainingUses: 5 });
    const send = mock(async (command: unknown) => {
      if (command instanceof GetCommand) return { Item: raw };
      if (command instanceof UpdateCommand) return { Attributes: raw };
      return {};
    });
    const client = makeClient(send);

    await client.use({
      owner: "user-1",
      action: "verify-email",
      value: "tok-abc",
      drainWhenValid: true,
    });

    const updateCommand = findCommand(send, UpdateCommand);
    expect(updateCommand.input.ExpressionAttributeValues?.[":newRemainingUses"]).toBe(0);
  });

  test("drainWhenValid false: UpdateCommand decrements remainingUses by 1", async () => {
    const raw = makeRawToken({ remainingUses: 5 });
    const send = mock(async (command: unknown) => {
      if (command instanceof GetCommand) return { Item: raw };
      if (command instanceof UpdateCommand) return { Attributes: raw };
      return {};
    });
    const client = makeClient(send);

    await client.use({
      owner: "user-1",
      action: "verify-email",
      value: "tok-abc",
      drainWhenValid: false,
    });

    const updateCommand = findCommand(send, UpdateCommand);
    expect(updateCommand.input.ExpressionAttributeValues?.[":newRemainingUses"]).toBe(4);
  });

  test("token not found: throws TokenDoesNotExistError", async () => {
    const send = mock(async (_command: unknown) => ({}));
    const client = makeClient(send);

    expect(
      client.use({
        owner: "user-1",
        action: "verify-email",
        value: "tok-abc",
        drainWhenValid: false,
      }),
    ).rejects.toBeInstanceOf(TokenDoesNotExistError);
  });

  test("token expired: throws ExpiredTokenError", async () => {
    const raw = makeRawToken({
      expiresAt: Math.round((Date.now() - 60_000) / 1000),
    });
    const send = mock(async () => ({ Item: raw }));
    const client = makeClient(send);

    expect(
      client.use({
        owner: "user-1",
        action: "verify-email",
        value: "tok-abc",
        drainWhenValid: false,
      }),
    ).rejects.toBeInstanceOf(ExpiredTokenError);
  });

  test("uses exhausted: throws TokenAlreadyUsedUpError", async () => {
    const raw = makeRawToken({ remainingUses: 0 });
    const send = mock(async () => ({ Item: raw }));
    const client = makeClient(send);

    expect(
      client.use({
        owner: "user-1",
        action: "verify-email",
        value: "tok-abc",
        drainWhenValid: false,
      }),
    ).rejects.toBeInstanceOf(TokenAlreadyUsedUpError);
  });

  test("wrong value: throws TokenInvalidError after UpdateCommand fires", async () => {
    const raw = makeRawToken({ value: "correct-value" });
    const send = mock(async (command: unknown) => {
      if (command instanceof GetCommand) return { Item: raw };
      if (command instanceof UpdateCommand) return { Attributes: raw };
      return {};
    });
    const client = makeClient(send);

    expect(
      client.use({
        owner: "user-1",
        action: "verify-email",
        value: "wrong-value",
        drainWhenValid: false,
      }),
    ).rejects.toBeInstanceOf(TokenInvalidError);

    expect(send).toHaveBeenCalledTimes(2);
  });

  test("concurrent modification: UpdateCommand ConditionalCheckFailedException throws UnexpectedError", async () => {
    const raw = makeRawToken();
    const send = mock(async (command: unknown) => {
      if (command instanceof GetCommand) return { Item: raw };
      if (command instanceof UpdateCommand)
        throw new ConditionalCheckFailedException({
          message: "conflict",
          $metadata: {},
        });
      return {};
    });
    const client = makeClient(send);

    expect(
      client.use({
        owner: "user-1",
        action: "verify-email",
        value: "tok-abc",
        drainWhenValid: false,
      }),
    ).rejects.toBeInstanceOf(UnexpectedError);
  });

  test("malformed UpdateCommand response: throws MalformedTokenError", async () => {
    const raw = makeRawToken();
    const send = mock(async (command: unknown) => {
      if (command instanceof GetCommand) return { Item: raw };
      if (command instanceof UpdateCommand) return { Attributes: undefined };
      return {};
    });
    const client = makeClient(send);

    expect(
      client.use({
        owner: "user-1",
        action: "verify-email",
        value: "tok-abc",
        drainWhenValid: false,
      }),
    ).rejects.toBeInstanceOf(MalformedTokenError);
  });
});

describe("ActionTokens.use — owner undefined (QueryCommand path)", () => {
  test("happy path: calls QueryCommand then UpdateCommand and returns the updated token", async () => {
    const raw = makeRawToken();
    const send = mock(async (command: unknown) => {
      if (command instanceof QueryCommand) return { Items: [raw] };
      if (command instanceof UpdateCommand) return { Attributes: raw };
      return {};
    });
    const client = makeClient(send);

    const token = await client.use({
      owner: undefined,
      action: "verify-email",
      value: "tok-abc",
      drainWhenValid: false,
    });

    expect(send).toHaveBeenCalledTimes(2);
    expect(token.value).toBe(raw.value);
  });

  test("token not found (empty Items): throws TokenDoesNotExistError", async () => {
    const send = mock(async () => ({ Items: [] }));
    const client = makeClient(send);

    expect(
      client.use({
        owner: undefined,
        action: "verify-email",
        value: "tok-abc",
        drainWhenValid: false,
      }),
    ).rejects.toBeInstanceOf(TokenDoesNotExistError);
  });
});

describe("ActionTokens.drain", () => {
  test("calls DeleteCommand with correct Key", async () => {
    const send = mock(async (_command: unknown) => ({}));
    const client = makeClient(send);

    await client.drain({ owner: "user-1", action: "verify-email" });

    expect(send).toHaveBeenCalledTimes(1);
    const command = getCommand(send, DeleteCommand);
    expect(command.input.Key).toEqual({
      owner: "user-1",
      action: "verify-email",
    });
  });

  test("returns undefined", async () => {
    const send = mock(async (_command: unknown) => ({}));
    const client = makeClient(send);

    const result = await client.drain({
      owner: "user-1",
      action: "verify-email",
    });

    expect(result).toBeUndefined();
  });
});

describe("ActionTokens.createNewWithThrottling", () => {
  const baseProps = {
    owner: "tok-1",
    action: "signInRequest",
    value: "123456",
    remainingUses: 3,
    expiresAt: new Date(Date.now() + 600_000),
    data: { emailAddress: "user@example.com" },
    overwrite: true,
    throttle: { id: "user@example.com", windowSeconds: 60 },
  };

  test("writes throttle record with ReturnValuesOnConditionCheckFailure ALL_OLD", async () => {
    const send = mock(async (_command: unknown) => ({}));
    const client = makeClient(send);

    await client.createNewWithThrottling(baseProps);

    const command = findCommand(send, TransactWriteCommand);
    const throttlePut = command.input.TransactItems?.[0]?.Put;
    expect(throttlePut?.ReturnValuesOnConditionCheckFailure).toBe("ALL_OLD");
    expect(throttlePut?.Item?.owner).toBe("throttle#user@example.com");
  });

  test("throws TokenThrottledError with retryAfterSeconds from the existing record", async () => {
    const now = Math.round(Date.now() / 1000);
    const existingExpiresAt = now + 42;
    const send = mock(async (_command: unknown) => {
      throw new TransactionCanceledException({
        $metadata: {},
        message: "cancelled",
        CancellationReasons: [
          {
            Code: "ConditionalCheckFailed",
            Item: { expiresAt: { N: String(existingExpiresAt) } },
          },
          { Code: "None" },
        ],
      });
    });
    const client = makeClient(send);

    const error = await client
      .createNewWithThrottling(baseProps)
      .catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(TokenThrottledError);
    if (!(error instanceof TokenThrottledError)) throw error;
    // allow a 1s clock drift between the test's `now` and the model's `now`
    expect(error.retryAfterSeconds).toBeGreaterThanOrEqual(41);
    expect(error.retryAfterSeconds).toBeLessThanOrEqual(42);
  });

  test("throttled error retryAfterSeconds is undefined when the item is absent", async () => {
    const send = mock(async (_command: unknown) => {
      throw new TransactionCanceledException({
        $metadata: {},
        message: "cancelled",
        CancellationReasons: [{ Code: "ConditionalCheckFailed" }, { Code: "None" }],
      });
    });
    const client = makeClient(send);

    const error = await client
      .createNewWithThrottling(baseProps)
      .catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(TokenThrottledError);
    if (!(error instanceof TokenThrottledError)) throw error;
    expect(error.retryAfterSeconds).toBeUndefined();
  });

  test("throws TokenAlreadyExistsError when the token put fails", async () => {
    const send = mock(async (_command: unknown) => {
      throw new TransactionCanceledException({
        $metadata: {},
        message: "cancelled",
        CancellationReasons: [{ Code: "None" }, { Code: "ConditionalCheckFailed" }],
      });
    });
    const client = makeClient(send);

    const error = await client
      .createNewWithThrottling(baseProps)
      .catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(TokenAlreadyExistsError);
  });
});

describe("ActionTokens value hashing", () => {
  const valueHashKey = "k".repeat(32);

  function makeHashingClient(send: (command: unknown) => Promise<unknown>) {
    return new ActionTokens({
      dynamo: { send } as Pick<DynamoDBDocumentClient, "send">,
      tableName: "tokens",
      valueIndexName: "value-index",
      valueHashKey,
    });
  }

  test("rejects a short key", () => {
    expect(
      () =>
        new ActionTokens({
          dynamo: { send: async () => ({}) } as Pick<DynamoDBDocumentClient, "send">,
          tableName: "tokens",
          valueIndexName: "value-index",
          valueHashKey: "short",
        }),
    ).toThrow("valueHashKey");
  });

  test("createNew stores an HMAC and returns the plaintext value", async () => {
    const send = mock(async (_command: unknown) => ({}));
    const token = await makeHashingClient(send).createNew({
      owner: "user-1",
      action: "verify-email",
      value: "123456",
      remainingUses: 3,
      expiresAt: new Date(Date.now() + 60_000),
      data: undefined,
      overwrite: true,
    });

    const stored = getCommand(send, PutCommand).input.Item;
    expect(stored?.value).toMatch(/^[0-9a-f]{64}$/);
    expect(stored?.value).not.toBe("123456");
    expect(token.value).toBe("123456");
  });

  test("use validates a hashed value and returns the presented value", async () => {
    const hashed = createHmac("sha256", valueHashKey).update("123456").digest("hex");
    const send = mock(async (command: unknown) => {
      if (command instanceof GetCommand) return { Item: makeRawToken({ value: hashed }) };
      return { Attributes: makeRawToken({ value: hashed }) };
    });

    const token = await makeHashingClient(send).use({
      owner: "user-1",
      action: "verify-email",
      value: "123456",
      drainWhenValid: false,
    });
    expect(token.value).toBe("123456");

    expect(
      makeHashingClient(send).use({
        owner: "user-1",
        action: "verify-email",
        value: "000000",
        drainWhenValid: false,
      }),
    ).rejects.toBeInstanceOf(TokenInvalidError);
  });

  test("the value index query uses the hashed value", async () => {
    const hashed = createHmac("sha256", valueHashKey).update("123456").digest("hex");
    const send = mock(async (command: unknown) => {
      if (command instanceof QueryCommand) return { Items: [makeRawToken({ value: hashed })] };
      return { Attributes: makeRawToken({ value: hashed }) };
    });

    await makeHashingClient(send).use({
      owner: undefined,
      action: "verify-email",
      value: "123456",
      drainWhenValid: false,
    });

    expect(getCommand(send, QueryCommand).input.ExpressionAttributeValues?.[":value"]).toBe(hashed);
  });
});

describe("ActionTokens validation logging", () => {
  test("does not print item values when a stored item is malformed", async () => {
    const logged: Array<unknown> = [];
    const original = console.error;
    console.error = (...args: Array<unknown>) => {
      logged.push(args);
    };
    try {
      const send = mock(async (_command: unknown) => ({
        Item: makeRawToken({ value: 424242, owner: "secret-owner" }),
      }));
      expect(
        makeClient(send).peek({ owner: "secret-owner", action: "verify-email" }),
      ).rejects.toBeInstanceOf(MalformedTokenError);
    } finally {
      console.error = original;
    }

    expect(logged.length).toBeGreaterThan(0);
    expect(JSON.stringify(logged)).not.toContain("424242");
  });
});
