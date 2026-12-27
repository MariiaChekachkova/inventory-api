import express, { type ErrorRequestHandler, type Express } from "express";
import type { Database } from "./db/client.js";
import { authenticate } from "./auth/middleware.js";
import type { HashParams } from "./auth/password.js";
import { authRouter, loginRouter } from "./routes/auth.js";
import { employeesRouter } from "./routes/employees.js";
import { healthRouter } from "./routes/health.js";
import { productsRouter } from "./routes/products.js";
import { validationErrorBody } from "./validation.js";

export interface AppDeps {
  db: Database;
  clock: () => Date;
  /** Whether the session cookie is `Secure` (and named `__Host-session`). */
  cookieSecure: boolean;
  /** Tests only. Without it, the production hashing parameters are used. */
  hashParams?: HashParams;
}

/** Builds the Express app. Does not listen: `server.ts` does that. */
export function createApp({ db, clock, cookieSecure, hashParams }: AppDeps): Express {
  const app = express();

  // Public routes. A route is public only if it is mounted here, before `authenticate`.
  app.use(healthRouter(db));
  app.use(loginRouter({ db, clock, cookieSecure, hashParams }));

  // Everything below requires a valid Session, including unknown paths.
  app.use(authenticate({ db, clock, cookieSecure }));
  app.use(authRouter({ db, cookieSecure }));
  app.use(employeesRouter({ db, clock, hashParams }));
  app.use(productsRouter({ db, clock }));

  app.use(bodyParserErrorHandler);
  app.use(unexpectedErrorHandler);
  return app;
}

/**
 * Turns JSON body parser errors into JSON responses.
 * Malformed JSON is a validation error like any other invalid body (`400`).
 * A body that is too large (`413`) or has an unsupported charset or content encoding
 * (`415`) keeps the parser's status and gets a JSON body instead of the default HTML page.
 */
const bodyParserErrorHandler: ErrorRequestHandler = (error, _req, res, next) => {
  const { type, status } = error as { type?: unknown; status?: unknown };
  if (type === "entity.parse.failed") {
    res
      .status(400)
      .json(validationErrorBody([{ field: "body", message: "Body must be valid JSON" }]));
    return;
  }
  if (type === "entity.too.large" && status === 413) {
    res.status(413).json({ error: "payload_too_large" });
    return;
  }
  if ((type === "charset.unsupported" || type === "encoding.unsupported") && status === 415) {
    res.status(415).json({ error: "unsupported_media_type" });
    return;
  }
  next(error);
};

/**
 * The last error handler. An unexpected error (a thrown exception or a rejected promise, for
 * example a database failure) answers `500 {"error":"internal_error"}`: no message, no stack
 * trace. The full error goes only to the server log.
 * Errors that carry a 4xx status (other request-reading errors of the JSON parser) keep
 * Express's default handling, as before.
 */
const unexpectedErrorHandler: ErrorRequestHandler = (error, _req, res, next) => {
  const { status, statusCode } = error as { status?: unknown; statusCode?: unknown };
  const httpStatus = status ?? statusCode;
  // Express's default handler closes the connection when a response is already under way.
  if (res.headersSent || (typeof httpStatus === "number" && httpStatus >= 400 && httpStatus < 500)) {
    next(error);
    return;
  }
  console.error(error);
  res.status(500).json({ error: "internal_error" });
};
