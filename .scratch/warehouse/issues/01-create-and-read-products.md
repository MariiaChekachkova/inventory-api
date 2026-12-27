# 01: Create and read Products

**Status:** ready-for-agent

**Spec:** `.scratch/warehouse/spec.md`

**Blocked by:** None (can start immediately)

**User stories:** 1, 2, 3, 4, 5, 6, 15 (create), 32, 33, 34, 40, 41, 42

## What to build

An Admin creates Products with a name, a SKU and a Unit. Every signed-in Employee can list all Products and read one Product, each with its Stock Level. There are no Stock Movements yet, so every Stock Level is 0. A Worker cannot create Products, and an anonymous caller gets nothing.

## Scope

- **Schema.** The Product table from the spec (id, name, SKU as entered, unique SKU key lower-cased in JavaScript, Unit with a check constraint, created-at), in a generated and committed migration (ADR 0001).
- **Products module.** Create a Product, find one, list all, build the Product representation `{id, name, sku, unit, stockLevel, createdAt}`. Validation and normalization of name, SKU and Unit. `sku_taken` comes from the unique index on the SKU key. The Stock Level is 0 for every Product in this ticket; ticket 02 reads it from the latest Stock Movement.
- **Products router**, mounted after the authentication middleware:
  - `POST /products` (Admin): Role guard, then the route's JSON parser, then validation. Body `{name, sku, unit}`, strict.
  - `GET /products` (Admin, Worker): JSON array, sorted by name case-insensitively for ASCII letters, then by SKU key, then by id.
  - `GET /products/:id` (Admin, Worker).
  - A Product id that is not a positive integer in decimal digits answers `404 not_found`, like an id that does not exist.
  - Query strings on these endpoints are ignored.
- **README.** The new endpoints, the Product representation, `404 not_found`, `409 sku_taken`, the validation rules, and the new modules in the project layout.

## Acceptance criteria

All checks go through the HTTP seam of the spec: Supertest against `createApp` with `createTestContext()`, the test clock and `loginAs(ctx, role)`. Products are created only through `POST /products`.

- [ ] Without a Session, `POST /products`, `GET /products` and `GET /products/:id` answer `401 {"error":"unauthorized"}`.
- [ ] An Admin's `POST /products` answers `201` with the Product representation: `stockLevel` 0 and `createdAt` equal to the test clock's time in ISO 8601 UTC.
- [ ] Name and SKU are trimmed. The SKU keeps the letter case it was entered in (`Sug-1` is returned as `Sug-1`) in the `201` response, in `GET /products/:id` and in `GET /products`.
- [ ] Each Unit in the list (`pcs`, `kg`, `g`, `l`, `ml`, `m`, `pack`) is accepted. An unknown Unit and a Unit in another letter case (`KG`) answer `400 validation_error` with `field` `unit`.
- [ ] Missing fields, wrong types and unknown fields answer `400 validation_error`, with each failing field in `details` (`"Unknown field"` for unknown ones).
- [ ] Length limits are counted in code points after trimming: a name of 200 passes and 201 fails, a SKU of 64 passes and 65 fails, also with non-ASCII text. An empty or whitespace-only name or SKU fails.
- [ ] A SKU that another Product has in another letter case answers `409 {"error":"sku_taken"}`, also for a non-ASCII SKU (for example Cyrillic `АБВ-1` and `абв-1`).
- [ ] Two Products may have the same name.
- [ ] Two concurrent `POST /products` with the same SKU give one `201` and one `409 sku_taken`, and `GET /products` contains only one of them.
- [ ] A Worker's `POST /products` answers `403 {"error":"forbidden"}`, also with an invalid body or a malformed JSON body. An anonymous malformed JSON body answers `401`; an Admin's answers `400 validation_error` with `field` `body`.
- [ ] `GET /products` answers `200` with all Products for an Admin and for a Worker, sorted `apple` before `Banana` before `cherry`, and Products with the same name by SKU. An empty database answers `[]`.
- [ ] `GET /products/:id` answers `200` with the Product for an Admin and for a Worker.
- [ ] `GET /products/:id` answers `404 {"error":"not_found"}` for an id that does not exist and for `abc`, `0`, `-1` and `1.5`.
- [ ] `GET /products?x=1` and `GET /products/:id?x=1` answer `200`.
- [ ] `npm test` and `npm run typecheck` pass.
