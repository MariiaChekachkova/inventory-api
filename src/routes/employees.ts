import express, { Router } from "express";
import type { HashParams } from "../auth/password.js";
import { requireRole } from "../auth/require-role.js";
import type { Database } from "../db/client.js";
import { createEmployee, toRepresentation } from "../employees/employees.js";
import { validationErrorBody } from "../validation.js";

export interface EmployeesRouterDeps {
  db: Database;
  clock: () => Date;
  hashParams?: HashParams;
}

/**
 * POST /employees. Protected: mounted after the authentication middleware.
 * Order of checks: Session (`401`, the middleware), Role (`403`), body (`400`), uniqueness (`409`).
 */
export function employeesRouter({ db, clock, hashParams }: EmployeesRouterDeps): Router {
  const router = Router();

  router.post("/employees", requireRole("admin"), express.json(), async (req, res) => {
    const result = await createEmployee(db, req.body, { clock, hashParams });
    if (!result.ok) {
      if (result.error === "email_taken") {
        res.status(409).json({ error: "email_taken" });
      } else {
        res.status(400).json(validationErrorBody(result.details));
      }
      return;
    }
    res.status(201).json(toRepresentation(result.employee));
  });

  return router;
}
