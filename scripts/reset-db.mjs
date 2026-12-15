import { rmSync } from "node:fs";
rmSync("data", { recursive: true, force: true });
rmSync("storage", { recursive: true, force: true });
console.log("Local database and uploaded files removed. They will be recreated with sample data on next start.");
