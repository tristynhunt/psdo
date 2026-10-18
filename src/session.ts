import { tokenise, type Token, type TokenType } from "./lexer.js";
import { parseExpressionOnly, parseProgram } from "./ast.js";
import { checkChunk, checkExpression } from "./checker.js";
import type { Known } from "./checker.js";
import { Interpreter, PRELUDE_FUNCTIONS } from "./interpreter.js";
import { CompileError, RuntimeError } from "./errors.js";
import type { Diagnostic } from "./errors.js";
import type { RuntimeCode } from "./messages.js";
import type { ClassDef, Expr, Frame, FunctionDef, Program, SessionStats, Value } from "./types.js";

export type SessionError =
  | { phase: "compile"; diagnostics: Diagnostic[] }
  | { phase: "runtime"; code: RuntimeCode; message: string; line: number | undefined };

export type Outcome =
  | { kind: "ok"; frames: Frame[] }
  | { kind: "value"; value: Value; frames: Frame[] }
  | { kind: "error"; error: SessionError };

const OPENERS = new Set(["IF", "WHILE", "FOR", "FUNCTION", "CLASS", "CONSTRUCTOR"]);
const CLOSERS = new Set(["ENDIF", "ENDWHILE", "ENDFOR", "ENDFUNCTION", "ENDCLASS", "ENDCONSTRUCTOR"]);

export function isComplete(source: string): boolean {
  let tokens: Token[];
  try {
    tokens = tokenise(source);
  } catch {
    return true;
  }

  let depth = 0;
  for (const t of tokens) {
    OPENERS.has(t.type) && depth++;
    CLOSERS.has(t.type) && depth--;
  }
  return depth <= 0;
}

export function formatValue(value: Value): string {
  const inside = new Set<object>();

  const show = (v: Value): string => {
    if (typeof v === "number") return String(Number(v.toPrecision(12)));

    if (inside.has(v)) return "...";
    inside.add(v);
    try {
      if (Array.isArray(v)) return "[" + v.map(e => show(e)).join(", ") + "]";

      const fields = Object.entries(v.fields).map(f => f[0] + ": " + show(f[1]));
      return `${v.cls} {${fields.length ? ` ${fields.join(", ")} ` : ""}}`;
    } finally {
      inside.delete(v);
    }
  };

  return show(value);
}

const isBlank = (tokens: Token[]) => tokens.every(t => t.type === "EOF" || t.type === "NEWLINE");
const getNewDefs = (chunk: Program) => chunk.filter(stmt => stmt.kind === "Class" || stmt.kind === "Function");

const STATEMENT_STARTS = new Set<TokenType>(["IDENTIFIER", "THIS", "IF", "WHILE", "FOR", "FUNCTION", "CLASS", "RETURN"]);

export class Session {
  private interp = new Interpreter();
  private defs: (FunctionDef | ClassDef)[] = [];

  private known(): Known {
    return { defs: [...PRELUDE_FUNCTIONS, ...this.defs], vars: this.interp.variableNames() };
  }

  feed(source: string): Outcome {
    let tokens: Token[];
    try {
      tokens = tokenise(source);
    } catch (e) {
      return this.compileError(e);
    }

    // blank input
    if (isBlank(tokens)) return { kind: "ok", frames: [] };

    let expr: Expr | undefined;
    let asExpression: unknown;
    try {
      expr = parseExpressionOnly(tokens);
    } catch (e) {
      asExpression = e;
    }
    if (expr) return this.feedExpression(expr);

    let program: Program;
    try {
      program = parseProgram(tokens);
    } catch (e) {
      if (!(e instanceof CompileError)) throw e;

      const first = tokens.filter(t => t.type !== "NEWLINE")[0]!.type;
      return this.compileError(STATEMENT_STARTS.has(first) ? e : asExpression);
    }

    const problems = checkChunk(program, this.known());
    if (problems.length > 0) return { kind: "error", error: { phase: "compile", diagnostics: problems } };

    const checkpoint = this.interp.checkpoint();
    try {
      this.interp.define(program);
      const frames = this.interp.exec(program);
      this.defs.push(...getNewDefs(program));
      return { kind: "ok", frames };
    } catch (e) {
      this.interp.restore(checkpoint);
      return this.runtimeError(e);
    }
  }

  private feedExpression(expr: Expr): Outcome {
    const problems = checkExpression(expr, this.known());
    if (problems.length > 0) return { kind: "error", error: { phase: "compile", diagnostics: problems } };

    const checkpoint = this.interp.checkpoint();
    try {
      const { value, frames } = this.interp.evalTop(expr);
      if (value === undefined) return { kind: "ok", frames };
      return { kind: "value", value, frames };
    } catch (e) {
      this.interp.restore(checkpoint);
      return this.runtimeError(e);
    }
  }

  private compileError(e: unknown): Outcome {
    if (e instanceof CompileError) {
      return { kind: "error", error: { phase: "compile", diagnostics: e.diagnostics } };
    }
    throw e;
  }

  private runtimeError(e: unknown): Outcome {
    if (e instanceof RuntimeError) {
      return { kind: "error", error: { phase: "runtime", code: e.code, message: e.detail, line: e.line } };
    }
    throw e;
  }

  variables(): Record<string, Value> {
    return this.interp.variables();
  }

  stats(): SessionStats {
    return this.interp.stats();
  }

  reset(): void {
    this.interp = new Interpreter();
    this.defs = [];
  }
}