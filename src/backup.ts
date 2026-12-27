import { z } from "zod";
import { archive, entry, goldQuote, importData } from "./ledger.ts";

const records = z.array(z.object({ id: z.string().min(1).max(200), entry }));
const local = z.object({ format: z.literal("saddlebag-android"), version: z.literal(1), entries: records, archives: archive.array() });
const legacy = z.object({
  ledger: z.object({
    entries: records,
    gold: z.array(z.object({ quote: goldQuote.nullable() })).optional(),
  }),
  imports: archive.array(),
});

export type Backup = Omit<z.infer<typeof local>, "format" | "version">;

export function encodeBackup(data: Backup) {
  return JSON.stringify({ format: "saddlebag-android", version: 1, ...data }, null, 2);
}

export function decodeBackup(text: string): Backup {
  const value: unknown = JSON.parse(text.replace(/^\uFEFF/, ""));
  const android = local.safeParse(value);
  if (android.success) return android.data;
  if (value && typeof value === "object" && "format" in value && value.format === "saddlebag-android") {
    throw new Error("Invalid or unsupported Saddlebag backup.");
  }

  const web = legacy.safeParse(value);
  if (web.success) {
    const { entries, gold } = web.data.ledger;
    for (const { quote } of gold ?? []) {
      if (quote && !entries.some(record => record.entry.kind === "quote" &&
        record.entry.karat === quote.karat && record.entry.date === quote.date)) {
        entries.push({ id: `market:${quote.karat}:${quote.date}`, entry: quote });
      }
    }
    return { entries, archives: web.data.imports };
  }

  const spreadsheet = importData.safeParse(value);
  if (spreadsheet.success) {
    return {
      entries: spreadsheet.data.entries.map(({ key, entry }) => ({ id: `import:${key}`, entry })),
      archives: spreadsheet.data.archives,
    };
  }
  throw new Error("Choose a Saddlebag JSON backup or ledger import.");
}
