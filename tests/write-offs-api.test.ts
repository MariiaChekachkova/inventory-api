import { existsSync } from "node:fs";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  createProductViaApi,
  createTestContext,
  loginAs,
  postReceipt,
  postWriteOff,
  withTwoApps,
  type TestContext,
} from "./helpers.js";

let ctx: TestContext;

const MALFORMED_JSON = '{"quantity":1';

interface MovementBody {
  id: number;
  type: string;
  quantity: number;
  stockLevelAfter: number;
}

/** An Admin's cookie and a new Product with `unit`, with Receipts of `receipts` (if any). */
async function adminWithProduct(unit: string, ...receipts: number[]) {
  const { cookie } = await loginAs(ctx, "admin");
  const product = await createProductViaApi(ctx, cookie, { unit });
  for (const quantity of receipts) {
    const response = await postReceipt(ctx, cookie, product.id, { quantity });
    expect(response.status).toBe(201);
  }
  return { cookie, product };
}

async function stockLevel(c: TestContext, cookie: string, productId: number): Promise<number> {
  const response = await request(c.app).get(`/products/${productId}`).set("Cookie", cookie);
  expect(response.status).toBe(200);
  return response.body.stockLevel;
}

/** The whole history of the Product, newest first. */
async function history(c: TestContext, cookie: string, productId: number): Promise<MovementBody[]> {
  const response = await request(c.app)
    .get(`/products/${productId}/movements?limit=200`)
    .set("Cookie", cookie);
  expect(response.status).toBe(200);
  expect(response.body.nextCursor).toBeNull();
  return response.body.items;
}

/** Each item's `stockLevelAfter` follows from the older one (or from 0) by its type. */
function expectChainHolds(items: MovementBody[]) {
  const oldestFirst = [...items].reverse();
  let level = 0;
  for (const item of oldestFirst) {
    // Compare in thousandths: the API numbers have at most three decimals (ADR 0004).
    const delta = item.type === "receipt" ? item.quantity : -item.quantity;
    level = Math.round(level * 1000 + delta * 1000) / 1000;
    expect(item.stockLevelAfter).toBe(level);
  }
}

function fields(body: { details: { field: string }[] }): string[] {
  return body.details.map((detail) => detail.field).sort();
}

function sendMalformedJson(cookie: string | undefined, productId: number | string) {
  const req = request(ctx.app)
    .post(`/products/${productId}/write-offs`)
    .set("Content-Type", "application/json");
  if (cookie !== undefined) req.set("Cookie", cookie);
  return req.send(MALFORMED_JSON);
}

/**
 * Checks that a refused request changed nothing: the same Stock Level, and a history with the
 * same number of items and the same newest item.
 */
async function expectUnchanged(
  cookie: string,
  productId: number,
  before: { stockLevel: number; items: MovementBody[] },
) {
  expect(await stockLevel(ctx, cookie, productId)).toBe(before.stockLevel);
  const items = await history(ctx, cookie, productId);
  expect(items).toHaveLength(before.items.length);
  expect(items[0]).toEqual(before.items[0]);
}

async function snapshot(cookie: string, productId: number) {
  return {
    stockLevel: await stockLevel(ctx, cookie, productId),
    items: await history(ctx, cookie, productId),
  };
}

beforeEach(() => {
  ctx = createTestContext();
});

afterEach(() => {
  ctx.db.$client.close();
});

describe("POST /products/:id/write-offs", () => {
  it.each(["admin", "worker"] as const)("lets a %s record a Write-off", async (role) => {
    const admin = await loginAs(ctx, "admin");
    const product = await createProductViaApi(ctx, admin.cookie, { unit: "kg" });
    await postReceipt(ctx, admin.cookie, product.id, { quantity: 5 });
    const { employee, cookie } = await loginAs(ctx, role);
    ctx.clock.advance(60_000);

    const response = await postWriteOff(ctx, cookie, product.id, { quantity: 1.25 });

    expect(response.status).toBe(201);
    expect(response.body).toEqual({
      id: expect.any(Number),
      productId: product.id,
      type: "write_off",
      quantity: 1.25,
      stockLevelAfter: 3.75,
      note: null,
      recordedAt: "2026-03-01T10:01:00.000Z",
      recordedBy: { id: employee.id, name: employee.name },
    });
  });

  it("shows the new Stock Level on the Product and the Write-off in the history", async () => {
    const { cookie, product } = await adminWithProduct("pcs", 10);

    const writeOff = await postWriteOff(ctx, cookie, product.id, { quantity: 4, note: "broken" });

    expect(await stockLevel(ctx, cookie, product.id)).toBe(6);
    const items = await history(ctx, cookie, product.id);
    expect(items).toHaveLength(2);
    expect(items[0]).toEqual(writeOff.body);
    expect(items[0]).toMatchObject({ type: "write_off", quantity: 4, stockLevelAfter: 6 });
  });

  it("keeps the stockLevelAfter chain with Receipts and Write-offs mixed", async () => {
    const { cookie, product } = await adminWithProduct("kg");

    const steps: [string, number, number][] = [
      ["receipt", 10, 10],
      ["write_off", 2.5, 7.5],
      ["receipt", 0.125, 7.625],
      ["write_off", 7.625, 0],
      ["receipt", 3, 3],
      ["write_off", 0.001, 2.999],
    ];
    for (const [type, quantity, expected] of steps) {
      const send = type === "receipt" ? postReceipt : postWriteOff;
      const response = await send(ctx, cookie, product.id, { quantity });
      expect(response.status).toBe(201);
      expect(response.body.stockLevelAfter).toBe(expected);
    }

    const items = await history(ctx, cookie, product.id);
    expect(items.map((item) => item.type)).toEqual(steps.map(([type]) => type).reverse());
    expectChainHolds(items);
    expect(await stockLevel(ctx, cookie, product.id)).toBe(2.999);
  });
});

describe("Stock Level never negative", () => {
  it("refuses a Write-off greater than the Stock Level and changes nothing", async () => {
    const { cookie, product } = await adminWithProduct("pcs", 3);
    const before = await snapshot(cookie, product.id);

    const response = await postWriteOff(ctx, cookie, product.id, { quantity: 4 });

    expect(response.status).toBe(409);
    expect(response.body).toEqual({ error: "insufficient_stock", stockLevel: 3 });
    await expectUnchanged(cookie, product.id, before);
  });

  it("refuses a Write-off on a new Product with stockLevel 0", async () => {
    const { cookie, product } = await adminWithProduct("pcs");

    const response = await postWriteOff(ctx, cookie, product.id, { quantity: 1 });

    expect(response.status).toBe(409);
    expect(response.body).toEqual({ error: "insufficient_stock", stockLevel: 0 });
    expect(await history(ctx, cookie, product.id)).toEqual([]);
  });

  it("accepts a Write-off equal to the Stock Level and leaves 0", async () => {
    const { cookie, product } = await adminWithProduct("pcs", 3, 4);

    const response = await postWriteOff(ctx, cookie, product.id, { quantity: 7 });

    expect(response.status).toBe(201);
    expect(response.body.stockLevelAfter).toBe(0);
    expect(await stockLevel(ctx, cookie, product.id)).toBe(0);
    const again = await postWriteOff(ctx, cookie, product.id, { quantity: 1 });
    expect(again.status).toBe(409);
    expect(again.body).toEqual({ error: "insufficient_stock", stockLevel: 0 });
  });

  it("checks the body before the Stock Level", async () => {
    const { cookie, product } = await adminWithProduct("pcs");

    const response = await postWriteOff(ctx, cookie, product.id, { quantity: 1.5 });

    expect(response.status).toBe(400);
    expect(fields(response.body)).toEqual(["quantity"]);
  });
});

describe("no rounding errors", () => {
  it("refuses 0.301 kg and accepts 0.3 kg after Receipts of 0.1 kg and 0.2 kg", async () => {
    const { cookie, product } = await adminWithProduct("kg", 0.1, 0.2);
    const before = await snapshot(cookie, product.id);

    const refused = await postWriteOff(ctx, cookie, product.id, { quantity: 0.301 });

    expect(refused.status).toBe(409);
    expect(refused.body).toEqual({ error: "insufficient_stock", stockLevel: 0.3 });
    await expectUnchanged(cookie, product.id, before);

    const ok = await postWriteOff(ctx, cookie, product.id, { quantity: 0.3 });

    expect(ok.status).toBe(201);
    expect(ok.body.stockLevelAfter).toBe(0);
    expect(await stockLevel(ctx, cookie, product.id)).toBe(0);
  });
});

describe("access", () => {
  it("answers 401 without a Session", async () => {
    const { cookie, product } = await adminWithProduct("pcs", 5);

    const response = await postWriteOff(ctx, undefined, product.id, { quantity: 1 });

    expect(response.status).toBe(401);
    expect(response.body).toEqual({ error: "unauthorized" });
    expect(await stockLevel(ctx, cookie, product.id)).toBe(5);
  });

  it("answers 401 to an anonymous malformed JSON body", async () => {
    const { product } = await adminWithProduct("pcs");

    const response = await sendMalformedJson(undefined, product.id);

    expect(response.status).toBe(401);
    expect(response.body).toEqual({ error: "unauthorized" });
  });
});

describe("Product not found", () => {
  it.each(["999", "abc", "0", "-1", "1.5"])("answers 404 for the Product id %s", async (id) => {
    const { cookie } = await adminWithProduct("pcs", 5);

    const response = await postWriteOff(ctx, cookie, id, { quantity: 1 });

    expect(response.status).toBe(404);
    expect(response.body).toEqual({ error: "not_found" });
  });

  it.each(["999", "abc", "0", "-1", "1.5"])(
    "answers 404 for the Product id %s with an invalid or malformed body",
    async (id) => {
      const { cookie } = await adminWithProduct("pcs");

      const invalid = await postWriteOff(ctx, cookie, id, { quantity: "x", extra: 1 });
      const malformed = await sendMalformedJson(cookie, id);

      expect(invalid.status).toBe(404);
      expect(invalid.body).toEqual({ error: "not_found" });
      expect(malformed.status).toBe(404);
      expect(malformed.body).toEqual({ error: "not_found" });
    },
  );

  it("answers 400 to a malformed JSON body for an existing Product", async () => {
    const { cookie, product } = await adminWithProduct("pcs", 5);

    const response = await sendMalformedJson(cookie, product.id);

    expect(response.status).toBe(400);
    expect(response.body.error).toBe("validation_error");
    expect(fields(response.body)).toEqual(["body"]);
  });
});

describe("quantity", () => {
  it.each([
    [1.5, "pcs"],
    [0.2501, "kg"],
    [0, "kg"],
    [-1, "kg"],
    [-0.5, "kg"],
    ["5", "pcs"],
    [null, "pcs"],
    [undefined, "pcs"],
    [1_000_000.001, "kg"],
    [1_000_001, "pcs"],
  ])("refuses %j %s and changes nothing", async (quantity, unit) => {
    const { cookie, product } = await adminWithProduct(unit, 1_000_000, 1_000_000);
    const before = await snapshot(cookie, product.id);

    const response = await postWriteOff(ctx, cookie, product.id, { quantity });

    expect(response.status).toBe(400);
    expect(response.body.error).toBe("validation_error");
    expect(fields(response.body)).toEqual(["quantity"]);
    await expectUnchanged(cookie, product.id, before);
  });

  it.each(["pcs", "kg"])("accepts exactly 1,000,000 %s", async (unit) => {
    const { cookie, product } = await adminWithProduct(unit, 1_000_000);

    const response = await postWriteOff(ctx, cookie, product.id, { quantity: 1_000_000 });

    expect(response.status).toBe(201);
    expect(response.body.quantity).toBe(1_000_000);
    expect(response.body.stockLevelAfter).toBe(0);
  });

  it("says why a quantity is refused, as for a Receipt", async () => {
    const { cookie, product } = await adminWithProduct("pcs", 10);
    const kg = await createProductViaApi(ctx, cookie, { unit: "kg" });

    const cases = [
      [product.id, undefined, "Required"],
      [product.id, "5", "Must be a number"],
      [product.id, 0, "Must be greater than 0"],
      [product.id, 1_000_001, "Must be at most 1000000"],
      [product.id, 1.5, "Must be a whole number"],
      [kg.id, 0.0001, "Must have at most 3 decimal places"],
    ] as const;
    for (const [id, quantity, message] of cases) {
      const response = await postWriteOff(ctx, cookie, id, { quantity });
      expect(response.body.details).toEqual([{ field: "quantity", message }]);
    }
  });
});

describe("note", () => {
  it("is trimmed", async () => {
    const { cookie, product } = await adminWithProduct("pcs", 5);

    const response = await postWriteOff(ctx, cookie, product.id, {
      quantity: 1,
      note: "  damaged in transit \n",
    });

    expect(response.status).toBe(201);
    expect(response.body.note).toBe("damaged in transit");
  });

  it.each([
    ["an empty note", { note: "" }],
    ["a whitespace-only note", { note: " \t " }],
    ["a null note", { note: null }],
    ["a missing note", {}],
  ])("gives null for %s", async (_label, extra) => {
    const { cookie, product } = await adminWithProduct("pcs", 5);

    const response = await postWriteOff(ctx, cookie, product.id, { quantity: 1, ...extra });

    expect(response.status).toBe(201);
    expect(response.body.note).toBeNull();
  });

  it.each([5, true, ["x"], { text: "x" }])("refuses the note %j", async (note) => {
    const { cookie, product } = await adminWithProduct("pcs", 5);

    const response = await postWriteOff(ctx, cookie, product.id, { quantity: 1, note });

    expect(response.status).toBe(400);
    expect(fields(response.body)).toEqual(["note"]);
    expect(await stockLevel(ctx, cookie, product.id)).toBe(5);
  });

  it.each([
    ["ASCII", "a"],
    ["Cyrillic", "ж"],
    ["emoji", "📦"],
  ])("allows 500 %s code points and refuses 501", async (_label, char) => {
    const { cookie, product } = await adminWithProduct("pcs", 5);

    const ok = await postWriteOff(ctx, cookie, product.id, {
      quantity: 1,
      note: ` ${char.repeat(500)} `,
    });
    const tooLong = await postWriteOff(ctx, cookie, product.id, {
      quantity: 1,
      note: char.repeat(501),
    });

    expect(ok.status).toBe(201);
    expect(ok.body.note).toBe(char.repeat(500));
    expect(tooLong.status).toBe(400);
    expect(fields(tooLong.body)).toEqual(["note"]);
    expect(await stockLevel(ctx, cookie, product.id)).toBe(4);
  });
});

describe("body", () => {
  it.each([
    ["recordedBy", { recordedBy: 1 }],
    ["recordedAt", { recordedAt: "2020-01-01T00:00:00.000Z" }],
    ["stockLevelAfter", { stockLevelAfter: 0 }],
    ["type", { type: "receipt" }],
    ["qty", { qty: 1 }],
  ])("refuses the unknown field %s and changes nothing", async (field, extra) => {
    const { cookie, product } = await adminWithProduct("pcs", 5);
    const before = await snapshot(cookie, product.id);

    const response = await postWriteOff(ctx, cookie, product.id, { quantity: 1, ...extra });

    expect(response.status).toBe(400);
    expect(response.body.error).toBe("validation_error");
    expect(response.body.details).toContainEqual({ field, message: "Unknown field" });
    await expectUnchanged(cookie, product.id, before);
  });

  it("refuses a request without a body", async () => {
    const { cookie, product } = await adminWithProduct("pcs", 5);

    const response = await request(ctx.app)
      .post(`/products/${product.id}/write-offs`)
      .set("Cookie", cookie);

    expect(response.status).toBe(400);
    expect(response.body).toEqual({
      error: "validation_error",
      details: [{ field: "body", message: "Body must be a JSON object" }],
    });
  });
});

// The limits of these tests (spec, "Limits of these tests"): better-sqlite3 is synchronous, so
// in one process two transactions never interleave, and the one-app test would pass even
// without the transaction. The two-connection test shows that each check reads the latest
// committed Stock Level of the other connection, but its requests do not overlap in time.
// Neither proves protection against a real race between separate processes; that rests on
// `BEGIN IMMEDIATE` (ADR 0005), checked in code review.
describe("concurrency", () => {
  it("one app: 15 simultaneous Write-offs of 1 pcs at a Stock Level of 10", async () => {
    const { cookie, product } = await adminWithProduct("pcs", 10);

    const responses = await Promise.all(
      Array.from({ length: 15 }, () => postWriteOff(ctx, cookie, product.id, { quantity: 1 })),
    );

    const created = responses.filter((r) => r.status === 201);
    const refused = responses.filter((r) => r.status === 409);
    expect(created).toHaveLength(10);
    expect(refused).toHaveLength(5);
    for (const r of refused) {
      expect(r.body).toEqual({ error: "insufficient_stock", stockLevel: 0 });
    }
    expect(await stockLevel(ctx, cookie, product.id)).toBe(0);
    const writeOffs = (await history(ctx, cookie, product.id)).filter(
      (item) => item.type === "write_off",
    );
    expect(writeOffs).toHaveLength(10);
    expect(writeOffs.map((item) => item.stockLevelAfter)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
  });

  it("two connections: Stock Movements alternate between two apps on one file", async () => {
    const file = await withTwoApps(async ({ a, b }) => {
      const admin = await loginAs(a, "admin");
      const worker = await loginAs(b, "worker");
      const product = await createProductViaApi(a, admin.cookie, { unit: "kg" });

      const steps: [TestContext, string, "receipt" | "write_off", number, number][] = [
        [a, admin.cookie, "receipt", 5, 5],
        [b, worker.cookie, "write_off", 1.5, 3.5],
        [a, admin.cookie, "write_off", 0.5, 3],
        [b, worker.cookie, "receipt", 0.25, 3.25],
        [a, admin.cookie, "write_off", 3.25, 0],
        [b, worker.cookie, "receipt", 2, 2],
      ];
      for (const [app, cookie, type, quantity, expected] of steps) {
        const send = type === "receipt" ? postReceipt : postWriteOff;
        const response = await send(app, cookie, product.id, { quantity });
        expect(response.status).toBe(201);
        expect(response.body.stockLevelAfter).toBe(expected);
      }

      // The Stock Level of 2 was left by app b; app a refuses more.
      const refused = await postWriteOff(a, admin.cookie, product.id, { quantity: 2.001 });
      expect(refused.status).toBe(409);
      expect(refused.body).toEqual({ error: "insufficient_stock", stockLevel: 2 });

      expect(await stockLevel(a, admin.cookie, product.id)).toBe(2);
      expect(await stockLevel(b, worker.cookie, product.id)).toBe(2);
      const historyA = await history(a, admin.cookie, product.id);
      const historyB = await history(b, worker.cookie, product.id);
      expect(historyA).toHaveLength(steps.length);
      expect(historyB).toEqual(historyA);
      expectChainHolds(historyA);
    });

    expect(existsSync(file)).toBe(false);
  });
});
