import { describe, expect, it } from "vitest";
import { LoginSchema, SignupSchema } from "./validation";

describe("auth validation", () => {
  const valid = {
    email: "  Alex.Nguyen@UTDallas.edu ",
    password: "Password123!",
    displayName: "Alex Nguyen",
    handle: "alex_nguyen",
  };

  it("normalizes email and defaults timezone", () => {
    const parsed = SignupSchema.parse(valid);
    expect(parsed.email).toBe("alex.nguyen@utdallas.edu");
    expect(parsed.timezone).toBe("America/Chicago");
  });

  it("rejects invalid timezone, handle, and short password", () => {
    expect(SignupSchema.safeParse({ ...valid, timezone: "Mars/Olympus" }).success).toBe(false);
    expect(SignupSchema.safeParse({ ...valid, handle: "a b" }).success).toBe(false);
    expect(SignupSchema.safeParse({ ...valid, password: "short" }).success).toBe(false);
  });

  it("accepts a valid IANA timezone", () => {
    expect(SignupSchema.parse({ ...valid, timezone: "America/New_York" }).timezone).toBe(
      "America/New_York",
    );
  });

  it("validates login payloads", () => {
    expect(LoginSchema.safeParse({ email: "x@utdallas.edu", password: "p" }).success).toBe(true);
    expect(LoginSchema.safeParse({ email: "not-an-email", password: "p" }).success).toBe(false);
  });
});
