# 05: Edit Products

**Status:** ready-for-agent

**Spec:** `.scratch/warehouse/spec.md`

**Blocked by:** 02 (Record Receipts), 03 (Stock Movement history with cursor paging)

**User stories:** 7, 8, 9, 10, 11, 12, 13, 14, 15 (edit), 40, 41, 42

## What to build

An Admin changes a Product's name, SKU or Unit. The Unit can change only while the Product has no Stock Movements, so the meaning of its history never changes. An edit applies all its fields or none. A Worker cannot edit Products.

## Scope

- **Products module.** Updates a Product from any of `name`, `sku`, `unit`, at least one, with the same rules as creation. The Product's own SKU in another letter case is not a conflict and updates how the SKU is written. A Unit equal to the current Unit is not a change. A real Unit change checks for Stock Movements and updates the Product in one `BEGIN IMMEDIATE` transaction (ADR 0005). If both conflicts apply, `sku_taken` answers first. On any error nothing changes.
- **Route** `PATCH /products/:id` (Admin). Order of checks: Session (`401`), Role (`403`), Product exists (`404`), body (`400`), conflicts (`409`). Body strict; an empty object answers `400` with `field` `body`. Success answers `200` with the Product representation.
- **README.** The endpoint and `409 unit_locked`.

## Acceptance criteria

All checks go through the HTTP seam of the spec: Supertest against `createApp` with `createTestContext()` and `loginAs(ctx, role)`. Products and Stock Movements are created only through the API.

- [ ] Without a Session, `PATCH /products/:id` answers `401`.
- [ ] A Worker gets `403`, also with an invalid body, a malformed JSON body or a Product id that does not exist.
- [ ] An Admin changes the name, the SKU and the Unit one at a time and all at once: `200` with the updated representation, and `GET /products/:id` shows the change. Name and SKU are trimmed, with the same length rules as creation.
- [ ] An empty body answers `400 validation_error` with `field` `body`. Unknown fields, wrong types, an unknown Unit and too long or empty values answer `400` with the field names.
- [ ] Another Product's SKU, in any letter case, answers `409 sku_taken`.
- [ ] The Product's own SKU in another letter case answers `200` with the new spelling. Afterwards `POST /products` with the old spelling still answers `409 sku_taken`.
- [ ] A Unit change for a Product without Stock Movements answers `200`.
- [ ] After a Receipt, a Unit change answers `409 {"error":"unit_locked"}`, and `GET /products/:id` still shows the old Unit.
- [ ] After a Receipt, a body with the current Unit (alone or with a new name) answers `200`.
- [ ] A body that takes another Product's SKU and changes the Unit of a Product with Stock Movements answers `409 sku_taken`.
- [ ] A refused edit with several fields (for example a new name with a locked Unit change, or a new name with a taken SKU) changes none of them: `GET /products/:id` shows the Product as before.
- [ ] A Product that does not exist, and a Product id `abc`, `0`, `-1` or `1.5`, answer `404 not_found` for an Admin, also with an invalid body.
- [ ] Renaming a Product and changing its SKU do not change its history: `GET /products/:id/movements` returns the same items before and after the `PATCH`.
- [ ] Code review: a Unit change checks for Stock Movements and updates the Product in one `BEGIN IMMEDIATE` transaction with no asynchronous step inside it.
- [ ] `npm test` and `npm run typecheck` pass.
