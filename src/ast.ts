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
import type { Bool, Expr, Target, Stmt, Program, Args, Params, FunctionDef, Param, Logic, Root, Accessor, Call, Access, FieldDef, ClassDef, ConstructorDef, MethodDef } from "./types.js";

const found = (t: Token | undefined) => !t || t.type === "EOF" ? "end of input" 
  : t.type === "NEWLINE" ? "end of line" : `${t.value}`;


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


// primary := NUMBER | arrayLiteral | "(" expression ")" | IDENTIFIER ("(" arguments ")")?
// the base case of the expression grammar -- everything that hasn't built out of a 
// binary/unary operator around another expression
function parsePrimary(tokens: Token[], pos: number): { node: Expr, nextPos: number } {
  const token = tokens[pos]!;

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

  if (token.type === "NEW") {
    let nextPos = expect(tokens, pos + 1, "IDENTIFIER");
    const name = tokens[nextPos - 1]!.value;
    nextPos = expect(tokens, nextPos, "LPAREN");
    const args = parseArguments(tokens, nextPos);
    nextPos = expect(tokens, args.nextPos, "RPAREN");
    return { node: { kind: "New", name, args: args.args, line: token.line }, nextPos };
  }

  throw new Error(`Unexpected token "${token.value}". (line ${token.line})`);
}


// postfix := primary | (target call?)
function parsePostfix(tokens: Token[], pos: number): { node: Expr, nextPos: number } {
  const type = tokens[pos]!.type;
  if (type === "IDENTIFIER" || type === "THIS") {
    const t = parseTarget(tokens, pos);
    if(tokens[t.nextPos]?.type === "LPAREN") {
      return parseCall(tokens, t.nextPos, t.target);
    }
    return { node: { kind: "Path", target: t.target }, nextPos: t.nextPos };
  }
  return parsePrimary(tokens, pos);
}


// factor := "-" factor | postfix
// Unary minus recurses into itself (not postfix) so "--x" parses as
// nested negation rather than being rejected.
function parseFactor(tokens: Token[], pos: number): { node: Expr, nextPos: number } {
  const token = tokens[pos]!;

  if (token.type === "MINUS") {
    const { node: operand, nextPos } = parseFactor(tokens, pos + 1);
    return { node: { kind: "Unary", op: "-", operand }, nextPos };
  }

  return parsePostfix(tokens, pos);
}


// term := factor (("*" | "/") factor)*
// "*" and "/" bind tighter than "+" and "-" simply by being one level deeper in the chain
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


// arithmetic := term (("+" | "-") term )*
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


// comparison := arithmetic (("<" | ">" | "<=" | ">=" | "==" | "!=") arithmatic)?
// deliberatley left a "?" not a "*" as comparisons do not chain. "a < b < c" parses the
// first "a < b" and then fails on the second since comparison doesn't call itself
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

const LOGIC_OP: Partial<Record<TokenType, Logic>> = {
  AND: "and", OR: "or"
};

function parseLogic(tokens: Token[], pos: number): { node: Expr, nextPos: number } {
  let { node: left, nextPos } = parseComparison(tokens, pos);

  const opToken = tokens[nextPos];
  const op = opToken && LOGIC_OP[opToken.type];

  if (op) {
    const right = parseComparison(tokens, nextPos + 1);
    left = { kind: "Binary", op, left, right: right.node };
    nextPos = right.nextPos;
  }

  return { node: left, nextPos };
}


// expression := comparison
// the named entry point for the chain above (primary -> postfix -> factor ->
// term -> comparison). every other parseX function that needs "any expression"
// calls this instead of parseComparison directly
function parseExpression(tokens: Token[], pos: number): { node: Expr, nextPos: number } {
  return parseLogic(tokens, pos);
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

  const then = parseBlock(tokens, nextPos, ["ENDIF", "ELSE"]);
  nextPos = then.nextPos;

  let elseBranch: Stmt[] | null = null;
  if (tokens[nextPos]?.type === "ELSE") {
    nextPos++;
    const elseBlock = parseBlock(tokens, nextPos, ["ENDIF"]);
    elseBranch = elseBlock.stmts;
    nextPos = elseBlock.nextPos;
  }

  nextPos = expect(tokens, nextPos, "ENDIF");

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
    throw new Error(`Expected "TO" or "DOWNTO" but found ${dir?.value}. (line ${dir?.line})`);
  }
  nextPos = expect(tokens, nextPos, dir.type);
  const to = parseExpression(tokens, nextPos);
  nextPos = to.nextPos;

  nextPos = expect(tokens, nextPos, "DO");
  const block = parseBlock(tokens, nextPos, ["ENDFOR"]);
  nextPos = expect(tokens, block.nextPos, "ENDFOR");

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
  const block = parseBlock(tokens, nextPos, ["ENDWHILE"]);
  nextPos = expect(tokens, block.nextPos, "ENDWHILE");
  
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

  if (!next || next.type === "NEWLINE" || next.type === "EOF" || next.type === "ENDFUNCTION") {
    return { node: { kind: "Return", value: undefined, line: tokens[pos]!.line }, nextPos };
  }

  const value = parseExpression(tokens, nextPos);
  nextPos = value.nextPos;

  return { node: { kind: "Return", value: value.node, line: tokens[pos]!.line }, nextPos };
}


// target := ("this" | IDENTIFIER) accessor*
function parseTarget(tokens: Token[], pos: number): { target: Target, nextPos: number } {
  const first = tokens[pos]!;
  let root: Root;
  if (first.type === "THIS") root = { kind: "This" };
  else if (first.type === "IDENTIFIER") root = { kind: "Name", name: first.value };
  else throw new Error(`Expected a variable or "this" but found "${first.value}". (line ${first.line})`);

  const path: Accessor[] = [];
  let nextPos = pos + 1;
  while (true) {
    const token = tokens[nextPos];
    if (token?.type === "DOT") {
      nextPos = expect(tokens, nextPos + 1, "IDENTIFIER");
      path.push({ kind: "Field", name: tokens[nextPos - 1]!.value });
    } else if (token?.type === "LBRACK") {
      const index = parseExpression(tokens, nextPos + 1);
      nextPos = expect(tokens, index.nextPos, "RBRACK");
      path.push({ kind: "Index", index: index.node });
    } else break;
  }
  return { target: { root, path, line: first.line }, nextPos };
}


// assignment and callStatement both start with a target
// this is parsed and then the next token decides which one
function parseTargetStatement(tokens: Token[], pos: number): { node: Stmt, nextPos: number } {
  const t = parseTarget(tokens, pos);
  const next = tokens[t.nextPos];

  if (next?.type === "EQ") {
    const value = parseExpression(tokens, t.nextPos + 1);
    return { 
      node: { kind: "Assign", target: t.target, value: value.node, line: t.target.line },
      nextPos: value.nextPos 
    };
  }
  if (next?.type === "LPAREN") {
    return parseCall(tokens, t.nextPos, t.target);
  }

  throw new Error(`Expected "=" or "(" after variable but found ${found(next)}. (line ${next?.line ?? t.target.line})`);
}


function parseCall(tokens: Token[], pos: number, callee: Target): { node: Call, nextPos: number } {
  let nextPos = expect(tokens, pos, "LPAREN");
  const args = parseArguments(tokens, nextPos);
  nextPos = expect(tokens, args.nextPos, "RPAREN");
  return { node: { kind: "Call", callee, args: args.args, line: callee.line }, nextPos };
}


function parseFunctionDef(tokens: Token[], pos: number): { node: FunctionDef, nextPos: number } {
  let nextPos = expect(tokens, pos + 1, "IDENTIFIER");
  const name = tokens[pos + 1]!.value;

  nextPos = expect(tokens, nextPos, "LPAREN");
  const params = parseParameters(tokens, nextPos);
  nextPos = expect(tokens, params.nextPos, "RPAREN");

  const block = parseBlock(tokens, nextPos, ["ENDFUNCTION"]);
  nextPos = expect(tokens, block.nextPos, "ENDFUNCTION");

  return {
    node: { kind: "Function", name, params: params.params, block: block.stmts, line: tokens[pos]!.line },
    nextPos
  };
}


// decides based on the current token which kind of statement this is.
// IDENTIFIER is ambiguous on its own so it peaks one token ahead to
// tell them apart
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

  if (token.type === "IDENTIFIER" || token.type === "THIS") {
    return parseTargetStatement(tokens, pos);
  }

  throw new Error(`Unexpected token "${token.value}". (line ${token.line})`);
}


const DEFAULT_ACCESS: Access = "private";

function parseAccess(tokens: Token[], pos: number): { access: Access, nextPos: number } {
  const type = tokens[pos]?.type;
  if (type === "PUBLIC") return  { access: "public", nextPos: pos + 1 };
  if (type === "PRIVATE") return { access: "private", nextPos: pos + 1 };
  return { access: DEFAULT_ACCESS, nextPos: pos };
}


// fieldDef := ("public" | "private")? IDENTIFIER
function parseField(tokens: Token[], pos: number): { node: FieldDef, nextPos: number } {
  const { access, nextPos: afterAccess } = parseAccess(tokens, pos);
  const nextPos = expect(tokens, afterAccess, "IDENTIFIER");
  const token = tokens[nextPos - 1]!;
  return { node: { kind: "Field", name: token.value, access, line: token.line }, nextPos };
}


// constructor := "constructor" "(" parameters ")" statement* "endconstructor"
function parseConstructor(tokens: Token[], pos: number): { node: ConstructorDef, nextPos: number } {
  const line = tokens[pos]!.line;
  let nextPos = expect(tokens, pos + 1, "LPAREN");
  const params = parseParameters(tokens, nextPos);
  nextPos = expect(tokens, params.nextPos, "RPAREN");
  const block = parseBlock(tokens, nextPos, ["ENDCONSTRUCTOR"]);
  nextPos = expect(tokens, block.nextPos, "ENDCONSTRUCTOR");
  return { node: { kind: "Constructor", params: params.params, block: block.stmts, line }, nextPos };
}


// classDef := "class" IDENTIFIER fieldDef* constructor? (("public" | "private")? functionDef)* "endclass"
// a field and method can both start with public/private, so the token after the
// modifier says which one it is (IDENTIFIER = field, FUNCTION = method).
function parseClassDef(tokens: Token[], pos: number): { node: ClassDef, nextPos: number } {
  const line = tokens[pos]!.line;
  let nextPos = expect(tokens, pos + 1, "IDENTIFIER");
  const name = tokens[nextPos - 1]!.value;

  const fields: FieldDef[] = [];
  let ctor: ConstructorDef | null = null;
  const methods: MethodDef[] = [];

  // class field defs
  while (true) {
    nextPos = skipNewLines(tokens, nextPos);
    if (tokens[parseAccess(tokens, nextPos)?.nextPos]?.type !== "IDENTIFIER") break;
    const field = parseField(tokens, nextPos);
    fields.push(field.node);
    nextPos = field.nextPos;
  }

  // constructor
  nextPos = skipNewLines(tokens, nextPos);
  if (tokens[nextPos]?.type === "CONSTRUCTOR") {
    const c = parseConstructor(tokens, nextPos);
    ctor = c.node;
    nextPos = c.nextPos;
  }

  // class method defs
  while(true) {
    nextPos = skipNewLines(tokens, nextPos);
    const { access, nextPos: afterAccess } = parseAccess(tokens, nextPos);
    if (tokens[afterAccess]?.type !== "FUNCTION") break;
    const fn = parseFunctionDef(tokens, afterAccess);
    methods.push({ kind: "Method", access, fn: fn.node });
    nextPos = fn.nextPos;
  }

  // likely mistake errors
  nextPos = skipNewLines(tokens, nextPos);
  const stray = tokens[nextPos]!;
  if (stray.type === "EQ") {
    throw new Error(`Fields can't have a value where they're declared, assign them in the constructor with this.<name> = ... (line ${stray.line})`);
  }
  if (stray.type === "CONSTRUCTOR") {
    throw new Error(`A class can only have one constructor, and it must come before the methods. (line ${stray.line})`);
  }
  if (tokens[parseAccess(tokens, nextPos).nextPos]?.type === "IDENTIFIER") {
    throw new Error(`Fields must be declared before the constructor and the methods. (line ${stray.line})`);
  }

  nextPos = expect(tokens, nextPos, "ENDCLASS");
  return { node: { kind: "Class", name, fields, ctor, methods, line }, nextPos };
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

  while (tokens[pos] && tokens[pos]!.type !== "EOF") {
    const type = tokens[pos]!.type;
    const { node, nextPos } =
      type === "FUNCTION" ? parseFunctionDef(tokens, pos) : 
      type === "CLASS"    ? parseClassDef(tokens, pos) :
      parseStatement(tokens, pos);

    program.push(node);
    pos = skipNewLines(tokens, nextPos);
  }
  
  return program;
}