import { describe, expect, it } from "bun:test";

import { buildPolicyDocuments } from "../src/policy.ts";
import { receiveResources } from "./helpers.ts";

const base = { scope: "myapp-dev", region: "eu-central-1", account: "123456789012" };

function ids(count: number): Array<string> {
  return Array.from({ length: count }, (_, index) => `g${String(index).padStart(42, "0")}`);
}

describe("buildPolicyDocuments", () => {
  it("builds connect, subscribe and receive statements", () => {
    const documents = buildPolicyDocuments({ ...base, groups: ["u1", "__all__"] });
    expect(documents).toEqual([
      {
        Version: "2012-10-17",
        Statement: [
          { Effect: "Allow", Action: ["iot:Connect"], Resource: ["*"] },
          {
            Effect: "Allow",
            Action: ["iot:Subscribe"],
            Resource: ["arn:aws:iot:eu-central-1:123456789012:topicfilter/myapp-dev/*"],
          },
          {
            Effect: "Allow",
            Action: ["iot:Receive"],
            Resource: [
              "arn:aws:iot:eu-central-1:123456789012:topic/myapp-dev/u1/*",
              "arn:aws:iot:eu-central-1:123456789012:topic/myapp-dev/__all__/*",
            ],
          },
        ],
      },
    ]);
  });

  it("splits 150 groups across documents of at most 2048 characters", () => {
    const documents = buildPolicyDocuments({ ...base, groups: ids(150) });
    if (documents == null) throw new Error("expected documents");
    expect(documents.length).toBeGreaterThan(1);
    expect(documents.length).toBeLessThanOrEqual(10);
    for (const document of documents) {
      expect(JSON.stringify(document).length).toBeLessThanOrEqual(2048);
    }
    expect(receiveResources(documents)).toHaveLength(150);
  });

  it("returns null for 300 groups", () => {
    expect(buildPolicyDocuments({ ...base, groups: ids(300) })).toBeNull();
  });
});
