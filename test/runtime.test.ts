import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { diagnose, run } from "../src/index.js";

// Each file in test/runtime/ is a program that compiles cleanly and then fails while running.
//
// "// RUNTIME: text"   the error is thrown on this line, and its message contains "text"
const MARKER = /\/\/\s*RUNTIME:\s*(.*?)\s*$/;

interface Expected { line: number; text: string }

function expectedFrom(source: string): Expected[] {
  const out: Expected[] = [];
  source.split("\n").forEach((lineText, i) => {
    const m = MARKER.exec(lineText);
    if (m) out.push({ line: i + 1, text: m[1] ?? "" });
  });
  return out;
}

const folder = new URL("./runtime/", import.meta.url);
const files = readdirSync(folder).filter((f) => f.endsWith(".psdo"));

describe("runtime errors", () => {
  it.each(files)("%s", (file) => {
    const source = readFileSync(new URL(file, folder), "utf8").trimEnd();
    const expected = expectedFrom(source);
    expect(expected, "exactly one // RUNTIME: marker per file").toHaveLength(1);
    const want = expected[0]!;

    // it has to be a runtime error, so the checker must accept the program
    expect(diagnose(source), "the checker should accept this program").toEqual([]);

    let error: unknown;
    try {
      run(source);
    } catch (e) {
      error = e;
    }
    expect(error, "the program should throw").toBeInstanceOf(Error);

    const message = (error as Error).message;
    const reportedLine = /\(line (\d+)\)\s*$/.exec(message)?.[1];
    expect({
      says: message.includes(want.text) ? want.text : message,
      line: reportedLine === undefined ? "no line in the message" : Number(reportedLine),
    }).toEqual({ says: want.text, line: want.line });
  });
});
