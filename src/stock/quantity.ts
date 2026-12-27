// Quantities at the API boundary (ADR 0004). The database stores every quantity and Stock Level
// as an integer number of thousandths of the Product's Unit; the API uses plain JSON numbers.
import type { Unit } from "../products/products.js";

/** Decimal places a quantity may have in each Unit. */
const UNIT_DECIMAL_PLACES: Record<Unit, 0 | 3> = {
  pcs: 0,
  pack: 0,
  kg: 3,
  g: 3,
  l: 3,
  ml: 3,
  m: 3,
};

/** The largest quantity of one Stock Movement, in the Product's Unit. */
export const MAX_STOCK_MOVEMENT_QUANTITY = 1_000_000;
/** The largest Stock Level, in the Product's Unit. */
export const MAX_STOCK_LEVEL = 1_000_000_000;

export const MAX_STOCK_LEVEL_THOUSANDTHS = MAX_STOCK_LEVEL * 1000;

type ToThousandthsResult =
  | { ok: true; thousandths: number }
  | { ok: false; message: string };

/**
 * Converts a Stock Movement quantity in `unit` into integer thousandths, exactly.
 *
 * Works from the number's shortest decimal representation (`String(value)`, which may use
 * exponent notation such as `1e-7`), never by multiplying by 1000 and rounding: a quantity with
 * more decimal places than the Unit allows is refused, not rounded.
 */
export function toThousandths(value: number, unit: Unit): ToThousandthsResult {
  if (!Number.isFinite(value)) return { ok: false, message: "Must be a number" };
  if (value <= 0) return { ok: false, message: "Must be greater than 0" };
  if (value > MAX_STOCK_MOVEMENT_QUANTITY) {
    return { ok: false, message: `Must be at most ${MAX_STOCK_MOVEMENT_QUANTITY}` };
  }

  const match = /^(\d+)(?:\.(\d+))?(?:e([+-]\d+))?$/.exec(String(value));
  if (!match) return { ok: false, message: "Must be a number" };
  const [, integerPart, fractionPart = "", exponent = "0"] = match;

  // value = digits × 10^power, with no trailing zeros in `digits`.
  let digits = (integerPart + fractionPart).replace(/^0+/, "");
  let power = Number(exponent) - fractionPart.length;
  const trailingZeros = /0*$/.exec(digits)![0].length;
  digits = digits.slice(0, digits.length - trailingZeros);
  power += trailingZeros;

  const decimalPlaces = Math.max(0, -power);
  const allowed = UNIT_DECIMAL_PLACES[unit];
  if (decimalPlaces > allowed) {
    return {
      ok: false,
      message: allowed === 0 ? "Must be a whole number" : `Must have at most ${allowed} decimal places`,
    };
  }

  // power + 3 >= 0 here, and value <= 1,000,000, so the result has at most 10 digits.
  const thousandths = Number(digits + "0".repeat(power + 3));
  return { ok: true, thousandths };
}

/** Converts stored thousandths into the JSON number of the quantity (exact for 3 decimals). */
export function fromThousandths(thousandths: number): number {
  return thousandths / 1000;
}
