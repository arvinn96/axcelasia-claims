// Stops the claims system running on this computer (used by "Turn off auto-start.bat").
import { spawnSync } from "node:child_process";
const PORT = process.env.PORT || "3000";
const win = process.platform === "win32";
const pids = new Set();
if (win) {
  const r = spawnSync("netstat", ["-ano", "-p", "tcp"], { encoding: "utf8" });
  for (const line of (r.stdout || "").split(/\r?\n/)) {
    const m = line.trim().split(/\s+/);
    if (m.length >= 5 && /LISTENING/i.test(m[3]) && m[1].endsWith(`:${PORT}`) && m[4] !== "0") pids.add(m[4]);
  }
  for (const pid of pids) spawnSync("taskkill", ["/PID", pid, "/T", "/F"], { stdio: "ignore" });
} else {
  const r = spawnSync("lsof", ["-ti", `tcp:${PORT}`, "-sTCP:LISTEN"], { encoding: "utf8" });
  for (const pid of (r.stdout || "").split(/\s+/).filter(Boolean)) spawnSync("kill", [pid]);
}
console.log(pids.size || !win ? "The claims system has been stopped." : "The claims system was not running.");
