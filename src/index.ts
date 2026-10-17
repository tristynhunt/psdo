export { tokenise } from "./lexer.js";
export type { Token, TokenType } from "./lexer.js";
export { parseProgram } from "./ast.js";
export { interpret } from "./interpreter.js";
export type { Program, Stmt, Expr, FunctionDef, Frame, FrameEvent, ObjectValue, Value, Env, Scope, Memory, Counters, GraphNode, GraphEdge, Structure, Location } from "./types.js";
export { COUNTERS_DEFAULT } from './types.js'

import { tokenise } from "./lexer.js";
import { parseProgram } from "./ast.js";
import { interpret, PRELUDE_FUNCTIONS } from "./interpreter.js";
import type { Frame, Program } from "./types.js";
import { checkProgram } from "./checker.js";
import { CompileError, type Diagnostic } from "./errors.js";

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
  try {
    const program = parseProgram(tokenise(`${inject}\n${source}\n`));
    const problems = checkProgram([...PRELUDE_FUNCTIONS, ...program]);
    if (problems.length > 0) throw new CompileError(problems);
    return program
  } catch (e) {
    if (e instanceof CompileError) throw new CompileError(toSourceLines(e.diagnostics, offsetOf(inject)));
    throw e;
  }
}

export function run(source: string, inject = ""): Frame[] {
  const offset = offsetOf(inject);
  const frames = interpret(compile(source, inject));
  return frames.map((f) => ({ ...f, line: Math.max(0, f.line - offset) }));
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