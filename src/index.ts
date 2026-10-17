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

export function compile(source: string, inject?: string): Program {
  const program = parseProgram(tokenise(`${inject ?? ""}\n${source}\n`));
  const problems = checkProgram([...PRELUDE_FUNCTIONS, ...program]);
  if (problems.length > 0) throw new CompileError(problems);
  return program;
}

export function run(source: string, inject?: string): Frame[] {
  return interpret(compile(source, inject));
}

export function diagnose(source: string, inject = ""): Diagnostic[] {
  const text = `${inject}\n${source}\n`;
  const offset = inject.split("\n").length;
  
  let found: Diagnostic[];
  try {
    found = checkProgram([...PRELUDE_FUNCTIONS, ...parseProgram(tokenise(text))]);
  } catch (e) {
    if (!(e instanceof CompileError)) throw e;
    found = e.diagnostics;
  }

  const mapped = found.map((d) =>
    d.line > offset
    ? { ...d, line: d.line - offset }
    : { line: 1, message: `In the injected code: ${d.message}` }
  );
  return new CompileError(mapped).diagnostics;
}