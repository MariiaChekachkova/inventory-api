import { scrypt } from "node:crypto";
import { promisify } from "node:util";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Database } from "../src/db/client.js";
import { employees } from "../src/db/schema.js";
import { createEmployee } from "../src/employees/employees.js";
import { createTestDb } from "./helpers.js";

const scryptAsync = promisify(scrypt) as (
  password: string,
  salt: Buffer,
  keylen: number,
  options: { N: number; r: number; p: number; maxmem: number },
) => Promise<Buffer>;

// Heavy: one hash with the production parameters uses about 128 MB.
// Files named *.sequential.test.ts run one at a time (see vitest.config.ts).
describe("production hashing parameters", () => {
  let db: Database;

  beforeEach(() => {
    db = createTestDb();
  });

  afterEach(() => {
    db.$client.close();
  });

  it("stores scrypt$131072$8$1$ hashes that match an independent node:crypto computation", async () => {
    // "ﬁ" becomes "fi" under NFKC, so the expected value only matches if the password was normalized.
    const typed = "ﬁxed horse battery staple";
    const result = await createEmployee(db, {
      email: "prod@shop.test",
      name: "Prod Params",
      password: typed,
      role: "admin",
    });
    expect(result.ok).toBe(true);

    const [{ passwordHash }] = db.select({ passwordHash: employees.passwordHash }).from(employees).all();
    expect(passwordHash.startsWith("scrypt$131072$8$1$")).toBe(true);

    const [, , , , saltBase64, hashBase64] = passwordHash.split("$");
    const expected = await scryptAsync(
      "fixed horse battery staple",
      Buffer.from(saltBase64, "base64"),
      32,
      { N: 2 ** 17, r: 8, p: 1, maxmem: 512 * 1024 * 1024 },
    );
    expect(Buffer.from(saltBase64, "base64")).toHaveLength(16);
    expect(hashBase64).toBe(expected.toString("base64"));
  });
});
