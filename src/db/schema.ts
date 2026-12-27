// Drizzle table definitions. Timestamps are integer milliseconds since the Unix epoch.
import { sql } from "drizzle-orm";
import { check, integer, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

export const ROLES = ["admin", "worker"] as const;

export const UNITS = ["pcs", "kg", "g", "l", "ml", "m", "pack"] as const;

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
