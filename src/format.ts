const intl = new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export const money = (currency: string, value: number) => currency === "USD"
  ? (value < 0 ? "−" : "") + "$" + intl.format(Math.abs(value))
  : intl.format(value) + (currency === "SYP_OLD" ? " old SYP" : " SYP");

export function today(date = new Date()) {
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}

export function transactionStamp(date: string, exact: boolean, existing: boolean, time: string, now = new Date()) {
  const day = date || today(now);
  const automatic = !existing && day === today(now);
  const clock = [now.getHours(), now.getMinutes()].map(n => String(n).padStart(2, "0")).join(":");
  return { date: day, time: exact ? time || (automatic ? clock : undefined) : undefined };
}
