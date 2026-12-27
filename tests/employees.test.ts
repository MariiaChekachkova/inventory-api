import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Database } from "../src/db/client.js";
import { createEmployee } from "../src/employees/employees.js";
import { createTestDb, LIGHT_HASH_PARAMS } from "./helpers.js";

const NOW = new Date("2026-03-01T10:00:00.000Z");
const options = { clock: () => NOW, hashParams: LIGHT_HASH_PARAMS };

const valid = {
  email: "  Anna@Shop.TEST ",
  name: "  Anna Admin ",
  password: "correct horse battery staple",
  role: "admin",
};

describe("createEmployee", () => {
  let db: Database;

  beforeEach(() => {
    db = createTestDb();
  });

  afterEach(() => {
    db.$client.close();
  });

  it("creates an Employee with a normalized email and name and returns it without password data", async () => {
    const result = await createEmployee(db, valid, options);

    expect(result).toEqual({
      ok: true,
      employee: { id: 1, email: "anna@shop.test", name: "Anna Admin", role: "admin", createdAt: NOW },
    });
  });

  it("reports email_taken for the same email in another case", async () => {
    await createEmployee(db, valid, options);

    const result = await createEmployee(
      db,
      { ...valid, email: "ANNA@shop.test", role: "worker" },
      options,
    );

    expect(result).toEqual({ ok: false, error: "email_taken" });
  });

  it.each([
    ["email", { email: "not-an-email" }],
    ["email", { email: "two@@shop.test" }],
    ["email", { email: "no-dot@shop" }],
    ["email", { email: "space in@shop.test" }],
    ["email", { email: `${"a".repeat(245)}@shop.test` }],
    ["name", { name: "   " }],
    ["name", { name: "n".repeat(101) }],
    ["password", { password: "fourteen chars" }],
    ["password", { password: "p".repeat(129) }],
    ["role", { role: "manager" }],
  ])("rejects an invalid %s", async (field, change) => {
    const result = await createEmployee(db, { ...valid, ...change }, options);

    expect(result).toMatchObject({
      ok: false,
      error: "validation_error",
      details: [{ field, message: expect.any(String) }],
    });
  });

  it("counts password length in code points after NFKC normalization", async () => {
    const cyrillic15 = "пароль-пароль-п";
    const cyrillic128 = "я".repeat(128);
    // "ﬁ" (one code point) becomes "fi" (two) under NFKC: 14 code points typed, 15 stored.
    const ligature = `ﬁ${"x".repeat(13)}`;

    for (const [i, password] of [cyrillic15, cyrillic128, ligature].entries()) {
      const result = await createEmployee(
        db,
        { ...valid, email: `e${i}@shop.test`, password },
        options,
      );
      expect(result.ok).toBe(true);
    }

    const tooLong = await createEmployee(
      db,
      { ...valid, email: "long@shop.test", password: "я".repeat(129) },
      options,
    );
    expect(tooLong).toMatchObject({ ok: false, details: [{ field: "password" }] });
  });

  it("rejects missing and unknown fields", async () => {
    const result = await createEmployee(
      db,
      { email: valid.email, password: valid.password, role: "worker", extra: 1 },
      options,
    );

    expect(result).toMatchObject({ ok: false, error: "validation_error" });
    if (result.ok || result.error !== "validation_error") return;
    expect(result.details.map((d) => d.field).sort()).toEqual(["extra", "name"]);
  });
});
