# 04: Record Write-offs with concurrency protection

**Status:** ready-for-agent

**Spec:** `.scratch/warehouse/spec.md`

**Blocked by:** 03 (Stock Movement history with cursor paging)

**User stories:** 17, 18, 19, 20, 21 (Write-off), 22, 23, 24, 25, 26, 27, 30, 31, 40, 41, 42, 45 (Write-off)

## What to build

An Admin or a Worker records a Write-off of a quantity of a Product. A Write-off for more than the current Stock Level is refused with the current Stock Level in the answer and changes nothing. A Write-off can take the Stock Level to exactly zero. Several Write-offs recorded at the same moment never take the Stock Level below zero together.

## Scope

- **Stock module.** Records a Write-off in the same kind of `BEGIN IMMEDIATE` transaction as a Receipt: read the current Stock Level, refuse with `insufficient_stock` and the current Stock Level when the quantity is greater, otherwise compute the Stock Level after and insert. No asynchronous step inside the transaction (ADR 0005).
- **Route** `POST /products/:id/write-offs` (Admin, Worker). Order of checks: Session, Product exists (`404`), body (`400`), Stock Level (`409`). Body `{quantity, note?}`, strict, with the same quantity and note rules as a Receipt.
- **Tests with two connections.** A test helper that creates a temporary SQLite file with the real migrations applied, builds two apps with `createApp` on it (each with its own connection, light hashing parameters), and removes the file afterwards, as in `tests/admin-cli.sequential.test.ts`. This test belongs to the normal Vitest project, not the sequential one.
- **README.** The endpoint and `409 insufficient_stock`.

## Acceptance criteria

All checks go through the HTTP seam of the spec: Supertest against `createApp`, with `createTestContext()` or, for the two-connection test, two apps on one temporary SQLite file. Products and Stock Movements are created only through the API.

- [ ] Without a Session, `POST /products/:id/write-offs` answers `401`.
- [ ] An Admin and a Worker each record a Write-off: `201` with the Stock Movement representation, `type` `write_off`, `stockLevelAfter` the previous Stock Level minus the quantity, `recordedBy` the signed-in Employee and `recordedAt` the test clock's time.
- [ ] `GET /products/:id` shows the new Stock Level, and the history shows the Write-off with `type` `write_off`. The `stockLevelAfter` chain of the history holds with Receipts and Write-offs mixed.
- [ ] A Write-off greater than the Stock Level answers `409 {"error":"insufficient_stock","stockLevel":<current>}`. Afterwards `GET /products/:id` shows the same Stock Level, and the history has the same number of items and the same newest item.
- [ ] A Write-off on a new Product answers `409 insufficient_stock` with `stockLevel` 0.
- [ ] A Write-off equal to the Stock Level answers `201` with `stockLevelAfter` 0.
- [ ] After Receipts of `0.1 kg` and `0.2 kg`, a Write-off of `0.301 kg` answers `409` with `stockLevel` `0.3`, and a Write-off of `0.3 kg` answers `201` with `stockLevelAfter` exactly `0`.
- [ ] The quantity rules match the Receipt: `1.5 pcs`, `0.2501 kg`, 0, negative numbers, strings and `1000000.001 kg` answer `400`; exactly 1,000,000 passes (with enough Stock Level).
- [ ] The note rules match the Receipt (trimmed; empty, whitespace-only, `null` and missing give `null`; 500 code points pass, 501 fail).
- [ ] Unknown body fields, including `recordedBy`, `recordedAt` and `stockLevelAfter`, answer `400 validation_error`.
- [ ] A Product that does not exist, and a Product id `abc`, `0`, `-1` or `1.5`, answer `404 not_found`, also with an invalid or malformed JSON body.
- [ ] **Concurrency, one app.** A Product with a Stock Level of 10 pcs; 15 Write-offs of 1 pcs sent at once with `Promise.all`. Exactly 10 answer `201` and 5 answer `409 insufficient_stock`. The final Stock Level is 0. The history has exactly 10 Write-offs, with `stockLevelAfter` values 9 down to 0, each exactly once.
- [ ] **Concurrency, two connections.** Two apps on one temporary SQLite file. Receipts and Write-offs for the same Product alternate between the apps. Each response's `stockLevelAfter` follows from the previous Stock Movement, whichever app recorded it. A Write-off through one app for more than the Stock Level left by the other app answers `409`. Both apps then show the same Stock Level and the same history. The temporary file is removed after the test.
- [ ] Code review: the Write-off runs in one `BEGIN IMMEDIATE` transaction with no asynchronous step inside it. The concurrency tests do not prove protection against a real race between separate processes (see the spec's limits of these tests).
- [ ] `npm test` and `npm run typecheck` pass.
