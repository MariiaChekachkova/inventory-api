import request from "supertest";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createTestContext, loginAs, type TestContext } from "./helpers.js";

const SUGAR = { name: "Sugar", sku: "SUG-1", unit: "kg" };
const UNITS = ["pcs", "kg", "g", "l", "ml", "m", "pack"];
const MALFORMED_JSON = '{"name":"Sugar"';

function createProductRequest(ctx: TestContext, cookie: string | undefined, body: unknown) {
  const req = request(ctx.app).post("/products");
  if (cookie !== undefined) req.set("Cookie", cookie);
  return req.send(body as object);
}

function sendMalformedJson(ctx: TestContext, cookie: string | undefined) {
  const req = request(ctx.app).post("/products").set("Content-Type", "application/json");
  if (cookie !== undefined) req.set("Cookie", cookie);
  return req.send(MALFORMED_JSON);
}

/** Creates a Product through the API and returns its representation. */
async function seedProduct(ctx: TestContext, cookie: string, body: unknown) {
  const response = await createProductRequest(ctx, cookie, body);
  if (response.status !== 201) {
    throw new Error(`seedProduct failed: ${response.status} ${JSON.stringify(response.body)}`);
  }
  return response.body as { id: number; name: string; sku: string };
}

function fields(body: { details: { field: string }[] }): string[] {
  return body.details.map((detail) => detail.field).sort();
}

let ctx: TestContext;

beforeEach(() => {
  ctx = createTestContext();
});

afterEach(() => {
  ctx.db.$client.close();
});

describe("access without a Session", () => {
  it.each([
    ["POST", "/products"],
    ["GET", "/products"],
    ["GET", "/products/1"],
  ])("%s %s answers 401", async (method, path) => {
    const req =
      method === "POST" ? request(ctx.app).post(path).send(SUGAR) : request(ctx.app).get(path);

    const response = await req;

    expect(response.status).toBe(401);
    expect(response.body).toEqual({ error: "unauthorized" });
  });

  it("answers 401 to an anonymous malformed JSON body", async () => {
    const response = await sendMalformedJson(ctx, undefined);

    expect(response.status).toBe(401);
    expect(response.body).toEqual({ error: "unauthorized" });
  });
});

describe("POST /products", () => {
  it("lets an Admin create a Product with a Stock Level of 0", async () => {
    const { cookie } = await loginAs(ctx, "admin");

    const response = await createProductRequest(ctx, cookie, SUGAR);

    expect(response.status).toBe(201);
    expect(response.body).toEqual({
      id: expect.any(Number),
      name: "Sugar",
      sku: "SUG-1",
      unit: "kg",
      stockLevel: 0,
      createdAt: "2026-03-01T10:00:00.000Z",
    });
  });

  it("trims the name and SKU and keeps the SKU's letter case everywhere", async () => {
    const { cookie } = await loginAs(ctx, "admin");

    const created = await createProductRequest(ctx, cookie, {
      name: "  Brown sugar \t",
      sku: " Sug-1 ",
      unit: "kg",
    });

    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({ name: "Brown sugar", sku: "Sug-1" });
    const one = await request(ctx.app).get(`/products/${created.body.id}`).set("Cookie", cookie);
    expect(one.body).toMatchObject({ name: "Brown sugar", sku: "Sug-1" });
    const all = await request(ctx.app).get("/products").set("Cookie", cookie);
    expect(all.body).toEqual([expect.objectContaining({ name: "Brown sugar", sku: "Sug-1" })]);
  });

  it.each(UNITS)("accepts the Unit %s", async (unit) => {
    const { cookie } = await loginAs(ctx, "admin");

    const response = await createProductRequest(ctx, cookie, { ...SUGAR, unit });

    expect(response.status).toBe(201);
    expect(response.body.unit).toBe(unit);
  });

  it.each(["box", "KG", "Kg", " kg", ""])("refuses the Unit %j", async (unit) => {
    const { cookie } = await loginAs(ctx, "admin");

    const response = await createProductRequest(ctx, cookie, { ...SUGAR, unit });

    expect(response.status).toBe(400);
    expect(response.body.error).toBe("validation_error");
    expect(fields(response.body)).toEqual(["unit"]);
  });

  it("names every missing field", async () => {
    const { cookie } = await loginAs(ctx, "admin");

    const response = await createProductRequest(ctx, cookie, {});

    expect(response.status).toBe(400);
    expect(response.body.error).toBe("validation_error");
    expect(fields(response.body)).toEqual(["name", "sku", "unit"]);
  });

  it("names every field of a wrong type", async () => {
    const { cookie } = await loginAs(ctx, "admin");

    const response = await createProductRequest(ctx, cookie, { name: 1, sku: null, unit: ["kg"] });

    expect(response.status).toBe(400);
    expect(fields(response.body)).toEqual(["name", "sku", "unit"]);
  });

  it("refuses a body that is not an object", async () => {
    const { cookie } = await loginAs(ctx, "admin");

    const response = await createProductRequest(ctx, cookie, ["Sugar"]);

    expect(response.status).toBe(400);
    expect(fields(response.body)).toEqual(["body"]);
  });

  it("refuses unknown fields with the message Unknown field", async () => {
    const { cookie } = await loginAs(ctx, "admin");

    const response = await createProductRequest(ctx, cookie, {
      ...SUGAR,
      stockLevel: 5,
      price: 1,
    });

    expect(response.status).toBe(400);
    expect(response.body.details).toEqual(
      expect.arrayContaining([
        { field: "stockLevel", message: "Unknown field" },
        { field: "price", message: "Unknown field" },
      ]),
    );
    expect(response.body.details).toHaveLength(2);
  });

  it.each([
    ["name", "a", 200],
    ["name", "ї", 200],
    ["name", "😀", 200],
    ["sku", "A", 64],
    ["sku", "Ж", 64],
    ["sku", "😀", 64],
  ])("counts the %s limit in code points (%s)", async (field, char, max) => {
    const { cookie } = await loginAs(ctx, "admin");

    const atLimit = await createProductRequest(ctx, cookie, {
      ...SUGAR,
      [field]: `  ${char.repeat(max)}  `,
    });
    const overLimit = await createProductRequest(ctx, cookie, {
      ...SUGAR,
      sku: "OTHER",
      [field]: char.repeat(max + 1),
    });

    expect(atLimit.status).toBe(201);
    expect(atLimit.body[field]).toBe(char.repeat(max));
    expect(overLimit.status).toBe(400);
    expect(fields(overLimit.body)).toEqual([field]);
  });

  it.each([
    ["name", ""],
    ["name", "   "],
    ["sku", ""],
    ["sku", " \t\n "],
  ])("refuses an empty or whitespace-only %s (%j)", async (field, value) => {
    const { cookie } = await loginAs(ctx, "admin");

    const response = await createProductRequest(ctx, cookie, { ...SUGAR, [field]: value });

    expect(response.status).toBe(400);
    expect(fields(response.body)).toEqual([field]);
  });

  it.each([
    ["SUG-1", "sug-1"],
    [" SUG-1 ", "SUG-1"],
    ["АБВ-1", "абв-1"],
    ["Ärger", "äRGER"],
  ])("answers 409 sku_taken for %j after %j", async (first, second) => {
    const { cookie } = await loginAs(ctx, "admin");
    await seedProduct(ctx, cookie, { ...SUGAR, sku: first });

    const response = await createProductRequest(ctx, cookie, { ...SUGAR, sku: second });

    expect(response.status).toBe(409);
    expect(response.body).toEqual({ error: "sku_taken" });
    const all = await request(ctx.app).get("/products").set("Cookie", cookie);
    expect(all.body).toHaveLength(1);
  });

  it("allows two Products with the same name", async () => {
    const { cookie } = await loginAs(ctx, "admin");
    await seedProduct(ctx, cookie, { ...SUGAR, sku: "SUG-1" });

    const response = await createProductRequest(ctx, cookie, { ...SUGAR, sku: "SUG-2" });

    expect(response.status).toBe(201);
  });

  it("gives one 201 and one 409 for two concurrent creates with the same SKU", async () => {
    const { cookie } = await loginAs(ctx, "admin");

    const responses = await Promise.all([
      createProductRequest(ctx, cookie, { ...SUGAR, name: "First", sku: "SUG-1" }),
      createProductRequest(ctx, cookie, { ...SUGAR, name: "Second", sku: "sug-1" }),
    ]);

    expect(responses.map((r) => r.status).sort()).toEqual([201, 409]);
    const conflict = responses.find((r) => r.status === 409);
    expect(conflict?.body).toEqual({ error: "sku_taken" });
    const winner = responses.find((r) => r.status === 201);
    const all = await request(ctx.app).get("/products").set("Cookie", cookie);
    expect(all.body).toEqual([winner?.body]);
  });

  it("answers 403 to a Worker, with a valid, an invalid or a malformed body", async () => {
    const { cookie } = await loginAs(ctx, "worker");

    const valid = await createProductRequest(ctx, cookie, SUGAR);
    const invalid = await createProductRequest(ctx, cookie, { unit: "box", extra: 1 });
    const malformed = await sendMalformedJson(ctx, cookie);

    for (const response of [valid, invalid, malformed]) {
      expect(response.status).toBe(403);
      expect(response.body).toEqual({ error: "forbidden" });
    }
    const admin = await loginAs(ctx, "admin");
    const all = await request(ctx.app).get("/products").set("Cookie", admin.cookie);
    expect(all.body).toEqual([]);
  });

  it("answers 400 with field body to an Admin's malformed JSON body", async () => {
    const { cookie } = await loginAs(ctx, "admin");

    const response = await sendMalformedJson(ctx, cookie);

    expect(response.status).toBe(400);
    expect(response.body.error).toBe("validation_error");
    expect(fields(response.body)).toEqual(["body"]);
  });
});

describe("GET /products", () => {
  it("answers [] for an empty database", async () => {
    const { cookie } = await loginAs(ctx, "worker");

    const response = await request(ctx.app).get("/products").set("Cookie", cookie);

    expect(response.status).toBe(200);
    expect(response.body).toEqual([]);
  });

  it.each(["admin", "worker"] as const)(
    "lists all Products for an %s, by name ignoring ASCII case, then by SKU",
    async (role) => {
      const admin = await loginAs(ctx, "admin");
      await seedProduct(ctx, admin.cookie, { name: "cherry", sku: "C-1", unit: "kg" });
      await seedProduct(ctx, admin.cookie, { name: "Banana", sku: "b-2", unit: "pcs" });
      await seedProduct(ctx, admin.cookie, { name: "apple", sku: "A-1", unit: "g" });
      await seedProduct(ctx, admin.cookie, { name: "Banana", sku: "B-1", unit: "pack" });
      const { cookie } = await loginAs(ctx, role);

      const response = await request(ctx.app).get("/products").set("Cookie", cookie);

      expect(response.status).toBe(200);
      expect(response.body.map((p: { sku: string }) => p.sku)).toEqual(["A-1", "B-1", "b-2", "C-1"]);
      expect(response.body[0]).toEqual({
        id: expect.any(Number),
        name: "apple",
        sku: "A-1",
        unit: "g",
        stockLevel: 0,
        createdAt: "2026-03-01T10:00:00.000Z",
      });
    },
  );

  it("ignores the query string", async () => {
    const { cookie } = await loginAs(ctx, "admin");
    await seedProduct(ctx, cookie, SUGAR);

    const response = await request(ctx.app).get("/products?x=1").set("Cookie", cookie);

    expect(response.status).toBe(200);
    expect(response.body).toHaveLength(1);
  });
});

describe("GET /products/:id", () => {
  it.each(["admin", "worker"] as const)("answers 200 with the Product for an %s", async (role) => {
    const admin = await loginAs(ctx, "admin");
    const created = await seedProduct(ctx, admin.cookie, SUGAR);
    const { cookie } = await loginAs(ctx, role);

    const response = await request(ctx.app).get(`/products/${created.id}`).set("Cookie", cookie);

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      id: created.id,
      name: "Sugar",
      sku: "SUG-1",
      unit: "kg",
      stockLevel: 0,
      createdAt: "2026-03-01T10:00:00.000Z",
    });
  });

  it.each(["999", "abc", "0", "-1", "1.5", "01", "1e0", "99999999999999999999"])(
    "answers 404 not_found for the id %s",
    async (id) => {
      const { cookie } = await loginAs(ctx, "admin");
      await seedProduct(ctx, cookie, SUGAR);

      const response = await request(ctx.app).get(`/products/${id}`).set("Cookie", cookie);

      expect(response.status).toBe(404);
      expect(response.body).toEqual({ error: "not_found" });
    },
  );

  it("ignores the query string", async () => {
    const { cookie } = await loginAs(ctx, "admin");
    const created = await seedProduct(ctx, cookie, SUGAR);

    const response = await request(ctx.app).get(`/products/${created.id}?x=1`).set("Cookie", cookie);

    expect(response.status).toBe(200);
    expect(response.body.id).toBe(created.id);
  });
});
