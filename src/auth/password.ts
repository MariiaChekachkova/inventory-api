import { randomBytes, scrypt, timingSafeEqual, type ScryptOptions } from "node:crypto";

/** scrypt cost parameters. See ADR 0003. */
export interface HashParams {
  N: number;
  r: number;
  p: number;
}

/** Production parameters. Fixed in code; never read from the environment. */
export const PRODUCTION_HASH_PARAMS: HashParams = { N: 2 ** 17, r: 8, p: 1 };

const PRODUCTION_MAXMEM = 256 * 1024 * 1024;
const SALT_BYTES = 16;
const KEY_BYTES = 32;

/** A fixed salt for the dummy verification. Its value does not matter. */
const DUMMY_SALT = Buffer.alloc(SALT_BYTES, 0x5a);

/** Normalizes a password the same way when it is set and at login. */
export function normalizePassword(password: string): string {
  return password.normalize("NFKC");
}

/** Hashes a password into `scrypt$N$r$p$salt$hash` (salt and hash in base64). */
export async function hashPassword(
  password: string,
  params: HashParams = PRODUCTION_HASH_PARAMS,
): Promise<string> {
  const salt = randomBytes(SALT_BYTES);
  const key = await derive(normalizePassword(password), salt, params);
  return [
    "scrypt",
    params.N,
    params.r,
    params.p,
    salt.toString("base64"),
    key.toString("base64"),
  ].join("$");
}

/**
 * Checks a password against a stored hash, with the parameters read from the hash.
 * Returns false for a wrong password and for a malformed stored value.
 */
export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const parsed = parseStoredHash(stored);
  if (!parsed) return false;
  const key = await derive(normalizePassword(password), parsed.salt, parsed.params);
  return timingSafeEqual(key, parsed.key);
}

/**
 * Does the same work as `verifyPassword` and discards the result. Used when the email
 * is unknown, so a failed login takes about as long whether or not the email exists.
 */
export async function dummyVerifyPassword(
  password: string,
  params: HashParams = PRODUCTION_HASH_PARAMS,
): Promise<void> {
  const key = await derive(normalizePassword(password), DUMMY_SALT, params);
  timingSafeEqual(key, Buffer.alloc(KEY_BYTES));
}

function parseStoredHash(
  stored: string,
): { params: HashParams; salt: Buffer; key: Buffer } | undefined {
  const parts = stored.split("$");
  if (parts.length !== 6 || parts[0] !== "scrypt") return undefined;
  const [N, r, p] = parts.slice(1, 4).map(Number);
  if (![N, r, p].every((n) => Number.isSafeInteger(n) && n > 0)) return undefined;
  const salt = Buffer.from(parts[4], "base64");
  const key = Buffer.from(parts[5], "base64");
  if (key.length !== KEY_BYTES) return undefined;
  return { params: { N, r, p }, salt, key };
}

function derive(password: string, salt: Buffer, params: HashParams): Promise<Buffer> {
  const options: ScryptOptions = {
    N: params.N,
    r: params.r,
    p: params.p,
    // scrypt needs about 128 * N * r bytes; keep twice that as headroom.
    maxmem: Math.max(PRODUCTION_MAXMEM, 256 * params.N * params.r),
  };
  return new Promise((resolve, reject) => {
    scrypt(password, salt, KEY_BYTES, options, (error, key) => {
      if (error) reject(error);
      else resolve(key);
    });
  });
}
