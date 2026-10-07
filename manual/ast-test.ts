import { readFile } from "fs/promises";
import { tokenise } from "../src/lexer.js";
import { parseProgram } from "../src/ast.js";

const args = process.argv;
let file = "selectsort.psdo";

if (args[2]) file = args[2];

const data = await readFile(`test/fixtures/${file}`, "utf8");
try {
  const tokens = tokenise(data);
  const program = parseProgram(tokens);
  console.log(program);
} catch (error) {
  console.error("Error:", error);
}