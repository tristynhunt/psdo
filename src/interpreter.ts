import type { Binary, Bool, Counters, Expr, Frame, FrameEvent, Program, Stmt, Structure, Env, FunctionDef, Value, Direction, FunctionMap, Call, Scope, Memory, RefEnv, Ref, Logic, Location, Target, Params, ClassMap, ObjectValue, Args, SessionStats, ClassDef } from "./types.js";
import { COUNTERS_DEFAULT } from "./types.js";
import { tokenise } from "./lexer.js";
import { parseProgram } from "./ast.js";
import { PRELUDE } from "./prelude.js"
import { INSTRUMENTATION } from "./instrumentation.js"
import { RuntimeError } from "./errors.js";
import { fail, makeError } from "./messages.js";

const STACK_DEPTH_LIMIT = 128;
const EXECUTION_LIMIT = 165535;

function loadPrelude(): (FunctionDef | ClassDef)[] {
  const program = parseProgram(tokenise(PRELUDE));
  const defs = program.filter((stmt) => stmt.kind === "Class" || stmt.kind === "Function");
  return defs;
}

export const PRELUDE_DEFS = loadPrelude();
const PRELUDE_NAMES = new Set(PRELUDE_DEFS.map(stmt => stmt.name));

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
  "%":  (a, b) => a % b,
  "^":  (a, b) => Math.pow(a, b),
  "<":  (a, b) => a < b ? 1 : 0,
  ">":  (a, b) => a > b ? 1 : 0,
  "<=": (a, b) => a <= b ? 1 : 0,
  ">=": (a, b) => a >= b ? 1 : 0,
  "==": (a, b) => a === b ? 1 : 0,
  "!=": (a, b) => a !== b ? 1 : 0,
  "or": (a, b) => (a !== 0) || (b !== 0) ? 1 : 0,
  "and":(a, b) => (a !== 0) && (b !== 0) ? 1 : 0,
};

const forDir: Record<Direction, (n: number) => number> = {
  "TO":     (n) => n + 1,
  "DOWNTO": (n) => n - 1,
};

const COMPARISON_OPS = new Set<Binary | Bool | Logic>(["<", ">", "<=", ">=", "==", "!="]);

type Checkpoint = { env: Env; functions: FunctionMap; classes: ClassMap; counters: Counters };

class ReturnSignal {
  constructor(public value: Value | undefined) {}
}

function describe(val: Value): string {
  if (typeof val === "number") return "a number";
  if (Array.isArray(val)) return "an array";
  return `an object (${val.cls})`;
}

function toNum(val: Value): number {
  if (typeof val === "number") return val;
  fail("expectedNumber", { got: describe(val) });
}

function toArr(val: Value): Value[] {
  if (Array.isArray(val)) return val;
  fail("expectedArray", { got: describe(val) });
}

function isObject(val: Value): val is ObjectValue {
  return typeof val === "object" && !Array.isArray(val);
}

// functions where the body is written here in typescript because psdo cant
// express them, still needs to be declared in prelude.psdo
const NATIVE: Record<string, (args: Value[]) => Value> = {
  len: ([a]) => toArr(a!).length,
};

interface Located {
  value: Value;
  location?: Location;
}

function rootName(target: Target): string {
  return target.root.kind === "This" ? "this" : target.root.name;
}

function eventName(target: Target): string {
  let name = rootName(target);
  for (const a of target.path) {
    if (a.kind === "Field") name += `.${a.name}`;
  }
  return name;
}

function readVar(name: string, scope: Scope): Value {
  const ref = scope.refs.get(name);
  if (ref) return ref.get();
  const v = scope.env.get(name);
  if (v === undefined) fail("undefinedVariable", { name });
  return v;
}

function writeVar(name: string, value: Value, scope: Scope) {
  const ref = scope.refs.get(name);
  if (ref) ref.set(value);
  else scope.env.set(name, value);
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

export class Interpreter {
  // == exists for whole session == //
  private readonly functions: FunctionMap = new Map();
  private readonly classes: ClassMap = new Map();
  private readonly structureIds = new WeakMap<Value[], string>;
  private nextStructureId = 0;
  private scope: Scope = { env: new Map(), refs: new Map(), depth: 0 };
  private counters: Counters = { ...COUNTERS_DEFAULT };
  
  // == one input == //
  private frames: Frame[] = [];
  private executionCount = 0;
  
  private line = 1;

  constructor() {
    for (const builtin of PRELUDE_DEFS) {
      if (builtin.kind === "Class") this.classes.set(builtin.name, builtin);
      if (builtin.kind === "Function") this.functions.set(builtin.name, builtin);
    }
  }

  define(chunk: Program): void {
    for (const stmt of chunk) {
      if (stmt.kind === "Class") {
        if (PRELUDE_NAMES.has(stmt.name)) {
          throw makeError("reservedName", { name: stmt.name }).withLine(stmt.line);
        }
        this.classes.set(stmt.name, stmt);
      }
    }
    
    for (const stmt of chunk) {
      if (stmt.kind === "Function") {
        if (PRELUDE_NAMES.has(stmt.name)) {
          throw makeError("reservedName", { name: stmt.name }).withLine(stmt.line);
        }
        this.functions.set(stmt.name, stmt);
      }
    }
  }

  exec(chunk: Program): Frame[] {
    this.frames = [];
    this.executionCount = 0;

    for (const stmt of chunk) {
      if (stmt.kind === "Function" || stmt.kind === "Class") continue;
      this.execute(stmt, this.scope);
    }

    const endLine = chunk.at(-1)?.line ?? 1;
    this.emit(endLine, { kind: 'end' }, this.scope);

    return this.frames;
  }

  evalTop(expr: Expr): { value: Value | undefined; frames: Frame[] } {
    this.frames = [];
    this.executionCount = 0;
    const scope = this.scope;
    this.line = 1;
    try {
      const value = expr.kind === "Call" ? this.callFunction(expr, scope) : this.evaluate(expr, scope); 
      this.emit(this.line, { kind: 'end' }, scope);
      return { value, frames: this.frames };
    } catch (e) {
      if (e instanceof RuntimeError && e.line === undefined) throw e.withLine(1);
      throw e;
    }
  }

  restore(point: Checkpoint): void {
    this.scope.env = point.env;
    this.functions.clear();
    this.classes.clear();
    for (const [name, def] of point.functions) this.functions.set(name, def);
    for (const [name, def] of point.classes)   this.classes.set(name, def);
    this.counters = point.counters;
  }

  checkpoint(): Checkpoint {
    return {
      env: structuredClone(this.scope.env),
      functions: new Map(this.functions),
      classes: new Map(this.classes),
      counters: { ...this.counters }
    };
  }


  // ====== Target Referencing ====== //

  private variableRef(name: string, scope: Scope): Ref {
    const ref = scope.refs.get(name);
    if (ref) return ref;
    
    const value = scope.env.get(name);
    const structureId = Array.isArray(value) ? this.stableIdFor(value) : name;
    return {
      get: () => readVar(name, scope),
      set: (v: Value) => writeVar(name, v, scope),
      location: { structureId, indices: [] }
    };
  }

  private elementRef(parent: Ref, index: Expr, scope: Scope): Ref {
    const arr = toArr(parent.get());
    const idx = toNum(this.evaluate(index, scope));
    const location = parent.location && { 
      structureId: parent.location.structureId, 
      indices: [...parent.location.indices, idx]
    };

    return {
      get: () => {
        const v = arr[idx];
        if (v === undefined) fail("indexOutOfBounds", { idx });
        return v;
      },
      set: (v: Value) => {
        if (!Number.isInteger(idx) || idx < 0) fail("indexOutOfBounds", { idx });
        arr[idx] = v;
      },
      ...(location ? { location } : {})
    };
  }

  private resolveTarget(target: Target, scope: Scope): Ref {
    const { root, path } = target;

    let place: Ref;
    if (root.kind === "This") {
      const self = scope.self;
      if (!self) fail("thisOutsideClass");
      place = { get: () => self, set: () => fail("cannotAssignThis") };
    } else {
      place = this.variableRef(root.name, scope);
    }

    for (const a of path) {
      switch (a.kind) {
        case "Field":
          place = this.fieldRef(place, a.name, scope);
          break;
        case "Index":
          place = this.elementRef(place, a.index, scope);
          break;
      }
    }
    return place;
  }

  private evaluateLocated(expr: Expr, scope: Scope): Located {
    if (expr.kind === "Path") {
      const { get, location } = this.resolveTarget(expr.target, scope);
      return { value: get(), ...(location ? { location } : {}) };
    }

    return { value: this.evaluate(expr, scope) };
  }


  // ====== Expressions ====== //
  
  private evaluate(expr: Expr, scope: Scope): Value {
    switch (expr.kind) {
      case "Number": return expr.value;
      case "Array": {
        const arr: Value[] = [];
        expr.elements.forEach(e => arr.push(this.evaluate(e, scope)));
        return arr;
      }
      case "Path":
        return this.resolveTarget(expr.target, scope).get();
      case "New":
        return this.newObject(expr.name, expr.args, scope);
      case "Binary": {
        const leftL = this.evaluateLocated(expr.left, scope);
        const left = toNum(leftL.value);
        
        if (expr.op === "and" && left === 0) return 0;
        if (expr.op === "or" && left !== 0) return 1;
        
        const rightL = this.evaluateLocated(expr.right, scope);;
        const right = toNum(rightL.value);
        const result =  binaryOp[expr.op](left, right);

        if (COMPARISON_OPS.has(expr.op)) {
          const actualEvent = (leftL.location?.indices.length ?? 0) > 0 || (rightL.location?.indices.length ?? 0) > 0;
          const event: FrameEvent = {
            kind: "compare", a: left, b: right, result: result != 0,
            ...(leftL.location ? { aLocation: leftL.location } : {}),
            ...(rightL.location ? { bLocation: rightL.location } : {}),
          };
          this.emit(this.line, event, scope, actualEvent ? { comparisons: 1 } : undefined);
        }
        return result;
      }
      case "Unary": {
        const v = toNum(this.evaluate(expr.operand, scope));
        if (expr.op === "-") return -1 * v;
        return v === 0 ? 1 : 0;
      }
      case "Call": {
        const result = this.callFunction(expr, scope);
        if (result === undefined) {
          fail("noReturnValue", { name: rootName(expr.callee) });
        }
        return result;
      }
    }
  }


  // ====== Statements ====== //
  
  private executeStmt(stmt: Stmt, scope: Scope) {
    switch (stmt.kind) {
      case "Assign": {
        const target = stmt.target;
        const value = this.evaluate(stmt.value, scope);
        const place = this.resolveTarget(target, scope);
        place.set(value);

        const name = eventName(target);
        const event: FrameEvent = {
          kind: "assign", name, value: structuredClone(value),
          ...(target.path.length > 0 && place.location ? { location: place.location } : {})
        };
        this.emit(stmt.line, event, scope);
        return;
      }
      case "If": {
        const taken = toNum(this.evaluate(stmt.condition, scope)) !== 0;
        const event: FrameEvent = { kind: "branch", taken };
        this.emit(stmt.line, event, scope);
        
        if (taken) stmt.thenBranch.forEach((s) => this.execute(s, scope));
        else if (stmt.elseBranch) stmt.elseBranch.forEach((s) => this.execute(s, scope));
        return;
      }
      case "While": {
        let condition = toNum(this.evaluate(stmt.condition, scope)) !== 0;
        
        while (condition) {
          this.tick();
          stmt.block.forEach(s => this.execute(s, scope));
          condition = toNum(this.evaluate(stmt.condition, scope)) !== 0;
        }

        return;
      }
      case "For": {
        const from = toNum(this.evaluate(stmt.from, scope));
        const to = toNum(this.evaluate(stmt.to, scope));
        const step = forDir[stmt.dir];
        const done = (i: number) => stmt.dir === "TO" ? i > to : i < to;

        for (let i = from; !done(i); i = step(i)) {
          this.tick();
          writeVar(stmt.name, i, scope);
          stmt.block.forEach(s => this.execute(s, scope));
        }
        scope.env.delete(stmt.name);

        return;
      }
      case "Return": {
        const value = stmt.value === undefined ? undefined : this.evaluate(stmt.value, scope);
        throw new ReturnSignal(value);
      }
      case "Call": {
        this.callFunction(stmt, scope);
      }
    }
  }

  private tick() {
    if (++this.executionCount >= EXECUTION_LIMIT) fail("executionLimit", { limit: EXECUTION_LIMIT });
  }

  private execute(stmt: Stmt, scope: Scope) {    
    const outerLine = this.line;
    this.line = stmt.line;
    try {
      this.tick();
      this.executeStmt(stmt, scope);
    } catch (e) {
      if (e instanceof RuntimeError && e.line === undefined) throw e.withLine(stmt.line);
      throw e;
    } finally {
      this.line = outerLine;
    }
  }

  private bindArguments(params: Params, args: Args, scope: Scope) {
    const env: Env = new Map();
    const refs: RefEnv = new Map();
    const snapshot: Value[] = [];
    const locations: (Location | undefined)[] = [];

    for (let i = 0; i < args.length; i++) {
      const param = params[i]!;
      if (param.byRef) {
        const arg = args[i]!;
        if (arg.kind !== "Path") fail("byRefNeedsVariable");
        const ref = this.resolveTarget(arg.target, scope);
        refs.set(param.name, ref);
        snapshot.push(ref.get());
        locations.push(ref.location);
      } else {
        const located = this.evaluateLocated(args[i]!, scope);
        env.set(param.name, located.value);
        snapshot.push(located.value);
        locations.push(located.location);
      }
    }

    return { env, refs, snapshot, locations };
  }

  private runBody(block: Stmt[], scope: Scope, name: string, enforceRtrn = true): Value | undefined {
    try {
      for (const stmt of block) this.execute(stmt, scope);
      if (enforceRtrn) fail("missingReturn", { name });
      return undefined;
    } catch (error) {
      if (!(error instanceof ReturnSignal)) throw error;
      const event: FrameEvent = { kind: "return", name, value: structuredClone(error.value ?? 0) };
      this.emit(this.line, event, scope);
      return error.value;
    }
  }

  private callFunction(call: Call, scope: Scope): Value | undefined {
    if (scope.depth >= STACK_DEPTH_LIMIT) fail("stackDepth", { limit: STACK_DEPTH_LIMIT });
    
    const { callee, args, line } = call;
    if (callee.path.length > 0) return this.callMethod(call, scope);
    const name = rootName(callee);

    const funct = this.functions.get(name);
    if (funct === undefined) fail("undefinedFunction", { name });
    const params = funct.params;
    if (params.length !== args.length) fail("wrongArgCount", { kind: "Function", name, expected: params.length, got: args.length });

    const { env, refs, snapshot, locations } = this.bindArguments(params, args, scope);

    const native = NATIVE[name];
    if (native) return native(snapshot);

    const funcScope: Scope = { env, refs, depth: scope.depth + 1 };
    const returnValue = this.runBody(funct.block, funcScope, name);

    const instrumentation = INSTRUMENTATION[name];
    if (instrumentation) {
      const event = instrumentation.event ? applyEventTemplate(instrumentation.event, snapshot, locations) : undefined;
      if (event) this.emit(line, event, scope, instrumentation.counters);
    }

    return returnValue;
  }


  // ====== Classes ====== //

  private fieldRef(parent: Ref, name: string, scope: Scope): Ref {
    const obj = parent.get();
    if (!isObject(obj)) fail("fieldOfNonObject", { field: name, got: describe(obj) });

    const cls = this.classes.get(obj.cls)!;
    const decl = cls.fields.find((f) => f.name === name);
    if (!decl) {
      if (cls.methods.some((m) => m.fn.name === name)) fail("fieldIsMethod", { cls: cls.name, name });
      fail("noSuchField", { cls: cls.name, name });
    }
    if (decl.access === "private" && scope.self?.cls !== obj.cls) fail("privateField", { cls: cls.name, name });

    const value = obj.fields[name];
    return {
      get: () => {
        const v = obj.fields[name];
        if (v === undefined) fail("unassignedField", { name });
        return v;
      },
      set: (v: Value) => { obj.fields[name] = v; },
      ...(Array.isArray(value) ? { location: { structureId: this.stableIdFor(value), indices: [] } } : {})
    };
  }

  private newObject(name: string, args: Args, scope: Scope): ObjectValue {
    const cls = this.classes.get(name);
    if (!cls) fail("unknownClass", { name });
    if (args.length !== (cls.ctor?.params.length ?? 0)) 
      fail("wrongArgCount", { kind: "Constructor", name, expected: cls.ctor?.params.length ?? 0, got: args.length });

    const obj: ObjectValue = { kind: "object", cls: name, fields: {} };
    if (!cls.ctor) return obj;

    if (scope.depth >= STACK_DEPTH_LIMIT) fail("stackDepth", { limit: STACK_DEPTH_LIMIT });

    const { env, refs } = this.bindArguments(cls.ctor.params, args, scope); 
    const ctorScope: Scope = { env, refs, depth: scope.depth + 1, self: obj };
    this.runBody(cls.ctor.block, ctorScope, name, false);

    return obj;
  }

  private callMethod(call: Call, scope: Scope): Value | undefined {
    const callee = {...call.callee, path: call.callee.path.slice()};
    const target = callee.path.splice(-1, 1)[0]!;
    if(target.kind === "Index") fail("notCallable");
    
    const name = target.name;
    const obj = this.resolveTarget(callee, scope).get();
    if(!isObject(obj)) fail("methodOnNonObject", { name, got: describe(obj) });
    
    const cls = this.classes.get(obj.cls)!;
    const method = cls.methods.find((m) => m.fn.name === name);
    if (!method) {
      if (cls.fields.some((f) => f.name === name)) fail("methodIsField", { cls: cls.name, name });
      fail("noSuchMethod", { cls: cls.name, name });
    }
    if (method.access === "private" && scope.self?.cls !== obj.cls) fail("privateMethod", { cls: cls.name, name });

    const { params, block } = method.fn;
    if (params.length !== call.args.length) fail("wrongArgCount", { kind: "Method", name, expected: params.length, got: call.args.length });
    const { env, refs } = this.bindArguments(params, call.args, scope);
    const mthdScope: Scope = { env, refs, depth: scope.depth + 1, self: obj };

    return this.runBody(block, mthdScope, name);
  }

  // ====== Helpers ====== //
  
  private makeFrame(line: number, event: FrameEvent, scope: Scope, countersDelta?: Partial<Counters>): Frame {
    const counters: Counters = {
      comparisons: this.counters.comparisons + (countersDelta?.comparisons ?? 0),
      swaps:       this.counters.swaps       + (countersDelta?.swaps       ?? 0),
      visits:      this.counters.visits      + (countersDelta?.visits      ?? 0),
    };
    const memory: Memory = {
      stackDepth: scope.depth,
      arrayCells: countArrayCells(scope.env),
    };
    
    return {
      line, event,
      structures: this.deriveStructures(scope.env),
      env: Object.fromEntries(structuredClone(scope.env)),
      counters,
      memory,
      timestampMs: performance.now(),
    };
  }

  private emit(line: number, event: FrameEvent, scope: Scope, countersDelta?: Partial<Counters>): void {
    const frame = this.makeFrame(line, event, scope, countersDelta);
    this.counters = {...frame.counters};
    this.frames.push(frame);
  }

  private stableIdFor(arr: Value[]): string {
    let id = this.structureIds.get(arr);
    if (id === undefined) {
      id = `struct${this.nextStructureId++}`;
      this.structureIds.set(arr, id);
    }
    return id;
  }

  private deriveStructures(env: Env): Structure[] {
    const structures: Structure[] = [];
    for (const [name, value] of env.entries()) {
      if (Array.isArray(value)) 
        structures.push({ kind: "array", id: this.stableIdFor(value), name, values: structuredClone(value) });
    }
    return structures;
  }


  // ====== Accessors ====== //

  variableNames(): string[] {
    return [...this.scope.env.keys()];
  }

  variables(): Record<string, Value> {
    return Object.fromEntries(structuredClone(this.scope.env));
  }

  stats(): SessionStats {
    return {
      ...this.counters,
      arrayCells: countArrayCells(this.scope.env)
    };
  }
}


export function interpret(program: Program): Frame[] {  
  const interp = new Interpreter();
  interp.define(program);
  return interp.exec(program);
}