import { and, desc, eq, lt, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import type { Database } from "../db/client.js";
import {
  employees,
  products,
  stockMovements,
  type STOCK_MOVEMENT_TYPES,
} from "../db/schema.js";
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

type StockMovementRecorded = { ok: true; stockMovement: StockMovement };

type NotFoundOrInvalid =
  /** The Product does not exist (checked again inside the transaction). */
  | { ok: false; error: "not_found" }
  | { ok: false; error: "validation_error"; details: ValidationDetail[] };

/** `stockLevel` is the current Stock Level in the Product's Unit. */
type StockLimitExceeded = { ok: false; error: "stock_limit_exceeded"; stockLevel: number };
/** `stockLevel` is the current Stock Level in the Product's Unit. */
type InsufficientStock = { ok: false; error: "insufficient_stock"; stockLevel: number };

export type RecordReceiptResult = StockMovementRecorded | NotFoundOrInvalid | StockLimitExceeded;
export type RecordWriteOffResult = StockMovementRecorded | NotFoundOrInvalid | InsufficientStock;

interface RecordStockMovementParams {
  productId: number;
  employee: Pick<Employee, "id" | "name">;
  input: unknown;
  clock: () => Date;
}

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
 * `clock()`. Refused with `stock_limit_exceeded` when the Stock Level after would be greater than
 * 1,000,000,000. See `recordStockMovement` for the transaction.
 */
export function recordReceipt(db: Database, params: RecordStockMovementParams): RecordReceiptResult {
  return recordStockMovement<StockLimitExceeded>(db, "receipt", params, (stockLevel, quantity) => {
    const stockLevelAfter = stockLevel + quantity;
    if (stockLevelAfter > MAX_STOCK_LEVEL_THOUSANDTHS) {
      return { ok: false, error: "stock_limit_exceeded", stockLevel: fromThousandths(stockLevel) };
    }
    return { ok: true, stockLevelAfter };
  });
}

/**
 * Records a Write-off of the body's quantity for the Product `productId`, by `employee`, at
 * `clock()`. Refused with `insufficient_stock` when the quantity is greater than the current
 * Stock Level; a Write-off equal to it leaves 0. See `recordStockMovement` for the transaction.
 */
export function recordWriteOff(db: Database, params: RecordStockMovementParams): RecordWriteOffResult {
  return recordStockMovement<InsufficientStock>(db, "write_off", params, (stockLevel, quantity) => {
    // Integer thousandths (ADR 0004): the comparison and the subtraction are exact.
    if (quantity > stockLevel) {
      return { ok: false, error: "insufficient_stock", stockLevel: fromThousandths(stockLevel) };
    }
    return { ok: true, stockLevelAfter: stockLevel - quantity };
  });
}

/**
 * Records a Stock Movement of `type`. `applyQuantity` gets the current Stock Level and the
 * quantity, in thousandths, and gives the Stock Level after or the refusal. It must be synchronous.
 *
 * One transaction started with `BEGIN IMMEDIATE`, which takes the write lock before the first
 * read (ADR 0005): read the Product and its current Unit, validate the body against that Unit,
 * read the current Stock Level, check the limit of `type`, insert. So no other connection can
 * record a Stock Movement or change the Unit between the check and the insert. The transaction
 * function is synchronous (zod `safeParse` included): better-sqlite3 refuses one that returns a
 * promise. A refused Stock Movement writes nothing.
 */
function recordStockMovement<Refusal extends { ok: false }>(
  db: Database,
  type: StockMovementType,
  { productId, employee, input, clock }: RecordStockMovementParams,
  applyQuantity: (
    stockLevel: number,
    quantity: number,
  ) => { ok: true; stockLevelAfter: number } | Refusal,
): StockMovementRecorded | NotFoundOrInvalid | Refusal {
  return db.transaction(
    (tx): StockMovementRecorded | NotFoundOrInvalid | Refusal => {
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
      const after = applyQuantity(latest?.stockLevelAfter ?? 0, quantity);
      if (!after.ok) return after;

      const row = tx
        .insert(stockMovements)
        .values({
          productId,
          type,
          quantity,
          stockLevelAfter: after.stockLevelAfter,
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

export const DEFAULT_PAGE_LIMIT = 50;
export const MAX_PAGE_LIMIT = 200;

/** The paging parameters of the history. */
export interface StockMovementPageQuery {
  limit: number;
  before?: number;
}

export type ParseStockMovementPageQueryResult =
  | { ok: true; query: StockMovementPageQuery }
  | { ok: false; error: "validation_error"; details: ValidationDetail[] };

/** A positive integer in decimal digits, without a leading zero; anything else gives `undefined`. */
function parsePositiveInteger(value: string): number | undefined {
  return /^[1-9][0-9]*$/.test(value) ? Number(value) : undefined;
}

/**
 * Validates the query of `GET /products/:id/movements`, as Express's `simple` query parser gives
 * it: a string per parameter, or an array of strings for a repeated one.
 *
 * `limit`: an integer from 1 to 200, default 50. `before`: a positive integer, optional. A
 * repeated parameter, any other value and an unknown parameter each give a detail with the
 * parameter name as `field`, in the order of the query string.
 *
 * A `before` beyond `Number.MAX_SAFE_INTEGER` is still a valid upper bound. It reads as
 * `Number.MAX_SAFE_INTEGER`, which is greater than every Stock Movement id, so the result is the
 * same.
 */
export function parseStockMovementPageQuery(
  query: Record<string, unknown>,
): ParseStockMovementPageQueryResult {
  const details: ValidationDetail[] = [];
  const result: StockMovementPageQuery = { limit: DEFAULT_PAGE_LIMIT };
  for (const [name, value] of Object.entries(query)) {
    if (name !== "limit" && name !== "before") {
      details.push({ field: name, message: "Unknown parameter" });
    } else if (typeof value !== "string") {
      details.push({ field: name, message: "Must be given once" });
    } else if (name === "limit") {
      const limit = parsePositiveInteger(value);
      if (limit === undefined || limit > MAX_PAGE_LIMIT) {
        details.push({ field: name, message: `Must be an integer from 1 to ${MAX_PAGE_LIMIT}` });
      } else {
        result.limit = limit;
      }
    } else {
      const before = parsePositiveInteger(value);
      if (before === undefined) {
        details.push({ field: name, message: "Must be a positive integer" });
      } else {
        result.before = Math.min(before, Number.MAX_SAFE_INTEGER);
      }
    }
  }
  if (details.length > 0) return { ok: false, error: "validation_error", details };
  return { ok: true, query: result };
}

/** One page of a Product's history: newest first. */
export interface StockMovementPage {
  items: StockMovement[];
  /** The id of the last item when older Stock Movements exist, otherwise `null`. */
  nextCursor: number | null;
}

/**
 * Reads one page of the history of the Product `productId`: its Stock Movements with an id less
 * than `before` (all, when `before` is missing), sorted by id descending, at most `limit`. Reads
 * one row more than `limit` to know whether older Stock Movements exist. Uses the
 * `(product_id, id)` index (ADR 0005).
 *
 * Paging by id, not by offset: Stock Movements recorded meanwhile get higher ids, so they never
 * appear on a later page and never shift it.
 */
export function readStockMovementPage(
  db: Database,
  { productId, limit, before }: StockMovementPageQuery & { productId: number },
): StockMovementPage {
  const rows = db
    .select({
      id: stockMovements.id,
      productId: stockMovements.productId,
      type: stockMovements.type,
      quantity: stockMovements.quantity,
      stockLevelAfter: stockMovements.stockLevelAfter,
      note: stockMovements.note,
      recordedAt: stockMovements.recordedAt,
      recordedBy: { id: employees.id, name: employees.name },
    })
    .from(stockMovements)
    .innerJoin(employees, eq(employees.id, stockMovements.recordedBy))
    .where(
      and(
        eq(stockMovements.productId, productId),
        before === undefined ? undefined : lt(stockMovements.id, before),
      ),
    )
    .orderBy(desc(stockMovements.id))
    .limit(limit + 1)
    .all();
  const items = rows.slice(0, limit);
  const nextCursor = rows.length > limit ? items[items.length - 1].id : null;
  return { items, nextCursor };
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
