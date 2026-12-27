import { asc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import type { Database } from "../db/client.js";
import { products, UNITS } from "../db/schema.js";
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

const productColumns = {
  id: products.id,
  name: products.name,
  sku: products.sku,
  unit: products.unit,
  createdAt: products.createdAt,
};

type ProductRow = Omit<Product, "stockLevel">;

/**
 * There are no Stock Movements yet, so every Stock Level is 0.
 * Later it is the Stock Level after the latest Stock Movement (ADR 0005).
 */
function withStockLevel(row: ProductRow): Product {
  return { ...row, stockLevel: 0 };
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
    return { ok: true, product: withStockLevel(row) };
  } catch (error) {
    // The unique index on `sku_key` is the only unique constraint an insert can break.
    if (isUniqueViolation(error)) return { ok: false, error: "sku_taken" };
    throw error;
  }
}

export function findProduct(db: Database, id: number): Product | undefined {
  const row = db.select(productColumns).from(products).where(eq(products.id, id)).get();
  return row && withStockLevel(row);
}

/** All Products, sorted by name (case-insensitive for ASCII letters), then SKU key, then id. */
export function listProducts(db: Database): Product[] {
  return db
    .select(productColumns)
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
