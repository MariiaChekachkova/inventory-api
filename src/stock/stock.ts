import { desc, eq, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import type { Database } from "../db/client.js";
import { products, stockMovements, type STOCK_MOVEMENT_TYPES } from "../db/schema.js";
import type { Employee } from "../employees/employees.js";
import type { Unit } from "../products/products.js";
import {
  codePointLength,
  validationDetails,
  type ValidationDetail,
} from "../validation.js";
import { fromThousandths, MAX_STOCK_LEVEL_THOUSANDTHS, toThousandths } from "./quantity.js";

export type StockMovementType = (typeof STOCK_MOVEMENT_TYPES)[number];

/** A stored Stock Movement with the recorder's current name. Quantities in thousandths. */
export interface StockMovement {
  id: number;
  productId: number;
  type: StockMovementType;
  quantity: number;
  stockLevelAfter: number;
  note: string | null;
  recordedAt: Date;
  recordedBy: { id: number; name: string };
}

/** The Stock Movement representation in API responses. */
export interface StockMovementRepresentation {
  id: number;
  productId: number;
  type: StockMovementType;
  quantity: number;
  stockLevelAfter: number;
  note: string | null;
  recordedAt: string;
  recordedBy: { id: number; name: string };
}

export type RecordReceiptResult =
  | { ok: true; stockMovement: StockMovement }
  /** The Product does not exist (checked again inside the transaction). */
  | { ok: false; error: "not_found" }
  | { ok: false; error: "validation_error"; details: ValidationDetail[] }
  /** `stockLevel` is the current Stock Level in the Product's Unit. */
  | { ok: false; error: "stock_limit_exceeded"; stockLevel: number };

function quantitySchema(unit: Unit) {
  return z
    .number({ error: (issue) => (issue.input === undefined ? "Required" : "Must be a number") })
    .transform((value, ctx) => {
      const result = toThousandths(value, unit);
      if (!result.ok) {
        ctx.addIssue(result.message);
        return z.NEVER;
      }
      return result.thousandths;
    });
}

/** Optional note: trimmed; empty, `null` and missing all become `null`. */
const noteSchema = z
  .string({ error: "Must be a string or null" })
  .trim()
  .refine((s) => codePointLength(s) <= 500, { error: "Must be at most 500 characters" })
  .nullable()
  .optional()
  .transform((note) => (note ? note : null));

function stockMovementBodySchema(unit: Unit) {
  return z.strictObject(
    { quantity: quantitySchema(unit), note: noteSchema },
    { error: (issue) => (issue.code === "invalid_type" ? "Body must be a JSON object" : undefined) },
  );
}

/**
 * The current Stock Level of the row of `products` in the outer query, in thousandths: the
 * Stock Level after its latest Stock Movement (highest id), or 0 (ADR 0005). Uses the
 * `(product_id, id)` index.
 *
 * The column names are written out with their tables on purpose: in a query on one table,
 * Drizzle renders columns without the table name, and an unqualified `"id"` inside the
 * subquery would mean `stock_movements.id`.
 */
export function currentStockLevelThousandthsSql(): SQL<number> {
  return sql<number>`coalesce((
    select "stock_movements"."stock_level_after" from "stock_movements"
    where "stock_movements"."product_id" = "products"."id"
    order by "stock_movements"."id" desc limit 1
  ), 0)`;
}

/**
 * Records a Receipt of the body's quantity for the Product `productId`, by `employee`, at
 * `clock()`.
 *
 * One transaction started with `BEGIN IMMEDIATE`, which takes the write lock before the first
 * read (ADR 0005): read the Product and its current Unit, validate the body against that Unit,
 * read the current Stock Level, check the limit, insert. So a Unit change cannot slip in between
 * the quantity check and the insert. The transaction function is synchronous (zod `safeParse`
 * included): better-sqlite3 refuses one that returns a promise. A refused Receipt writes nothing.
 */
export function recordReceipt(
  db: Database,
  {
    productId,
    employee,
    input,
    clock,
  }: {
    productId: number;
    employee: Pick<Employee, "id" | "name">;
    input: unknown;
    clock: () => Date;
  },
): RecordReceiptResult {
  return db.transaction(
    (tx): RecordReceiptResult => {
      const product = tx
        .select({ unit: products.unit })
        .from(products)
        .where(eq(products.id, productId))
        .get();
      if (!product) return { ok: false, error: "not_found" };

      const parsed = stockMovementBodySchema(product.unit).safeParse(input);
      if (!parsed.success) {
        return { ok: false, error: "validation_error", details: validationDetails(parsed.error) };
      }
      const { quantity, note } = parsed.data;

      const latest = tx
        .select({ stockLevelAfter: stockMovements.stockLevelAfter })
        .from(stockMovements)
        .where(eq(stockMovements.productId, productId))
        .orderBy(desc(stockMovements.id))
        .limit(1)
        .get();
      const stockLevel = latest?.stockLevelAfter ?? 0;
      const stockLevelAfter = stockLevel + quantity;
      if (stockLevelAfter > MAX_STOCK_LEVEL_THOUSANDTHS) {
        return { ok: false, error: "stock_limit_exceeded", stockLevel: fromThousandths(stockLevel) };
      }

      const row = tx
        .insert(stockMovements)
        .values({
          productId,
          type: "receipt",
          quantity,
          stockLevelAfter,
          note,
          recordedBy: employee.id,
          recordedAt: clock(),
        })
        .returning()
        .get();
      return {
        ok: true,
        // `recordedBy.id` comes from the stored row, so the answer shows what was written.
        stockMovement: { ...row, recordedBy: { id: row.recordedBy, name: employee.name } },
      };
    },
    { behavior: "immediate" },
  );
}

export function toStockMovementRepresentation(
  stockMovement: StockMovement,
): StockMovementRepresentation {
  return {
    id: stockMovement.id,
    productId: stockMovement.productId,
    type: stockMovement.type,
    quantity: fromThousandths(stockMovement.quantity),
    stockLevelAfter: fromThousandths(stockMovement.stockLevelAfter),
    note: stockMovement.note,
    recordedAt: stockMovement.recordedAt.toISOString(),
    recordedBy: stockMovement.recordedBy,
  };
}
