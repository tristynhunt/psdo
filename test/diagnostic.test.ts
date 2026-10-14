import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { diagnose } from "../src/index.js";

// "// ERROR: text"     a diagnostic on this line whose message contains "text"
// "// ERROR+1: text"   the diagnostic is on the next line
// "a | b"              two diagnostics on that line
const MARKER = /\/\/\s*ERROR([+-]\d+)?:\s*(.*?)\s*$/;

interface Expected { line: number; text: string }

function expectedFrom(source: string): Expected[] {
  const out: Expected[] = [];
  source.split("\n").forEach((lineText, i) => {
    const m = MARKER.exec(lineText);
    if (!m) return;
    const offset = Number(m[1] ?? 0);
    for (const part of (m[2] ?? "").split("|")) {
      out.push({ line: i + 1 + offset, text: part.trim() });
    }
  });
  return out;
}

const folder = (name: string) => new URL(`./${name}/`, import.meta.url);
const programs = (name: string) => readdirSync(folder(name)).filter((f) => f.endsWith(".psdo"));
const read = (name: string, file: string) => readFileSync(new URL(file, folder(name)), "utf8").trimEnd();

describe("invalid programs", () => {
  it.each(programs("invalid"))("%s", (file) => {
    const source = read("invalid", file);
    const missing = expectedFrom(source);
    const unexpected: string[] = [];

    for (const d of diagnose(source)) {
      const i = missing.findIndex((w) => w.line === d.line && d.message.includes(w.text));
      if (i === -1) unexpected.push(`line ${d.line}: ${d.message}`);
      else missing.splice(i, 1);
    }

    expect({
      missing: missing.map((w) => `line ${w.line}: ${w.text}`),
      unexpected,
    }).toEqual({ missing: [], unexpected: [] });
  });
});

describe("valid programs", () => {
  it.each(programs("valid"))("%s", (file) => {
    expect(diagnose(read("valid", file))).toEqual([]);
  });
});