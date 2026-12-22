import { beforeEach, describe, expect, it, vi } from "vitest";

const authMock = vi.fn();
vi.mock("./index", () => ({ auth: () => authMock() }));

const { withAuth } = await import("./guard");

describe("withAuth guard", () => {
  beforeEach(() => authMock.mockReset());

  const handler = withAuth(async (_req, { userId }) => Response.json({ userId }));

  it("returns 401 when there is no session", async () => {
    authMock.mockResolvedValue(null);
    const res = await handler(new Request("http://localhost/api/me"), { params: {} });
    expect(res.status).toBe(401);
    expect(await res.json()).toMatchObject({ error: "unauthorized" });
  });

  it("returns 401 when the session has no user id", async () => {
    authMock.mockResolvedValue({ user: { email: "x@y.z" } });
    const res = await handler(new Request("http://localhost/api/me"), { params: {} });
    expect(res.status).toBe(401);
  });

  it("passes the user id through when authenticated", async () => {
    authMock.mockResolvedValue({ user: { id: "user-123" } });
    const res = await handler(new Request("http://localhost/api/me"), { params: {} });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ userId: "user-123" });
  });
});
