/**
 * The split of an item's total between the people who paid for it. Shared by
 * the server (exports) and the browser (the payer editor) so both show the
 * same figures.
 *
 * A payer's `amount` is the part they advanced, or null when it is left to
 * the automatic even split: whoever has no amount shares what the others did
 * not take. The shares are never stored — they follow from the item total,
 * which keeps changing while invoices are recognised.
 */

export interface PayerLike {
  name: string;
  amount: number | null;
}

export interface PayerShare {
  name: string;
  /** The part this person advanced; null while the item total is unknown. */
  amount: number | null;
  /** False when the figure is the automatic share rather than a typed one. */
  specified: boolean;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/** Sum of the typed amounts. */
export function specifiedTotal(payers: PayerLike[]): number {
  return round2(payers.reduce((s, p) => s + (p.amount ?? 0), 0));
}

/** The typed amounts add up to more than the item total. */
export function payersOverTotal(
  payers: PayerLike[],
  total: number | null,
): boolean {
  return total != null && specifiedTotal(payers) > total + 0.005;
}

/**
 * Each payer's part. Payers without an amount split the rest evenly, to the
 * cent — the last of them takes the rounding remainder, so the parts always
 * add up to the total exactly.
 */
export function payerShares(
  payers: PayerLike[],
  total: number | null,
): PayerShare[] {
  const open = payers.filter((p) => p.amount == null).length;
  if (!open) return payers.map((p) => ({ ...p, specified: true }));
  // in cents, so floor() cannot drift
  const rest = Math.round(
    (total == null ? 0 : total - specifiedTotal(payers)) * 100,
  );
  const each = Math.floor(rest / open);
  let seen = 0;
  return payers.map((p) => {
    if (p.amount != null)
      return { name: p.name, amount: p.amount, specified: true };
    seen++;
    const cents =
      total == null || rest < 0
        ? null
        : seen === open
          ? rest - each * (open - 1)
          : each;
    return {
      name: p.name,
      amount: cents == null ? null : cents / 100,
      specified: false,
    };
  });
}

/** "张三 ¥100.00 · 李四" — the note a claim form carries for the item. */
export function payersNote(payers: PayerLike[], total: number | null): string {
  return payerShares(payers, total)
    .map((p) =>
      p.amount == null ? p.name : `${p.name} ¥${p.amount.toFixed(2)}`,
    )
    .join(" · ");
}
