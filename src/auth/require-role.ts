import type { NextFunction, Request, RequestHandler, Response } from "express";
import type { Role } from "../employees/employees.js";
import { currentEmployee } from "./middleware.js";

/**
 * Role guard: requires the signed-in Employee to have `role`, otherwise `403 forbidden`.
 * Put it after the authentication middleware and before the route's JSON parser,
 * so an invalid or malformed body never turns a `403` into a `400`.
 */
export function requireRole(role: Role): RequestHandler {
  return (req: Request, res: Response, next: NextFunction) => {
    if (currentEmployee(req).role !== role) {
      res.status(403).json({ error: "forbidden" });
      return;
    }
    next();
  };
}
