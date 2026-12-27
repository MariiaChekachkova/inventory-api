# 02: Record Receipts

**Status:** ready-for-agent

**Spec:** `.scratch/warehouse/spec.md`

**Blocked by:** 01 (Create and read Products)

**User stories:** 16, 18, 21 (Receipt), 23, 24, 25, 27, 28, 29, 30, 31, 40, 41, 42, 44, 45 (Receipt)

## What to build

An Admin or a Worker records a Receipt of a quantity of a Product. The Stock Level of the Product grows, and the answer shows the new Stock Movement with the Stock Level after it, who recorded it and when. Quantities follow the Unit's rules and are exact. A Receipt that would raise the Stock Level above 1,000,000,000 is refused and changes nothing.

## Scope

- **Schema.** The Stock Movement table from the spec: `INTEGER PRIMARY KEY AUTOINCREMENT` id, Product id, type (`receipt` or `write_off`, check constraint), quantity and Stock Level after in thousandths (integers with the check constraints from the spec), nullable note, recorder's Employee id, recorded-at. The index on `(product_id, id)`. One generated and committed migration (ADR 0001).
- **Quantity module.** Converts an API quantity for a Unit into thousandths exactly, from the number's decimal representation (never by multiplying and rounding), or reports why it is invalid. Converts thousandths back into a JSON number. Holds the Unit decimal places (0 for `pcs` and `pack`, 3 for the others), the limit of one Stock Movement (1,000,000) and of the Stock Level (1,000,000,000) (ADR 0004).
- **Stock module.** Records a Receipt in one `BEGIN IMMEDIATE` transaction: read the current Stock Level (the Stock Level after the latest Stock Movement, or 0), check the limit, compute the Stock Level after, insert, commit. No asynchronous step inside the transaction (ADR 0005). Check the installed Drizzle and better-sqlite3 versions and their docs for how to start an immediate transaction. Builds the Stock Movement representation `{id, productId, type, quantity, stockLevelAfter, note, recordedAt, recordedBy: {id, name}}`.
- **Products module.** The Stock Level in the Product representation now comes from the latest Stock Movement of the Product.
- **Route** `POST /products/:id/receipts` (Admin, Worker). Order of checks: Session, Product exists (`404`), body (`400`), limit (`409`). Body `{quantity, note?}`, strict. The recorder is the Session's Employee and the time is the app's clock.
- **README.** The endpoint, the Stock Movement representation, the quantity rules and limits, `409 stock_limit_exceeded`, and the new modules in the project layout.

## Acceptance criteria

All checks go through the HTTP seam of the spec: Supertest against `createApp` with `createTestContext()`, the test clock and `loginAs(ctx, role)`. Products and Receipts are created only through the API.

- [ ] Without a Session, `POST /products/:id/receipts` answers `401`.
- [ ] An Admin and a Worker each record a Receipt: `201` with the Stock Movement representation, `type` `receipt`, `quantity` as sent, `recordedBy` the signed-in Employee's id and name, and `recordedAt` the test clock's time in ISO 8601 UTC.
- [ ] `stockLevelAfter` is the previous Stock Level plus the quantity, and `GET /products/:id` and `GET /products` then show that Stock Level.
- [ ] Two Receipts of `0.1 kg` and `0.2 kg` give a `stockLevelAfter` and a Stock Level of exactly `0.3`.
- [ ] `0.001 kg` and `3 pcs` pass. `0.0001 kg`, `0.2501 kg`, `1.5 pcs` and `0.5 pack` answer `400 validation_error` with `field` `quantity`; no Stock Movement is recorded and the Stock Level is unchanged.
- [ ] A quantity of 0, a negative quantity, a string such as `"5"` and a missing quantity answer `400`. Exactly 1,000,000 passes; `1000000.001 kg` answers `400`.
- [ ] The note is trimmed. An empty or whitespace-only note, `"note": null` and a missing note all give `"note": null`. A number as note answers `400`. 500 code points pass and 501 fail, also with Cyrillic and emoji.
- [ ] A body with `recordedBy`, `recordedAt`, `stockLevelAfter` or any other unknown field answers `400 validation_error` with `"Unknown field"`.
- [ ] A Product that does not exist, and a Product id `abc`, `0`, `-1` or `1.5`, answer `404 not_found`, also with an invalid or malformed JSON body. An anonymous malformed JSON body answers `401`.
- [ ] 1000 Receipts of 1,000,000 pcs all answer `201`, and the last one has `stockLevelAfter` 1000000000. One more Receipt of 1 pcs answers `409 {"error":"stock_limit_exceeded","stockLevel":1000000000}`, and `GET /products/:id` still shows 1000000000. (If this test is too slow, discuss it with the user; do not replace it with direct database writes without agreement.)
- [ ] When the test closes its in-memory database, a Receipt request with a valid Session answers `500 {"error":"internal_error"}` without an error message or stack trace.
- [ ] Code review: the Receipt runs in one `BEGIN IMMEDIATE` transaction with no asynchronous step inside it; the Stock Movement id uses `AUTOINCREMENT`; the `(product_id, id)` index exists; the quantity conversion does not round.
- [ ] `npm test` and `npm run typecheck` pass.
