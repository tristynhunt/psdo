export { tokenise, KEYWORDS } from "./lexer.js";
export type { Token, TokenType } from "./lexer.js";
export { parseProgram } from "./ast.js";
export { interpret } from "./interpreter.js";
export type { Program, Stmt, Expr, FunctionDef, Frame, FrameEvent, ObjectValue, Value, Env, Scope, Memory, Counters, GraphNode, GraphEdge, Structure, Location } from "./types.js";
export { COUNTERS_DEFAULT, MEMORY_DEFAULTS } from './types.js';
export { Session, isComplete, formatValue } from "./session.js";
export type { Outcome, SessionError } from "./session.js";
export { CompileError, RuntimeError} from "./errors.js"; 
export type { Diagnostic } from "./errors.js"; 

import { tokenise } from "./lexer.js";
import { parseProgram } from "./ast.js";
import { interpret, PRELUDE_DEFS } from "./interpreter.js";
import type { Frame, Program } from "./types.js";
import { checkProgram } from "./checker.js";
import { CompileError, RuntimeError, type Diagnostic } from "./errors.js";

const offsetOf = (inject: string) => inject.split("\n").length;

function toSourceLines(found: Diagnostic[], offset: number): Diagnostic[] {
  const mapped = found.map((d) =>
    d.line > offset
    ? { ...d, line: d.line - offset }
    : { line: 1, message: `In the injected code: ${d.message}` }
  );
  return new CompileError(mapped).diagnostics;
}

export function compile(source: string, inject = ""): Program {
  const isPrelude = /\/\/\s+IGNORE_PRELUDE/.test(source);
  try {
    const program = parseProgram(tokenise(`${inject}\n${source}\n`));
    const problems = checkProgram([...(isPrelude ? [] : PRELUDE_DEFS), ...program]);
    if (problems.length > 0) throw new CompileError(problems);
    return program
  } catch (e) {
    if (e instanceof CompileError) throw new CompileError(toSourceLines(e.diagnostics, offsetOf(inject)));
    throw e;
  }
}

export function run(source: string, inject = ""): Frame[] {
  const offset = offsetOf(inject);
  try {
    const frames = interpret(compile(source, inject));
    return frames.map((f) => ({ ...f, line: Math.max(0, f.line - offset) }));
  } catch (e) {
    if (e instanceof RuntimeError && e.line !== undefined) {
      throw e.withLine(Math.max(0, e.line - offset));
    }
    throw e;
  }
}

export function diagnose(source: string, inject = ""): Diagnostic[] {
  try {
    compile(source, inject);
    return [];
  } catch (e) {
    if (e instanceof CompileError) return e.diagnostics;
    throw e;
  }
}