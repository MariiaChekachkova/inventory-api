import express, { Router } from "express";
import { z } from "zod";
import type { Database } from "../db/client.js";
import {
  readSessionToken,
  sessionCookieAttributes,
  sessionCookieName,
  sessionCookieOptions,
} from "../auth/cookie.js";
import { currentEmployee } from "../auth/middleware.js";
import { dummyVerifyPassword, verifyPassword, type HashParams } from "../auth/password.js";
import { findEmployeeByEmail, normalizeEmail, toRepresentation } from "../employees/employees.js";
import { deleteSession, replaceSession } from "../sessions/sessions.js";
import {
  codePointLength,
  requiredString,
  validationDetails,
  validationErrorBody,
} from "../validation.js";

/** Longer passwords are refused without hashing. */
const MAX_LOGIN_PASSWORD_CODE_POINTS = 1024;

/** The 15–128 rule does not apply at login, so a later rule change locks nobody out. */
const loginSchema = z.strictObject(
  {
    email: z.string({ error: requiredString }).min(1, { error: "Must not be empty" }),
    password: z.string({ error: requiredString }).min(1, { error: "Must not be empty" }),
  },
  { error: (iss) => (iss.code === "invalid_type" ? "Body must be a JSON object" : undefined) },
);

export interface LoginDeps {
  db: Database;
  clock: () => Date;
  cookieSecure: boolean;
  hashParams?: HashParams;
}

/** POST /auth/login. Public: mounted before the authentication middleware. */
export function loginRouter({ db, clock, cookieSecure, hashParams }: LoginDeps): Router {
  const router = Router();

  router.post("/auth/login", express.json(), async (req, res) => {
    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json(validationErrorBody(validationDetails(parsed.error)));
      return;
    }
    const email = normalizeEmail(parsed.data.email);
    const { password } = parsed.data;

    if (codePointLength(password) > MAX_LOGIN_PASSWORD_CODE_POINTS) {
      res.status(401).json({ error: "invalid_credentials" });
      return;
    }

    const found = findEmployeeByEmail(db, email);
    if (!found) {
      await dummyVerifyPassword(password, hashParams);
      res.status(401).json({ error: "invalid_credentials" });
      return;
    }
    if (!(await verifyPassword(password, found.passwordHash))) {
      res.status(401).json({ error: "invalid_credentials" });
      return;
    }

    // Only now, with the credentials verified, are Sessions touched:
    // expired ones are removed, and the Session this device had is replaced.
    const session = replaceSession(
      db,
      found.employee.id,
      readSessionToken(req, cookieSecure),
      clock(),
    );
    res.cookie(
      sessionCookieName(cookieSecure),
      session.token,
      sessionCookieOptions(cookieSecure, session.expiresAt),
    );
    res.status(204).end();
  });

  return router;
}

export interface AuthRouterDeps {
  db: Database;
  cookieSecure: boolean;
}

/** POST /auth/logout and GET /auth/me. Protected: mounted after the authentication middleware. */
export function authRouter({ db, cookieSecure }: AuthRouterDeps): Router {
  const router = Router();

  router.post("/auth/logout", (req, res) => {
    // `authenticate` has already checked that the request carries a valid Session token.
    const token = readSessionToken(req, cookieSecure);
    if (token !== undefined) deleteSession(db, token);
    res.clearCookie(sessionCookieName(cookieSecure), sessionCookieAttributes(cookieSecure));
    res.status(204).end();
  });

  router.get("/auth/me", (req, res) => {
    res.status(200).json(toRepresentation(currentEmployee(req)));
  });

  return router;
}
