import { readFile, writeFile } from "fs/promises";
import { run } from "../src/index.js";

const args = process.argv;
let file = "selectsort.psdo";

if (args[2]) file = args[2];

const data = await readFile(`test/programs/${file}`, "utf8");
try {
  const frames = run(data);
  console.log(frames);

  const jsonString = JSON.stringify(frames, null, 2);
  // await writeFile("frames.json", jsonString, "utf8");
  console.log(jsonString);
} catch (error) {
  console.error("Error:", error);
}