import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { run } from "../src/index.js";

const dir = new URL("./", import.meta.url);
const programs = readdirSync(new URL("programs/", dir)).filter(f => f.endsWith(".psdo"));

// timestampMs changes every run so its excluded
const strip = (frames: unknown) =>
  JSON.parse(JSON.stringify(frames, (key, value) => (key === "timestampMs" ? undefined : value)));

describe("original frames (interpreter output must not change)", () => {
  it.each(programs)("%s", (file) => {
    const source = readFileSync(new URL(`programs/${file}`, dir), "utf8");
    const expected = JSON.parse(readFileSync(new URL(`frames/${file.replace(".psdo", ".json")}`, dir), "utf8"));
    expect(strip(run(source))).toEqual(expected);
  });
});
