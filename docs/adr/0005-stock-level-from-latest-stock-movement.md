---
status: accepted
---

# Stock Level read from the latest Stock Movement, checked and written in one transaction

Each Stock Movement stores the Stock Level right after it (`stockLevelAfter`). A Product has no stock column: its current Stock Level is the `stockLevelAfter` of its Stock Movement with the highest id, or 0 when it has none. Recording a Stock Movement reads that value, checks the limits (a Write-off may not exceed the Stock Level; a Receipt may not raise it above 1,000,000,000), computes the new `stockLevelAfter` and inserts the row, all in one SQLite transaction started with `BEGIN IMMEDIATE`. The transaction takes the write lock before the read, so two concurrent Stock Movements, even from different processes on the same database file, cannot both pass the check against the same old Stock Level.

A change of a Product's Unit is allowed only while the Product has no Stock Movements. The edit checks for Stock Movements and updates the Product in one transaction started with `BEGIN IMMEDIATE` too, so a Stock Movement recorded at the same moment cannot slip in between the check and the update.

## Considered Options

- **A `stock_level` column on the Product, updated in the same transaction**: simpler reads, but the same fact is stored twice and the two copies can drift apart.
- **Summing all Stock Movements on every read**: no stored total, but each read grows with the history.

## Consequences

- Stock Movements are never changed or deleted. Editing or removing one would make every later `stockLevelAfter` wrong.
- `BEGIN IMMEDIATE` locks the whole database for writing, so all Stock Movements and Unit changes are written one after another, also for different Products. This is acceptable for one small shop (ADR 0001).
- An index on `(product_id, id)` serves both reading the latest Stock Movement of a Product and paging its history by id, newest first.
- Stock Movement ids must grow with time of recording, so "highest id" means "latest". The Stock Movement table uses `INTEGER PRIMARY KEY AUTOINCREMENT`, so SQLite never reuses an id, even one that was deleted by hand.
