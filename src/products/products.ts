import { and, asc, eq, ne, sql } from "drizzle-orm";
import { z } from "zod";
import type { Database } from "../db/client.js";
import { products, stockMovements, UNITS } from "../db/schema.js";
import { fromThousandths } from "../stock/quantity.js";
import { currentStockLevelThousandthsSql } from "../stock/stock.js";
import {
  codePointLength,
  requiredString,
  validationDetails,
  type ValidationDetail,
} from "../validation.js";

export type Unit = (typeof UNITS)[number];

export interface Product {
  id: number;
  name: string;
  sku: string;
  unit: Unit;
  createdAt: Date;
  /** The current Stock Level in the Product's Unit. */
  stockLevel: number;
}

/** The Product representation in API responses: `createdAt` as ISO 8601 UTC. */
export interface ProductRepresentation {
  id: number;
  name: string;
  sku: string;
  unit: Unit;
  stockLevel: number;
  createdAt: string;
}

export type UpdateProductResult =
  | { ok: true; product: Product }
  | { ok: false; error: "not_found" }
  | { ok: false; error: "validation_error"; details: ValidationDetail[] }
  | { ok: false; error: "sku_taken" }
  | { ok: false; error: "unit_locked" };

export type CreateProductResult =
  | { ok: true; product: Product }
  | { ok: false; error: "validation_error"; details: ValidationDetail[] }
  | { ok: false; error: "sku_taken" };

/** The unique key of a SKU: trimmed and lower-cased in JavaScript, so it covers every script. */
function skuKey(sku: string): string {
  return sku.trim().toLowerCase();
}

/** A trimmed string of 1 to `max` code points. */
function trimmedText(max: number) {
  return z
    .string({ error: requiredString })
    .trim()
    .min(1, { error: "Must not be empty" })
    .refine((s) => codePointLength(s) <= max, { error: `Must be at most ${max} characters` });
}

const unitSchema = z.enum(UNITS, { error: `Must be one of: ${UNITS.join(", ")}` });

const createProductSchema = z.strictObject({
  name: trimmedText(200),
  sku: trimmedText(64),
  unit: unitSchema,
});

/**
 * Any of the creation fields, with the same rules, at least one. The "at least one" check runs
 * only on an otherwise valid body, so `{"price":1}` answers only "Unknown field".
 */
const updateProductSchema = createProductSchema
  .partial()
  .refine((body) => Object.keys(body).length > 0, {
    error: "Must contain at least one of: name, sku, unit",
    when: (payload) => payload.issues.length === 0,
  });

const productColumns = {
  id: products.id,
  name: products.name,
  sku: products.sku,
  unit: products.unit,
  createdAt: products.createdAt,
};

/** The Product columns and its current Stock Level in thousandths (ADR 0005). */
const productWithStockColumns = {
  ...productColumns,
  stockLevelThousandths: currentStockLevelThousandthsSql(),
};

type ProductRow = Omit<Product, "stockLevel">;

/** A new Product has no Stock Movements, so its Stock Level is 0. */
function withZeroStockLevel(row: ProductRow): Product {
  return { ...row, stockLevel: 0 };
}

function withStockLevel({
  stockLevelThousandths,
  ...row
}: ProductRow & { stockLevelThousandths: number }): Product {
  return { ...row, stockLevel: fromThousandths(stockLevelThousandths) };
}

/** Validates and normalizes the input and inserts the Product. */
export function createProduct(
  db: Database,
  input: unknown,
  { clock = () => new Date() }: { clock?: () => Date } = {},
): CreateProductResult {
  const parsed = createProductSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: "validation_error", details: validationDetails(parsed.error) };
  }
  const { name, sku, unit } = parsed.data;

  try {
    const row = db
      .insert(products)
      .values({ name, sku, skuKey: skuKey(sku), unit, createdAt: clock() })
      .returning(productColumns)
      .get();
    return { ok: true, product: withZeroStockLevel(row) };
  } catch (error) {
    // The unique index on `sku_key` is the only unique constraint an insert can break.
    if (isUniqueViolation(error)) return { ok: false, error: "sku_taken" };
    throw error;
  }
}

/**
 * Validates the input and updates the Product `id` with the given fields, all or none.
 *
 * One transaction started with `BEGIN IMMEDIATE`, which takes the write lock before the first
 * read (ADR 0005): read the Product, check the SKU, check for Stock Movements when the Unit
 * really changes, update. So no other connection can record a Stock Movement between the check
 * and the update. The transaction function is synchronous. A refused edit writes nothing.
 */
export function updateProduct(db: Database, id: number, input: unknown): UpdateProductResult {
  const parsed = updateProductSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: "validation_error", details: validationDetails(parsed.error) };
  }
  const { name, sku, unit } = parsed.data;

  try {
    return db.transaction(
      (tx): UpdateProductResult => {
        const current = tx
          .select({ unit: products.unit })
          .from(products)
          .where(eq(products.id, id))
          .get();
        if (!current) return { ok: false, error: "not_found" };

        // `sku_taken` answers before `unit_locked`. Under the write lock this check is exact; the
        // Product's own SKU key is not a conflict.
        if (sku !== undefined) {
          const other = tx
            .select({ id: products.id })
            .from(products)
            .where(and(eq(products.skuKey, skuKey(sku)), ne(products.id, id)))
            .get();
          if (other) return { ok: false, error: "sku_taken" };
        }

        // A Unit equal to the current Unit is not a change, so it is never `unit_locked`.
        if (unit !== undefined && unit !== current.unit) {
          const movement = tx
            .select({ id: stockMovements.id })
            .from(stockMovements)
            .where(eq(stockMovements.productId, id))
            .limit(1)
            .get();
          if (movement) return { ok: false, error: "unit_locked" };
        }

        tx.update(products)
          .set({ name, sku, skuKey: sku === undefined ? undefined : skuKey(sku), unit })
          .where(eq(products.id, id))
          .run();

        const row = tx
          .select(productWithStockColumns)
          .from(products)
          .where(eq(products.id, id))
          .get();
        // Unreachable: the row was read above in the same transaction, and Products are never
        // deleted. Throwing rolls the transaction back.
        if (!row) throw new Error(`Product ${id} disappeared during its update`);
        return { ok: true, product: withStockLevel(row) };
      },
      { behavior: "immediate" },
    );
  } catch (error) {
    // Second line of defense: the unique index on `sku_key`. The transaction is rolled back.
    if (isUniqueViolation(error)) return { ok: false, error: "sku_taken" };
    throw error;
  }
}

export function findProduct(db: Database, id: number): Product | undefined {
  const row = db
    .select(productWithStockColumns)
    .from(products)
    .where(eq(products.id, id))
    .get();
  return row && withStockLevel(row);
}

/** All Products, sorted by name (case-insensitive for ASCII letters), then SKU key, then id. */
export function listProducts(db: Database): Product[] {
  return db
    .select(productWithStockColumns)
    .from(products)
    .orderBy(sql`${products.name} collate nocase`, asc(products.skuKey), asc(products.id))
    .all()
    .map(withStockLevel);
}

export function toRepresentation(product: Product): ProductRepresentation {
  return {
    id: product.id,
    name: product.name,
    sku: product.sku,
    unit: product.unit,
    stockLevel: product.stockLevel,
    createdAt: product.createdAt.toISOString(),
  };
}

function isUniqueViolation(error: unknown): boolean {
  for (let e: unknown = error; e instanceof Error; e = e.cause) {
    if ((e as { code?: unknown }).code === "SQLITE_CONSTRAINT_UNIQUE") return true;
  }
  return false;
}
