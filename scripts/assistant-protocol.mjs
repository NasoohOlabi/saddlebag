// Generate Kestrel's public asset from the exact same profiles as the legacy
// client. Never overwrite a deployed version when changing instructions.
import { writeFileSync } from "node:fs";
import { profiles, vocabulary } from "../src/assistant-protocol.ts";

const json = JSON.stringify({ vocabulary, profiles }, null, 2) + "\n";
if (process.argv[2]) writeFileSync(process.argv[2], json, { flag: "wx" });
else process.stdout.write(json);
