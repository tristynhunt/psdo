/**
 * The parser is the second step in the language interpretation pipeline. It takes
 * the `Token[]` the lexer produces and turns it into a `Program` (an AST). This 
 * is where actual language syntax is checked.
 * 
 * This is a recursive-descent parser, each grammar rule in `grammar.md` has a 
 * matching `parseX` function below, and each one takes the current token position
 * and returns both the node it built and the position just past it so the caller
 * knows where to resume. There is no separate cursor object and rather `pos` is 
 * just threaded through every call manually.
 * 
 * Read this file along with the grammar.md's EBNF if you're trying to follow how a
 * specific construct parses, or adding a new one.
 */

import type { Token, TokenType } from "./lexer.js";
import type { Bool, Expr, Target, Stmt, Program, Args, Params, FunctionDef, Param, Logic } from "./types.js";

type EnvRef = Set<string>;
const functionDefs = new Set<string>();
const classDefs = new Set<string>();

function skipNewLines(tokens: Token[], pos: number): number {
  let nextPos = pos;
  while (tokens[nextPos]?.type === "NEWLINE") nextPos++;
  return nextPos; 
}

function expect(tokens: Token[], pos: number, type: TokenType): number {
  const token = tokens[pos];
  if (!token || token.type !== type) {
    const found = !token || token.type === "EOF" ? "end of input" : `"${token.value}"`;
    const line = token?.line ?? tokens[tokens.length - 1]!.line;
    throw new Error(`Expected ${type} but found ${found}. (line ${line})`);
  }
  return pos + 1;
}


function parseArrayLiteral(tokens: Token[], pos: number, env: EnvRef): { node: Expr, nextPos: number } {
  let nextPos = pos + 1; 
  if (tokens[nextPos]?.type === "RBRACK") {
    nextPos = expect(tokens, nextPos, "RBRACK");
    return { node: { kind: "Array", elements: [] }, nextPos };
  }

  const elements: Expr[] = [];
  let el = parseExpression(tokens, nextPos, env);
  elements.push(el.node);
  nextPos = el.nextPos;
  while (tokens[el.nextPos]?.type === "COMMA") {
    el = parseExpression(tokens, nextPos + 1, env);
    elements.push(el.node);
    nextPos = el.nextPos;
  }

  nextPos = expect(tokens, nextPos, "RBRACK");
  return { node: { kind: "Array", elements }, nextPos };
}


// primary := NUMBER | arrayLiteral | "(" expression ")" | IDENTIFIER ("(" arguments ")")?
// the base case of the expression grammar -- everything that hasn't built out of a 
// binary/unary operator around another expression
function parsePrimary(tokens: Token[], pos: number, env: EnvRef): { node: Expr, nextPos: number } {
  const token = tokens[pos]!;

  if (token.type === "IDENTIFIER") {
    const name = tokens[pos]!.value;
    let nextPos = pos + 1;

    if (tokens[nextPos]?.type === "LPAREN") { 
      const args = parseArguments(tokens, nextPos + 1, env);
      nextPos = expect(tokens, args.nextPos, "RPAREN");

      return { node: { kind: "Call", name, args: args.args, line: tokens[pos]!.line }, nextPos };
    }

    return { node: { kind: "Variable", name }, nextPos };
  }

  if (token.type === "NUMBER") {
    return { node: { kind: "Number", value: Number(token.value) }, nextPos: pos + 1};
  }

  if (token.type === "LBRACK") {
    return parseArrayLiteral(tokens, pos, env);
  }

  if (token.type === "LPAREN") {
    let { node, nextPos } = parseExpression(tokens, pos + 1, env);
    nextPos = expect(tokens, nextPos, "RPAREN");
    return { node, nextPos };
  }

  if (token.type === "NEW") {
    let nextPos = expect(tokens, pos + 1, "IDENTIFIER");
    const name = tokens[nextPos - 1]!.value;
    nextPos = expect(tokens, nextPos, "LPAREN");
    const args = parseArguments(tokens, nextPos, env);
    nextPos = expect(tokens, args.nextPos, "RPAREN");
    return { node: { kind: "New", name, args: args.args }, nextPos };
  }

  throw new Error(`Unexpected token "${token.value}". (line ${token.line})`);
}


// postfix := primary ("[" expression "]")*
// array indexing is it's own rule rather than living inside of primary or factor.
// this is to specifically avoid left recursion -- see grammar.md's note on this.
function parsePostfix(tokens: Token[], pos: number, env: EnvRef): { node: Expr, nextPos: number } {
  let { node, nextPos } = parsePrimary(tokens, pos, env);

  while (tokens[nextPos]?.type === "LBRACK") {
    const indexResult = parseExpression(tokens, nextPos + 1, env);
    nextPos = expect(tokens, indexResult.nextPos, "RBRACK");
    node = { kind: "Index", array: node, index: indexResult.node };
  }

  return { node, nextPos };
}


// factor := "-" factor | postfix
// Unary minus recurses into itself (not postfix) so "--x" parses as
// nested negation rather than being rejected.
function parseFactor(tokens: Token[], pos: number, env: EnvRef): { node: Expr, nextPos: number } {
  const token = tokens[pos]!;

  if (token.type === "MINUS") {
    const { node: operand, nextPos } = parseFactor(tokens, pos + 1, env);
    return { node: { kind: "Unary", op: "-", operand }, nextPos };
  }

  return parsePostfix(tokens, pos, env);
}


// term := factor (("*" | "/") factor)*
// "*" and "/" bind tighter than "+" and "-" simply by being one level deeper in the chain
function parseTerm(tokens: Token[], pos: number, env: EnvRef): { node: Expr, nextPos: number } {
  let { node: left, nextPos } = parseFactor(tokens, pos, env);
  while (tokens[nextPos]?.type === "STAR" || tokens[nextPos]?.type === "SLASH") {
    const opToken = tokens[nextPos]!;
    const op = opToken.type === "STAR" ? "*" : "/";
    const right = parseFactor(tokens, nextPos + 1, env);
    left = { kind: "Binary", op, left, right: right.node };
    nextPos = right.nextPos;
  }
  
  return { node: left, nextPos };
}


// arithmetic := term (("+" | "-") term )*
function parseArithmetic(tokens: Token[], pos: number, env: EnvRef): { node: Expr, nextPos: number } {
  let { node: left, nextPos } = parseTerm(tokens, pos, env);
  while (tokens[nextPos]?.type === "PLUS" || tokens[nextPos]?.type === "MINUS") {
    const opToken = tokens[nextPos]!;
    const op = opToken.type === "PLUS" ? "+" : "-";
    const right = parseTerm(tokens, nextPos + 1, env);
    left = { kind: "Binary", op, left, right: right.node };
    nextPos = right.nextPos;
  }

  return { node: left, nextPos };
}


const COMPARISON_OP: Partial<Record<TokenType, Bool>> = {
  LT: "<", GT: ">", LE: "<=", GE: ">=", EQEQ: "==", NE: "!="
};


// comparison := arithmetic (("<" | ">" | "<=" | ">=" | "==" | "!=") arithmatic)?
// deliberatley left a "?" not a "*" as comparisons do not chain. "a < b < c" parses the
// first "a < b" and then fails on the second since comparison doesn't call itself
function parseComparison(tokens: Token[], pos: number, env: EnvRef): { node: Expr, nextPos: number } {
  let { node: left, nextPos } = parseArithmetic(tokens, pos, env);

  const opToken = tokens[nextPos];
  const op = opToken && COMPARISON_OP[opToken.type];

  if (op) {
    const right = parseArithmetic(tokens, nextPos + 1, env);
    left = { kind: "Binary", op, left, right: right.node };
    nextPos = right.nextPos;
  }

  return { node: left, nextPos };
}

const LOGIC_OP: Partial<Record<TokenType, Logic>> = {
  AND: "and", OR: "or"
};

function parseLogic(tokens: Token[], pos: number, env: EnvRef): { node: Expr, nextPos: number } {
  let { node: left, nextPos } = parseComparison(tokens, pos, env);

  const opToken = tokens[nextPos];
  const op = opToken && LOGIC_OP[opToken.type];

  if (op) {
    const right = parseComparison(tokens, nextPos + 1, env);
    left = { kind: "Binary", op, left, right: right.node };
    nextPos = right.nextPos;
  }

  return { node: left, nextPos };
}


// expression := comparison
// the named entry point for the chain above (primary -> postfix -> factor ->
// term -> comparison). every other parseX function that needs "any expression"
// calls this instead of parseComparison directly
function parseExpression(tokens: Token[], pos: number, env: EnvRef): { node: Expr, nextPos: number } {
  return parseLogic(tokens, pos, env);
}



function parseBlock(tokens: Token[], pos: number, terminators: TokenType[], env: EnvRef): { stmts: Stmt[], nextPos: number} {
  const stmts: Stmt[] = [];
  let nextPos = pos;
  while (true) {
    nextPos = skipNewLines(tokens, nextPos);
    const current = tokens[nextPos];
    if (!current || current.type === "EOF" || terminators.includes(current.type)) break;
    const stmt = parseStatement(tokens, nextPos, env);
    stmts.push(stmt.node);
    nextPos = skipNewLines(tokens, stmt.nextPos);
  }
  return { stmts, nextPos };
}

function parseIfStatement(tokens: Token[], pos: number, env: EnvRef): { node: Stmt, nextPos: number } {
  let { node: condition, nextPos } = parseExpression(tokens, pos + 1, env);
  nextPos = expect(tokens, nextPos, "THEN");

  const then = parseBlock(tokens, nextPos, ["ENDIF", "ELSE"], env);
  nextPos = then.nextPos;

  let elseBranch: Stmt[] | null = null;
  if (tokens[nextPos]?.type === "ELSE") {
    nextPos++;
    const elseBlock = parseBlock(tokens, nextPos, ["ENDIF"], env);
    elseBranch = elseBlock.stmts;
    nextPos = elseBlock.nextPos;
  }

  nextPos = expect(tokens, nextPos, "ENDIF");

  return {
    node: { kind: "If", condition, thenBranch: then.stmts, elseBranch, line: tokens[pos]!.line },
    nextPos
  };
}


function parseForStatment(tokens: Token[], pos: number, env: EnvRef): { node: Stmt, nextPos: number } {
  const line = tokens[pos]!.line;
  let nextPos = expect(tokens, pos + 1, "IDENTIFIER");
  const name = tokens[pos + 1]!.value;
  
  nextPos = expect(tokens, nextPos, "EQ");

  const from = parseExpression(tokens, nextPos, env);
  nextPos = from.nextPos;

  const dir = tokens[nextPos];
  if (dir?.type !== "TO" && dir?.type !== "DOWNTO") { 
    throw new Error(`Expected "TO" or "DOWNTO" but found ${dir}. (line ${dir?.line})`);
  }
  nextPos = expect(tokens, nextPos, dir.type);
  const to = parseExpression(tokens, nextPos, env);
  nextPos = to.nextPos;

  nextPos = expect(tokens, nextPos, "DO");
  const block = parseBlock(tokens, nextPos, ["ENDFOR"], env);
  nextPos = expect(tokens, block.nextPos, "ENDFOR");

  return { 
    node: { kind: "For", name, from: from.node, dir: dir.type, to: to.node, block: block.stmts, line },
    nextPos
  };
}


function parseWhileStatement(tokens: Token[], pos: number, env: EnvRef): { node: Stmt, nextPos: number } {
  const line = tokens[pos]!.line;
  const condition = parseExpression(tokens, pos + 1, env);
  let nextPos = condition.nextPos;

  nextPos = expect(tokens, nextPos, "DO");
  const block = parseBlock(tokens, nextPos, ["ENDWHILE"], env);
  nextPos = expect(tokens, block.nextPos, "ENDWHILE");
  
  return {
    node: { kind: "While", condition: condition.node, block: block.stmts, line },
    nextPos
  };
}


function parseArguments(tokens: Token[], pos: number, env: EnvRef): { args: Args, nextPos: number} {
  const args: Args = [];
  let nextPos = pos;

  const next = tokens[nextPos];
  if (next?.type === "RPAREN") return { args, nextPos };
  
  let expr = parseExpression(tokens, nextPos, env);
  args.push(expr.node);
  nextPos = expr.nextPos;

  while (tokens[nextPos]?.type === "COMMA") {
    nextPos++;
    expr = parseExpression(tokens, nextPos, env);
    args.push(expr.node);
    nextPos = expr.nextPos;
  }

  return { args, nextPos };
}

function parseOneParameter(tokens: Token[], pos: number): { param: Param, nextPos: number } {
  let nextPos = pos;
  let byRef = false;

  if (tokens[nextPos]?.type === "REF") {
    byRef = true;
    nextPos++;
  }

  nextPos = expect(tokens, nextPos, "IDENTIFIER");
  const name = tokens[nextPos - 1]!.value;

  return { param: { name, byRef }, nextPos };
}

function parseParameters(tokens: Token[], pos: number): { params: Params, nextPos: number } {
  const params: Params = [];
  let nextPos = pos;

  let next = tokens[nextPos];
  if (next?.type === "RPAREN") return { params, nextPos };
  
  let one = parseOneParameter(tokens, nextPos);
  params.push(one.param);
  nextPos = one.nextPos;

  while (tokens[nextPos]?.type === "COMMA") {
    one = parseOneParameter(tokens, nextPos + 1);
    params.push(one.param);
    nextPos = one.nextPos;
  }

  return { params, nextPos };
}


function parseReturnStmt(tokens: Token[], pos: number, env: EnvRef): { node: Stmt, nextPos: number } {
  let nextPos = pos + 1;
  const next = tokens[nextPos];

  if (!next || next.type === "NEWLINE" || next.type === "EOF" || next.type === "ENDFUNCTION") {
    return { node: { kind: "Return", value: undefined, line: tokens[pos]!.line }, nextPos };
  }

  const value = parseExpression(tokens, nextPos, env);
  nextPos = value.nextPos;

  return { node: { kind: "Return", value: value.node, line: tokens[pos]!.line }, nextPos };
}




function parseTarget(tokens: Token[], pos: number, env: EnvRef): { target: Target, nextPos: number } {
  const name: string = tokens[pos]!.value;
  const indices: Expr[] = [];
  let nextPos = pos + 1;

  while (tokens[nextPos]?.type === "LBRACK") {
    const indexResult = parseExpression(tokens, nextPos + 1, env);
    nextPos = expect(tokens, indexResult.nextPos, "RBRACK");
    indices.push(indexResult.node);
  }
  
  return { target: { name, indices }, nextPos };
}


function parseCallStatement(tokens: Token[], pos: number, env: EnvRef): { node: Stmt, nextPos: number } {
  const name = tokens[pos]!.value;
  let nextPos = expect(tokens, pos + 1, "LPAREN");

  const args = parseArguments(tokens, nextPos, env);
  nextPos = expect(tokens, args.nextPos, "RPAREN");

  return { node: { kind: "Call", name, args: args.args, line: tokens[pos]!.line }, nextPos };
}


function parseFunctionDef(tokens: Token[], pos: number): { node: FunctionDef, nextPos: number } {
  let nextPos = expect(tokens, pos + 1, "IDENTIFIER");
  const name = tokens[pos + 1]!.value;

  nextPos = expect(tokens, nextPos, "LPAREN");
  const params = parseParameters(tokens, nextPos);
  nextPos = expect(tokens, params.nextPos, "RPAREN");

  const env: EnvRef = new Set();
  const block = parseBlock(tokens, nextPos, ["ENDFUNCTION"], env);
  nextPos = expect(tokens, block.nextPos, "ENDFUNCTION");

  return {
    node: { kind: "Function", name, params: params.params, block: block.stmts, line: tokens[pos]!.line },
    nextPos
  };
}

function parseAssignment(tokens: Token[], pos: number, env: EnvRef): { node: Stmt, nextPos: number } {
  const target = parseTarget(tokens, pos, env);
  let nextPos = expect(tokens, target.nextPos, "EQ");
  
  const value = parseExpression(tokens, nextPos, env);
  nextPos = value.nextPos;
  
  return { 
    node: { kind: "Assign", target: target.target, value: value.node, line: tokens[pos]!.line }, 
    nextPos
  };
}


// decides based on the current token which kind of statement this is.
// IDENTIFIER is ambiguous on its own so it peaks one token ahead to
// tell them apart
function parseStatement(tokens: Token[], pos: number, env: EnvRef): { node: Stmt, nextPos: number } {
  const token = tokens[pos]!;
  
  if (token.type === "IF") {
    return parseIfStatement(tokens, pos, env);
  }

  if (token.type === "WHILE") {
    return parseWhileStatement(tokens, pos, env);
  }

  if (token.type === "FOR") {
    return parseForStatment(tokens, pos, env);
  }

  if (token.type === "RETURN") {
    return parseReturnStmt(tokens, pos, env);
  }

  if (token.type === "IDENTIFIER") {
    const nextToken = tokens[pos + 1];
    if (nextToken?.type === "EQ" || nextToken?.type === "LBRACK") {
      return parseAssignment(tokens, pos, env);
    }

    if (nextToken?.type === "LPAREN") {
      return parseCallStatement(tokens, pos, env);
    }
  }

  throw new Error(`Unexpected token "${token.value}". (line ${token.line})`);
}


/**
 * Parse a full token stream (as produced by `tokenise()`) into a `Program`.
 * 
 * A `Program` is a list of top-level statements and function definitions.
 * Function definitions can only appear here, at the top level (see grammar.md
 * for more details of why), never nested in a statment. 
 * 
 * @param tokens stream of tokens
 * @returns list of statements and function definitions
 * @throws {Error} on any token sequence that doesn't match the grammar
 */
export function parseProgram(tokens: Token[]): Program {
  const program: Program = [];
  let pos = skipNewLines(tokens, 0);
  const env: EnvRef = new Set();

  while (tokens[pos] && tokens[pos]!.type !== "EOF") {
    const { node, nextPos } = 
      tokens[pos]!.type === "FUNCTION" ? 
      parseFunctionDef(tokens, pos) : 
      parseStatement(tokens, pos, env);

    program.push(node);
    pos = skipNewLines(tokens, nextPos);
  }
  
  return program;
}