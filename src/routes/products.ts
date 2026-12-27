import express, { Router, type RequestHandler } from "express";
import { currentEmployee } from "../auth/middleware.js";
import { requireRole } from "../auth/require-role.js";
import type { Database } from "../db/client.js";
import {
  createProduct,
  findProduct,
  listProducts,
  toRepresentation,
  updateProduct,
} from "../products/products.js";
import {
  parseStockMovementPageQuery,
  readStockMovementPage,
  recordReceipt,
  recordWriteOff,
  toStockMovementRepresentation,
} from "../stock/stock.js";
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
 * body or query (`400`), business rules (`409`). Only `GET /products/:id/movements` reads its
 * query string; the other routes ignore it.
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

  // The Product is looked up before the JSON parser runs, so a missing Product answers `404`
  // even with a malformed body. `updateProduct`, `recordReceipt` and `recordWriteOff` read the
  // Product again inside their transaction.
  const productExists: RequestHandler<{ id: string }> = (req, res, next) => {
    const id = parseProductId(req.params.id);
    const product = id === undefined ? undefined : findProduct(db, id);
    if (!product) {
      res.status(404).json({ error: "not_found" });
      return;
    }
    res.locals.productId = product.id;
    next();
  };

  router.patch("/products/:id", requireRole("admin"), productExists, express.json(), (req, res) => {
    const result = updateProduct(db, res.locals.productId as number, req.body);
    if (!result.ok) {
      if (result.error === "not_found") {
        res.status(404).json({ error: "not_found" });
      } else if (result.error === "sku_taken" || result.error === "unit_locked") {
        res.status(409).json({ error: result.error });
      } else {
        res.status(400).json(validationErrorBody(result.details));
      }
      return;
    }
    res.json(toRepresentation(result.product));
  });

  router.post("/products/:id/receipts", productExists, express.json(), (req, res) => {
    const result = recordReceipt(db, {
      productId: res.locals.productId as number,
      employee: currentEmployee(req),
      input: req.body,
      clock,
    });
    if (!result.ok) {
      if (result.error === "not_found") {
        res.status(404).json({ error: "not_found" });
      } else if (result.error === "stock_limit_exceeded") {
        res.status(409).json({ error: "stock_limit_exceeded", stockLevel: result.stockLevel });
      } else {
        res.status(400).json(validationErrorBody(result.details));
      }
      return;
    }
    res.status(201).json(toStockMovementRepresentation(result.stockMovement));
  });

  router.post("/products/:id/write-offs", productExists, express.json(), (req, res) => {
    const result = recordWriteOff(db, {
      productId: res.locals.productId as number,
      employee: currentEmployee(req),
      input: req.body,
      clock,
    });
    if (!result.ok) {
      if (result.error === "not_found") {
        res.status(404).json({ error: "not_found" });
      } else if (result.error === "insufficient_stock") {
        res.status(409).json({ error: "insufficient_stock", stockLevel: result.stockLevel });
      } else {
        res.status(400).json(validationErrorBody(result.details));
      }
      return;
    }
    res.status(201).json(toStockMovementRepresentation(result.stockMovement));
  });

  router.get("/products/:id/movements", (req, res) => {
    const id = parseProductId(req.params.id);
    const product = id === undefined ? undefined : findProduct(db, id);
    if (!product) {
      res.status(404).json({ error: "not_found" });
      return;
    }
    const query = parseStockMovementPageQuery(req.query);
    if (!query.ok) {
      res.status(400).json(validationErrorBody(query.details));
      return;
    }
    const page = readStockMovementPage(db, { productId: product.id, ...query.query });
    res.json({
      items: page.items.map(toStockMovementRepresentation),
      nextCursor: page.nextCursor,
    });
  });

  return router;
}
