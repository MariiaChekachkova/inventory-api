import type { CookieOptions, Request } from "express";

/**
 * The one place that decides the session cookie's name and attributes.
 * The `__Host-` prefix requires `Secure`, so without `Secure` the name is plain `session`.
 */
export function sessionCookieName(secure: boolean): string {
  return secure ? "__Host-session" : "session";
}

export function sessionCookieOptions(secure: boolean, expires: Date): CookieOptions {
  return { ...sessionCookieAttributes(secure), expires };
}

/**
 * The same attributes as when the cookie is set, without an expiry:
 * `res.clearCookie` adds an expiry in the past.
 */
export function sessionCookieAttributes(secure: boolean): CookieOptions {
  return { httpOnly: true, sameSite: "strict", path: "/", secure };
}

/** Reads the session token from the request's `Cookie` header, if present. */
export function readSessionToken(req: Request, secure: boolean): string | undefined {
  const header = req.headers.cookie;
  if (!header) return undefined;
  const name = sessionCookieName(secure);
  for (const part of header.split(";")) {
    const eq = part.indexOf("=");
    if (eq === -1) continue;
    if (part.slice(0, eq).trim() === name) {
      const value = part.slice(eq + 1).trim();
      return value === "" ? undefined : value;
    }
  }
  return undefined;
}
