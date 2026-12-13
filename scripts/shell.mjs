import { writeFile } from "node:fs/promises";
import start from "../dist/server/entry-server.js";

// All private data loads after authentication. Hono serves one public shell for deep links.
const response = await start.fetch(new Request("http://localhost/"));
const html = await response.text();
if (!response.ok || !html.includes('type="module"')) throw new Error("Missing SolidStart client entry");
await writeFile("dist/client/index.html", html);
