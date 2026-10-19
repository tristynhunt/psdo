import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const [inArg = "src/prelude.psdo", outArg = "src/prelude.ts"] = process.argv.slice(2);

// "// :NAME" on its own line starts a new section
const MARKER = /^\s*\/\/\s*:([A-Za-z_][A-Za-z0-9_]*)\s*$/;
const COMMENT = /^\s*\/\/.*$/;

const source = readFileSync(resolve(inArg), "utf8").replace(/\r\n/g, "\n");

type Section = { name: string; lines: string[] };
const sections: Section[] = [];
let current: Section | undefined;

const lines = source.split("\n");
for (let i = 0; i < lines.length; i++) {
  const match = MARKER.exec(lines[i]!);
  if (match) {
    current = { name: match[1]!, lines: [] };
    sections.push(current);
  } else if (current) {
    if (COMMENT.test(lines[i]!)) continue;
    current.lines.push(lines[i]!);
  } else if (lines[i]!.trim() !== "") {
    console.warn(`${inArg}:${i + 1}: text before the first marker is ignored`);
  }
}

// validation
const seen = new Set<string>();
for (const s of sections) {
  if (seen.has(s.name)) throw new Error(`Duplicate section name: ${s.name}`);
  seen.add(s.name);
  if (s.lines.join("").trim() === "") throw new Error(`Section ${s.name} is empty`);
}
if (sections.length === 0) throw new Error(`No "// :NAME" markers found in ${inArg}`);

// make the text safe inside a template literal
const escape = (s: string) =>
  s.replace(/\\/g, "\\\\").replace(/`/g, "\\`").replace(/\$\{/g, "\\${");

const consts = sections.map(
  (s) => `const ${s.name} = \`\n${escape(s.lines.join("\n").trim())}\n\` as const;`
);

const output = `// AUTO-GENERATED from ${inArg} by scripts/build-prelude.ts. Do not edit.

${consts.join("\n\n")}

export const PRELUDE = [
${sections.map((s) => `  ${s.name},`).join("\n")}
].join("\\n\\n");
`;

writeFileSync(resolve(outArg), output);
console.log(`Wrote ${sections.length} prelude sections to ${outArg}`);