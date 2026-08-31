import type { Binary, Bool, Counters, Expr, Frame, FrameEvent, Program, Stmt, Structure, Env, FunctionDef, Value, Direction, FunctionMap, Call, Scope, Memory, RefEnv, Ref, Logic } from "./types.js";
import { readFileSync } from "fs";
import { fileURLToPath } from "url";
import { tokenise } from "./lexer.js";
import { parseProgram } from "./ast.js";

const PRELUDE_PATH = fileURLToPath(new URL("./prelude.psdo", import.meta.url));
const INSTRUMENTATION_PATH = fileURLToPath(new URL("./instrumentation.json", import.meta.url));

interface InstrumentationEntry {
  counters?: Partial<Counters>;
  event?: Record<string, unknown>;
}

function loadPrelude(): FunctionDef[] {
  const source = readFileSync(PRELUDE_PATH, "utf8");
  const program = parseProgram(tokenise(source));
  return program.filter((stmt): stmt is FunctionDef => stmt.kind === "Function");
}

function loadInstrumentation(): Record<string, InstrumentationEntry> {
  return JSON.parse(readFileSync(INSTRUMENTATION_PATH, "utf8"));
}

const PRELUDE_FUNCTIONS = loadPrelude();
const PRELUDE_NAMES = new Set(PRELUDE_FUNCTIONS.map(f => f.name));
const INSTRUMENTATION = loadInstrumentation();

function applyEventTemplate(template: Record<string, unknown>, argValues: Value[]): FrameEvent {
  const result: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(template)) {
    if (typeof val === "string") {
      const match = /^\$arg(\d+)$/.exec(val);
      if (match) {
        const idx = Number(match[1]);
        const argVal = argValues[idx];
        if (argVal === undefined) {
          throw new Error(`Instrumentation template references $arg${idx} but only ${argValues.length} argument(s) were given`);
        }
        result[key] = argVal;
        continue;
      }
    }
    result[key] = val;
  }
  return result as FrameEvent;
}

const binaryOp: Record<Binary | Bool | Logic, (a: number, b: number) => number> = {
  "+":  (a, b) => a + b,
  "-":  (a, b) => a - b,
  "*":  (a, b) => a * b,
  "/":  (a, b) => a / b,
  "<":  (a, b) => a < b ? 1 : 0,
  ">":  (a, b) => a > b ? 1 : 0,
  "<=": (a, b) => a <= b ? 1 : 0,
  ">=": (a, b) => a >= b ? 1 : 0,
  "==": (a, b) => a === b ? 1 : 0,
  "!=": (a, b) => a !== b ? 1 : 0,
  "or": (a, b) => (a !== 0) || (b !== 0) ? 1 : 0,
  "and":(a, b) => (a !== 0) && (b !== 0) ? 1 : 0,
};

const COMPARISON_OPS = new Set<Binary | Bool | Logic>(["<", ">", "<=", ">=", "==", "!="]);

class ReturnSignal {
  constructor(public value: Value | undefined) {}
}

const forDir: Record<Direction, (n: number) => number> = {
  "TO":     (n) => n + 1,
  "DOWNTO": (n) => n - 1,
};

function toNum(val: Value): number {
  if (typeof val === "number") {
    return val;
  }
  throw new Error("Cannot do arithmetic on a non-number");
}

function toArr(val: Value): Value[] {
  if (Array.isArray(val)) {
    return val;
  }
  throw new Error("Expected array type type");
}

function readVar(name: string, scope: Scope): Value {
  const ref = scope.refs.get(name);
  if (ref) return ref.get();
  const v = scope.env.get(name);
  if (v === undefined) throw new Error(`Undefined variable "${name}"`);
  return v;
}

function writeVar(name: string, value: Value, scope: Scope) {
  const ref = scope.refs.get(name);
  if (ref) ref.set(value);
  else scope.env.set(name, value);
}

function resolveRef(expr: Expr, scope: Scope, functions: FunctionMap, frames: Frame[], line: number): Ref {
  if (expr.kind === "Variable") {
    const existing = scope.refs.get(expr.name);
    if (existing) return existing;
    const name = expr.name;
    return {
      get: () => readVar(name, scope),
      set: (v: Value) => writeVar(name, v, scope),
    };
  }

  if (expr.kind === "Index") {
    const arr = toArr(evaluate(expr.array, scope, functions, frames, line));
    const idx = toNum(evaluate(expr.index, scope, functions, frames, line));
    return {
      get: () => {
        const v = arr[idx];
        if (v === undefined) throw new Error(`Index ${idx} out of bounds`);
        return v;
      },
      set: (v: Value) => { arr[idx] = v; },
    };
  }

  throw new Error(`Cannot pass "${expr.kind}" by reference on line ${line}. only array elements and variables can be ref arguments`);
}

function evaluate(expr: Expr, scope: Scope, functions: FunctionMap, frames: Frame[], line: number): Value {
  switch (expr.kind) {
    case "Number": return expr.value;
    case "Variable": return readVar(expr.name, scope);
    case "Array": {
      const arr: Value[] = [];
      expr.elements.forEach(e => arr.push(evaluate(e, scope, functions, frames, line)));
      return arr;
    }
    case "Index": {
      const arr = toArr(evaluate(expr.array, scope, functions, frames, line));
      const idx = toNum(evaluate(expr.index, scope, functions, frames, line));
      const val = arr[idx];
      if (val === undefined) throw new Error(`Index ${idx} out of bounds`);
      return val;
    }
    case "Binary": {
      const left = toNum(evaluate(expr.left, scope, functions, frames, line));
      const right = toNum(evaluate(expr.right, scope, functions, frames, line));
      const result =  binaryOp[expr.op](left, right);
      
      if (COMPARISON_OPS.has(expr.op)) {
        const event: FrameEvent = { kind: "compare", a: left, b: right, result: result != 0 };
        frames.push(makeFrame(frames, line, event, scope, { comparisons: 1 }));
      }
      return result;
    }
    case "Unary": return -1 * toNum(evaluate(expr.operand, scope, functions, frames, line));
    case "Call": {
      const result = callFunction(expr, scope, functions, frames);
      if (result === undefined) {
        throw new Error(`Function "${expr.name}" does not have a return value on line ${expr.line}`);
      }
      return result;
    }
  }
}

function countArrayCells(env: Env): number {
  function count(v: Value): number {
    if (!Array.isArray(v)) return 0;
    let total = v.length
    for (const el of v) total += count(el);
    return total;
  }

  let total = 0;
  for (const v of env.values()) total += count(v);
  return total;
}

function deriveStructures(env: Env): Structure[] {
  const structures: Structure[] = [];
  for (const [name, value] of env.entries()) {
    if (Array.isArray(value)) structures.push({ kind: "array", id: name, values: structuredClone(value) });
  }
  return structures;
}

function makeFrame(
  frames: Frame[], line: number, event: FrameEvent, 
  scope: Scope, countersDelta?: Partial<Counters>
): Frame {
  const previous = frames.at(-1);
  const prevCounters = previous?.counters ?? { comparisons: 0, swaps: 0, visits: 0 };
  const counters: Counters = {
    comparisons: prevCounters.comparisons + (countersDelta?.comparisons ?? 0),
    swaps:       prevCounters.swaps       + (countersDelta?.swaps       ?? 0),
    visits:      prevCounters.visits      + (countersDelta?.visits      ?? 0),
  };
  const memory: Memory = {
    stackDepth: scope.depth,
    arrayCells: countArrayCells(scope.env),
  };
  
  return {
    line, event,
    structures: deriveStructures(scope.env),
    env: Object.fromEntries(structuredClone(scope.env)),
    counters,
    memory,
    timestampMs: performance.now(),
  };
}

function execute(stmt: Stmt, scope: Scope, functions: FunctionMap, frames: Frame[]) {
  switch (stmt.kind) {
    case "Assign": {
      let value = evaluate(stmt.value, scope, functions, frames, stmt.line);
      const target = stmt.target;

      if (target.indices.length === 0) {
        writeVar(target.name, value, scope);
      } else {
        let container = toArr(readVar(target.name, scope));

        for (let i = 0; i < target.indices.length - 1; i++) {
          const idx = toNum(evaluate(target.indices[i]!, scope, functions, frames, stmt.line));
          const next = container[idx];
          if (!Array.isArray(next)) {
            throw new Error(`Cannot index into "${target.name}" at depth ${i}`);
          }
          container = next;
        }
        const lastIdx = toNum(evaluate(target.indices.at(-1)!, scope, functions, frames, stmt.line));
        container[lastIdx] = value;
      }

      const event: FrameEvent = { kind: "assign", name: target.name, value: structuredClone(value) };
      frames.push(makeFrame(frames, stmt.line, event, scope));
      return;
    }
    case "If": {
      const taken = toNum(evaluate(stmt.condition, scope, functions, frames, stmt.line)) !== 0;
      const event: FrameEvent = { kind: "branch", taken };
      frames.push(makeFrame(frames, stmt.line, event, scope));
      
      if (taken) stmt.thenBranch.forEach((s) => execute(s, scope, functions, frames));
      else if (stmt.elseBranch) stmt.elseBranch.forEach((s) => execute(s, scope, functions, frames));
      return;
    }
    case "While": {
      let condition = toNum(evaluate(stmt.condition, scope, functions, frames, stmt.line)) !== 0;

      while (condition) {
        stmt.block.forEach(s => execute(s, scope, functions, frames));
        condition = toNum(evaluate(stmt.condition, scope, functions, frames, stmt.line)) !== 0;
      }

      return;
    }
    case "For": {
      const from = toNum(evaluate(stmt.from, scope, functions, frames, stmt.line));
      const to = toNum(evaluate(stmt.to, scope, functions, frames, stmt.line));
      const step = forDir[stmt.dir];
      const done = (i: number) => stmt.dir === "TO" ? i > to : i < to;

      for (let i = from; !done(i); i = step(i)) {
        writeVar(stmt.name, i, scope);
        stmt.block.forEach(s => execute(s, scope, functions, frames));
      }
      scope.env.delete(stmt.name);

      return;
    }
    case "Return": {
      const value = stmt.value === undefined ? undefined : evaluate(stmt.value, scope, functions, frames, stmt.line);
      throw new ReturnSignal(value);
    }
    case "Call": {
      callFunction(stmt, scope, functions, frames);
    }
  }
}


function callFunction(call: Call, scope: Scope, functions: FunctionMap, frames: Frame[]): Value | undefined {
  const { name, args, line } = call;

  const funct = functions.get(name);
  if (funct === undefined) throw new Error(`Function "${name}" on line ${line} is undefined`);
  const params = funct.params;
  if (params.length !== args.length) throw new Error(`Function ${name} on line ${line} expected ${params.length} but got ${args.length}`);

  const funcEnv: Env = new Map();
  const funcRefs: RefEnv = new Map();
  const argSnapshot: Value[] = [];

  for (let i = 0; i < args.length; i++) {
    const param = params[i]!;
    if (param.byRef) {
      const ref = resolveRef(args[i]!, scope, functions, frames, line);
      funcRefs.set(param.name, ref);
      argSnapshot.push(ref.get());
    } else {
      const value = evaluate(args[i]!, scope, functions, frames, line);
      funcEnv.set(param.name, value);
      argSnapshot.push(value);
    }
  }

  const funcScope: Scope = { env: funcEnv, refs: funcRefs, depth: scope.depth + 1 };

  let returnValue: Value | undefined;
  try {
    for (const fStmt of funct.block) {
      execute(fStmt, funcScope, functions, frames);
    }
    throw new Error(`No return statment specified for function "${name}"`);
  } catch (error) {
    if (!(error instanceof ReturnSignal)) throw error;
    returnValue = error.value;
    const event: FrameEvent = { kind: "return", name, value: structuredClone(returnValue ?? 0) };
    frames.push(makeFrame(frames, line, event, funcScope));
  }

  const instrumentation = INSTRUMENTATION[name];
  if (instrumentation) {
    const event = instrumentation.event ? applyEventTemplate(instrumentation.event, argSnapshot) : undefined;
    if (event) frames.push(makeFrame(frames, line, event, scope, instrumentation.counters));
  }

  return returnValue;
}

export function interpret(program: Program): Frame[] {
  const env: Env = new Map();
  const frames: Frame[] = [];
  const functions: FunctionMap = new Map();
  const scope: Scope = { env, refs: new Map(), depth: 0 };

  for (const builtin of PRELUDE_FUNCTIONS) functions.set(builtin.name, builtin);

  for (const stmt of program) {
    if (stmt.kind === "Function") {
      if (PRELUDE_NAMES.has(stmt.name)) {
        throw new Error(`"${stmt.name}" on line ${stmt.line} is a reserved built-in and cannot be redefined`);
      }
      functions.set(stmt.name, stmt);
    }
  }

  for (const stmt of program) {
    if (stmt.kind !== "Function") execute(stmt, scope, functions, frames);
  }

  return frames;
}