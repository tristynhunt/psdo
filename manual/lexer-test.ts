import { readFile } from "fs/promises";
import { tokenise } from "../src/lexer.js";

const args = process.argv;
let file = "selectsort.psdo";

if (args[2]) file = args[2];

const data = await readFile(`test/programs/${file}`, "utf8");
try {
  const tokens = tokenise(data);
  console.log(tokens);
} catch (error) {
  console.error("Error:", error);
}