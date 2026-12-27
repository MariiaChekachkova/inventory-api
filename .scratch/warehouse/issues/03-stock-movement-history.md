# 03: Stock Movement history with cursor paging

**Status:** ready-for-agent

**Spec:** `.scratch/warehouse/spec.md`

**Blocked by:** 02 (Record Receipts)

**User stories:** 35, 36, 37, 38, 39, 40, 42, 43

## What to build

An Admin or a Worker reads the history of Stock Movements of one Product, newest first, in pages with a cursor. Each entry shows its type, quantity, Stock Level after it, note, time and recorder. Stock Movements cannot be changed or deleted through the API, and Products cannot be deleted.

## Scope

- **Stock module.** Reads one page of a Product's Stock Movements: id less than `before` (all, if missing), sorted by id descending, at most `limit`, plus whether more exist.
- **Route** `GET /products/:id/movements` (Admin, Worker). Order of checks: Session, Product exists (`404`), query (`400`). Query: `limit` integer 1 to 200, default 50; `before` positive integer, optional. Any other value, a repeated parameter or an unknown parameter answers `400 validation_error` with the parameter name as `field`. Answer `200 {"items": [...], "nextCursor": <id or null>}`. `nextCursor` is the id of the last item when more Stock Movements exist after it, otherwise `null`. A `before` that matches no Stock Movement is only an upper bound.
- **No routes** to change or delete a Stock Movement or to delete a Product.
- **README.** The endpoint, its query parameters and response, and the immutability rule.

## Acceptance criteria

All checks go through the HTTP seam of the spec: Supertest against `createApp` with `createTestContext()`, the test clock and `loginAs(ctx, role)`. Products and Stock Movements are created only through the API.

- [ ] Without a Session, `GET /products/:id/movements` answers `401`.
- [ ] An Admin and a Worker each get `200`. A Product with no Stock Movements answers `{"items":[],"nextCursor":null}`.
- [ ] Items are newest first (id descending), and each has every field of the Stock Movement representation with the values recorded.
- [ ] The `stockLevelAfter` of each item equals the next older item's `stockLevelAfter` plus its quantity (Receipts only in this ticket; ticket 04 adds Write-offs).
- [ ] Without `limit`, at most 50 items are returned. `limit=200` passes.
- [ ] `limit` of `0`, `201`, `abc` and `1.5`, a repeated `limit`, `before` of `0` and `abc`, and an unknown parameter each answer `400 validation_error` with the parameter name as `field`.
- [ ] Following `nextCursor` as `before` returns every Stock Movement exactly once; the last page has `nextCursor` `null`. When exactly `limit` Stock Movements exist, one request returns them all with `nextCursor` `null`.
- [ ] Stock Movements recorded while paging do not appear on later pages and do not shift them.
- [ ] A `before` that matches no Stock Movement (for example a very large id) returns the Stock Movements with a smaller id.
- [ ] Stock Movements of another Product never appear.
- [ ] A Product that does not exist, and a Product id `abc`, `0`, `-1` or `1.5`, answer `404 not_found`, also with invalid query parameters.
- [ ] A Receipt refused with `400 validation_error` (for example `0.0001 kg`, `1.5 pcs` or an unknown field) or with `409 stock_limit_exceeded` adds no item to the history: the number of items and the newest item are the same before and after it.
- [ ] With a Session, `PATCH`, `PUT` and `DELETE` on `/products/:id/movements/:movementId` and `DELETE /products/:id` answer `404`, and afterwards the history and `GET /products/:id` are unchanged.
- [ ] `npm test` and `npm run typecheck` pass.
