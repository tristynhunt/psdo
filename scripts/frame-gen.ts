import { readdirSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { run } from "../src/index.js";

// build a bunch of frame jsons to compare the original against

mkdirSync("test/golden", { recursive: true });
for (const file of readdirSync("test/programs").filter(f => f.endsWith(".psdo"))) {
  const frames = run(readFileSync(`test/programs/${file}`, "utf8"));
  const json = JSON.stringify(frames, (key, value) => (key === "timestampMs" ? undefined : value), 2);
  writeFileSync(`test/frames/${file.replace(".psdo", ".json")}`, json);
  console.log(`${file}: ${frames.length} frames`);
}
