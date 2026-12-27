import request from "supertest";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  createProductViaApi,
  createTestContext,
  loginAs,
  postReceipt,
  withOneConnection,
  type OneConnectionClient,
  type TestContext,
} from "./helpers.js";

let ctx: TestContext;

/** Sends `GET /products/:id/movements` with the raw query string `query` (without `?`). */
function getMovements(cookie: string | undefined, productId: number | string, query = "") {
  const path = `/products/${productId}/movements${query ? `?${query}` : ""}`;
  const req = request(ctx.app).get(path);
  if (cookie !== undefined) req.set("Cookie", cookie);
  return req;
}

/** An Admin's cookie and a new Product with `unit`. */
async function adminWithProduct(unit: string) {
  const admin = await loginAs(ctx, "admin");
  const product = await createProductViaApi(ctx, admin.cookie, { unit });
  return { ...admin, product };
}

interface Item {
  id: number;
}

interface Page {
  items: Item[];
  nextCursor: number | null;
}

function ids(items: Item[]): number[] {
  return items.map((item) => item.id);
}

/** Records `count` Receipts of 1 over `client` and returns their ids, oldest first. */
async function recordReceipts(
  client: OneConnectionClient,
  cookie: string,
  productId: number,
  count: number,
): Promise<number[]> {
  const recorded: number[] = [];
  for (let i = 0; i < count; i += 1) {
    const response = await client.postReceipt(cookie, productId, { quantity: 1 });
    expect(response.status).toBe(201);
    recorded.push(response.body.id);
  }
  return recorded;
}

/** Follows `nextCursor` from the first page to the last and returns every page. */
async function allPages(
  client: OneConnectionClient,
  cookie: string,
  productId: number,
  limit: number,
): Promise<Page[]> {
  const pages: Page[] = [];
  let before: number | null | undefined;
  do {
    const query = `limit=${limit}${before ? `&before=${before}` : ""}`;
    const response = await client.get(cookie, `/products/${productId}/movements?${query}`);
    expect(response.status).toBe(200);
    pages.push(response.body);
    before = response.body.nextCursor;
  } while (before !== null);
  return pages;
}

beforeEach(() => {
  ctx = createTestContext();
});

afterEach(() => {
  ctx.db.$client.close();
});

describe("access", () => {
  it("answers 401 without a Session", async () => {
    const { product } = await adminWithProduct("pcs");

    const response = await getMovements(undefined, product.id);

    expect(response.status).toBe(401);
    expect(response.body).toEqual({ error: "unauthorized" });
  });

  it.each(["admin", "worker"] as const)(
    "lets a %s read an empty history",
    async (role) => {
      const { product } = await adminWithProduct("pcs");
      const { cookie } = await loginAs(ctx, role);

      const response = await getMovements(cookie, product.id);

      expect(response.status).toBe(200);
      expect(response.body).toEqual({ items: [], nextCursor: null });
    },
  );
});

describe("items", () => {
  it("are newest first, with every field as recorded", async () => {
    const admin = await adminWithProduct("kg");
    const worker = await loginAs(ctx, "worker");
    const first = await postReceipt(ctx, admin.cookie, admin.product.id, { quantity: 2.5 });
    ctx.clock.advance(60_000);
    const second = await postReceipt(ctx, worker.cookie, admin.product.id, {
      quantity: 0.125,
      note: "  from supplier  ",
    });

    const response = await getMovements(worker.cookie, admin.product.id);

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      items: [
        {
          id: second.body.id,
          productId: admin.product.id,
          type: "receipt",
          quantity: 0.125,
          stockLevelAfter: 2.625,
          note: "from supplier",
          recordedAt: "2026-03-01T10:01:00.000Z",
          recordedBy: { id: worker.employee.id, name: worker.employee.name },
        },
        {
          id: first.body.id,
          productId: admin.product.id,
          type: "receipt",
          quantity: 2.5,
          stockLevelAfter: 2.5,
          note: null,
          recordedAt: "2026-03-01T10:00:00.000Z",
          recordedBy: { id: admin.employee.id, name: admin.employee.name },
        },
      ],
      nextCursor: null,
    });
    expect(second.body.id).toBeGreaterThan(first.body.id);
  });

  it("show the same Stock Movements as the Receipt responses", async () => {
    const { cookie, product } = await adminWithProduct("pcs");
    const recorded = [];
    for (const quantity of [3, 1, 7]) {
      ctx.clock.advance(1_000);
      recorded.push((await postReceipt(ctx, cookie, product.id, { quantity })).body);
    }

    const response = await getMovements(cookie, product.id);

    expect(response.body.items).toEqual(recorded.reverse());
  });

  it("each have the next older item's stockLevelAfter plus their quantity", async () => {
    const { cookie, product } = await adminWithProduct("kg");
    for (const quantity of [0.1, 0.2, 1.005, 999_999.999, 0.001]) {
      await postReceipt(ctx, cookie, product.id, { quantity });
    }

    const { items } = (await getMovements(cookie, product.id)).body;

    expect(items.map((item: { stockLevelAfter: number }) => item.stockLevelAfter)).toEqual([
      1_000_001.305, 1_000_001.304, 1.305, 0.3, 0.1,
    ]);
    const thousandths = (value: number) => Math.round(value * 1000);
    for (let i = 0; i < items.length - 1; i += 1) {
      expect(thousandths(items[i].stockLevelAfter)).toBe(
        thousandths(items[i + 1].stockLevelAfter) + thousandths(items[i].quantity),
      );
    }
    expect(items.at(-1).stockLevelAfter).toBe(items.at(-1).quantity);
  });

  it("never include Stock Movements of another Product", async () => {
    const { cookie, product } = await adminWithProduct("pcs");
    const other = await createProductViaApi(ctx, cookie, { unit: "pcs" });
    const ownIds: number[] = [];
    for (let i = 1; i <= 4; i += 1) {
      ownIds.push((await postReceipt(ctx, cookie, product.id, { quantity: i })).body.id);
      await postReceipt(ctx, cookie, other.id, { quantity: 100 + i });
    }

    const all = (await getMovements(cookie, product.id)).body;
    const firstPage = (await getMovements(cookie, product.id, "limit=2")).body;
    const secondPage = (
      await getMovements(cookie, product.id, `limit=2&before=${firstPage.nextCursor}`)
    ).body;
    const otherHistory = (await getMovements(cookie, other.id)).body;

    expect(ids(all.items)).toEqual([...ownIds].reverse());
    expect(all.items.every((item: { productId: number }) => item.productId === product.id)).toBe(
      true,
    );
    expect([...firstPage.items, ...secondPage.items]).toEqual(all.items);
    expect(secondPage.nextCursor).toBeNull();
    expect(otherHistory.items).toHaveLength(4);
    expect(
      otherHistory.items.every((item: { productId: number }) => item.productId === other.id),
    ).toBe(true);
  });
});

describe("query parameters", () => {
  it.each([
    ["limit=0", "limit"],
    ["limit=201", "limit"],
    ["limit=abc", "limit"],
    ["limit=1.5", "limit"],
    ["limit=050", "limit"],
    ["limit=-1", "limit"],
    ["limit=", "limit"],
    ["limit=1&limit=2", "limit"],
    ["before=0", "before"],
    ["before=abc", "before"],
    ["before=-1", "before"],
    ["before=1.5", "before"],
    ["before=01", "before"],
    ["before=1&before=2", "before"],
    ["x=1", "x"],
    ["limit=10&sort=asc", "sort"],
  ])("?%s answers 400 validation_error with field %s", async (query, field) => {
    const { cookie, product } = await adminWithProduct("pcs");
    await postReceipt(ctx, cookie, product.id, { quantity: 1 });

    const response = await getMovements(cookie, product.id, query);

    expect(response.status).toBe(400);
    expect(response.body).toEqual({
      error: "validation_error",
      details: [{ field, message: expect.any(String) }],
    });
  });

  it("names every invalid parameter", async () => {
    const { cookie, product } = await adminWithProduct("pcs");

    const response = await getMovements(cookie, product.id, "limit=0&before=abc&x=1");

    expect(response.status).toBe(400);
    expect(response.body.details.map((detail: { field: string }) => detail.field)).toEqual([
      "limit",
      "before",
      "x",
    ]);
  });

  it.each(["limit=1", "limit=200", "before=1", "limit=50&before=9007199254740991"])(
    "?%s passes",
    async (query) => {
      const { cookie, product } = await adminWithProduct("pcs");

      const response = await getMovements(cookie, product.id, query);

      expect(response.status).toBe(200);
    },
  );
});

describe("paging", () => {
  it("returns at most 50 items by default and up to 200 with limit=200", async () => {
    const { cookie, product } = await adminWithProduct("pcs");

    await withOneConnection(ctx, async (client) => {
      const recorded = (await recordReceipts(client, cookie, product.id, 201)).reverse();
      const path = `/products/${product.id}/movements`;

      const byDefault: Page = (await client.get(cookie, path)).body;
      const max: Page = (await client.get(cookie, `${path}?limit=200`)).body;
      const rest: Page = (await client.get(cookie, `${path}?limit=200&before=${max.nextCursor}`))
        .body;

      expect(ids(byDefault.items)).toEqual(recorded.slice(0, 50));
      expect(byDefault.nextCursor).toBe(recorded[49]);
      expect(ids(max.items)).toEqual(recorded.slice(0, 200));
      expect(max.nextCursor).toBe(recorded[199]);
      expect(ids(rest.items)).toEqual([recorded[200]]);
      expect(rest.nextCursor).toBeNull();
    });
  }, 30_000);

  it.each([1, 3, 7, 10])(
    "with limit=%i, following nextCursor returns every Stock Movement exactly once",
    async (limit) => {
      const { cookie, product } = await adminWithProduct("pcs");

      await withOneConnection(ctx, async (client) => {
        const recorded = (await recordReceipts(client, cookie, product.id, 7)).reverse();

        const pages = await allPages(client, cookie, product.id, limit);

        expect(pages.flatMap((page) => ids(page.items))).toEqual(recorded);
        expect(pages).toHaveLength(Math.max(1, Math.ceil(7 / limit)));
        for (const page of pages.slice(0, -1)) {
          expect(page.items).toHaveLength(limit);
          expect(page.nextCursor).toBe(page.items.at(-1)?.id);
        }
        expect(pages.at(-1)?.nextCursor).toBeNull();
      });
    },
  );

  it("returns exactly limit Stock Movements in one page with nextCursor null", async () => {
    const { cookie, product } = await adminWithProduct("pcs");
    const recorded: number[] = [];
    for (let i = 0; i < 3; i += 1) {
      recorded.push((await postReceipt(ctx, cookie, product.id, { quantity: 1 })).body.id);
    }

    const response = await getMovements(cookie, product.id, "limit=3");

    expect(ids(response.body.items)).toEqual(recorded.reverse());
    expect(response.body.nextCursor).toBeNull();
  });

  it("is not changed by Stock Movements recorded while paging", async () => {
    const { cookie, product } = await adminWithProduct("pcs");

    await withOneConnection(ctx, async (client) => {
      const recorded = (await recordReceipts(client, cookie, product.id, 5)).reverse();
      const path = `/products/${product.id}/movements?limit=2`;

      const first: Page = (await client.get(cookie, path)).body;
      const added = await recordReceipts(client, cookie, product.id, 3);
      const second: Page = (await client.get(cookie, `${path}&before=${first.nextCursor}`)).body;
      await recordReceipts(client, cookie, product.id, 1);
      const third: Page = (await client.get(cookie, `${path}&before=${second.nextCursor}`)).body;

      expect(ids(first.items)).toEqual(recorded.slice(0, 2));
      expect(ids(second.items)).toEqual(recorded.slice(2, 4));
      expect(ids(third.items)).toEqual(recorded.slice(4));
      expect(third.nextCursor).toBeNull();
      const seen = [...first.items, ...second.items, ...third.items].map((item) => item.id);
      expect(seen.some((id) => added.includes(id))).toBe(false);
    });
  });

  it("treats a before that matches no Stock Movement as an upper bound", async () => {
    const { cookie, product } = await adminWithProduct("pcs");
    const other = await createProductViaApi(ctx, cookie, { unit: "pcs" });
    const a = (await postReceipt(ctx, cookie, product.id, { quantity: 1 })).body.id;
    const gap = (await postReceipt(ctx, cookie, other.id, { quantity: 1 })).body.id;
    const b = (await postReceipt(ctx, cookie, product.id, { quantity: 1 })).body.id;

    const huge = await getMovements(cookie, product.id, "before=9007199254740991");
    const beyondSafe = await getMovements(cookie, product.id, `before=${"9".repeat(30)}`);
    const atGap = await getMovements(cookie, product.id, `before=${gap}`);
    const atOldest = await getMovements(cookie, product.id, `before=${a}`);

    expect(ids(huge.body.items)).toEqual([b, a]);
    expect(huge.body.nextCursor).toBeNull();
    expect(ids(beyondSafe.body.items)).toEqual([b, a]);
    expect(ids(atGap.body.items)).toEqual([a]);
    expect(atGap.body.nextCursor).toBeNull();
    expect(atOldest.body).toEqual({ items: [], nextCursor: null });
  });
});

describe("Product not found", () => {
  it.each(["999", "abc", "0", "-1", "1.5"])(
    "answers 404 not_found for Product id %s, also with invalid query parameters",
    async (id) => {
      const { cookie } = await adminWithProduct("pcs");

      const plain = await getMovements(cookie, id);
      const invalidQuery = await getMovements(cookie, id, "limit=0&limit=abc&before=0&x=1");

      expect(plain.status).toBe(404);
      expect(plain.body).toEqual({ error: "not_found" });
      expect(invalidQuery.status).toBe(404);
      expect(invalidQuery.body).toEqual({ error: "not_found" });
    },
  );

  it("answers 401 before 404 without a Session", async () => {
    const response = await getMovements(undefined, 999, "x=1");

    expect(response.status).toBe(401);
  });
});

describe("refused Receipts", () => {
  it.each([
    ["kg", { quantity: 0.0001 }],
    ["pcs", { quantity: 1.5 }],
    ["pcs", { quantity: 1, recordedAt: "2020-01-01T00:00:00.000Z" }],
  ])("a %s Receipt %j refused with 400 adds no item", async (unit, body) => {
    const { cookie, product } = await adminWithProduct(unit);
    await postReceipt(ctx, cookie, product.id, { quantity: 1 });
    const before = (await getMovements(cookie, product.id)).body;

    const refused = await postReceipt(ctx, cookie, product.id, body);
    const after = (await getMovements(cookie, product.id)).body;

    expect(refused.status).toBe(400);
    expect(refused.body.error).toBe("validation_error");
    expect(after).toEqual(before);
    expect(after.items).toHaveLength(1);
  });

  it("a Receipt refused with 409 stock_limit_exceeded adds no item", async () => {
    const { cookie, product } = await adminWithProduct("pcs");

    await withOneConnection(ctx, async (client) => {
      for (let i = 0; i < 1000; i += 1) {
        const response = await client.postReceipt(cookie, product.id, { quantity: 1_000_000 });
        expect(response.status).toBe(201);
      }
      const path = `/products/${product.id}/movements?limit=200`;
      const newestBefore: Page = (await client.get(cookie, path)).body;

      const refused = await client.postReceipt(cookie, product.id, { quantity: 1 });
      const newestAfter: Page = (await client.get(cookie, path)).body;
      const pages = await allPages(client, cookie, product.id, 200);

      expect(refused.status).toBe(409);
      expect(refused.body).toEqual({ error: "stock_limit_exceeded", stockLevel: 1_000_000_000 });
      expect(newestAfter).toEqual(newestBefore);
      expect(pages.flatMap((page) => page.items)).toHaveLength(1000);
    });
  }, 30_000);
});

describe("immutability", () => {
  it("has no route to change or delete a Stock Movement or to delete a Product", async () => {
    const { cookie, product } = await adminWithProduct("pcs");
    const movement = (await postReceipt(ctx, cookie, product.id, { quantity: 5 })).body;
    const historyBefore = (await getMovements(cookie, product.id)).body;
    const productBefore = (await request(ctx.app).get(`/products/${product.id}`).set("Cookie", cookie))
      .body;
    const movementPath = `/products/${product.id}/movements/${movement.id}`;
    const change = { quantity: 1, stockLevelAfter: 1, note: "changed" };

    const responses = [
      await request(ctx.app).patch(movementPath).set("Cookie", cookie).send(change),
      await request(ctx.app).put(movementPath).set("Cookie", cookie).send(change),
      await request(ctx.app).delete(movementPath).set("Cookie", cookie),
      await request(ctx.app).delete(`/products/${product.id}`).set("Cookie", cookie),
    ];

    expect(responses.map((response) => response.status)).toEqual([404, 404, 404, 404]);
    expect((await getMovements(cookie, product.id)).body).toEqual(historyBefore);
    const productAfter = await request(ctx.app).get(`/products/${product.id}`).set("Cookie", cookie);
    expect(productAfter.status).toBe(200);
    expect(productAfter.body).toEqual(productBefore);
    expect(productAfter.body.stockLevel).toBe(5);
  });
});
