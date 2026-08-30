import type { Token, TokenType } from "./lexer.js";
import type { Bool, Expr, Target, Stmt, Program, Args, Params, FunctionDef, Param } from "./types.js";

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


function parseArrayLiteral(tokens: Token[], pos: number): { node: Expr, nextPos: number } {
  let nextPos = pos + 1; 
  if (tokens[nextPos]?.type === "RBRACK") {
    nextPos = expect(tokens, nextPos, "RBRACK");
    return { node: { kind: "Array", elements: [] }, nextPos };
  }

  const elements: Expr[] = [];
  let el = parseExpression(tokens, nextPos);
  elements.push(el.node);
  nextPos = el.nextPos;
  while (tokens[el.nextPos]?.type === "COMMA") {
    el = parseExpression(tokens, nextPos + 1);
    elements.push(el.node);
    nextPos = el.nextPos;
  }

  nextPos = expect(tokens, nextPos, "RBRACK");
  return { node: { kind: "Array", elements }, nextPos };
}


function parsePrimary(tokens: Token[], pos: number): { node: Expr, nextPos: number } {
  const token = tokens[pos]!;

  if (token.type === "IDENTIFIER") {
    const name = tokens[pos]!.value;
    let nextPos = pos + 1;

    if (tokens[nextPos]?.type === "LPAREN") { 
      const args = parseArguments(tokens, nextPos + 1);
      nextPos = expect(tokens, args.nextPos, "RPAREN");

      return { node: { kind: "Call", name, args: args.args, line: tokens[pos]!.line }, nextPos };
    }

    return { node: { kind: "Variable", name }, nextPos };
  }

  if (token.type === "NUMBER") {
    return { node: { kind: "Number", value: Number(token.value) }, nextPos: pos + 1};
  }

  if (token.type === "LBRACK") {
    return parseArrayLiteral(tokens, pos);
  }

  if (token.type === "LPAREN") {
    let { node, nextPos } = parseExpression(tokens, pos + 1);
    nextPos = expect(tokens, nextPos, "RPAREN");
    return { node, nextPos };
  }

  throw new Error(`Unexpected token "${token.value}". (line ${token.line})`);
}


function parsePostfix(tokens: Token[], pos: number): { node: Expr, nextPos: number } {
  let { node, nextPos } = parsePrimary(tokens, pos);

  while (tokens[nextPos]?.type === "LBRACK") {
    const indexResult = parseExpression(tokens, nextPos + 1);
    nextPos = expect(tokens, indexResult.nextPos, "RBRACK");
    node = { kind: "Index", array: node, index: indexResult.node };
  }

  return { node, nextPos };
}


function parseFactor(tokens: Token[], pos: number): { node: Expr, nextPos: number } {
  const token = tokens[pos]!;

  if (token.type === "MINUS") {
    const { node: operand, nextPos } = parseFactor(tokens, pos + 1);
    return { node: { kind: "Unary", op: "-", operand }, nextPos };
  }

  return parsePostfix(tokens, pos);
}


function parseTerm(tokens: Token[], pos: number): { node: Expr, nextPos: number } {
  let { node: left, nextPos } = parseFactor(tokens, pos);
  while (tokens[nextPos]?.type === "STAR" || tokens[nextPos]?.type === "SLASH") {
    const opToken = tokens[nextPos]!;
    const op = opToken.type === "STAR" ? "*" : "/";
    const right = parseFactor(tokens, nextPos + 1);
    left = { kind: "Binary", op, left, right: right.node };
    nextPos = right.nextPos;
  }
  
  return { node: left, nextPos };
}


function parseArithmetic(tokens: Token[], pos: number): { node: Expr, nextPos: number } {
  let { node: left, nextPos } = parseTerm(tokens, pos);
  while (tokens[nextPos]?.type === "PLUS" || tokens[nextPos]?.type === "MINUS") {
    const opToken = tokens[nextPos]!;
    const op = opToken.type === "PLUS" ? "+" : "-";
    const right = parseTerm(tokens, nextPos + 1);
    left = { kind: "Binary", op, left, right: right.node };
    nextPos = right.nextPos;
  }

  return { node: left, nextPos };
}


const COMPARISON_OP: Partial<Record<TokenType, Bool>> = {
  LT: "<", GT: ">", LE: "<=", GE: ">=", EQEQ: "==", NE: "!="
};

function parseComparison(tokens: Token[], pos: number): { node: Expr, nextPos: number } {
  let { node: left, nextPos } = parseArithmetic(tokens, pos);

  const opToken = tokens[nextPos];
  const op = opToken && COMPARISON_OP[opToken.type];

  if (op) {
    const right = parseArithmetic(tokens, nextPos + 1);
    left = { kind: "Binary", op, left, right: right.node };
    nextPos = right.nextPos;
  }

  return { node: left, nextPos };
}


function parseExpression(tokens: Token[], pos: number): { node: Expr, nextPos: number } {
  return parseComparison(tokens, pos);
}


function parseBlock(tokens: Token[], pos: number, terminators: TokenType[]): { stmts: Stmt[], nextPos: number} {
  const stmts: Stmt[] = [];
  let nextPos = pos;
  while (true) {
    nextPos = skipNewLines(tokens, nextPos);
    const current = tokens[nextPos];
    if (!current || current.type === "EOF" || terminators.includes(current.type)) break;
    const stmt = parseStatement(tokens, nextPos);
    stmts.push(stmt.node);
    nextPos = skipNewLines(tokens, stmt.nextPos);
  }
  return { stmts, nextPos };
}

function parseIfStatement(tokens: Token[], pos: number): { node: Stmt, nextPos: number } {
  let { node: condition, nextPos } = parseExpression(tokens, pos + 1);
  nextPos = expect(tokens, nextPos, "THEN");

  const then = parseBlock(tokens, nextPos, ["END", "ELSE"]);
  nextPos = then.nextPos;

  let elseBranch: Stmt[] | null = null;
  if (tokens[nextPos]?.type === "ELSE") {
    nextPos++;
    const elseBlock = parseBlock(tokens, nextPos, ["END"]);
    elseBranch = elseBlock.stmts;
    nextPos = elseBlock.nextPos;
  }

  nextPos = expect(tokens, nextPos, "END");

  return {
    node: { kind: "If", condition, thenBranch: then.stmts, elseBranch, line: tokens[pos]!.line },
    nextPos
  };
}


function parseForStatment(tokens: Token[], pos: number): { node: Stmt, nextPos: number } {
  const line = tokens[pos]!.line;
  let nextPos = expect(tokens, pos + 1, "IDENTIFIER");
  const name = tokens[pos + 1]!.value;
  
  nextPos = expect(tokens, nextPos, "EQ");

  const from = parseExpression(tokens, nextPos);
  nextPos = from.nextPos;

  const dir = tokens[nextPos];
  if (dir?.type !== "TO" && dir?.type !== "DOWNTO") { 
    throw new Error(`Expected "TO" or "DOWNTO" but found ${dir}. (line ${dir?.line})`);
  }
  nextPos = expect(tokens, nextPos, dir.type);
  const to = parseExpression(tokens, nextPos);
  nextPos = to.nextPos;

  nextPos = expect(tokens, nextPos, "DO");
  const block = parseBlock(tokens, nextPos, ["END"]);
  nextPos = expect(tokens, block.nextPos, "END");

  return { 
    node: { kind: "For", name, from: from.node, dir: dir.type, to: to.node, block: block.stmts, line },
    nextPos
  };
}


function parseWhileStatement(tokens: Token[], pos: number): { node: Stmt, nextPos: number } {
  const line = tokens[pos]!.line;
  const condition = parseExpression(tokens, pos + 1);
  let nextPos = condition.nextPos;

  nextPos = expect(tokens, nextPos, "DO");
  const block = parseBlock(tokens, nextPos, ["END"]);
  nextPos = expect(tokens, block.nextPos, "END");
  
  return {
    node: { kind: "While", condition: condition.node, block: block.stmts, line },
    nextPos
  };
}


function parseArguments(tokens: Token[], pos: number): { args: Args, nextPos: number} {
  const args: Args = [];
  let nextPos = pos;

  const next = tokens[nextPos];
  if (next?.type === "RPAREN") return { args, nextPos };
  
  let expr = parseExpression(tokens, nextPos);
  args.push(expr.node);
  nextPos = expr.nextPos;

  while (tokens[nextPos]?.type === "COMMA") {
    nextPos++;
    expr = parseExpression(tokens, nextPos);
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


function parseReturnStmt(tokens: Token[], pos: number): { node: Stmt, nextPos: number } {
  let nextPos = pos + 1;
  const next = tokens[nextPos];

  if (!next || next.type === "NEWLINE" || next.type === "EOF" || next.type === "END") {
    return { node: { kind: "Return", value: undefined, line: tokens[pos]!.line }, nextPos };
  }

  const value = parseExpression(tokens, nextPos);
  nextPos = value.nextPos;

  return { node: { kind: "Return", value: value.node, line: tokens[pos]!.line }, nextPos };
}


function parseCallStatement(tokens: Token[], pos: number): { node: Stmt, nextPos: number } {
  const name = tokens[pos]!.value;
  let nextPos = expect(tokens, pos + 1, "LPAREN");

  const args = parseArguments(tokens, nextPos);
  nextPos = expect(tokens, args.nextPos, "RPAREN");

  return { node: { kind: "Call", name, args: args.args, line: tokens[pos]!.line }, nextPos };
}


function parseFunctionDef(tokens: Token[], pos: number): { node: FunctionDef, nextPos: number } {
  let nextPos = expect(tokens, pos + 1, "IDENTIFIER");
  const name = tokens[pos + 1]!.value;

  nextPos = expect(tokens, nextPos, "LPAREN");
  const params = parseParameters(tokens, nextPos);
  nextPos = expect(tokens, params.nextPos, "RPAREN");

  const block = parseBlock(tokens, nextPos, ["END"]);
  nextPos = expect(tokens, block.nextPos, "END");

  return {
    node: { kind: "Function", name, params: params.params, block: block.stmts, line: tokens[pos]!.line },
    nextPos
  };
}


function parseTarget(tokens: Token[], pos: number): { target: Target, nextPos: number } {
  const name: string = tokens[pos]!.value;
  const indices: Expr[] = [];
  let nextPos = pos + 1;

  while (tokens[nextPos]?.type === "LBRACK") {
    const indexResult = parseExpression(tokens, nextPos + 1);
    nextPos = expect(tokens, indexResult.nextPos, "RBRACK");
    indices.push(indexResult.node);
  }
  
  return { target: { name, indices }, nextPos };
}


function parseAssignment(tokens: Token[], pos: number): { node: Stmt, nextPos: number } {
  const target = parseTarget(tokens, pos);
  let nextPos = expect(tokens, target.nextPos, "EQ");
  
  const value = parseExpression(tokens, nextPos);
  nextPos = value.nextPos;
  
  return { 
    node: { kind: "Assign", target: target.target, value: value.node, line: tokens[pos]!.line }, 
    nextPos
  };
}


function parseStatement(tokens: Token[], pos: number): { node: Stmt, nextPos: number } {
  const token = tokens[pos]!;
  
  if (token.type === "IF") {
    return parseIfStatement(tokens, pos);
  }

  if (token.type === "WHILE") {
    return parseWhileStatement(tokens, pos);
  }

  if (token.type === "FOR") {
    return parseForStatment(tokens, pos);
  }

  if (token.type === "RETURN") {
    return parseReturnStmt(tokens, pos);
  }

  if (token.type === "IDENTIFIER") {
    const nextToken = tokens[pos + 1];
    if (nextToken?.type === "EQ" || nextToken?.type === "LBRACK") {
      return parseAssignment(tokens, pos);
    }

    if (nextToken?.type === "LPAREN") {
      return parseCallStatement(tokens, pos);
    }
  }

  throw new Error(`Unexpected token "${token.value}". (line ${token.line})`);
}


export function parseProgram(tokens: Token[]): Program {
  const program: Program = [];
  let pos = skipNewLines(tokens, 0);

  while (tokens[pos] && tokens[pos]!.type !== "EOF") {
    const { node, nextPos } = 
      tokens[pos]!.type === "FUNCTION" ? 
      parseFunctionDef(tokens, pos) : 
      parseStatement(tokens, pos);

    program.push(node);
    pos = skipNewLines(tokens, nextPos);
  }
  
  return program;
}