import { randomBytes } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { z } from "zod";
import { initialize, makeAuth, origin } from "../src/auth.ts";
import { archives, dashboard, pool, storeImport } from "../src/db.ts";
import { importData } from "../src/ledger.ts";

const credentials = z.object({ email: z.email(), name: z.string().trim().min(1), data: importData });
const [inputFile, setupFile] = process.argv.slice(2);
if (!inputFile || !setupFile) throw new Error("Usage: node scripts/provision.ts <private input> <private output>");

try {
  const { name, email, data } = credentials.parse(JSON.parse(await readFile(inputFile, "utf8")));
  const auth = makeAuth(async ({ url }) => {
    const token = new URL(url).pathname.split("/").at(-1);
    if (!token || !/^[\w-]+$/.test(token)) throw new Error("Unexpected invitation token");
    const link = origin + "/activate#" + new URLSearchParams({ token, email });
    await writeFile(setupFile, email + "\n" + link + "\n", { mode: 0o600, flag: "wx" });
  });
  await initialize();
  const result = await auth.api.signUpEmail({
    body: { email, name, password: randomBytes(40).toString("base64url") },
  });
  const id = result.user.id;
  await storeImport(id, data);
  await auth.api.requestPasswordReset({ body: { email, redirectTo: origin + "/activate" } });
  await readFile(setupFile);
  const [book, tabs] = await Promise.all([dashboard(id), archives(id)]);
  console.info(JSON.stringify({ ownerAccountCreated: true, entries: book.entries.length, archivedTabs: tabs.length, goldLots: book.gold.length }));
} catch (error) {
  const code = error instanceof Error ? error.name : "UnknownError";
  console.error(JSON.stringify({ event: "provision_failed", code }));
  process.exitCode = 1;
} finally {
  await pool.end();
}
