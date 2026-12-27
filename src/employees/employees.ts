import { eq } from "drizzle-orm";
import { z } from "zod";
import type { Database } from "../db/client.js";
import { employees, ROLES } from "../db/schema.js";
import { hashPassword, normalizePassword, type HashParams } from "../auth/password.js";
import {
  codePointLength,
  requiredString,
  validationDetails,
  type ValidationDetail,
} from "../validation.js";

export type Role = (typeof ROLES)[number];

/** An Employee as the rest of the app sees it: never with password data. */
export interface Employee {
  id: number;
  email: string;
  name: string;
  role: Role;
  createdAt: Date;
}

/** The Employee representation in API responses: `createdAt` as ISO 8601 UTC. */
export type EmployeeRepresentation = Omit<Employee, "createdAt"> & { createdAt: string };

/** The columns that make up an Employee. Select these, never `password_hash`. */
export const employeeColumns = {
  id: employees.id,
  email: employees.email,
  name: employees.name,
  role: employees.role,
  createdAt: employees.createdAt,
};

export type CreateEmployeeResult =
  | { ok: true; employee: Employee }
  | { ok: false; error: "validation_error"; details: ValidationDetail[] }
  | { ok: false; error: "email_taken" };

export interface CreateEmployeeOptions {
  clock?: () => Date;
  /** Tests only. Production code leaves it out and gets the production parameters. */
  hashParams?: HashParams;
}

/** Trims and lower-cases an email. Used when an Employee is created and at login. */
export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

const emailSchema = z
  .string({ error: requiredString })
  .overwrite(normalizeEmail)
  .max(254, { error: "Must be at most 254 characters" })
  .regex(/^[^\s@]+@[^\s@]+\.[^\s@]+$/, { error: "Must be a valid email address" });

const nameSchema = z
  .string({ error: requiredString })
  .trim()
  .min(1, { error: "Must not be empty" })
  .max(100, { error: "Must be at most 100 characters" });

const newPasswordSchema = z
  .string({ error: requiredString })
  .overwrite(normalizePassword)
  .refine((s) => codePointLength(s) >= 15, { error: "Must be at least 15 characters" })
  .refine((s) => codePointLength(s) <= 128, { error: "Must be at most 128 characters" });

const roleSchema = z.enum(ROLES, { error: 'Must be "admin" or "worker"' });

const createEmployeeSchema = z.strictObject({
  email: emailSchema,
  name: nameSchema,
  password: newPasswordSchema,
  role: roleSchema,
});

/**
 * The single way to create an Employee, used by the API and the admin CLI.
 * Validates and normalizes the input, hashes the password and inserts the row.
 */
export async function createEmployee(
  db: Database,
  input: unknown,
  { clock = () => new Date(), hashParams }: CreateEmployeeOptions = {},
): Promise<CreateEmployeeResult> {
  const parsed = createEmployeeSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: "validation_error", details: validationDetails(parsed.error) };
  }
  const { email, name, password, role } = parsed.data;
  const passwordHash = await hashPassword(password, hashParams);

  try {
    const [employee] = db
      .insert(employees)
      .values({ email, name, role, passwordHash, createdAt: clock() })
      .returning(employeeColumns)
      .all();
    return { ok: true, employee };
  } catch (error) {
    if (isUniqueViolation(error)) return { ok: false, error: "email_taken" };
    throw error;
  }
}

/** Finds an Employee and their stored password hash by an already normalized email. */
export function findEmployeeByEmail(
  db: Database,
  email: string,
): { employee: Employee; passwordHash: string } | undefined {
  const row = db.select().from(employees).where(eq(employees.email, email)).get();
  if (!row) return undefined;
  const { passwordHash, ...employee } = row;
  return { employee, passwordHash };
}

export function toRepresentation(employee: Employee): EmployeeRepresentation {
  return {
    id: employee.id,
    email: employee.email,
    name: employee.name,
    role: employee.role,
    createdAt: employee.createdAt.toISOString(),
  };
}

/** The unique index on `email` is the only unique constraint an insert can break. */
function isUniqueViolation(error: unknown): boolean {
  for (let e: unknown = error; e instanceof Error; e = e.cause) {
    if ((e as { code?: unknown }).code === "SQLITE_CONSTRAINT_UNIQUE") return true;
  }
  return false;
}
