---
status: accepted
---

# Quantities stored as integer thousandths

Stock Movement quantities and Stock Levels can have up to three decimal places (for example 0.25 kg), and a Stock Level is a sum of many quantities. Summing binary floating-point numbers gives results such as 0.30000000000000004, which would break the rule that a Write-off may not exceed the Stock Level. So the database stores every quantity, including the Stock Level after each Stock Movement, as an SQLite `INTEGER` holding the quantity multiplied by 1000 (0.25 kg is stored as 250). The API accepts and returns plain JSON numbers (`0.25`); the conversion happens only at the API boundary.

## Considered Options

- **`REAL` columns**: simplest, but sums drift and the stock check could pass or fail wrongly.
- **Decimal strings (`TEXT`) with a decimal library**: exact, but needs a new dependency, and SQLite cannot sum or compare the values itself.

## Consequences

- Converting an API number to thousandths must be exact: a quantity with more decimal places than its Unit allows is rejected, never rounded.
- Stored values are read into JavaScript numbers, which are exact only up to `Number.MAX_SAFE_INTEGER` (about 9 × 10¹² units after scaling). Two domain limits keep every stored value far below this range: a Stock Movement has a quantity of at most 1,000,000, and a Receipt that would make the Stock Level exceed 1,000,000,000 is refused.
- Anyone reading the database directly must divide by 1000. Changing the scale later (for example to four decimal places) means migrating every stored quantity.
