import type { Call, ClassDef, Expr, FieldDef, FunctionDef, MethodDef, Params, Program, Stmt, Target } from "./types.js";
import type { Diagnostic } from "./errors.js";
export type { Diagnostic };

type AssignStmt = Extract<Stmt, { kind: "Assign" }>;
type NewExpr = Extract<Expr, { kind: "New" }>;

type ClassInfo = {
  def: ClassDef;
  fields: Map<string, FieldDef>;
  methods: Map<string, MethodDef>;
};

type Context = 
  | { kind: "top" }
  | { kind: "function" }
  | { kind: "method"; cls: ClassInfo }
  | { kind: "constructor"; cls: ClassInfo };

// what is known to be set at the current statement
type Flow = {
  vars: Set<string>;
  fields: Set<string>;
  returns: boolean;
};

export type Known = {
  defs: (FunctionDef | ClassDef)[];
  vars: string[];
};

const newFlow = (names: string[]): Flow => ({ vars: new Set(names), fields: new Set(),returns: false });
const clone = (f: Flow): Flow => ({ vars: new Set(f.vars), fields: new Set(f.fields), returns: f.returns });
const intersect = (a: Set<string>, b: Set<string>) => new Set([...a].filter(x => b.has(x)));

function merge(a: Flow, b: Flow): Flow {
  if (a.returns) return b;
  if (b.returns) return a;
  return { vars: intersect(a.vars, b.vars), fields: intersect(a.fields, b.fields), returns: false };
}

function assertNever(x: never): never {
  throw new Error(`Unhandled node: ${JSON.stringify(x)}`);
}

class Checker {
  errors: Diagnostic[] = [];
  functions = new Map<string, FunctionDef>();
  classes = new Map<string, ClassInfo>();
  ctx: Context = { kind: "top" };

  err(line: number, message: string) {
    this.errors.push({ message, line });
  }

  // phase A -- collect every function so order doesnt matter
  declare(program: Program) {
    for (const item of program) {
      if (item.kind === "Function") {
        if (this.classes.has(item.name) || this.functions.has(item.name)) {
          this.err(item.line, `"${item.name}" is already defined`);
        } else {
          this.functions.set(item.name, item);
        }
      } else if (item.kind === "Class") {
        if (this.classes.has(item.name) || this.functions.has(item.name)) {
          this.err(item.line, `"${item.name}" is already defined`);
          continue;
        }

        const fields = new Map<string, FieldDef>();
        for (const f of item.fields) {
          if (fields.has(f.name)) this.err(f.line, `Field "${f.name}" is declared twice in class ${item.name}`);
          else fields.set(f.name, f);
        }

        const methods = new Map<string, MethodDef>();
        for (const m of item.methods) {
          if (methods.has(m.fn.name)) this.err(m.fn.line, `Method "${m.fn.name}" is defined twice in class ${item.name}`);
          else if (fields.has(m.fn.name)) this.err(m.fn.line, `"${m.fn.name}" is both a field and a method in class ${item.name}`);
          else methods.set(m.fn.name, m);
        }

        this.classes.set(item.name, { def: item, fields, methods });
      }
    }
  }

  // phase B -- walk every body in order
  run(program: Program, vars: string[] = []) {
    const top = newFlow(vars);
    for (const item of program) {
      if (item.kind === "Function") this.checkFunction(item, { kind: "function" });
      else if (item.kind === "Class") this.checkClass(item);
      else {
        this.ctx = { kind: "top" };
        this.stmt(item, top);
      }
    }
  }

  checkFunction(fn: FunctionDef, ctx: Context) {
    this.ctx = ctx;
    this.checkParams(fn.params, fn.line);
    // a function only has its parameters
    const flow = this.block(fn.block, newFlow(fn.params.map(p => p.name)));
    if (!flow.returns) this.err(fn.line, `Function "${fn.name}" must return on every path`);
  }

  checkClass(def: ClassDef) {
    const cls = this.classes.get(def.name);
    if (!cls || cls.def !== def) return;

    if (def.ctor) {
      this.ctx = { kind: "constructor", cls };
      this.checkParams(def.ctor.params, def.ctor.line);
      const flow = this.block(def.ctor.block, newFlow(def.ctor.params.map(p => p.name)));
      if (!flow.returns) {
        for (const name of cls.fields.keys()) {
          if (!flow.fields.has(name)) {
            this.err(def.ctor.line, `Field "${name}" is never assigned in the constructor of ${def.name}`);
          }
        }
      }
    } else if (cls.fields.size > 0) {
      this.err(def.line, `Class ${def.name} has fields but no constructor to assign them`);
    }

    for (const m of def.methods) this.checkFunction(m.fn, { kind: "method", cls });
  }

  block(stmts: Stmt[], flow: Flow): Flow {
    for (const s of stmts) this.stmt(s, flow);
    return flow;
  }

  stmt(s: Stmt, flow: Flow) {
    switch (s.kind) {
      case "Assign":
        this.assign(s, flow); return;
      case "Return":
        if (s.value) this.expr(s.value, flow);
        if (this.ctx.kind === "top") this.err(s.line, `"return" can only be used inside a function`);
        if (this.ctx.kind === "constructor") this.err(s.line, "A constructor can't return");
        flow.returns = true;
        return;
      case "If": {
        this.expr(s.condition, flow);
        const thenFlow = this.block(s.thenBranch, clone(flow));
        const elseFlow = this.block(s.elseBranch ?? [], clone(flow));
        const after = merge(thenFlow, elseFlow);
        flow.vars = after.vars;
        flow.fields = after.fields;
        flow.returns = after.returns;
        return;
      }
      case "While":
        this.expr(s.condition, flow);
        this.block(s.block, clone(flow));
        return;
      case "For": {
        this.expr(s.from, flow);
        this.expr(s.to, flow);
        const body = clone(flow);
        if (flow.vars.has(s.name)) this.err(s.line, `Loop variable "${s.name}" is already in use`);
        body.vars.add(s.name);
        this.block(s.block, body);
        return;
      }
      case "Call":
        this.call(s, flow);
        return;
      default: 
        return assertNever(s);
    }
  }

  assign(s: AssignStmt, flow: Flow) {
    this.expr(s.value, flow);
    const { root, path } = s.target;
    this.indices(s.target, flow);

    if (root.kind === "Name") {
      if (path.length === 0) flow.vars.add(root.name);
      else this.requireVar(root.name, s.target.line, flow);
      return;
    }

    const cls = this.thisClass(s.target.line);
    if (!cls) return;
    const first = path[0];
    if (!first) { this.err(s.target.line, `Can't assign to "this" itself`); return; }
    if (first.kind === "Index") { this.err(s.target.line, `"this" can't be indexed`); return; }
    if (!this.thisField(cls, first.name, s.target.line)) return;
    if (path.length === 1 && this.ctx.kind === "constructor") flow.fields.add(first.name);
    else this.requireFieldSet(first.name, s.target.line, flow);
  }

  expr(e: Expr, flow: Flow) {
    switch(e.kind) {
      case "Number": 
        return;
      case "Array": 
        e.elements.forEach(x => this.expr(x, flow)); return;
      case "Binary": 
        this.expr(e.left, flow); this.expr(e.right, flow); return;
      case "Unary": 
        this.expr(e.operand, flow); return;
      case "Path": 
        this.read(e.target, flow); return;
      case "Call":
        this.call(e, flow); return;
      case "New":
        this.newExpr(e, flow); return;
      default: return assertNever(e);
    }
  }

  newExpr(e: NewExpr, flow: Flow) {
    e.args.forEach(a => this.expr(a, flow));
    const cls = this.classes.get(e.name);
    if (!cls) { this.err(e.line, `Class "${e.name}" is not defined`); return; }
    this.checkArgs(`Constructor of ${e.name}`, cls.def.ctor?.params ?? [], e.args, e.line);
  }

  read(t: Target, flow: Flow) {
    this.indices(t, flow);
    if (t.root.kind === "Name") {
      this.requireVar(t.root.name, t.line, flow);
      return;
    }

    const cls = this.thisClass(t.line);
    if (!cls) return;
    const first = t.path[0];
    if (!first) { this.requireAllFields(cls, t.line, flow, `"this"`); return; }
    if (first.kind === "Index") { this.err(t.line, `"this" can't be indexed`); return; }
    if (this.thisField(cls, first.name, t.line)) this.requireFieldSet(first.name, t.line, flow);
  }

  call(c: Call, flow: Flow) {
    const { root, path } = c.callee;
    this.indices(c.callee, flow);
    c.args.forEach(a => this.expr(a, flow));

    if (root.kind === "Name" && path.length === 0) {
      this.functionCall(c, root.name);
      return;
    }

    if (path.at(-1)?.kind === "Index") {
      this.err(c.line, "Only functions and methods can be called, not array elements");
      return;
    }

    if (root.kind === "Name") {
      this.requireVar(root.name, c.line, flow);
      return;
    }

    const cls = this.thisClass(c.line);
    if (!cls) return;
    const first = path[0];
    if (!first) { this.err(c.line, `"this" can't be called`); return; }
    if (first.kind === "Index") { this.err(c.line, `"this" can't be indexed`); return; }

    if (path.length > 1) {
      if(this.thisField(cls, first.name, c.line)) this.requireFieldSet(first.name, c.line, flow);
      return;
    }

    const method = cls.methods.get(first.name);
    if (!method) {
      this.err(c.line, cls.fields.has(first.name)
        ? `"this.${first.name}" is a field, not a method`
        : `Class ${cls.def.name} has no method "${first.name}"`);
      return;
    }
    this.requireAllFields(cls, c.line, flow, `Method "${first.name}"`);
    this.checkArgs(`Method "${first.name}"`, method.fn.params, c.args, c.line);
  }

  functionCall(c: Call, name: string) {
    const fn = this.functions.get(name);
    if (fn) {
      this.checkArgs(`Function "${name}"`, fn.params, c.args, c.line);
      return;
    }
    if (this.classes.has(name)) this.err(c.line, `"${name}" is a class, create one with "new ${name}()"`);
    else if (this.currentClass()?.methods.has(name)) this.err(c.line, `"${name}" is a method, call it with "this.${name}()"`);
    else this.err(c.line, `Function "${name}" is not defined`);
  }


  // helpers

  indices(t: Target, flow: Flow) {
    for (const a of t.path) if (a.kind === "Index") this.expr(a.index, flow);
  }

  requireVar(name: string, line: number, flow: Flow) {
    if (flow.vars.has(name)) return;
    if (this.functions.has(name)) this.err(line, `"${name}" is a function, call it with "${name}()"`);
    else if (this.classes.has(name)) this.err(line, `"${name}" is a class, create one with "new ${name}()"`);
    else if (this.currentClass()?.fields.has(name)) this.err(line, `"${name}" is a field, use "this.${name}"`);
    else this.err(line, `Variable "${name}" is not assigned before this point`);
  }

  currentClass(): ClassInfo | null {
    return this.ctx.kind === "method" || this.ctx.kind === "constructor" ? this.ctx.cls : null;
  }

  thisClass(line: number): ClassInfo | null {
    const cls = this.currentClass();
    if (!cls) this.err(line, `"this" can only be used inside a class`);
    return cls;
  }

  thisField(cls: ClassInfo, name: string, line: number): boolean {
    if (cls.fields.has(name)) return true;
    if (cls.methods.has(name)) this.err(line, `"this.${name}" is a method, not a field`);
    else this.err(line, `Class ${cls.def.name} has no field "${name}"`);
    return false;
  }

  requireFieldSet(name: string, line: number, flow: Flow) {
    if (this.ctx.kind === "constructor" && !flow.fields.has(name)) {
      this.err(line, `Field "${name}" is used in the constructor before it is assigned`);
    }
  }

  requireAllFields(cls: ClassInfo, line: number, flow: Flow, what: string) {
    if (this.ctx.kind !== "constructor") return;
    const missing = [...cls.fields.keys()].filter(f => !flow.fields.has(f));
    if (missing.length > 0) {
      this.err(line, `${what} can't be used in the constructor until every field is assigned (missing: ${missing.join(", ")})`);
    }
  }

  checkParams(params: Params, line: number) {
    const seen = new Set<string>();
    for (const p of params) {
      if (seen.has(p.name)) this.err(line, `Parameter "${p.name}" is declared twice`);
      else seen.add(p.name);
    }
  }

  checkArgs(label: string, params: Params, args: Expr[], line: number) {
    if (params.length !== args.length) {
      this.err(line, `${label} takes ${params.length} argument${params.length === 1 ? '' : 's'} but got ${args.length}`);
      return;
    }

    params.forEach((p, i) => {
      if (p.byRef && args[i]!.kind !== "Path") {
        this.err(line, `Argument ${i + 1} of ${label} is passed by ref, so it must be a variable`);
      }
    });
  }
}

export function checkProgram(program: Program): Diagnostic[] {
  const checker = new Checker();
  checker.declare(program);
  checker.run(program);
  return checker.errors.sort((a, b) => a.line - b.line);
}

export function checkChunk(chunk: Program, known: Known): Diagnostic[] {
  const checker = new Checker();
  checker.declare(known.defs);
  checker.declare(chunk);
  checker.run(chunk, known.vars);
  return checker.errors.sort((a, b) => a.line - b.line);
}

export function checkExpression(expr: Expr, known: Known): Diagnostic[] {
  const checker = new Checker();
  checker.declare(known.defs);
  checker.expr(expr, newFlow(known.vars));
  return checker.errors.sort((a, b) => a.line - b.line);
}