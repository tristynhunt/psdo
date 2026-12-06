#!/usr/bin/env node
import * as readline from "node:readline";
import { formatValue, isComplete, Session, type Outcome } from "./session.js";
import type { Frame, SessionStats } from "./types.js";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const PRIMARY = ">>> ";
const CONTINUE = "... ";

const useColour = !process.env.NO_COLOR;
const paint = (code: number, text: string) => (useColour ? `\x1b[${code}m${text}\x1b[0m` : text);
const red   = (t: string) => paint(31, t);
const dim   = (t: string) => paint(2, t);
const cyan  = (t: string) => paint(36, t);

const HELP = [
  "Type psdo code. A block (if, while, for, function, class) keeps asking for lines until it is closed.",
  "Type an expression to see its value:  1 + 2,  double(4),  new Counter(0, 1)",
  "",
  "  :load <file>  run a .psdo file and keep its variables, functions and classes (:l)",
  "  :reload       forget everything, then load the last file again (:rl)",
  "  :vars         show the variables",
  "  :stats        comparisons, swaps, visits and array cells so far",
  "  :trace        switch the frame trace on or off (what psdo-viz would be given)",
  "  :reset        forget everything",
  "  :help         this text",
  "  :quit         leave (Ctrl-D works too)",
];

const STATS: Record<keyof SessionStats, string> = {
  comparisons: "  compares: ",
  swaps:       "  swaps:    ",
  visits:      "  visits:   ",
  arrayCells:  "  cells:    "
}

function describe(frame: Frame): string | undefined {
  const e = frame.event;
  switch (e.kind) {
    case "assign":  return `assign ${e.name} = ${formatValue(e.value)}`; 
    case "return":  return `return ${e.name} -> ${formatValue(e.value)}`;
    case "branch":  return `branch ${e.taken ? "taken" : "not taken"}`;
    case "compare": return `compare ${formatValue(e.a)}, ${formatValue(e.b)} -> ${e.result}`;
    case "swap":    return `swap ${formatValue(e.a)} <-> ${formatValue(e.b)}`; 
    case "visit":   return `visit ${e.nodeId}`;
    case "end":     return undefined;
  }
}

function render(outcome: Outcome, lines: number, trace: boolean): string[] {
  const out: string[] = [];

  if (outcome.kind === "error") {
    const err = outcome.error;
    if (err.phase === "compile") {
      for (const d of err.diagnostics) out.push(red(`error: ${d.message}${lines > 1 ? ` (line ${d.line})` : ""}`));
    } else {
      out.push(red(`runtime error: ${err.message}${lines > 1 && err.line !== undefined ? ` (line ${err.line})` : ""}`));
    }
    return out;
  }

  if (trace) {
    for (const f of outcome.frames) {
      const text = describe(f);
      if (text) out.push(dim(`  line ${f.line}: ${text}`));
    }
  }
  if (outcome.kind === "value") out.push(cyan(formatValue(outcome.value)));
  return out;
}

const session = new Session();
let trace = false;
let lastLoaded: string | undefined;
let buffer: string[] = [];

const rl = readline.createInterface({ input: process.stdin, output: process.stdout, prompt: PRIMARY });
// if stdin is a pipe then there is nothing to prompt
const ask = () => {
  if (process.stdin.isTTY) { 
    rl.setPrompt(buffer.length === 0 ? PRIMARY : CONTINUE); 
    rl.prompt();
  }
};

function loadFile(path: string, reload: boolean): void {
  let code: string;
  try {
    code = readFileSync(resolve(path), "utf8").replace(/\r\n/g, "\n");
  } catch {
    console.log(red(`error loading file: ${path}`));
    return;
  }

  if (reload) session.reset();

  const outcome = session.feed(code);
  for (const l of render(outcome, code.split("\n").length, trace)) console.log(l);
  if (outcome.kind !== "error") {
    lastLoaded = path;
    console.log(`successfully loaded: ${path}`);
  }
}

function command(line: string): boolean {
  const [name, ...args] = line.trim().split(/\s+/);
  switch (name) {
    case ":h":
    case ":help": HELP.forEach((l) => console.log(l)); break;
    case ":v":
    case ":vars": {
      const vars = Object.entries(session.variables());
      if (vars.length === 0) console.log(dim("(no variables)"));
      for (const [k, v] of vars) console.log(`${k} = ${formatValue(v)}`);
      break;
    }
    case ":l":
    case ":load": {
      if (args.length != 1) {
        console.log(red(`load command expected 1 path but got ${args.length}`));
        break;
      }
      loadFile(args[0]!, false);
      break;
    }
    case ":rl":
    case ":reload": {
      if (!lastLoaded) {
        console.log(red("no file loaded yet, use :load <path>"));
        break;
      }
      loadFile(lastLoaded, true);
      break;
    }
    case ":s":
    case ":stats": {
      const s = Object.entries(session.stats()) as [keyof SessionStats, number][];
      s.forEach(([k, v]) => v > 0 && console.log(STATS[k] + v));
      break;
    }
    case ":t":
    case ":trace": trace = !trace; console.log(`trace ${trace ? "on" : "off"}`); break;
    case ":reset":
    case ":r": session.reset(); console.log("session cleared"); break;
    case ":quit":
    case ":q": rl.close(); return false;
    default: console.log(red(`unknown command ${name}, try :help`));
  }
  return true;
}

if (process.stdout.isTTY) process.stdout.write("\x1b[2J\x1b[3J\x1b[H");
if (process.stdin.isTTY) console.log(cyan("psdo") + " REPL. :help for commands, :quit or Ctrl-D to leave.");
ask();

rl.on("line", (line) => {
  if (buffer.length === 0 && line.trim().startsWith(":")) {
    if (command(line)) ask();
    return;
  }

  buffer.push(line);
  const text = buffer.join("\n");
  if (!isComplete(text)) { ask(); return; }

  buffer = [];
  const outcome = session.feed(text);
  for (const l of render(outcome, text.split("\n").length, trace)) console.log(l);
  ask();
});

rl.on("SIGINT", () => {
  const somethingTyped = buffer.length > 0 || rl.line.length > 0;
  const line = rl.line;
  rl.write(null, { ctrl: true, name: "k" });
  rl.write(null, { ctrl: true, name: "u" });
  buffer = [];
  console.log(dim(somethingTyped ? line + "\n(input cancelled)" : "\n(use :quit or Ctrl-D to leave)"));
  ask();
});

rl.on("close", () => {
  if (process.stdin.isTTY) console.log();
  process.exit(0);
});