import type { NextFunction, Request, RequestHandler, Response } from "express";
import type { Database } from "../db/client.js";
import type { Employee } from "../employees/employees.js";
import { resolveSession } from "../sessions/sessions.js";
import { readSessionToken } from "./cookie.js";

declare global {
  namespace Express {
    interface Request {
      /** The signed-in Employee, set by `authenticate`. */
      employee?: Employee;
    }
  }
}

export interface AuthenticateDeps {
  db: Database;
  clock: () => Date;
  cookieSecure: boolean;
}

/**
 * Requires a valid Session. Everything mounted after this middleware is protected.
 * The Employee, with the current Role, is read from the database on every request.
 */
export function authenticate({ db, clock, cookieSecure }: AuthenticateDeps): RequestHandler {
  return (req: Request, res: Response, next: NextFunction) => {
    const token = readSessionToken(req, cookieSecure);
    const employee = token === undefined ? undefined : resolveSession(db, token, clock());
    if (!employee) {
      res.status(401).json({ error: "unauthorized" });
      return;
    }
    req.employee = employee;
    next();
  };
}

/** The signed-in Employee. Only for handlers mounted after `authenticate`. */
export function currentEmployee(req: Request): Employee {
  if (!req.employee) throw new Error("currentEmployee called on an unauthenticated route");
  return req.employee;
}
