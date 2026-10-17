import { describe, expect, it } from "vitest";
import { run } from "../src/index.js";
import type { Frame } from "../src/index.js";

const finalEnv = (source: string) => run(source).at(-1)!.env;
const compares = (frames: Frame[]) => frames.filter((f) => f.event.kind === "compare");
const strip = (frames: Frame[]) =>
  JSON.parse(JSON.stringify(frames, (key, value) => (key === "timestampMs" ? undefined : value)));

const BUMP = "function bump(ref n)\n  n = n + 1\nreturn 1\nendfunction\n";

describe("and / or short-circuit", () => {
  it("and skips the right side when the left is false", () => {
    const src = BUMP + "c = 0\nif 0 > 1 and bump(c) > 0 then\nc = 100\nendif";
    expect(finalEnv(src)).toEqual({ c: 0 });
  });

  it("or skips the right side when the left is true", () => {
    const src = BUMP + "c = 0\nif 1 > 0 or bump(c) > 0 then\nc = c + 10\nendif";
    expect(finalEnv(src)).toEqual({ c: 10 });
  });

  it("still evaluates the right side when the left does not decide", () => {
    const src = BUMP + "c = 0\nif 1 > 0 and bump(c) > 0 then\nc = c + 10\nendif";
    expect(finalEnv(src)).toEqual({ c: 11 });
    const src2 = BUMP + "c = 0\nif 0 > 1 or bump(c) > 0 then\nc = c + 10\nendif";
    expect(finalEnv(src2)).toEqual({ c: 11 });
  });

  it("emits no compare frame for a skipped right side", () => {
    const frames = run("a = [1, 2]\nif 0 > 1 and a[0] > a[1] then\n  a[0] = 9\nendif");
    expect(compares(frames)).toHaveLength(1);
    expect(frames.at(-1)!.counters.comparisons).toBe(0);
  });

  it("or gives 1, not the left value", () => {
    expect(finalEnv("a = [1]\nx = 5 or a[9]")).toEqual({ a: [1], x: 1 });
    expect(finalEnv("x = 5 or 0")).toEqual({ x: 1 });
  });

  it("does not hide errors on a right side that does run", () => {
    expect(() => run("a = [1]\nx = 1 and a[5]")).toThrow(/out of bounds/);
    expect(() => run("a = [1]\nx = 0 or a[5]")).toThrow(/out of bounds/);
  });
});

describe("frame line numbers", () => {
  it("keeps a compare after a call on the statement's own line", () => {
    const src = "function one()\nreturn 1\nendfunction\na = [1, 2]\nif one() < a[1] then\na[0] = 5\nendif";
    const frames = run(src);
    const branch = frames.find((f) => f.event.kind === "branch")!;
    const cmp = compares(frames);
    expect(cmp).toHaveLength(1);
    expect(cmp[0]!.line).toBe(branch.line);
  });

  it("re-evaluates a while condition on the while's own line", () => {
    const frames = run("i = 0\nwhile i < 3 do\ni = i + 1\nendwhile");
    const lines = new Set(compares(frames).map((f) => f.line));
    expect(lines.size).toBe(1);
  });
});

describe("per-run state", () => {
  const src = "a = [3, 1, 2]\nb = [9]\nswap(a[0], a[1])";

  it("gives identical frames, including structure ids, on every run", () => {
    expect(strip(run(src))).toEqual(strip(run(src)));
    expect(run(src).at(-1)!.structures.map((s) => s.id)).toEqual(["struct0", "struct1"]);
  });

  it("does not carry the execution count between runs", () => {
    const loop = "n = 0\nwhile n < 60000 do\nn = n + 1\nendwhile";
    for (let i = 0; i < 3; i++) expect(finalEnv(loop)).toEqual({ n: 60000 });
  });

  it("stops an infinite loop", () => {
    expect(() => run("n = 0\nwhile 1 > 0 do\nn = n + 1\nendwhile")).toThrow(/Execution limit/);
  });

  it("stops runaway recursion", () => {
    expect(() => run("function f(n)\nreturn f(n + 1)\nendfunction\nx = f(0)")).toThrow(/Stack depth limit/);
  });
});