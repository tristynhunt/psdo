import { readFile, writeFile } from "fs/promises";
import { tokenise } from "../src/lexer.js";
import { parseProgram } from "../src/ast.js";
import { interpret } from "../src/interpreter.js";

const args = process.argv;
let file = "selectsort.psdo";

if (args[2]) file = args[2];

const data = await readFile(`test/fixtures/${file}`, "utf8");
try {
  const tokens = tokenise(data);
  const program = parseProgram(tokens);
  const frames = interpret(program);
  console.log(frames);

  const jsonString = JSON.stringify(frames, null, 2);
  await writeFile("frames.json", jsonString, "utf8");
} catch (error) {
  console.error("Error:", error);
}