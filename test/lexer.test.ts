import { describe, it, expect } from "vitest";
import { tokenise } from "../src/lexer.js";

describe("lexer", () => {
  it.each([
    ["42", ["NUMBER"]],
    ["x + 1", ["IDENT", "PLUS", "NUMBER"]],
    ["", []],
  ])("tokenizes %j", (input, expectedTypes) => {
    expect(tokenise(input).map((t) => t.type)).toEqual(expectedTypes);
  });
});