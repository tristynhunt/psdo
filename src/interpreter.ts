import type { Binary, Bool, Counters, Expr, Frame, FrameEvent, Program, Stmt, Structure, Env, FunctionDef, Value, Direction, FunctionMap, Call, Scope, Memory, RefEnv, Ref, Logic, Location, Target, Params, ClassMap, ObjectValue, Args } from "./types.js";
import { tokenise } from "./lexer.js";
import { parseProgram } from "./ast.js";
import { PRELUDE } from "./prelude.js"
import { INSTRUMENTATION } from "./instrumentation.js"

const STACK_DEPTH_LIMIT = 128;
const EXECUTION_LIMIT = 165535;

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

const forDir: Record<Direction, (n: number) => number> = {
  "TO":     (n) => n + 1,
  "DOWNTO": (n) => n - 1,
};

const COMPARISON_OPS = new Set<Binary | Bool | Logic>(["<", ">", "<=", ">=", "==", "!="]);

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
  throw new Error(`Expected a number but got ${describe(val)}`);
}

function toArr(val: Value): Value[] {
  if (Array.isArray(val)) return val;
  throw new Error(`Expected an array but got ${describe(val)}`);
}

function isObject(val: Value): val is ObjectValue {
  return typeof val === "object" && !Array.isArray(val);
}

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
  if (v === undefined) throw new Error(`Undefined variable "${name}"`);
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

class Interpreter {
  private readonly frames: Frame[] = [];
  private readonly functions: FunctionMap = new Map();
  private readonly classes: ClassMap = new Map();
  private readonly structureIds = new WeakMap<Value[], string>;
  private nextStructureId = 0;
  private executionCount = 0;
  private line = 1;

  private readonly program: Program;

  constructor(program: Program) {
    this.program = program;

    for (const builtin of PRELUDE_FUNCTIONS) this.functions.set(builtin.name, builtin);

    for (const stmt of program) {
      if (stmt.kind === "Class") this.classes.set(stmt.name, stmt);
    }
    
    for (const stmt of program) {
      if (stmt.kind === "Function") {
        if (PRELUDE_NAMES.has(stmt.name)) {
          throw new Error(`"${stmt.name}" is a reserved built-in and cannot be redefined (line ${stmt.line})`);
        }
        this.functions.set(stmt.name, stmt);
      }
    }
  }

  run(): Frame[] {
    const env: Env = new Map();
    const scope: Scope = { env, refs: new Map(), depth: 0 };

    for (const stmt of this.program) {
      if (stmt.kind === "Function" || stmt.kind === "Class") continue;
      this.execute(stmt, scope);
    }

    const endLine = this.program.at(-1)?.line ?? 1;
    this.emit(endLine, { kind: 'end' }, scope);

    return this.frames;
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
        if (v === undefined) throw new Error(`Index ${idx} out of bounds`);
        return v;
      },
      set: (v: Value) => {
        if (!Number.isInteger(idx) || idx < 0) throw new Error(`Index ${idx} out of bounds`)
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
      if (!self) throw new Error(`"this" can only be used inside a class (line ${this.line})`);
      place = { get: () => self, set: () => { throw new Error(`Can't assign to "this" (line ${this.line})`); } };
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
      case "Unary": return -1 * toNum(this.evaluate(expr.operand, scope));
      case "Call": {
        const result = this.callFunction(expr, scope);
        if (result === undefined) {
          throw new Error(`Function "${rootName(expr.callee)}" does not have a return value (line ${expr.line})`);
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

  private execute(stmt: Stmt, scope: Scope) {
    if (++this.executionCount >= EXECUTION_LIMIT) {
      throw new Error(`Execution limit of ${EXECUTION_LIMIT} reached, ensure there are no infinite loops (line ${stmt.line})`);
    }
    
    const outerLine = this.line;
    this.line = stmt.line;
    try {
      this.executeStmt(stmt, scope);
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
        if (arg.kind !== "Path") throw new Error(`Only variables and array elements can be passed by reference (line ${this.line})`);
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
      if (enforceRtrn) throw new Error(`No return statement specified for function "${name}"`);
      return undefined;
    } catch (error) {
      if (!(error instanceof ReturnSignal)) throw error;
      const event: FrameEvent = { kind: "return", name, value: structuredClone(error.value ?? 0) };
      this.emit(this.line, event, scope);
      return error.value;
    }
  }

  private callFunction(call: Call, scope: Scope): Value | undefined {
    if (scope.depth >= STACK_DEPTH_LIMIT) {
      throw new Error(`Stack depth limit of ${STACK_DEPTH_LIMIT} reached, ensure there are no infinite loops (line ${call.line})`);
    }
    
    const { callee, args, line } = call;
    if (callee.path.length > 0) return this.callMethod(call, scope);
    const name = rootName(callee);

    const funct = this.functions.get(name);
    if (funct === undefined) throw new Error(`Function "${name}" is undefined (line ${line})`);
    const params = funct.params;
    if (params.length !== args.length) throw new Error(`Function ${name} expected ${params.length} but got ${args.length} (line ${line})`);

    const { env, refs, snapshot, locations } = this.bindArguments(params, args, scope);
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
    if (!isObject(obj)) throw new Error(`Can't read field "${name}" of ${describe(obj)} (line ${this.line})`);

    const cls = this.classes.get(obj.cls)!;
    const decl = cls.fields.find((f) => f.name === name);
    if (!decl) {
      if (cls.methods.some((m) => m.fn.name === name)) throw new Error(`"${name}" is a method of ${cls.name}, not a field (line ${this.line})`);
      throw new Error(`Class ${cls.name} has no field "${name}" (line ${this.line})`);
    }
    if (decl.access === "private" && scope.self?.cls !== obj.cls) {
      throw new Error(`Field "${name}" of ${cls.name} is private, declare it as "public ${name}" to use it outside the class (line ${this.line})`);
    }

    const value = obj.fields[name];
    return {
      get: () => {
        const v = obj.fields[name];
        if (v === undefined) throw new Error(`Field "${name}" has not been assigned (line ${this.line})`);
        return v;
      },
      set: (v: Value) => { obj.fields[name] = v; },
      ...(Array.isArray(value) ? { location: { structureId: this.stableIdFor(value), indices: [] } } : {})
    };
  }

  private newObject(name: string, args: Args, scope: Scope): ObjectValue {
    const cls = this.classes.get(name);
    if (!cls) throw new Error(`Class definition for ${name} does not exist (line ${this.line})`);
    if (args.length !== (cls.ctor?.params.length ?? 0)) 
      throw new Error(`Incorrect number of arguments for ${name} constructor, expected ${cls.ctor?.params.length ?? 0} but got ${args.length} (line ${this.line})`);

    const obj: ObjectValue = { kind: "object", cls: name, fields: {} };
    if (!cls.ctor) return obj;

    if (scope.depth >= STACK_DEPTH_LIMIT) {
      throw new Error(`Stack depth limit of ${STACK_DEPTH_LIMIT} reached, ensure there are no infinite loops (line ${this.line})`);
    }

    const { env, refs } = this.bindArguments(cls.ctor.params, args, scope); 
    const ctorScope: Scope = { env, refs, depth: scope.depth + 1, self: obj };
    this.runBody(cls.ctor.block, ctorScope, name, false);

    return obj;
  }

  private callMethod(call: Call, scope: Scope): Value | undefined {
    const callee = {...call.callee, path: call.callee.path.slice()};
    const target = callee.path.splice(-1, 1)[0]!;
    if(target.kind === "Index") throw new Error(`An array index cannot be called as a method (line ${this.line})`);
    
    const name = target.name;
    const obj = this.resolveTarget(callee, scope).get();
    if(!isObject(obj)) throw new Error(`Can't call method "${name}" on ${describe(obj)}`);
    
    const cls = this.classes.get(obj.cls)!;
    const method = cls.methods.find((m) => m.fn.name === name);
    if (!method) {
      if (cls.fields.some((f) => f.name === name)) throw new Error(`"${name}" is a field of ${cls.name}, not a method (line ${this.line})`);
      throw new Error(`Class ${cls.name} has no method "${name}" (line ${this.line})`);
    }
    if (method.access === "private" && scope.self?.cls !== obj.cls) {
      throw new Error(`Method "${name}" of ${cls.name} is private, declare it as "public function ${name}()" to use it outside the class (line ${this.line})`);
    }

    const { params, block } = method.fn;
    if (params.length !== call.args.length) throw new Error(`Function ${name} expected ${params.length} but got ${call.args.length} (line ${this.line})`);
    const { env, refs } = this.bindArguments(params, call.args, scope);
    const mthdScope: Scope = { env, refs, depth: scope.depth + 1, self: obj };

    return this.runBody(block, mthdScope, name);
  }

  // ====== Helpers ====== //
  
  private makeFrame(line: number, event: FrameEvent, scope: Scope, countersDelta?: Partial<Counters>): Frame {
    const previous = this.frames.at(-1);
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
      structures: this.deriveStructures(scope.env),
      env: Object.fromEntries(structuredClone(scope.env)),
      counters,
      memory,
      timestampMs: performance.now(),
    };
  }

  private emit(line: number, event: FrameEvent, scope: Scope, countersDelta?: Partial<Counters>): void {
    this.frames.push(this.makeFrame(line, event, scope, countersDelta));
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
}


export function interpret(program: Program): Frame[] {  
  return new Interpreter(program).run();
}