export function formatDecimal(value: string): string {
  if (!/^\d+(?:[.,]\d+)?$/.test(value)) return value;
  const [whole, fraction = ""] = value.replace(",", ".").split(".");
  if (!/[1-9]/.test(fraction)) return BigInt(whole).toString();
  let hundredths = BigInt(whole) * 100n + BigInt((fraction + "00").slice(0, 2));
  if (fraction.length > 2 && fraction[2] >= "5") hundredths += 1n;
  return `${hundredths / 100n}.${(hundredths % 100n).toString().padStart(2, "0")}`;
}

export function isDecimalRounded(value: string): boolean {
  return /[1-9]/.test((value.split(/[.,]/)[1] ?? "").slice(2));
}
