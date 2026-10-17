import { expect, it } from "vitest";
import { run } from "../src/index.js";

const finalEnv = (source: string) => run(source).at(-1)!.env;

it("assigns through nested indices", () => {
  const src = "m = [[1, 2], [3, 4]]\nm[1][0] = 9\nx = m[1][0] + m[0][1]";
  expect(finalEnv(src)).toEqual({ m: [[1, 2], [9, 4]], x: 11 });
});

it("passes an array element by reference", () => {
  const src = "function inc(ref n)\n  n = n + 1\n  return\nendfunction\na = [5, 6]\ninc(a[1])\ninc(a[1])";
  expect(finalEnv(src)).toEqual({ a: [5, 8] });
});

it("treats and/or over a bad index as false without crashing", () => {
  const src = "a = [1, 2]\nr = 0\nif 0 > 1 and a[5] > 0 then\n  r = 1\nendif\nq = 0\nif 1 > 2 or 2 > 1 then\n  q = 1\nendif";
  expect(finalEnv(src)).toEqual({ a: [1, 2], r: 0, q: 1 });
});

it("aliases arrays on assignment", () => {
  expect(finalEnv("a = [1, 2]\nb = a\nb[0] = 9")).toEqual({ a: [9, 2], b: [9, 2] });
});

it("counts while iterations", () => {
  expect(finalEnv("n = 7\nc = 0\nwhile n > 0 do\n  n = n - 2\n  c = c + 1\nendwhile")).toEqual({ n: -1, c: 4 });
});

it("rejects out-of-bounds reads and negative-index writes", () => {
  expect(() => run("a = [1]\nx = a[3]")).toThrow(/out of bounds/);
  expect(() => run("a = [1]\na[-1] = 5")).toThrow(/out of bounds/);
});

it("names the actual type in conversion errors", () => {
  expect(() => run("a = [1]\nx = a + 1")).toThrow(/Expected a number but got an array/);
  expect(() => run("x = 3\ny = x[0]")).toThrow(/Expected an array but got a number/);
});

it("modular division works as expected", () => {
  const src = "x = 7 % 3\ny = 10/3 % 2";
  const env = finalEnv(src);
  expect(env.x).toBe(7 % 3);
  expect(env.y).toBeCloseTo((10/3) % 2);
});

it("powers works as expected", () => {
  const src = "x = 7 ^ 3\ny = -2^4\nz = 1 - 3 * 2^3";
  const env = finalEnv(src);
  expect(env.x).toBe(343);
  expect(env.y).toBe(-16);
  expect(env.z).toBe(-23);
});