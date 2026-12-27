export interface Config {
  port: number;
  databaseUrl: string;
  /** Whether the session cookie is `Secure` (and named `__Host-session`). */
  sessionCookieSecure: boolean;
}

/** Reads configuration from environment variables, with defaults. */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const port = Number(env.PORT ?? 3000);
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new Error(`Invalid PORT: ${env.PORT}`);
  }
  return {
    port,
    databaseUrl: env.DATABASE_URL ?? "./data/inventory.db",
    sessionCookieSecure: parseBoolean(
      "SESSION_COOKIE_SECURE",
      env.SESSION_COOKIE_SECURE,
      true,
    ),
  };
}

function parseBoolean(
  name: string,
  value: string | undefined,
  fallback: boolean,
): boolean {
  if (value === undefined) return fallback;
  if (value === "true") return true;
  if (value === "false") return false;
  throw new Error(`Invalid ${name}: ${value} (expected "true" or "false")`);
}
