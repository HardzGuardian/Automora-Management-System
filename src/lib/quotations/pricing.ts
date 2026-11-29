import { add, fromMinor, mul, sub, toMinor } from "@/lib/money";

export type DiscountType = "none" | "percent" | "fixed";
export type TaxMode = "exclusive" | "inclusive";

export type LineCalcInput = {
  quantity: string;
  unitPrice: string;
  discountType: DiscountType;
  discountValue: string;
  taxRate: string;
};

export type CalculatedLine = {
  quantity: string;
  unitPriceMinor: number;
  discountType: DiscountType;
  discountValue: string;
  taxRate: string;
  subtotalMinor: number;
  discountAmountMinor: number;
  taxableMinor: number;
  taxAmountMinor: number;
  lineTotalMinor: number;
  subtotal: string;
  discountAmount: string;
  taxAmount: string;
  lineTotal: string;
};

export type CalculatedOption = {
  lines: CalculatedLine[];
  subtotalMinor: number;
  discountTotalMinor: number;
  taxTotalMinor: number;
  adjustmentTotalMinor: number;
  grandTotalMinor: number;
  subtotal: string;
  discountTotal: string;
  taxTotal: string;
  adjustmentTotal: string;
  grandTotal: string;
};

function rateToRatio(rate: string): string {
  const match = /^(\d+)(?:\.(\d+))?$/.exec(rate.trim());
  if (!match) throw new TypeError("Rate must be a non-negative decimal percentage.");
  const fraction = match[2] ?? "";
  const digits = `${match[1]}${fraction}`;
  const decimalPlaces = fraction.length + 2;
  const padded = digits.padStart(decimalPlaces + 1, "0");
  const splitAt = padded.length - decimalPlaces;
  return `${padded.slice(0, splitAt)}.${padded.slice(splitAt)}`;
}

/** Extract inclusive tax from a tax-included minor amount using integer BigInt half-up rounding. */
function inclusiveTaxMinor(grossMinor: number, taxRate: string): number {
  const match = /^(\d+)(?:\.(\d+))?$/.exec(taxRate.trim());
  if (!match) throw new TypeError("Tax rate must be a non-negative decimal percentage.");
  const fraction = match[2] ?? "";
  const scale = 10n ** BigInt(fraction.length + 2);
  const rateScaled = BigInt(`${match[1]}${fraction}`);
  if (rateScaled === 0n || grossMinor === 0) return 0;
  const gross = BigInt(grossMinor);
  const numerator = gross * rateScaled;
  const denominator = scale + rateScaled;
  const tax = (numerator + denominator / 2n) / denominator;
  return Number(tax);
}

export function toSignedMinor(amount: string): number {
  const trimmed = amount.trim();
  if (trimmed.startsWith("-")) {
    return -toMinor(trimmed.slice(1));
  }
  return toMinor(trimmed);
}

/**
 * Shared authoritative server-side line-item calculation.
 * Never uses floating-point math for monetary values.
 */
export function calcQuotationLine(input: LineCalcInput, taxMode: TaxMode): CalculatedLine {
  const unitPriceMinor = toMinor(input.unitPrice);
  const subtotalMinor = mul(input.quantity, unitPriceMinor);
  if (subtotalMinor < 0) throw new RangeError("Line subtotal cannot be negative.");

  let discountAmountMinor = 0;
  if (input.discountType === "fixed") {
    discountAmountMinor = toMinor(input.discountValue);
  } else if (input.discountType === "percent") {
    const pct = Number(input.discountValue);
    if (!Number.isFinite(pct) || pct < 0 || pct > 100) {
      throw new RangeError("Percentage discount must be between 0 and 100.");
    }
    discountAmountMinor = mul(rateToRatio(input.discountValue), subtotalMinor);
  }

  if (discountAmountMinor < 0 || discountAmountMinor > subtotalMinor) {
    throw new RangeError("Discount cannot be negative or exceed the line subtotal.");
  }

  const netMinor = sub(subtotalMinor, discountAmountMinor);
  let taxableMinor = netMinor;
  let taxAmountMinor = 0;
  let lineTotalMinor = netMinor;

  if (taxMode === "exclusive") {
    taxAmountMinor = mul(rateToRatio(input.taxRate), netMinor);
    lineTotalMinor = add(netMinor, taxAmountMinor);
  } else {
    taxAmountMinor = inclusiveTaxMinor(netMinor, input.taxRate);
    taxableMinor = sub(netMinor, taxAmountMinor);
    lineTotalMinor = netMinor;
  }

  return {
    quantity: input.quantity,
    unitPriceMinor,
    discountType: input.discountType,
    discountValue: input.discountValue,
    taxRate: input.taxRate,
    subtotalMinor,
    discountAmountMinor,
    taxableMinor,
    taxAmountMinor,
    lineTotalMinor,
    subtotal: fromMinor(subtotalMinor),
    discountAmount: fromMinor(discountAmountMinor),
    taxAmount: fromMinor(taxAmountMinor),
    lineTotal: fromMinor(lineTotalMinor),
  };
}

export function calcQuotationOption(
  items: readonly LineCalcInput[],
  adjustmentTotal: string,
  taxMode: TaxMode,
): CalculatedOption {
  const lines = items.map((item) => calcQuotationLine(item, taxMode));
  const adjustmentTotalMinor = toSignedMinor(adjustmentTotal || "0");
  const subtotalMinor = lines.reduce((acc, l) => add(acc, l.subtotalMinor), 0);
  const discountTotalMinor = lines.reduce((acc, l) => add(acc, l.discountAmountMinor), 0);
  const taxTotalMinor = lines.reduce((acc, l) => add(acc, l.taxAmountMinor), 0);
  const linesTotalMinor = lines.reduce((acc, l) => add(acc, l.lineTotalMinor), 0);
  const grandTotalMinor = add(linesTotalMinor, adjustmentTotalMinor);
  if (grandTotalMinor < 0) {
    throw new RangeError("Grand total cannot be negative after adjustments.");
  }

  return {
    lines,
    subtotalMinor,
    discountTotalMinor,
    taxTotalMinor,
    adjustmentTotalMinor,
    grandTotalMinor,
    subtotal: fromMinor(subtotalMinor),
    discountTotal: fromMinor(discountTotalMinor),
    taxTotal: fromMinor(taxTotalMinor),
    adjustmentTotal: fromMinor(adjustmentTotalMinor),
    grandTotal: fromMinor(grandTotalMinor),
  };
}
