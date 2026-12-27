import { createHash, randomBytes } from "node:crypto";
import { eq } from "drizzle-orm";
import type { Database } from "../db/client.js";
import { employees, sessions } from "../db/schema.js";
import { employeeColumns, type Employee } from "../employees/employees.js";

/** A Session expires seven days after creation. The expiry is never extended. */
export const SESSION_LIFETIME_MS = 7 * 24 * 60 * 60 * 1000;

function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/** Creates a Session. Returns the token for the cookie; only its SHA-256 hash is stored. */
export function createSession(
  db: Database,
  employeeId: number,
  now: Date,
): { token: string; expiresAt: Date } {
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(now.getTime() + SESSION_LIFETIME_MS);
  db.insert(sessions)
    .values({ tokenHash: hashToken(token), employeeId, createdAt: now, expiresAt })
    .run();
  return { token, expiresAt };
}

/**
 * Resolves a token to its Employee, with the Role as stored now.
 * Returns undefined for an unknown or expired Session, and deletes an expired one.
 */
export function resolveSession(db: Database, token: string, now: Date): Employee | undefined {
  const tokenHash = hashToken(token);
  const row = db
    .select({
      expiresAt: sessions.expiresAt,
      employee: employeeColumns,
    })
    .from(sessions)
    .innerJoin(employees, eq(sessions.employeeId, employees.id))
    .where(eq(sessions.tokenHash, tokenHash))
    .get();
  if (!row) return undefined;
  if (row.expiresAt.getTime() <= now.getTime()) {
    db.delete(sessions).where(eq(sessions.tokenHash, tokenHash)).run();
    return undefined;
  }
  return row.employee;
}
