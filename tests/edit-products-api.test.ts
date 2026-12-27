import { existsSync } from "node:fs";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  createProductViaApi,
  createTestContext,
  loginAs,
  postReceipt,
  postWriteOff,
  type TestContext,
  withTwoApps,
} from "./helpers.js";

let ctx: TestContext;

beforeEach(() => {
  ctx = createTestContext();
});

afterEach(() => {
  ctx.db.$client.close();
});

function patchProduct(
  app: TestContext["app"],
  cookie: string | undefined,
  id: number | string,
  body: unknown,
) {
  const req = request(app).patch(`/products/${id}`);
  if (cookie !== undefined) req.set("Cookie", cookie);
  return req.send(body as object);
}

const MALFORMED_JSON = '{"name":"Sugar"';

function patchMalformedJson(cookie: string | undefined, id: number | string) {
  const req = request(ctx.app).patch(`/products/${id}`).set("Content-Type", "application/json");
  if (cookie !== undefined) req.set("Cookie", cookie);
  return req.send(MALFORMED_JSON);
}

function fields(body: { details: { field: string }[] }): string[] {
  return body.details.map((detail) => detail.field).sort();
}

function history(app: TestContext["app"], cookie: string, id: number) {
  return request(app).get(`/products/${id}/movements`).set("Cookie", cookie);
}

function getProduct(app: TestContext["app"], cookie: string, id: number) {
  return request(app).get(`/products/${id}`).set("Cookie", cookie);
}

describe("access", () => {
  it("answers 401 without a Session, also with a malformed JSON body", async () => {
    const admin = await loginAs(ctx, "admin");
    const product = await createProductViaApi(ctx, admin.cookie, { unit: "kg" });

    const valid = await patchProduct(ctx.app, undefined, product.id, { name: "New" });
    const malformed = await patchMalformedJson(undefined, product.id);

    for (const response of [valid, malformed]) {
      expect(response.status).toBe(401);
      expect(response.body).toEqual({ error: "unauthorized" });
    }
  });

  it("answers 403 to a Worker with a valid, an invalid or a malformed body, or a missing Product", async () => {
    const admin = await loginAs(ctx, "admin");
    const product = await createProductViaApi(ctx, admin.cookie, { name: "Sugar", unit: "kg" });
    const before = (await getProduct(ctx.app, admin.cookie, product.id)).body;
    const { cookie } = await loginAs(ctx, "worker");

    const responses = [
      await patchProduct(ctx.app, cookie, product.id, { name: "New" }),
      await patchProduct(ctx.app, cookie, product.id, { unit: "box", extra: 1 }),
      await patchProduct(ctx.app, cookie, product.id, {}),
      await patchMalformedJson(cookie, product.id),
      await patchProduct(ctx.app, cookie, 999, { name: "New" }),
      await patchProduct(ctx.app, cookie, "abc", { name: "New" }),
    ];

    for (const response of responses) {
      expect(response.status).toBe(403);
      expect(response.body).toEqual({ error: "forbidden" });
    }
    expect((await getProduct(ctx.app, admin.cookie, product.id)).body).toEqual(before);
  });
});

describe("Product not found", () => {
  it.each(["999", "abc", "0", "-1", "1.5"])(
    "answers 404 to an Admin for the id %s, also with an invalid or a malformed body",
    async (id) => {
      const { cookie } = await loginAs(ctx, "admin");
      await createProductViaApi(ctx, cookie, { unit: "kg" });

      const responses = [
        await patchProduct(ctx.app, cookie, id, { name: "New" }),
        await patchProduct(ctx.app, cookie, id, { unit: "box", extra: 1 }),
        await patchProduct(ctx.app, cookie, id, {}),
        await patchMalformedJson(cookie, id),
      ];

      for (const response of responses) {
        expect(response.status).toBe(404);
        expect(response.body).toEqual({ error: "not_found" });
      }
    },
  );
});

describe("body", () => {
  it("answers 400 with field body to an empty object", async () => {
    const { cookie } = await loginAs(ctx, "admin");
    const product = await createProductViaApi(ctx, cookie, { unit: "kg" });

    const response = await patchProduct(ctx.app, cookie, product.id, {});

    expect(response.status).toBe(400);
    expect(response.body).toEqual({
      error: "validation_error",
      details: [{ field: "body", message: "Must contain at least one of: name, sku, unit" }],
    });
  });

  it.each([
    ["a malformed JSON body", undefined],
    ["a JSON array", ["Sugar"]],
    ["a JSON string", "Sugar"],
  ])("answers 400 with field body to %s", async (_label, body) => {
    const { cookie } = await loginAs(ctx, "admin");
    const product = await createProductViaApi(ctx, cookie, { unit: "kg" });

    const response =
      body === undefined
        ? await patchMalformedJson(cookie, product.id)
        : await request(ctx.app)
            .patch(`/products/${product.id}`)
            .set("Cookie", cookie)
            .set("Content-Type", "application/json")
            .send(JSON.stringify(body));

    expect(response.status).toBe(400);
    expect(response.body.error).toBe("validation_error");
    expect(fields(response.body)).toEqual(["body"]);
  });

  it("refuses unknown fields with the message Unknown field, alone or with valid fields", async () => {
    const { cookie } = await loginAs(ctx, "admin");
    const product = await createProductViaApi(ctx, cookie, { name: "Sugar", unit: "kg" });

    const alone = await patchProduct(ctx.app, cookie, product.id, { stockLevel: 5 });
    const withValid = await patchProduct(ctx.app, cookie, product.id, { name: "New", id: 7 });

    expect(alone.status).toBe(400);
    expect(alone.body.details).toEqual([{ field: "stockLevel", message: "Unknown field" }]);
    expect(withValid.status).toBe(400);
    expect(withValid.body.details).toEqual([{ field: "id", message: "Unknown field" }]);
    expect((await getProduct(ctx.app, cookie, product.id)).body.name).toBe("Sugar");
  });

  it("names every field of a wrong type or an unknown Unit", async () => {
    const { cookie } = await loginAs(ctx, "admin");
    const product = await createProductViaApi(ctx, cookie, { unit: "kg" });

    const wrongTypes = await patchProduct(ctx.app, cookie, product.id, {
      name: 1,
      sku: null,
      unit: ["kg"],
    });
    const wrongUnits = await Promise.all(
      ["box", "KG", " kg", ""].map((unit) => patchProduct(ctx.app, cookie, product.id, { unit })),
    );

    expect(wrongTypes.status).toBe(400);
    expect(fields(wrongTypes.body)).toEqual(["name", "sku", "unit"]);
    for (const response of wrongUnits) {
      expect(response.status).toBe(400);
      expect(fields(response.body)).toEqual(["unit"]);
    }
  });

  it.each([
    ["name", ""],
    ["name", "   "],
    ["sku", ""],
    ["sku", " \t\n "],
  ])("refuses an empty or whitespace-only %s (%j)", async (field, value) => {
    const { cookie } = await loginAs(ctx, "admin");
    const product = await createProductViaApi(ctx, cookie, { unit: "kg" });

    const response = await patchProduct(ctx.app, cookie, product.id, { [field]: value });

    expect(response.status).toBe(400);
    expect(fields(response.body)).toEqual([field]);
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
    const product = await createProductViaApi(ctx, cookie, { unit: "kg" });

    const atLimit = await patchProduct(ctx.app, cookie, product.id, {
      [field]: `  ${char.repeat(max)}  `,
    });
    const overLimit = await patchProduct(ctx.app, cookie, product.id, {
      [field]: char.repeat(max + 1),
    });

    expect(atLimit.status).toBe(200);
    expect(atLimit.body[field]).toBe(char.repeat(max));
    expect(overLimit.status).toBe(400);
    expect(fields(overLimit.body)).toEqual([field]);
    expect((await getProduct(ctx.app, cookie, product.id)).body[field]).toBe(char.repeat(max));
  });
});

describe("PATCH /products/:id", () => {
  it("lets an Admin rename a Product", async () => {
    const { cookie } = await loginAs(ctx, "admin");
    const product = await createProductViaApi(ctx, cookie, { name: "Sugar", sku: "SUG-1", unit: "kg" });

    const response = await patchProduct(ctx.app, cookie, product.id, { name: "  Brown sugar " });

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      id: product.id,
      name: "Brown sugar",
      sku: "SUG-1",
      unit: "kg",
      stockLevel: 0,
      createdAt: "2026-03-01T10:00:00.000Z",
    });
    expect((await getProduct(ctx.app, cookie, product.id)).body).toEqual(response.body);
  });

  it("changes the name, the SKU and the Unit at once", async () => {
    const { cookie } = await loginAs(ctx, "admin");
    const product = await createProductViaApi(ctx, cookie, { name: "Sugar", sku: "SUG-1", unit: "kg" });

    const response = await patchProduct(ctx.app, cookie, product.id, {
      name: " Nails ",
      sku: " NAIL-5 ",
      unit: "pack",
    });

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      id: product.id,
      name: "Nails",
      sku: "NAIL-5",
      unit: "pack",
      stockLevel: 0,
      createdAt: "2026-03-01T10:00:00.000Z",
    });
    expect((await getProduct(ctx.app, cookie, product.id)).body).toEqual(response.body);
  });

  it("changes only the given field and leaves other Products alone", async () => {
    const { cookie } = await loginAs(ctx, "admin");
    const product = await createProductViaApi(ctx, cookie, { name: "Sugar", sku: "SUG-1", unit: "kg" });
    const other = await createProductViaApi(ctx, cookie, { name: "Salt", sku: "SALT-1", unit: "g" });
    const otherBefore = (await getProduct(ctx.app, cookie, other.id)).body;

    const response = await patchProduct(ctx.app, cookie, product.id, { unit: "l" });

    expect(response.body).toMatchObject({ name: "Sugar", sku: "SUG-1", unit: "l" });
    expect((await getProduct(ctx.app, cookie, other.id)).body).toEqual(otherBefore);
  });

  it("does not change the history or the Stock Level when renaming and changing the SKU", async () => {
    const admin = await loginAs(ctx, "admin");
    const worker = await loginAs(ctx, "worker");
    const product = await createProductViaApi(ctx, admin.cookie, { sku: "SUG-1", unit: "kg" });
    await postReceipt(ctx, worker.cookie, product.id, { quantity: 5, note: "delivery" }).expect(201);
    ctx.clock.advance(60_000);
    await postWriteOff(ctx, admin.cookie, product.id, { quantity: 1.25 }).expect(201);
    const historyBefore = (await history(ctx.app, admin.cookie, product.id)).body;

    const response = await patchProduct(ctx.app, admin.cookie, product.id, {
      name: "Renamed",
      sku: "SUG-2",
      unit: "kg",
    });

    expect(response.status).toBe(200);
    expect(response.body.stockLevel).toBe(3.75);
    expect(historyBefore.items).toHaveLength(2);
    expect((await history(ctx.app, admin.cookie, product.id)).body).toEqual(historyBefore);
  });
});

describe("SKU", () => {
  it.each([["SUG-2"], ["sug-2"], ["  Sug-2 "]])(
    "answers 409 sku_taken for another Product's SKU %j and changes nothing",
    async (sku) => {
      const { cookie } = await loginAs(ctx, "admin");
      const product = await createProductViaApi(ctx, cookie, { name: "Sugar", sku: "SUG-1", unit: "kg" });
      await createProductViaApi(ctx, cookie, { name: "Salt", sku: "SUG-2", unit: "kg" });
      const before = (await getProduct(ctx.app, cookie, product.id)).body;

      const response = await patchProduct(ctx.app, cookie, product.id, { name: "Renamed", sku });

      expect(response.status).toBe(409);
      expect(response.body).toEqual({ error: "sku_taken" });
      expect((await getProduct(ctx.app, cookie, product.id)).body).toEqual(before);
    },
  );

  it("answers 409 sku_taken for a non-ASCII SKU of another Product in another letter case", async () => {
    const { cookie } = await loginAs(ctx, "admin");
    const product = await createProductViaApi(ctx, cookie, { sku: "SUG-1", unit: "kg" });
    await createProductViaApi(ctx, cookie, { sku: "АБВ-1", unit: "kg" });

    const response = await patchProduct(ctx.app, cookie, product.id, { sku: "абв-1" });

    expect(response.status).toBe(409);
    expect(response.body).toEqual({ error: "sku_taken" });
  });

  it("changes the SKU", async () => {
    const { cookie } = await loginAs(ctx, "admin");
    const product = await createProductViaApi(ctx, cookie, { sku: "SUG-1", unit: "kg" });

    const response = await patchProduct(ctx.app, cookie, product.id, { sku: " SUG-9 " });

    expect(response.status).toBe(200);
    expect(response.body.sku).toBe("SUG-9");
    expect((await getProduct(ctx.app, cookie, product.id)).body.sku).toBe("SUG-9");
    // The old SKU is free again.
    await createProductViaApi(ctx, cookie, { sku: "sug-1", unit: "kg" });
  });

  it("accepts the Product's own SKU in another letter case and keeps it taken", async () => {
    const { cookie } = await loginAs(ctx, "admin");
    const product = await createProductViaApi(ctx, cookie, { sku: "Sug-1", unit: "kg" });

    const response = await patchProduct(ctx.app, cookie, product.id, { sku: "SUG-1" });

    expect(response.status).toBe(200);
    expect(response.body.sku).toBe("SUG-1");
    expect((await getProduct(ctx.app, cookie, product.id)).body.sku).toBe("SUG-1");
    const create = await request(ctx.app)
      .post("/products")
      .set("Cookie", cookie)
      .send({ name: "Other", sku: "Sug-1", unit: "kg" });
    expect(create.status).toBe(409);
    expect(create.body).toEqual({ error: "sku_taken" });
  });
});

describe("Unit", () => {
  it("changes the Unit of a Product without Stock Movements", async () => {
    const { cookie } = await loginAs(ctx, "admin");
    const product = await createProductViaApi(ctx, cookie, { unit: "kg" });

    const response = await patchProduct(ctx.app, cookie, product.id, { unit: "pcs" });

    expect(response.status).toBe(200);
    expect(response.body.unit).toBe("pcs");
    expect((await getProduct(ctx.app, cookie, product.id)).body.unit).toBe("pcs");
  });

  it("answers 409 unit_locked after a Receipt and keeps the old Unit", async () => {
    const { cookie } = await loginAs(ctx, "admin");
    const product = await createProductViaApi(ctx, cookie, { unit: "kg" });
    await postReceipt(ctx, cookie, product.id, { quantity: 2.5 }).expect(201);

    const response = await patchProduct(ctx.app, cookie, product.id, { unit: "pcs" });

    expect(response.status).toBe(409);
    expect(response.body).toEqual({ error: "unit_locked" });
    const after = (await getProduct(ctx.app, cookie, product.id)).body;
    expect(after.unit).toBe("kg");
    expect(after.stockLevel).toBe(2.5);
  });

  it.each([[{ unit: "kg" }], [{ unit: "kg", name: "Brown sugar" }]])(
    "accepts the current Unit after a Receipt: %j",
    async (body) => {
      const { cookie } = await loginAs(ctx, "admin");
      const product = await createProductViaApi(ctx, cookie, { name: "Sugar", unit: "kg" });
      await postReceipt(ctx, cookie, product.id, { quantity: 1 }).expect(201);

      const response = await patchProduct(ctx.app, cookie, product.id, body);

      expect(response.status).toBe(200);
      expect(response.body).toMatchObject({ ...body, stockLevel: 1 });
      expect((await getProduct(ctx.app, cookie, product.id)).body).toEqual(response.body);
    },
  );

  it("changes nothing when a new name comes with a locked Unit change", async () => {
    const { cookie } = await loginAs(ctx, "admin");
    const product = await createProductViaApi(ctx, cookie, { name: "Sugar", sku: "SUG-1", unit: "kg" });
    await postReceipt(ctx, cookie, product.id, { quantity: 1 }).expect(201);
    const before = (await getProduct(ctx.app, cookie, product.id)).body;

    const response = await patchProduct(ctx.app, cookie, product.id, {
      name: "Renamed",
      sku: "NEW-1",
      unit: "pcs",
    });

    expect(response.status).toBe(409);
    expect(response.body).toEqual({ error: "unit_locked" });
    expect((await getProduct(ctx.app, cookie, product.id)).body).toEqual(before);
    // The SKU of the refused edit was not taken.
    await createProductViaApi(ctx, cookie, { sku: "new-1", unit: "kg" });
  });

  it("answers sku_taken first when the SKU is taken and the Unit is locked", async () => {
    const { cookie } = await loginAs(ctx, "admin");
    const product = await createProductViaApi(ctx, cookie, { name: "Sugar", sku: "SUG-1", unit: "kg" });
    await createProductViaApi(ctx, cookie, { sku: "SALT-1", unit: "kg" });
    await postReceipt(ctx, cookie, product.id, { quantity: 1 }).expect(201);
    const before = (await getProduct(ctx.app, cookie, product.id)).body;

    const response = await patchProduct(ctx.app, cookie, product.id, {
      name: "Renamed",
      sku: "salt-1",
      unit: "pcs",
    });

    expect(response.status).toBe(409);
    expect(response.body).toEqual({ error: "sku_taken" });
    expect((await getProduct(ctx.app, cookie, product.id)).body).toEqual(before);
  });
});

describe("Unit change and Stock Movements on two connections", () => {
  it("each app sees the other's latest committed state", async () => {
    const file = await withTwoApps(async ({ a, b }) => {
      const admin = await loginAs(a, "admin");
      const worker = await loginAs(b, "worker");
      const first = await createProductViaApi(a, admin.cookie, { unit: "kg" });
      const second = await createProductViaApi(a, admin.cookie, { unit: "kg" });

      // A Receipt through app b locks the Unit for app a.
      await postReceipt(b, worker.cookie, first.id, { quantity: 0.5 }).expect(201);
      const locked = await patchProduct(a.app, admin.cookie, first.id, { unit: "pcs" });
      expect(locked.status).toBe(409);
      expect(locked.body).toEqual({ error: "unit_locked" });

      // A Unit change through app a applies to the next Receipt through app b.
      const changed = await patchProduct(a.app, admin.cookie, second.id, { unit: "pcs" });
      expect(changed.status).toBe(200);
      const fractional = await postReceipt(b, worker.cookie, second.id, { quantity: 0.5 });
      expect(fractional.status).toBe(400);
      await postReceipt(b, worker.cookie, second.id, { quantity: 3 }).expect(201);

      expect((await getProduct(b.app, worker.cookie, first.id)).body.unit).toBe("kg");
      expect((await getProduct(b.app, worker.cookie, second.id)).body).toMatchObject({
        unit: "pcs",
        stockLevel: 3,
      });
    });

    expect(existsSync(file)).toBe(false);
  });
});
