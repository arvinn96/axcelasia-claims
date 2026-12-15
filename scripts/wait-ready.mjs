// Waits until the claims system answers (up to 10 minutes for a first build), then opens it in the browser.
import { spawn } from "node:child_process";
const PORT = process.env.PORT || "3000";
const url = `http://localhost:${PORT}`;
const start = Date.now();
let dots = 0;
while (Date.now() - start < 10 * 60 * 1000) {
  try {
    const res = await fetch(`${url}/login`, { signal: AbortSignal.timeout(4000) });
    if (res.ok) {
      console.log(`\nReady: ${url}`);
      if (process.platform === "win32") spawn("cmd", ["/c", "start", "", url], { detached: true, stdio: "ignore" });
      process.exit(0);
    }
  } catch {}
  process.stdout.write(++dots % 20 === 0 ? ".\n" : ".");
  await new Promise((r) => setTimeout(r, 3000));
}
console.log("\nIt is taking longer than expected. Look at data\\logs\\server.log, or send it to the developer.");
process.exit(1);
