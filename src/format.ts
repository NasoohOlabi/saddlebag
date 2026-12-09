const intl = new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export const money = (currency: string, value: number) => currency === "USD"
  ? (value < 0 ? "−" : "") + "$" + intl.format(Math.abs(value))
  : intl.format(value) + (currency === "SYP_OLD" ? " old SYP" : " SYP");

export const escape = (value: unknown) => String(value ?? "").replace(/[&<>"']/g, character => {
  const entities: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
  return entities[character] ?? character;
});
