// Starts Axcelasia Claims in production mode (fast). Rebuilds only when the code has changed since the last build.
// While running it watches for updated files (e.g. a new version copied into this folder): it builds the new
// version in the background while the current one keeps serving, then switches over in a few seconds.
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import net from "node:net";

const PORT = process.env.PORT || "3000";
const root = process.cwd();
// Two build folders used in turn, so a new version can be built while the current one is running.
const DIRS = [".next-a", ".next-b"];
const activeFile = path.join(root, "data", "active-build.txt");
const stampOf = (dir) => path.join(root, dir, "source-stamp.txt");

function walk(dir, out) {
  if (!fs.existsSync(dir)) return;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else {
      const st = fs.statSync(p);
      out.push(`${path.relative(root, p)}:${st.size}:${Math.round(st.mtimeMs)}`);
    }
  }
}

function sourceStamp() {
  const files = [];
  for (const d of ["src", "drizzle", "public"]) walk(path.join(root, d), files);
  // tsconfig.json is left out: every build adds its own folder to it, which is not a change to the system.
  for (const f of ["package.json", "next.config.ts", "postcss.config.mjs"]) {
    const p = path.join(root, f);
    if (fs.existsSync(p)) { const st = fs.statSync(p); files.push(`${f}:${st.size}:${Math.round(st.mtimeMs)}`); }
  }
  return createHash("sha256").update(files.sort().join("\n")).digest("hex");
}

const npx = process.platform === "win32" ? "npx.cmd" : "npx";

// An older copy of the claims system still holding the port (e.g. a window left open) would keep serving the old
// version. If the program on the port is this claims system, stop it and carry on; if it is something else, say so.
const isPortFree = () =>
  new Promise((resolve) => {
    const s = net.createServer();
    s.once("error", () => resolve(false));
    s.once("listening", () => s.close(() => resolve(true)));
    s.listen(Number(PORT));
  });

async function isOurApp() {
  try {
    const res = await fetch(`http://localhost:${PORT}/login`, { signal: AbortSignal.timeout(5000) });
    const html = await res.text();
    return /claims/i.test(html) && /(Sign in with Microsoft|Test sign-in|Axcelasia)/i.test(html);
  } catch {
    return false;
  }
}

function pidsOnPort() {
  if (process.platform === "win32") {
    const r = spawnSync("netstat", ["-ano", "-p", "tcp"], { encoding: "utf8" });
    const pids = new Set();
    for (const line of (r.stdout || "").split(/\r?\n/)) {
      const m = line.trim().split(/\s+/);
      if (m.length >= 5 && /LISTENING/i.test(m[3]) && m[1].endsWith(`:${PORT}`)) pids.add(m[4]);
    }
    return [...pids].filter((p) => p !== "0" && p !== String(process.pid));
  }
  const r = spawnSync("lsof", ["-ti", `tcp:${PORT}`, "-sTCP:LISTEN"], { encoding: "utf8" });
  return (r.stdout || "").split(/\s+/).filter(Boolean);
}

if (!(await isPortFree())) {
  if (await isOurApp()) {
    console.log(`\nAn older copy of the claims system is still running on http://localhost:${PORT}. Closing it...`);
    for (const pid of pidsOnPort()) {
      if (process.platform === "win32") spawnSync("taskkill", ["/PID", pid, "/T", "/F"], { stdio: "ignore" });
      else spawnSync("kill", [pid], { stdio: "ignore" });
    }
    for (let i = 0; i < 20 && !(await isPortFree()); i++) await new Promise((r) => setTimeout(r, 500));
  }
  if (!(await isPortFree())) {
    console.error(`\nAnother program is already using http://localhost:${PORT}.`);
    console.error("Close it (or restart the computer), then double-click start.bat again.\n");
    process.exit(1);
  }
  console.log("Closed. Starting the new version.\n");
}

const win = process.platform === "win32";
const readStamp = (dir) => (fs.existsSync(stampOf(dir)) && fs.existsSync(path.join(root, dir, "BUILD_ID")) ? fs.readFileSync(stampOf(dir), "utf8") : null);
const otherDir = (dir) => (dir === DIRS[0] ? DIRS[1] : DIRS[0]);
fs.mkdirSync(path.join(root, "data"), { recursive: true });

/** An update that adds components (package.json changed): install them before building. */
function ensureComponents() {
  const pkg = path.join(root, "package.json");
  const mark = path.join(root, "node_modules", ".package-stamp.json");
  if (fs.existsSync(mark) && fs.readFileSync(pkg, "utf8") === fs.readFileSync(mark, "utf8")) return true;
  console.log("Installing new components for the update...");
  const r = spawnSync(win ? "npm.cmd" : "npm", ["install", "--no-audit", "--no-fund"], { stdio: "inherit", shell: win });
  if (r.status !== 0) return false;
  fs.copyFileSync(pkg, mark);
  return true;
}

/** Build the current files into `dir`. The build uses its own scratch database so it never touches the real one. */
function build(dir, stamp, { quiet = false } = {}) {
  return new Promise((resolve) => {
    const env = { ...process.env, NEXT_DIST_DIR: dir, PGLITE_DIR: path.join(root, "data", "build-scratch-db") };
    const child = spawn(npx, ["next", "build"], { stdio: quiet ? "ignore" : "inherit", shell: win, env });
    child.on("exit", (code) => {
      if (code === 0) fs.writeFileSync(stampOf(dir), stamp);
      resolve(code === 0);
    });
  });
}

let server = null;
let stopping = false;
function startServer(dir) {
  fs.writeFileSync(activeFile, dir);
  server = spawn(npx, ["next", "start", "-p", PORT], { stdio: "inherit", shell: win, env: { ...process.env, NEXT_DIST_DIR: dir } });
  server.on("exit", (code) => {
    if (!stopping) process.exit(code ?? 0);
  });
}
function stopServer() {
  return new Promise((resolve) => {
    if (!server || server.exitCode !== null) return resolve();
    stopping = true;
    server.once("exit", () => {
      stopping = false;
      resolve();
    });
    if (win) spawnSync("taskkill", ["/PID", String(server.pid), "/T", "/F"], { stdio: "ignore" });
    else server.kill();
  });
}

// ---- first start: use the build that matches the files, or build one
let active = fs.existsSync(activeFile) ? fs.readFileSync(activeFile, "utf8").trim() : DIRS[0];
if (!DIRS.includes(active)) active = DIRS[0];
let stamp = sourceStamp();
if (readStamp(active) !== stamp) {
  if (readStamp(otherDir(active)) === stamp) active = otherDir(active);
  else {
    console.log("\nPreparing the system (first start or after an update). This takes 1 to 3 minutes...\n");
    if (!(await build(active, stamp))) {
      console.error("\nThe build failed. Please send the messages above to the developer.");
      process.exit(1);
    }
  }
}

console.log(`\nAxcelasia Claims is starting at http://localhost:${PORT}`);
console.log("Keep this window open while you use the system. Close it to stop.");
console.log("Updates copied into this folder are picked up by themselves; no restart needed.\n");
startServer(active);

// Open the browser once the server answers.
const url = `http://localhost:${PORT}/login`;
let tries = 0;
const timer = setInterval(async () => {
  tries++;
  try {
    const res = await fetch(url);
    if (res.ok) {
      clearInterval(timer);
      if (win && !process.env.CLAIMS_NO_BROWSER) spawn("cmd", ["/c", "start", "", `http://localhost:${PORT}`], { detached: true, stdio: "ignore" });
    }
  } catch {
    if (tries > 120) clearInterval(timer);
  }
}, 1000);

// ---- watch for updates: when the files change and then stay the same for a moment, build and switch over
let seen = stamp;
let building = false;
setInterval(async () => {
  if (building) return;
  const now = sourceStamp();
  if (now === stamp) return (seen = now);
  if (now !== seen) return (seen = now); // still being copied; check again next time
  building = true;
  const next = otherDir(active);
  console.log("\nA new version was found. Preparing it in the background; the system stays available...");
  const ok = ensureComponents() && (await build(next, now, { quiet: true }));
  if (ok && sourceStamp() === now) {
    console.log("Switching to the new version (a few seconds)...");
    await stopServer();
    active = next;
    stamp = now;
    startServer(active);
    console.log(`Updated. Refresh the page in your browser.\n`);
  } else if (!ok) {
    console.error("The new version could not be prepared; still running the current one. Please tell the developer.\n");
    stamp = now; // do not retry the same files over and over
  }
  building = false;
}, 30000);
