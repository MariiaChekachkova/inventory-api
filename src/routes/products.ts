import express, { Router } from "express";
import { requireRole } from "../auth/require-role.js";
import type { Database } from "../db/client.js";
import { createProduct, findProduct, listProducts, toRepresentation } from "../products/products.js";
import { validationErrorBody } from "../validation.js";

export interface ProductsRouterDeps {
  db: Database;
  clock: () => Date;
}

/**
 * A Product id from the path: a positive integer in decimal digits.
 * Any other value gives `undefined`, which the routes answer like an id that does not exist.
 */
function parseProductId(value: string): number | undefined {
  if (!/^[1-9][0-9]*$/.test(value)) return undefined;
  const id = Number(value);
  return Number.isSafeInteger(id) ? id : undefined;
}

/**
 * The warehouse endpoints. Protected: mounted after the authentication middleware.
 * Order of checks: Session (`401`, the middleware), Role (`403`), Product exists (`404`),
 * body (`400`), business rules (`409`). Query strings are ignored.
 */
export function productsRouter({ db, clock }: ProductsRouterDeps): Router {
  const router = Router();

  router.post("/products", requireRole("admin"), express.json(), (req, res) => {
    const result = createProduct(db, req.body, { clock });
    if (!result.ok) {
      if (result.error === "sku_taken") {
        res.status(409).json({ error: "sku_taken" });
      } else {
        res.status(400).json(validationErrorBody(result.details));
      }
      return;
    }
    res.status(201).json(toRepresentation(result.product));
  });

  router.get("/products", (_req, res) => {
    res.json(listProducts(db).map(toRepresentation));
  });

  router.get("/products/:id", (req, res) => {
    const id = parseProductId(req.params.id);
    const product = id === undefined ? undefined : findProduct(db, id);
    if (!product) {
      res.status(404).json({ error: "not_found" });
      return;
    }
    res.json(toRepresentation(product));
  });

  return router;
}
