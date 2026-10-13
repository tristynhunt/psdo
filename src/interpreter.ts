import type { Binary, Bool, Counters, Expr, Frame, FrameEvent, Program, Stmt, Structure, Env, FunctionDef, Value, Direction, FunctionMap, Call, Scope, Memory, RefEnv, Ref, Logic, Location } from "./types.js";
import { tokenise } from "./lexer.js";
import { parseProgram } from "./ast.js";
import { PRELUDE } from "./prelude.js"
import { INSTRUMENTATION } from "./instrumentation.js"

const STACK_DEPTH_LIMIT = 128;
const EXECUTION_LIMIT = 165535;
let   EXECUTION_COUNT = 0;

function loadPrelude(): FunctionDef[] {
  const program = parseProgram(tokenise(PRELUDE));
  return program.filter((stmt): stmt is FunctionDef => stmt.kind === "Function");
}

export const PRELUDE_FUNCTIONS = loadPrelude();
const PRELUDE_NAMES = new Set(PRELUDE_FUNCTIONS.map(f => f.name));

function applyEventTemplate(template: Record<string, unknown>, argValues: Value[], argLocations: (Location | undefined)[]): FrameEvent {
  const result: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(template)) {
    if (typeof val === "string") {
      const argMatch = /^\$arg(\d+)$/.exec(val);
      if (argMatch) {
        const idx = Number(argMatch[1]);
        const argVal = argValues[idx];
        if (argVal === undefined) {
          throw new Error(`Instrumentation template references $arg${idx} but only ${argValues.length} argument(s) were given`);
        }
        result[key] = argVal;
        continue;
      }

      const locMatch = /^\$argLoc(\d+)$/.exec(val);
      if (locMatch) {
        const idx = Number(locMatch[1]);
        if (idx >= argLocations.length) {
          throw new Error(`Instrumentation template references $argLoc${idx} but only ${argLocations.length} argument(s) were given`);
        }
        if (argLocations[idx] !== undefined) result[key] = argLocations[idx];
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

const lazyEvalCheck: Partial<Record<Binary | Bool | Logic, (a: number) => boolean>> = {
  "and": (a) => a === 0,
  "or":  (a) => a !== 0,
}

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

let structureIds = new WeakMap<Value[], string>();
let nextStructureId = 0;

function stableIdFor(arr: Value[]): string {
  let id = structureIds.get(arr);
  if (id === undefined) {
    id = `struct${nextStructureId++}`;
    structureIds.set(arr, id);
  }
  return id;
}

interface Located {
  value: Value;
  location?: Location;
}

function evaluateLocated(expr: Expr, scope: Scope, functions: FunctionMap, frames: Frame[], line: number): Located {
  if (expr.kind === "Variable") {
    const value = readVar(expr.name, scope);
    const structureId = Array.isArray(value) ? stableIdFor(value) : expr.name;
    return { value, location: { structureId, indices: [] } };
  }

  if (expr.kind === "Index") {
    const base = evaluateLocated(expr.array, scope, functions, frames, line);
    const arr = toArr(base.value);
    const idx = toNum(evaluate(expr.index, scope, functions, frames, line));
    const val = arr[idx];
    if (val === undefined) throw new Error(`Index ${idx} out of bounds`);
    const location = base.location && { structureId: base.location.structureId, indices: [...base.location.indices, idx] };
    return location ? { value: val, location } : { value: val };
  }

  return { value: evaluate(expr, scope, functions, frames, line) };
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
    const value = readVar(name, scope);
    const structureId = Array.isArray(value) ? stableIdFor(value) : name;
    return {
      get: () => readVar(name, scope),
      set: (v: Value) => writeVar(name, v, scope),
      location: { structureId, indices: [] }
    };
  }

  if (expr.kind === "Index") {
    const base = evaluateLocated(expr.array, scope, functions, frames, line);
    const arr = toArr(base.value);
    const idx = toNum(evaluate(expr.index, scope, functions, frames, line));
    const location = base.location && { structureId: base.location.structureId, indices: [...base.location.indices, idx] };
    return {
      get: () => {
        const v = arr[idx];
        if (v === undefined) throw new Error(`Index ${idx} out of bounds`);
        return v;
      },
      set: (v: Value) => { arr[idx] = v; },
      ...(location ? { location } : {})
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
      const leftL = evaluateLocated(expr.left, scope, functions, frames, line);
      const left = toNum(leftL.value);
      let rightL;
      let right;
      let result;

      const lazyCheck = lazyEvalCheck[expr.op] !== undefined ? lazyEvalCheck[expr.op]!(left) : false;
      try {
        rightL = evaluateLocated(expr.right, scope, functions, frames, line);
        right = toNum(rightL.value);
        result =  binaryOp[expr.op](left, right);
        
      } catch (error) {
        if (!lazyCheck) throw error;
        right = left; result = left; rightL = leftL;
      }
      if (COMPARISON_OPS.has(expr.op)) {
        const actualEvent = (leftL.location?.indices.length ?? 0) > 0 || (rightL.location?.indices.length ?? 0) > 0;
        const event: FrameEvent = {
          kind: "compare", a: left, b: right, result: result != 0,
          ...(leftL.location ? { aLocation: leftL.location } : {}),
          ...(rightL.location ? { bLocation: rightL.location } : {}),
        };
        frames.push(makeFrame(frames, line, event, scope, actualEvent ? { comparisons: 1 } : undefined));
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
    if (Array.isArray(value)) structures.push({ kind: "array", id: stableIdFor(value), name, values: structuredClone(value) });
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
  EXECUTION_COUNT++;
  if (EXECUTION_COUNT >= EXECUTION_LIMIT) {
    throw new Error(`Execution limit of ${EXECUTION_LIMIT} reached, ensure there are no infinite loops (line ${stmt.line})`);
  }
  
  switch (stmt.kind) {
    case "Assign": {
      let value = evaluate(stmt.value, scope, functions, frames, stmt.line);
      const target = stmt.target;
      let location: Location | undefined;

      if (target.indices.length === 0) {
        writeVar(target.name, value, scope);
      } else {
        const root = toArr(readVar(target.name, scope));
        const structureId = stableIdFor(root);
        const indices: number[] = [];
        let container = root;

        for (let i = 0; i < target.indices.length - 1; i++) {
          const idx = toNum(evaluate(target.indices[i]!, scope, functions, frames, stmt.line));
          indices.push(idx);
          const next = container[idx];
          if (!Array.isArray(next)) {
            throw new Error(`Cannot index into "${target.name}" at depth ${i}`);
          }
          container = next;
        }
        const lastIdx = toNum(evaluate(target.indices.at(-1)!, scope, functions, frames, stmt.line));
        indices.push(lastIdx);
        container[lastIdx] = value;
        location = { structureId, indices };
      }

      const event: FrameEvent = {
        kind: "assign", name: target.name, value: structuredClone(value),
        ...(location ? { location } : {})
      };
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
  if (scope.depth >= STACK_DEPTH_LIMIT) {
    throw new Error(`Stack depth limit of ${STACK_DEPTH_LIMIT} reached, ensure there are no infinite loops (line ${call.line})`);
  }
  
  const { name, args, line } = call;

  const funct = functions.get(name);
  if (funct === undefined) throw new Error(`Function "${name}" on line ${line} is undefined`);
  const params = funct.params;
  if (params.length !== args.length) throw new Error(`Function ${name} on line ${line} expected ${params.length} but got ${args.length}`);

  const funcEnv: Env = new Map();
  const funcRefs: RefEnv = new Map();
  const argSnapshot: Value[] = [];
  const argLocations: (Location | undefined)[] = [];

  for (let i = 0; i < args.length; i++) {
    const param = params[i]!;
    if (param.byRef) {
      const ref = resolveRef(args[i]!, scope, functions, frames, line);
      funcRefs.set(param.name, ref);
      argSnapshot.push(ref.get());
      argLocations.push(ref.location);
    } else {
      const located = evaluateLocated(args[i]!, scope, functions, frames, line);
      funcEnv.set(param.name, located.value);
      argSnapshot.push(located.value);
      argLocations.push(located.location);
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
    const event = instrumentation.event ? applyEventTemplate(instrumentation.event, argSnapshot, argLocations) : undefined;
    if (event) frames.push(makeFrame(frames, line, event, scope, instrumentation.counters));
  }

  return returnValue;
}

export function interpret(program: Program): Frame[] {
  structureIds = new WeakMap();
  nextStructureId = 0;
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

  frames.push(makeFrame(frames, program.at(-1)!.line, { kind: 'end' }, scope));

  return frames;
}