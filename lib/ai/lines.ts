import type { LineRaw } from "./schema.ts";
import { MAX_AMOUNT, MAX_QUANTITY, MAX_VAT_RATE } from "./validate.ts";
import type { LineBasis } from "./validate.ts";

export const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
export const within = (v: number | null, max: number) => (v !== null && Math.abs(v) < max ? v : null);

/** One line as stored: VAT-inclusive amounts are split into net and VAT so every stored line is net-based. */
export function lineRow(l: LineRaw, basis: LineBasis) {
  const amount = within(l.net, MAX_AMOUNT);
  const rate = l.vat_rate !== null && l.vat_rate >= 0 && l.vat_rate <= MAX_VAT_RATE ? l.vat_rate : null;
  let net = amount;
  let vat: number | null = null;
  if (amount !== null && rate !== null) {
    if (basis === "vat_inclusive") {
      net = round2(amount / (1 + rate / 100));
      vat = round2(amount - net);
    } else {
      vat = round2((amount * rate) / 100);
    }
  }
  return { description: l.description, quantity: within(l.quantity, MAX_QUANTITY), unit_amount: within(l.unit_amount, MAX_AMOUNT), net, vat_rate: rate, vat };
}
