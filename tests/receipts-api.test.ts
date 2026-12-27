import { Agent } from "node:http";
import { once } from "node:events";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createProductViaApi,
  createTestContext,
  loginAs,
  postReceipt,
  type TestContext,
} from "./helpers.js";

let ctx: TestContext;

const MALFORMED_JSON = '{"quantity":1';

function sendMalformedJson(cookie: string | undefined, productId: number | string) {
  const req = request(ctx.app)
    .post(`/products/${productId}/receipts`)
    .set("Content-Type", "application/json");
  if (cookie !== undefined) req.set("Cookie", cookie);
  return req.send(MALFORMED_JSON);
}

/** An Admin's cookie and a new Product with `unit`. */
async function adminWithProduct(unit: string) {
  const { cookie } = await loginAs(ctx, "admin");
  const product = await createProductViaApi(ctx, cookie, { unit });
  return { cookie, product };
}

async function stockLevel(cookie: string, productId: number): Promise<number> {
  const response = await request(ctx.app).get(`/products/${productId}`).set("Cookie", cookie);
  return response.body.stockLevel;
}

function fields(body: { details: { field: string }[] }): string[] {
  return body.details.map((detail) => detail.field).sort();
}

beforeEach(() => {
  ctx = createTestContext();
});

afterEach(() => {
  vi.restoreAllMocks();
  ctx.db.$client.close();
});

describe("POST /products/:id/receipts", () => {
  it.each(["admin", "worker"] as const)("lets a %s record a Receipt", async (role) => {
    const admin = await loginAs(ctx, "admin");
    const product = await createProductViaApi(ctx, admin.cookie, { unit: "kg" });
    const { employee, cookie } = await loginAs(ctx, role);
    ctx.clock.advance(60_000);

    const response = await postReceipt(ctx, cookie, product.id, { quantity: 2.5 });

    expect(response.status).toBe(201);
    expect(response.body).toEqual({
      id: expect.any(Number),
      productId: product.id,
      type: "receipt",
      quantity: 2.5,
      stockLevelAfter: 2.5,
      note: null,
      recordedAt: "2026-03-01T10:01:00.000Z",
      recordedBy: { id: employee.id, name: employee.name },
    });
  });
});

describe("Stock Level after Receipts", () => {
  it("adds each Receipt to the previous Stock Level and shows it on the Product", async () => {
    const { cookie } = await loginAs(ctx, "worker");
    const admin = await loginAs(ctx, "admin");
    const product = await createProductViaApi(ctx, admin.cookie, { unit: "pcs" });

    const first = await postReceipt(ctx, cookie, product.id, { quantity: 3 });
    const second = await postReceipt(ctx, cookie, product.id, { quantity: 4 });

    expect(first.body.stockLevelAfter).toBe(3);
    expect(second.body.stockLevelAfter).toBe(7);
    const one = await request(ctx.app).get(`/products/${product.id}`).set("Cookie", cookie);
    expect(one.body.stockLevel).toBe(7);
    const all = await request(ctx.app).get("/products").set("Cookie", cookie);
    expect(all.body).toEqual([expect.objectContaining({ id: product.id, stockLevel: 7 })]);
  });

  it("keeps the Stock Level of each Product separate", async () => {
    const { cookie } = await loginAs(ctx, "admin");
    const a = await createProductViaApi(ctx, cookie, { name: "A", unit: "pcs" });
    const b = await createProductViaApi(ctx, cookie, { name: "B", unit: "pcs" });

    await postReceipt(ctx, cookie, a.id, { quantity: 5 });
    const receiptB = await postReceipt(ctx, cookie, b.id, { quantity: 2 });

    expect(receiptB.body.stockLevelAfter).toBe(2);
    const all = await request(ctx.app).get("/products").set("Cookie", cookie);
    expect(all.body.map((p: { stockLevel: number }) => p.stockLevel)).toEqual([5, 2]);
  });

  it("adds 0.1 kg and 0.2 kg to exactly 0.3", async () => {
    const { cookie } = await loginAs(ctx, "admin");
    const product = await createProductViaApi(ctx, cookie, { unit: "kg" });

    await postReceipt(ctx, cookie, product.id, { quantity: 0.1 });
    const second = await postReceipt(ctx, cookie, product.id, { quantity: 0.2 });

    expect(second.body.stockLevelAfter).toBe(0.3);
    const one = await request(ctx.app).get(`/products/${product.id}`).set("Cookie", cookie);
    expect(one.body.stockLevel).toBe(0.3);
  });
});

describe("access", () => {
  it("answers 401 without a Session", async () => {
    const { product } = await adminWithProduct("pcs");

    const response = await postReceipt(ctx, undefined, product.id, { quantity: 1 });

    expect(response.status).toBe(401);
    expect(response.body).toEqual({ error: "unauthorized" });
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
    const { cookie } = await adminWithProduct("pcs");

    const response = await postReceipt(ctx, cookie, id, { quantity: 1 });

    expect(response.status).toBe(404);
    expect(response.body).toEqual({ error: "not_found" });
  });

  it.each(["999", "abc", "0", "-1", "1.5"])(
    "answers 404 for the Product id %s with an invalid or malformed body",
    async (id) => {
      const { cookie } = await adminWithProduct("pcs");

      const invalid = await postReceipt(ctx, cookie, id, { quantity: "x", extra: 1 });
      const malformed = await sendMalformedJson(cookie, id);

      expect(invalid.status).toBe(404);
      expect(invalid.body).toEqual({ error: "not_found" });
      expect(malformed.status).toBe(404);
      expect(malformed.body).toEqual({ error: "not_found" });
    },
  );

  it("answers 400 to a malformed JSON body for an existing Product", async () => {
    const { cookie, product } = await adminWithProduct("pcs");

    const response = await sendMalformedJson(cookie, product.id);

    expect(response.status).toBe(400);
    expect(response.body.error).toBe("validation_error");
    expect(fields(response.body)).toEqual(["body"]);
  });
});

describe("quantity", () => {
  it.each([
    [0.001, "kg"],
    [3, "pcs"],
    [1_000_000, "pcs"],
    [1_000_000, "kg"],
    [999_999.999, "kg"],
    [0.25, "g"],
    [12, "pack"],
  ])("accepts %s %s as sent", async (quantity, unit) => {
    const { cookie, product } = await adminWithProduct(unit);

    const response = await postReceipt(ctx, cookie, product.id, { quantity });

    expect(response.status).toBe(201);
    expect(response.body.quantity).toBe(quantity);
    expect(response.body.stockLevelAfter).toBe(quantity);
  });

  it.each([
    [0.0001, "kg"],
    [0.2501, "kg"],
    [1.5, "pcs"],
    [0.5, "pack"],
    [1e-7, "l"],
    [0, "kg"],
    [-1, "kg"],
    [-0.5, "kg"],
    [1_000_000.001, "kg"],
    [1_000_001, "pcs"],
    ["5", "pcs"],
    [null, "pcs"],
    [true, "pcs"],
    [undefined, "pcs"],
  ])("refuses %j %s and changes nothing", async (quantity, unit) => {
    const { cookie, product } = await adminWithProduct(unit);
    const before = await postReceipt(ctx, cookie, product.id, {
      quantity: unit === "pcs" || unit === "pack" ? 2 : 0.5,
    });

    const response = await postReceipt(ctx, cookie, product.id, { quantity });

    expect(response.status).toBe(400);
    expect(response.body.error).toBe("validation_error");
    expect(fields(response.body)).toEqual(["quantity"]);
    expect(await stockLevel(cookie, product.id)).toBe(before.body.stockLevelAfter);
    const next = await postReceipt(ctx, cookie, product.id, { quantity: 1 });
    expect(next.body.id).toBe(before.body.id + 1);
  });

  it("says why a quantity is refused", async () => {
    const { cookie, product } = await adminWithProduct("pcs");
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
      const response = await postReceipt(ctx, cookie, id, { quantity });
      expect(response.body.details).toEqual([{ field: "quantity", message }]);
    }
  });
});

describe("note", () => {
  it("is trimmed", async () => {
    const { cookie, product } = await adminWithProduct("pcs");

    const response = await postReceipt(ctx, cookie, product.id, {
      quantity: 1,
      note: "  from supplier X \n",
    });

    expect(response.status).toBe(201);
    expect(response.body.note).toBe("from supplier X");
  });

  it.each([
    ["an empty note", { note: "" }],
    ["a whitespace-only note", { note: " \t " }],
    ["a null note", { note: null }],
    ["a missing note", {}],
  ])("gives null for %s", async (_label, extra) => {
    const { cookie, product } = await adminWithProduct("pcs");

    const response = await postReceipt(ctx, cookie, product.id, { quantity: 1, ...extra });

    expect(response.status).toBe(201);
    expect(response.body.note).toBeNull();
  });

  it.each([5, true, ["x"], { text: "x" }])("refuses the note %j", async (note) => {
    const { cookie, product } = await adminWithProduct("pcs");

    const response = await postReceipt(ctx, cookie, product.id, { quantity: 1, note });

    expect(response.status).toBe(400);
    expect(fields(response.body)).toEqual(["note"]);
  });

  it.each([
    ["ASCII", "a"],
    ["Cyrillic", "ж"],
    ["emoji", "📦"],
  ])("allows 500 %s code points and refuses 501", async (_label, char) => {
    const { cookie, product } = await adminWithProduct("pcs");

    const ok = await postReceipt(ctx, cookie, product.id, {
      quantity: 1,
      note: ` ${char.repeat(500)} `,
    });
    const tooLong = await postReceipt(ctx, cookie, product.id, {
      quantity: 1,
      note: char.repeat(501),
    });

    expect(ok.status).toBe(201);
    expect(ok.body.note).toBe(char.repeat(500));
    expect(tooLong.status).toBe(400);
    expect(fields(tooLong.body)).toEqual(["note"]);
  });
});

describe("body", () => {
  it.each([
    ["recordedBy", { recordedBy: 1 }],
    ["recordedAt", { recordedAt: "2020-01-01T00:00:00.000Z" }],
    ["stockLevelAfter", { stockLevelAfter: 5 }],
    ["type", { type: "write_off" }],
    ["qty", { qty: 1 }],
  ])("refuses the unknown field %s and changes nothing", async (field, extra) => {
    const { cookie, product } = await adminWithProduct("pcs");

    const response = await postReceipt(ctx, cookie, product.id, { quantity: 1, ...extra });

    expect(response.status).toBe(400);
    expect(response.body.error).toBe("validation_error");
    expect(response.body.details).toContainEqual({ field, message: "Unknown field" });
    expect(await stockLevel(cookie, product.id)).toBe(0);
  });

  it("refuses a request without a body", async () => {
    const { cookie, product } = await adminWithProduct("pcs");

    const response = await request(ctx.app)
      .post(`/products/${product.id}/receipts`)
      .set("Cookie", cookie);

    expect(response.status).toBe(400);
    expect(response.body).toEqual({
      error: "validation_error",
      details: [{ field: "body", message: "Body must be a JSON object" }],
    });
    expect(await stockLevel(cookie, product.id)).toBe(0);
  });

  it.each([
    // The JSON parser is strict: a top-level value that is not an object or array never parses.
    ["text", "Body must be valid JSON"],
    [5, "Body must be valid JSON"],
    [[], "Body must be a JSON object"],
  ])("refuses the body %j", async (body, message) => {
    const { cookie, product } = await adminWithProduct("pcs");

    const response = await request(ctx.app)
      .post(`/products/${product.id}/receipts`)
      .set("Cookie", cookie)
      .set("Content-Type", "application/json")
      .send(JSON.stringify(body));

    expect(response.status).toBe(400);
    expect(response.body).toEqual({
      error: "validation_error",
      details: [{ field: "body", message }],
    });
  });
});

/** A client that sends every request over one kept-alive TCP connection to one server. */
interface OneConnectionClient {
  postReceipt(cookie: string, productId: number, body: unknown): request.Test;
  get(cookie: string, path: string): request.Test;
}

/**
 * Runs `fn` with one listening HTTP server for `ctx.app` and one keep-alive agent with a single
 * socket. A long series of requests then reuses one TCP connection, instead of opening a new
 * server and connection per request and leaving thousands of sockets in TIME_WAIT, which can
 * exhaust the local ports when the suite runs several times in a row (`EADDRNOTAVAIL`).
 * Checks that exactly one connection was used. Closes the agent and the server even when `fn`
 * throws.
 */
async function withOneConnection(fn: (client: OneConnectionClient) => Promise<void>) {
  const server = ctx.app.listen(0, "127.0.0.1");
  const agent = new Agent({ keepAlive: true, maxSockets: 1 });
  let connections = 0;
  server.on("connection", () => {
    connections += 1;
  });
  try {
    await once(server, "listening");
    await fn({
      postReceipt: (cookie, productId, body) =>
        request(server)
          .post(`/products/${productId}/receipts`)
          .agent(agent)
          .set("Cookie", cookie)
          .send(body as object),
      get: (cookie, path) => request(server).get(path).agent(agent).set("Cookie", cookie),
    });
    expect(connections).toBe(1);
  } finally {
    agent.destroy();
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
}

describe("Stock Level limit", () => {
  it(
    "accepts Receipts up to exactly 1,000,000,000 and refuses one more, changing nothing",
    async () => {
      const { cookie, product } = await adminWithProduct("pcs");

      await withOneConnection(async (client) => {
        for (let i = 1; i <= 1000; i += 1) {
          const response = await client.postReceipt(cookie, product.id, { quantity: 1_000_000 });
          expect(response.status).toBe(201);
          if (i === 1000) expect(response.body.stockLevelAfter).toBe(1_000_000_000);
        }
        const refused = await client.postReceipt(cookie, product.id, { quantity: 1 });

        expect(refused.status).toBe(409);
        expect(refused.body).toEqual({ error: "stock_limit_exceeded", stockLevel: 1_000_000_000 });
        const after = await client.get(cookie, `/products/${product.id}`);
        expect(after.body.stockLevel).toBe(1_000_000_000);
      });
    },
    30_000,
  );

  it("reports a fractional current Stock Level exactly", async () => {
    const { cookie, product } = await adminWithProduct("kg");

    await withOneConnection(async (client) => {
      await client.postReceipt(cookie, product.id, { quantity: 0.5 });
      for (let i = 0; i < 999; i += 1) {
        await client.postReceipt(cookie, product.id, { quantity: 1_000_000 });
      }
      // Stock Level: 999,000,000.5
      const ok = await client.postReceipt(cookie, product.id, { quantity: 999_999.5 });
      const refused = await client.postReceipt(cookie, product.id, { quantity: 0.001 });

      expect(ok.status).toBe(201);
      expect(ok.body.stockLevelAfter).toBe(1_000_000_000);
      expect(refused.status).toBe(409);
      expect(refused.body).toEqual({ error: "stock_limit_exceeded", stockLevel: 1_000_000_000 });
    });
  }, 30_000);
});

describe("unexpected errors", () => {
  it("answer 500 internal_error without the error message or a stack trace", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { cookie, product } = await adminWithProduct("pcs");
    // The database fails: the Session lookup and every later query now throw.
    ctx.db.$client.close();

    const response = await postReceipt(ctx, cookie, product.id, { quantity: 1 });

    expect(response.status).toBe(500);
    expect(response.headers["content-type"]).toMatch(/^application\/json/);
    expect(response.body).toEqual({ error: "internal_error" });
    expect(response.text).not.toMatch(/database|connection|at .+:\d+/i);
  });
});
