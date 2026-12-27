// Drizzle table definitions. Timestamps are integer milliseconds since the Unix epoch.
import { sql } from "drizzle-orm";
import { check, index, integer, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

export const ROLES = ["admin", "worker"] as const;

export const UNITS = ["pcs", "kg", "g", "l", "ml", "m", "pack"] as const;

export const STOCK_MOVEMENT_TYPES = ["receipt", "write_off"] as const;

export const employees = sqliteTable(
  "employees",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    /** Stored trimmed and lower-cased. */
    email: text("email").notNull().unique(),
    name: text("name").notNull(),
    role: text("role", { enum: ROLES }).notNull(),
    /** `scrypt$N$r$p$salt$hash`, see ADR 0003. */
    passwordHash: text("password_hash").notNull(),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  },
  (table) => [
    check("employees_role_check", sql`${table.role} in ('admin', 'worker')`),
  ],
);

export const sessions = sqliteTable("sessions", {
  /** SHA-256 of the token, hex. The token itself is never stored. */
  tokenHash: text("token_hash").primaryKey(),
  employeeId: integer("employee_id")
    .notNull()
    .references(() => employees.id),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  expiresAt: integer("expires_at", { mode: "timestamp_ms" }).notNull(),
});

export const products = sqliteTable(
  "products",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    /** Stored trimmed. Not unique. */
    name: text("name").notNull(),
    /** The SKU as entered, trimmed. Shown in responses. */
    sku: text("sku").notNull(),
    /** The SKU trimmed and lower-cased in JavaScript: uniqueness ignores letter case in any script. */
    skuKey: text("sku_key").notNull(),
    unit: text("unit", { enum: UNITS }).notNull(),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  },
  (table) => [
    uniqueIndex("products_sku_key_unique").on(table.skuKey),
    check(
      "products_unit_check",
      sql`${table.unit} in ('pcs', 'kg', 'g', 'l', 'ml', 'm', 'pack')`,
    ),
  ],
);

/**
 * Stock Movements. Never changed or deleted (ADR 0005). Quantities are integer thousandths of
 * the Product's Unit (ADR 0004). `AUTOINCREMENT` keeps ids growing with time of recording, so the
 * highest id of a Product is its latest Stock Movement.
 */
export const stockMovements = sqliteTable(
  "stock_movements",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    productId: integer("product_id")
      .notNull()
      .references(() => products.id),
    type: text("type", { enum: STOCK_MOVEMENT_TYPES }).notNull(),
    /** Thousandths of the Product's Unit. */
    quantity: integer("quantity").notNull(),
    /** The Stock Level right after this Stock Movement, in thousandths. */
    stockLevelAfter: integer("stock_level_after").notNull(),
    /** Trimmed; `null` when there is no note. */
    note: text("note"),
    /** The Employee who recorded the Stock Movement. */
    recordedBy: integer("recorded_by")
      .notNull()
      .references(() => employees.id),
    recordedAt: integer("recorded_at", { mode: "timestamp_ms" }).notNull(),
  },
  (table) => [
    index("stock_movements_product_id_id_idx").on(table.productId, table.id),
    check("stock_movements_type_check", sql`${table.type} in ('receipt', 'write_off')`),
    check(
      "stock_movements_quantity_check",
      sql`${table.quantity} > 0 and ${table.quantity} <= 1000000000`,
    ),
    check(
      "stock_movements_stock_level_after_check",
      sql`${table.stockLevelAfter} >= 0 and ${table.stockLevelAfter} <= 1000000000000`,
    ),
  ],
);
