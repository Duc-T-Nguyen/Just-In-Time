import "dotenv/config";

// Integration tests run against a dedicated database so they never touch dev data.
const base = process.env.DATABASE_URL ?? "postgres://jit:jit@localhost:54329/just_in_time";
const url = new URL(base);
process.env.ADMIN_DATABASE_URL = base;
url.pathname = `${url.pathname.replace(/\/$/, "")}_test`;
process.env.TEST_DATABASE_URL = url.toString();
