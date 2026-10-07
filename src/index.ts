export { tokenise } from "./lexer.js";
export type { Token, TokenType } from "./lexer.js";
export { parseProgram } from "./ast.js";
export { interpret } from "./interpreter.js";
export type { Program, Stmt, Expr, FunctionDef, Frame, FrameEvent, Value, Env, Scope, Memory, Counters, GraphNode, GraphEdge, Structure, Location } from "./types.js";
export { COUNTERS_DEFAULT } from './types.js'

import { tokenise } from "./lexer.js";
import { parseProgram } from "./ast.js";
import { interpret } from "./interpreter.js";
import type { Frame } from "./types.js";

export function run(source: string, inject?: string): Frame[] {
  return interpret(parseProgram(tokenise(`${inject ?? ""}\n${source}\n`)));
}
