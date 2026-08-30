import { readFile } from "fs/promises";
import { tokenise } from "../src/lexer.js";

const data = await readFile("test/test.psdo", "utf8");
try {
  const tokens = tokenise(data);
  console.log(tokens);
} catch (error) {
  console.error("Error:", error);
}

