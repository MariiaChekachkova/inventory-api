# Warehouse

Status: ready-for-agent

## Problem Statement

Employees can sign in, but the API knows nothing about the goods in the warehouse. The shop cannot record which Products it keeps, what comes into the warehouse and what leaves it, or how much of each Product is there now. It cannot see who brought goods in or took them out, and nothing stops someone from recording that more goods left the warehouse than it ever had.

## Solution

An Admin keeps a list of Products. Each Product has a name, a SKU and a Unit. Admins and Workers record Receipts, which bring a quantity of a Product into the warehouse, and Write-offs, which take a quantity out. Each Stock Movement records who recorded it and when, and it can never be changed or deleted afterwards. A mistake is corrected with an opposite Stock Movement.

Every Employee can see the current Stock Level of all Products and the full history of Stock Movements of one Product, newest first, with the Stock Level after each Stock Movement. A new Product starts with a Stock Level of zero. The Stock Level changes only through Stock Movements and is never negative: a Write-off for more than the current Stock Level is refused, even when several Employees record Write-offs at the same moment.

## User Stories

1. As an Admin, I want to create a Product with a name, a SKU and a Unit, so that the warehouse can track it.
2. As an Admin, I want a new Product to start with a Stock Level of zero, so that every quantity in the warehouse is explained by a Stock Movement.
3. As an Admin, I want the API to refuse a SKU that another Product already has, in any letter case, so that a SKU always identifies exactly one Product.
4. As an Admin, I want spaces around a name or SKU to be removed, so that `" SUG-1 "` and `"SUG-1"` are the same SKU.
5. As an Admin, I want to choose the Unit from a fixed list (pcs, kg, g, l, ml, m, pack), so that the same Unit is never spelled in several ways.
6. As an Admin, I want two Products to be allowed the same name, so that similar goods with different SKUs can be kept.
7. As an Admin, I want to rename a Product, so that I can fix a typo or follow a supplier's new naming.
8. As an Admin, I want to change a Product's SKU, so that I can fix a wrong SKU.
9. As an Admin, I want to change only the letter case of a Product's own SKU, so that I can fix how it is written without a conflict with itself.
10. As an Admin, I want to change a Product's Unit while it has no Stock Movements, so that I can fix a Unit chosen by mistake.
11. As an Admin, I want the API to refuse a Unit change once the Product has Stock Movements, so that "10" in its history never changes meaning from 10 pcs to 10 kg.
12. As an Admin, I want sending the current Unit again not to count as a change, so that a form that sends all fields still works for a Product with Stock Movements.
13. As an Admin, I want an edit with several fields to apply all of them or none, so that a refused edit never leaves the Product half-changed.
14. As an Admin, I want an empty edit request to be refused, so that a client bug is visible.
15. As a Worker, I want to be refused when I try to create or edit a Product, so that only Admins manage the Product list.
16. As an Admin or a Worker, I want to record a Receipt of a quantity of a Product, so that the Stock Level shows what came into the warehouse.
17. As an Admin or a Worker, I want to record a Write-off of a quantity of a Product, so that the Stock Level shows what left the warehouse.
18. As an Admin or a Worker, I want to add an optional note to a Stock Movement, such as "damaged" or "corrects movement #12", so that others understand why it was recorded.
19. As an Admin or a Worker, I want a Write-off for more than the current Stock Level to be refused with the current Stock Level in the answer, so that I can see how much I can write off.
20. As an Admin or a Worker, I want to write off the whole Stock Level down to exactly zero, so that I can empty the warehouse of a Product.
21. As an Admin or a Worker, I want a refused Stock Movement to change nothing, so that the Stock Level and the history stay correct.
22. As an Admin or a Worker, I want two Write-offs recorded at the same moment never to take the Stock Level below zero together, so that the rule holds under concurrent use.
23. As an Admin or a Worker, I want to record fractional quantities with up to three decimal places for kg, g, l, ml and m, so that I can record 0.25 kg.
24. As an Admin or a Worker, I want a quantity in pcs or pack to be a whole number, so that nobody records half a piece.
25. As an Admin or a Worker, I want a quantity with too many decimal places to be refused rather than rounded, so that the recorded quantity is exactly what I sent.
26. As an Admin or a Worker, I want fractional quantities to add up exactly (0.1 + 0.2 = 0.3), so that rounding errors never block a valid Write-off or allow an invalid one.
27. As an Admin or a Worker, I want a quantity of zero, a negative quantity or a quantity above 1,000,000 to be refused, so that obvious input errors do not reach the history.
28. As an Admin or a Worker, I want a Receipt that would raise the Stock Level above 1,000,000,000 to be refused, so that the Stock Level always stays exact.
29. As an Admin or a Worker, I want a Receipt that brings the Stock Level to exactly 1,000,000,000 to be accepted, so that the limit itself is usable.
30. As an Admin or a Worker, I want the API to record me as the author of my Stock Movement from my Session, so that nobody can record a Stock Movement in someone else's name.
31. As an Admin or a Worker, I want the time of a Stock Movement to be the server's time of recording, so that nobody can backdate a Stock Movement.
32. As an Admin or a Worker, I want to see all Products with their current Stock Level, including Products with zero, so that I know what the warehouse holds.
33. As an Admin or a Worker, I want the Product list sorted by name and then by SKU, so that I can find a Product quickly.
34. As an Admin or a Worker, I want to see one Product with its current Stock Level, so that I can check it before a Write-off.
35. As an Admin or a Worker, I want to see the history of Stock Movements of one Product, newest first, so that I can see what happened recently.
36. As an Admin or a Worker, I want each history entry to show its type, quantity, Stock Level after it, note, time and the Employee who recorded it, so that every change can be traced.
37. As an Admin or a Worker, I want the history in pages with a cursor, so that a long history loads quickly and new Stock Movements do not shift the pages I am reading.
38. As an Admin or a Worker, I want invalid paging parameters to be refused with a validation error, so that a client bug is visible.
39. As an Admin or a Worker, I want Stock Movements never to be changed or deleted, so that the history is trustworthy.
40. As an Admin or a Worker, I want a request for a Product that does not exist to answer "not found", so that I know the Product id is wrong.
41. As an Admin or a Worker, I want unknown fields in a request body to be refused, so that a typo in a field name is not silently ignored.
42. As an anonymous caller, I want every warehouse endpoint to answer `401`, so that nobody outside the shop can read or change the warehouse.
43. As an Admin, I want a Product never to be deleted, so that its history is never lost.
44. As a developer, I want quantities stored as integer thousandths, so that sums are exact (ADR 0004).
45. As a developer, I want the Stock Level check and the insert of a Stock Movement to run in one transaction that holds the write lock, so that two processes on the same database cannot both pass the check (ADR 0005).

## Implementation Decisions

### Decisions recorded elsewhere

- `GLOSSARY.md` defines Product, SKU, Unit, Stock Movement, Receipt, Write-off and Stock Level, and the warehouse rights of Admin and Worker. Use these terms in code, tests and docs. Do not use "inventory" for the Stock Level.
- ADR 0004 records that every quantity is stored as an integer number of thousandths, and that the API uses plain JSON numbers.
- ADR 0005 records that the current Stock Level is the stored Stock Level after the latest Stock Movement, that recording a Stock Movement and changing a Product's Unit each run in one `BEGIN IMMEDIATE` transaction, `AUTOINCREMENT` ids for Stock Movements, and the `(product_id, id)` index.
- ADR 0001 applies: the schema change is a generated and committed migration.
- The conventions of the employee-auth feature apply unchanged: protection by default, the Role guard before the route's JSON parser, strict zod schemas, the error handlers for parser errors and unexpected errors, ISO 8601 UTC timestamps in responses, and "`GET` requests never change business data".

### Modules

- **Quantity module.** A deep module with a small interface. It converts an API quantity for a given Unit into integer thousandths, or reports why it is invalid. It converts stored thousandths back into a JSON number. The conversion is exact: it works from the number's decimal representation, never by multiplying a floating-point number by 1000 and rounding. It holds the decimal places allowed per Unit (0 for pcs and pack, 3 for the others), the limit of one Stock Movement (1,000,000) and the limit of the Stock Level (1,000,000,000). The Unit list itself stays in `src/db/schema.ts`, next to the check constraint that uses it; the Quantity module keys its decimal places by that list, so the type checker requires an entry for every Unit.
- **Products module.** Owns the Product table. Creates a Product, updates a Product, finds one Product with its Stock Level, lists all Products with their Stock Levels, and builds the Product representation. It validates and normalizes names, SKUs and Units. It reports `sku_taken` when the unique index rejects a SKU, which also covers two simultaneous requests. It reports `unit_locked` when a Unit change is asked for a Product that has Stock Movements.
- **Stock module.** Owns the Stock Movement table. Records a Receipt or a Write-off for a Product and an Employee: in one `BEGIN IMMEDIATE` transaction it reads the current Stock Level, checks the limits, computes the Stock Level after the Stock Movement and inserts the row. It reports `insufficient_stock` or `stock_limit_exceeded` with the current Stock Level. It also reads one page of a Product's history and builds the Stock Movement representation. It is the only code that writes Stock Movements, and it has no function that changes or deletes one.
- **Products routes.** All warehouse endpoints, in one router mounted after the authentication middleware. Admin-only routes use the existing Role guard. Each route that accepts a body attaches its own JSON parser after the Role guard.
- **README.** Document the new endpoints, error bodies, quantity rules and limits, and the new modules in the project layout, in the style of the existing API section.

### Schema

Two new tables, added through one generated and committed migration (ADR 0001). Timestamps are integer milliseconds since the Unix epoch, as in the existing tables.

- **Product**: integer id (auto-increment); name (text); SKU as entered after trimming (text), shown in responses; SKU key (text, unique), the SKU trimmed and lower-cased in JavaScript, so uniqueness ignores letter case for all scripts, not only ASCII; Unit (text, one of the Unit list, enforced by a check constraint); created-at timestamp.
- **Stock Movement**: integer id with `AUTOINCREMENT`, so an id is never reused and the highest id is always the latest Stock Movement (ADR 0005); Product id (foreign key to Product); type (text, `receipt` or `write_off`, check constraint); quantity in thousandths (integer, check: greater than 0 and at most 1,000,000,000); Stock Level after, in thousandths (integer, check: from 0 to 1,000,000,000,000); note (text, nullable); Employee id of the recorder (foreign key to Employee); recorded-at timestamp.
- An index on Stock Movement `(product_id, id)`.

The check constraints are a second line of defense. The application checks every rule before it writes, and the error responses come from the application, not from a failed constraint.

The current Stock Level of a Product is the Stock Level after its Stock Movement with the highest id, or 0 if it has none. There is no stock column on the Product.

### Business rules

- A new Product has a Stock Level of 0. Only Stock Movements change it.
- A Stock Movement has a quantity greater than 0 and at most 1,000,000 in the Product's Unit.
- A Write-off is refused when its quantity is greater than the current Stock Level. A Write-off equal to the Stock Level is allowed and leaves 0.
- A Receipt is refused when it would make the Stock Level greater than 1,000,000,000. A Receipt that makes it exactly 1,000,000,000 is allowed.
- A refused Stock Movement changes nothing: no row is inserted and the Stock Level stays the same.
- Stock Movements are never changed or deleted. There is no endpoint for it. A mistake is corrected with an opposite Stock Movement.
- The recorder of a Stock Movement is the Employee of the request's Session. A request body cannot name another Employee.
- The time of a Stock Movement is the app's clock at the moment of recording. A request body cannot set it.
- A Product is never deleted.
- A Product's Unit can change only while the Product has no Stock Movements.

### Atomicity and concurrency

- Recording a Stock Movement runs in one transaction started with `BEGIN IMMEDIATE`: read the current Stock Level, check the limit, compute the Stock Level after, insert the row, commit. The write lock is taken before the read, so no other connection or process can record a Stock Movement for any Product between the read and the insert. Check the installed Drizzle and better-sqlite3 versions and their docs for how to start an immediate transaction.
- Any error inside the transaction rolls it back. Nothing is written for a refused or failed Stock Movement.
- No `await` or other asynchronous step runs inside the transaction.
- A Product edit that changes the Unit checks for Stock Movements and updates the Product in the same `BEGIN IMMEDIATE` transaction, so a Stock Movement recorded at the same moment cannot slip in between the check and the update.
- The SKU uniqueness rule is decided by the unique index on the SKU key, so of two simultaneous requests with the same SKU one succeeds and the other gets `409 sku_taken`.

### Validation rules

All body schemas are strict: an unknown field answers `400 validation_error` with `"Unknown field"` for that field, as in the existing validation helper.

- **Name**: a string, trimmed, 1 to 200 characters counted as Unicode code points. Not unique.
- **SKU**: a string, trimmed, 1 to 64 characters counted as Unicode code points. Unique among all Products, ignoring letter case.
- **Unit**: one of `pcs`, `kg`, `g`, `l`, `ml`, `m`, `pack`. Exact lower-case values.
- **Quantity**: a JSON number (a string such as `"5"` is refused), greater than 0, at most 1,000,000. For `pcs` and `pack`: a whole number. For the other Units: at most three decimal places. A quantity with more decimal places is refused, never rounded.
- **Note**: optional; a string or `null`. Trimmed. An empty string after trimming, `null` and a missing field are stored as `null`. At most 500 characters, counted as Unicode code points after trimming.
- **Product id in the path**: a positive integer in decimal digits. Any other value answers `404 not_found`, as an id that does not exist.
- **Paging parameters of the history**: `limit` is an integer from 1 to 200, default 50; `before` is a positive integer, optional. Both are written in decimal digits without a leading zero, as the Product id in the path: `limit=050` and `before=01` are refused. A `before` greater than `Number.MAX_SAFE_INTEGER` (9007199254740991) is valid and works as that value: every Stock Movement id is smaller, so all Stock Movements of the Product are returned. Any other value, a repeated parameter or an unknown query parameter answers `400 validation_error` with the parameter name as `field`. Endpoints that define no query parameters ignore the query string.

### API contract

The Product representation:

```json
{"id":1,"name":"Sugar","sku":"SUG-1","unit":"kg","stockLevel":12.5,"createdAt":"2026-03-01T10:00:00.000Z"}
```

The Stock Movement representation:

```json
{"id":7,"productId":1,"type":"receipt","quantity":2.5,"stockLevelAfter":12.5,"note":null,"recordedAt":"2026-03-01T10:00:00.000Z","recordedBy":{"id":2,"name":"Will Worker"}}
```

`type` is `receipt` or `write_off`. Quantities and Stock Levels are JSON numbers in the Product's Unit. `recordedBy.name` is the Employee's current name.

New error bodies, in addition to the existing ones:

- `404 {"error":"not_found"}`: the Product does not exist.
- `409 {"error":"sku_taken"}`: another Product has this SKU, in any letter case.
- `409 {"error":"unit_locked"}`: the Unit change is refused because the Product has Stock Movements.
- `409 {"error":"insufficient_stock","stockLevel":3.5}`: the Write-off is greater than the current Stock Level, which is given.
- `409 {"error":"stock_limit_exceeded","stockLevel":999999999.5}`: the Receipt would make the Stock Level greater than 1,000,000,000; the current Stock Level is given.

Endpoints. Every one requires a Session. The checks run in this order, and the first failure answers: Session (`401`), Role (`403`), Product exists (`404`), body or query (`400`), business rules (`409`). A malformed JSON body is a `400` only at the body step.

- `POST /products` (Admin). Body `{name, sku, unit}`, all required. `201` with the Product representation (`stockLevel` 0). Errors: `400`, `409 sku_taken`.
- `PATCH /products/:id` (Admin). Body: any of `name`, `sku`, `unit`, at least one; an empty object answers `400` with `field` `body`. A Unit equal to the current Unit is not a change and never answers `unit_locked`. The Product's own SKU in another letter case is not `sku_taken`; it updates how the SKU is written. If both conflicts apply, `sku_taken` answers first. On any error nothing changes. `200` with the Product representation.
- `GET /products` (Admin, Worker). `200` with a JSON array of all Product representations, including Products with a Stock Level of 0. Sorted by name, case-insensitively for ASCII letters, then by SKU key, then by id. No paging, search or filters.
- `GET /products/:id` (Admin, Worker). `200` with the Product representation, or `404`.
- `POST /products/:id/receipts` (Admin, Worker). Body `{quantity, note?}`. `201` with the Stock Movement representation. Errors: `404`, `400`, `409 stock_limit_exceeded`.
- `POST /products/:id/write-offs` (Admin, Worker). Body `{quantity, note?}`. `201` with the Stock Movement representation. Errors: `404`, `400`, `409 insufficient_stock`.
- `GET /products/:id/movements?limit=&before=` (Admin, Worker). `200 {"items":[...],"nextCursor":123}`. `items` are Stock Movement representations with id less than `before` (all, if `before` is missing), sorted by id descending, at most `limit`. `nextCursor` is the id of the last item when more Stock Movements exist after it, otherwise `null`. A `before` that is not the id of an existing Stock Movement is not an error; it is only the upper bound. A Product with no Stock Movements answers `{"items":[],"nextCursor":null}`.

There are no endpoints to delete a Product or to change or delete a Stock Movement. With a Session, such requests answer `404` like any unknown path.

## Testing Decisions

A good test checks behavior a caller can observe through the API: status codes, response bodies, and what later requests show, for example the Stock Level in `GET /products/:id` and the entries in `GET /products/:id/movements`. Tests do not check internal functions, the exact SQL, the transaction mode or the schema. Tests do not read the database directly to check results; the API shows every result that matters.

Prior art: `tests/employees-api.test.ts` and `tests/auth.test.ts` (HTTP through `createApp` with Supertest, `createTestContext()`, `loginAs(ctx, role)`); `tests/admin-cli.sequential.test.ts` for a temporary SQLite file per test.

### Testing seams

This is the only seam. Do not add others without asking.

1. **HTTP through `createApp` with Supertest**, using the existing test infrastructure:
   - `createTestContext()`: a fresh in-memory SQLite database with the real migrations, and light hashing parameters;
   - the test clock, to check `recordedAt` and `createdAt` exactly;
   - `loginAs(ctx, role)` to get an Admin's or a Worker's cookie.

   Tests create Products and Stock Movements only through the API (`POST /products`, `POST /products/:id/receipts`, `POST /products/:id/write-offs`), never by writing to the database. Small helpers in the test helpers file that call these endpoints are allowed. There are no unit tests of the quantity conversion: every quantity case goes through HTTP.

   The concurrency test with two connections uses the same seam with a different database: two apps built with `createApp`, each with its own connection to one temporary SQLite file with the real migrations applied. The file is created for each test and removed afterwards, as in `tests/admin-cli.sequential.test.ts`. This test uses light hashing parameters, so it does not belong to the sequential project.

### What to test

- **Access.** Without a Session every warehouse endpoint answers `401`. A Worker gets `403` for `POST /products` and `PATCH /products/:id`, also with an invalid body and also for a Product id that does not exist (Role comes before `404` and `400`). A Worker can list and read Products, record Receipts and Write-offs and read the history.
- **Order of checks.** For a missing Product an Admin gets `404` even with an invalid body. A malformed JSON body gives `401` anonymously, `403` for a Worker on Admin routes, `404` for a missing Product, and `400` otherwise. A Product id that is not a positive integer in decimal digits (`abc`, `0`, `-1`, `1.5`) gives `404 not_found` on every endpoint with an id: `GET` and `PATCH /products/:id`, both Stock Movement endpoints and the history; for an Admin, the `PATCH` gives `404` even with an invalid body.
- **Create Product.** `201` with the representation and `stockLevel` 0; name and SKU are trimmed; the SKU keeps the letter case it was entered in (`Sug-1` is returned as `Sug-1`), also in `GET /products/:id` and `GET /products`; each Unit in the list is accepted; an unknown Unit, a wrong-case Unit, missing fields, wrong types, unknown fields, an empty or too long name or SKU (limits in code points: 200 and 64 pass, 201 and 65 fail, including non-ASCII text) give `400` with the field names; a duplicate SKU in another letter case, including a non-ASCII SKU, gives `409 sku_taken`; two Products may share a name; two concurrent creates with the same SKU give one `201` and one `409`, and the list contains only one of them.
- **Edit Product.** Name, SKU and Unit change; one field at a time and several at once; an empty body gives `400`; unknown fields give `400`; another Product's SKU gives `409 sku_taken`; the Product's own SKU in another letter case gives `200` and the new spelling, and afterwards a create with the old spelling still gives `409 sku_taken`; a body that both takes another Product's SKU and changes the Unit of a Product with Stock Movements gives `409 sku_taken`, and nothing changes; a Unit change without Stock Movements gives `200`; a Unit change with Stock Movements gives `409 unit_locked`; the same Unit with Stock Movements gives `200`; a refused edit with several fields changes none of them; a rename does not change any history entry.
- **Read Products.** `GET /products` lists all Products, including those with Stock Level 0, sorted by name case-insensitively for ASCII letters (`apple` before `Banana` before `cherry`), and Products with the same name by SKU key; an unknown query parameter, for example `GET /products?x=1` or `GET /products/:id?x=1`, is ignored and answers `200`; `GET /products/:id` shows the current Stock Level; a missing id gives `404`.
- **Receipt and Write-off.** `201` with the representation; `stockLevelAfter` is correct; `recordedBy` is the signed-in Employee with id and name; `recordedAt` is the test clock's time; a `recordedBy`, `recordedAt` or `stockLevelAfter` field in the body gives `400` (unknown field); the note is trimmed; an empty or whitespace-only note, `"note": null` and a missing note all give `"note": null`; a note of a number type gives `400`; 500 code points pass and 501 fail, also with non-ASCII text such as Cyrillic or emoji.
- **Quantities.** `0.001 kg` passes; `0.0001 kg` and `0.2501 kg` give `400`; `1.5 pcs` and `0.5 pack` give `400`; `3 pcs` passes; 0, negative numbers and strings give `400`; exactly 1,000,000 passes and `1000000.001 kg` gives `400`.
- **No rounding errors.** Receipts of `0.1 kg` and `0.2 kg` give a Stock Level of exactly `0.3`; a Write-off of `0.3 kg` then passes and leaves exactly `0`; a Write-off of `0.301 kg` at Stock Level `0.3` gives `409 insufficient_stock` with `stockLevel` `0.3`.
- **Stock Level never negative.** A Write-off greater than the Stock Level gives `409 insufficient_stock` with the current Stock Level; a Write-off on a new Product gives `409` with `stockLevel` 0; after a refused Write-off, `GET /products/:id` shows the same Stock Level and the history has no new entry; a Write-off equal to the Stock Level passes and leaves 0.
- **Stock Level limit.** 1000 Receipts of 1,000,000 pcs bring the Stock Level to exactly 1,000,000,000 and all pass; one more Receipt of 1 pcs gives `409 stock_limit_exceeded` with `stockLevel` 1000000000; after it the Stock Level and the number of history entries are unchanged. If this test is too slow, discuss it with the user during implementation; do not replace it with direct database writes without agreement.
- **History.** Newest first; each entry has every field of the representation; `stockLevelAfter` of each entry equals the previous entry's value plus or minus its quantity; default `limit` 50; `limit` 200 passes; `limit` 0, 201, `abc`, `1.5`, a repeated `limit`, `before` 0, `before=abc` and an unknown parameter give `400`; paging with `nextCursor` returns every Stock Movement exactly once, and the last page has `nextCursor` `null`; when there are exactly `limit` entries, `nextCursor` is `null`; Stock Movements recorded while paging do not appear on later pages and do not shift them; a `before` that matches no Stock Movement works as a bound; an empty history gives `{"items":[],"nextCursor":null}`; history of another Product never appears; a missing Product gives `404`.
- **Immutability.** With a Session, `PATCH`, `PUT` and `DELETE` on a Stock Movement path and `DELETE /products/:id` answer `404`, and the history and Stock Level are unchanged afterwards.
- **Concurrency, one app.** A Product with a Stock Level of 10 pcs; 15 Write-offs of 1 pcs sent at once with `Promise.all`. Exactly 10 answer `201` and 5 answer `409 insufficient_stock`; the final Stock Level is 0; the history has exactly 10 Write-offs, and their `stockLevelAfter` values are 9 down to 0, each exactly once.
- **Concurrency, two connections.** Two apps on one temporary SQLite file. Stock Movements alternate between the two apps for the same Product. Every response's `stockLevelAfter` follows from the previous Stock Movement, whichever app recorded it; a Write-off through one app for more than the Stock Level left by the other app gives `409`; both apps show the same Stock Level and history afterwards.
- **Unexpected errors.** When the test closes its in-memory database, a Stock Movement request with a valid Session answers `500 {"error":"internal_error"}`, as in the existing tests.

### Limits of these tests

- The concurrency tests do not prove protection against a real race between separate processes. better-sqlite3 is synchronous, so in one process two transactions never interleave, and the one-app test passes even without the transaction. The two-connection test shows that each check reads the latest committed Stock Level from the other connection, but its requests do not overlap in time.
- The use of `BEGIN IMMEDIATE` for recording a Stock Movement and for a Unit change, the absence of asynchronous steps inside the transaction, `AUTOINCREMENT` on the Stock Movement id, the SKU key column and the `(product_id, id)` index are checked in code review against ADR 0005 and this spec, not by tests. Their visible effects are tested: SKU uniqueness in any letter case, history order and paging.

## Out of Scope

- Deleting or archiving Products.
- Changing or deleting Stock Movements, and a separate correction type. Corrections are opposite Stock Movements.
- Backdated Stock Movements or any time set by the client.
- More than one warehouse, locations or transfers between them.
- Stocktaking (counting the warehouse and adjusting the Stock Level to the count).
- A list of Write-off reasons. The free-text note is the only reason.
- Prices, costs, suppliers, customers and orders.
- Search, filters and paging in `GET /products`.
- Batches, lots and expiry dates.
- Units other than the fixed list, and conversion between Units.
- Reports, exports and Stock Level at a past date.
- Changes to Employees, Roles or Sessions.

## Further Notes

### Known limitations and risks

- **One writer at a time.** `BEGIN IMMEDIATE` locks the whole database for writing, so Stock Movements for different Products are also recorded one after another. This is acceptable for one small shop (ADR 0001).
- **Sorting.** The case-insensitive name order covers ASCII letters only. Cyrillic names sort in binary order, for example upper case before lower case.
- **Recorder name.** `recordedBy.name` is the Employee's current name. Employees cannot be renamed yet, so this does not matter now; if renaming is added, the history shows the new name.
- **Stock Level reads.** `GET /products` reads the latest Stock Movement of every Product through the `(product_id, id)` index. This is expected to be fast for a small shop; it has not been measured.

### Other notes

- The tests are expected to run under Node.js 24, as the rest of the suite.
- Testing over HTTP locally needs `SESSION_COOKIE_SECURE=false`, as described in the README.
