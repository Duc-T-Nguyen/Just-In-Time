import { describe, expect, it } from "vitest";

describe("test runner", () => {
  it("runs a sample passing test", () => {
    expect(1 + 1).toBe(2);
  });
});
