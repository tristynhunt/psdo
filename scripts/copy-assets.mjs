import { copyFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const here = path.dirname(fileURLToPath(import.meta.url));
const srcDir = path.join(here, "..", "src");
const distDir = path.join(here, "..", "dist");

for (const file of ["prelude.psdo", "instrumentation.json"]) {
  copyFileSync(path.join(srcDir, file), path.join(distDir, file));
}