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

import { CompileError, type Diagnostic } from "./errors.js";
import type { Token, TokenType } from "./lexer.js";
import type { Bool, Expr, Target, Stmt, Program, Args, Params, FunctionDef, Param, Root, Accessor, Call, Access, FieldDef, ClassDef, ConstructorDef, MethodDef, Direction } from "./types.js";

const found = (t: Token | undefined) => !t || t.type === "EOF" ? "end of input" 
  : t.type === "NEWLINE" ? "end of line" : `${t.value}`;


let errors: Diagnostic[] = [];
// the closing keywords of every block being parsed right now
let openBlocks: TokenType[][] = [];

class ParseError extends Error {
  readonly line: number;
  readonly pos: number;
  constructor(message: string, line: number, pos: number) {
    super(message);
    this.name = "ParseError";
    this.line = line;
    this.pos = pos;
  }
}

// stop parsing the current token, where pos is the offending token
function fail(tokens: Token[], pos: number, message: string): never {
  const line = tokens[pos]?.line ?? tokens[pos - 1]!.line;
  throw new ParseError(message, line, pos);
}

// records a problem without stopping the parse
function report(line: number, message: string): void {
  errors.push({ message, line });
}

const BLOCK_ENDERS = new Set<TokenType>([
  "ELSE", "ENDIF", "ENDWHILE", "ENDFOR", "ENDFUNCTION", "ENDCONSTRUCTOR", "ENDCLASS"
]);

// where to resume after the bad statement
function skipToLineEnd(tokens: Token[], from: number): number {
  let pos = from;
  while (true) {
    const type = tokens[pos]?.type;
    if (!type || type === "EOF" || type === "NEWLINE" || BLOCK_ENDERS.has(type)) return pos;
    pos++;
  }
}

// resume point after a bad class member
function skipToMemberEnd(tokens: Token[], from: number): number {
  let pos = from;
  const first = tokens[pos]?.type;
  if (first && first !== "ENDCLASS" && BLOCK_ENDERS.has(first)) pos++;
  while (true) {
    const type = tokens[pos]?.type;
    if (!type || type === "EOF" || type === "NEWLINE" || type === "ENDCLASS") return pos;
    pos++;
  }
}

// records a caught ParseError and returns where parsing should resume
function recover(
  e: unknown, tokens: Token[], start: number,
  sync: (tokens: Token[], from: number) => number
): number {
  if (!(e instanceof ParseError)) throw e;
  report(e.line, e.message);
  return Math.max(sync(tokens, Math.max(e.pos, start)), start + 1);
}

// stand in for an expression that couldnt be parsed
// the tree is never used and only has to have the right shape
const PLACEHOLDER: Expr = { kind: 'Number', value: 0 };

function parseHeader<T>(
  tokens: Token[], start: number, fallback: T,
  parse: () => { value: T, nextPos: number }
): { value: T, nextPos: number } {
  try {
    return parse();
  } catch (e) {
    return { value: fallback, nextPos: recover(e, tokens, start, skipToLineEnd) };
  }
}

function skipNewLines(tokens: Token[], pos: number): number {
  let nextPos = pos;
  while (tokens[nextPos]?.type === "NEWLINE") nextPos++;
  return nextPos; 
}

function expect(tokens: Token[], pos: number, type: TokenType): number {
  const token = tokens[pos];
  if (!token || token.type !== type) {
    
    fail(tokens, pos, `Expected ${type} but found ${found(token)}.`);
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


// primary := NUMBER | "true" | "false" | arrayLiteral | 
//           "(" expression ")" | "new" IDENTIFIER "(" arguments ")"
// the base case of the expression grammar -- everything that hasn't built out of a 
// binary/unary operator around another expression
function parsePrimary(tokens: Token[], pos: number): { node: Expr, nextPos: number } {
  const token = tokens[pos]!;

  if (token.type === "NUMBER") {
    return { node: { kind: "Number", value: Number(token.value) }, nextPos: pos + 1};
  }

  if (token.type === "TRUE") {
    return { node: { kind: "Number", value: 1 }, nextPos: pos + 1 };
  }

  if (token.type === "FALSE") {
    return { node: { kind: "Number", value: 0 }, nextPos: pos + 1 };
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

  fail(tokens, pos, `Unexpected ${found(token)}.`);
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


// power := postfix (("*" | "/") postfix)*
function parsePower(tokens: Token[], pos: number): { node: Expr, nextPos: number } {
  let { node: left, nextPos } = parsePostfix(tokens, pos);
  while (tokens[nextPos]?.type === "CARET") {
    const right = parsePostfix(tokens, nextPos + 1);
    left = { kind: "Binary", op: "^", left, right: right.node };
    nextPos = right.nextPos;
  }
  
  return { node: left, nextPos };
}


// factor := "-" factor | power
// Unary minus recurses into itself (not postfix) so "--x" parses as
// nested negation rather than being rejected.
function parseFactor(tokens: Token[], pos: number): { node: Expr, nextPos: number } {
  const token = tokens[pos]!;

  if (token.type === "MINUS") {
    const { node: operand, nextPos } = parseFactor(tokens, pos + 1);
    return { node: { kind: "Unary", op: "-", operand }, nextPos };
  }

  return parsePower(tokens, pos);
}


// term := factor (("*" | "/" | "%") factor)*
// "*" and "/" bind tighter than "+" and "-" simply by being one level deeper in the chain
function parseTerm(tokens: Token[], pos: number): { node: Expr, nextPos: number } {
  let { node: left, nextPos } = parseFactor(tokens, pos);
  let token = tokens[nextPos]?.type;
  while (token === "STAR" || token === "SLASH" || token === "PERCENT") {
    const op = token === "STAR" ? "*" : token === "SLASH" ? "/" : "%";
    const right = parseFactor(tokens, nextPos + 1);
    left = { kind: "Binary", op, left, right: right.node };
    nextPos = right.nextPos;
    token = tokens[nextPos]?.type;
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


// not := "not" not | comparison
function parseNot(tokens: Token[], pos: number): { node: Expr, nextPos: number } {
  if (tokens[pos]?.type === "NOT") {
    const { node: operand, nextPos} = parseNot(tokens, ++pos);
    return { node: { kind: "Unary", op: "not", operand }, nextPos };
  }
  
  return parseComparison(tokens, pos);
}


// and := not ("and" not)*
function parseAnd(tokens: Token[], pos: number): { node: Expr, nextPos: number } {
  let { node: left, nextPos } = parseNot(tokens, pos);

  while (tokens[nextPos]?.type === "AND") {
    const right = parseNot(tokens, nextPos + 1);
    left = { kind: "Binary", op: "and", left, right: right.node };
    nextPos = right.nextPos;
  }

  return { node: left, nextPos };
}

// or := and ("or" and)*
function parseOr(tokens: Token[], pos: number): { node: Expr, nextPos: number } {
  let { node: left, nextPos } = parseAnd(tokens, pos);

  while (tokens[nextPos]?.type === "OR") {
    const right = parseAnd(tokens, nextPos + 1);
    left = { kind: "Binary", op: "or", left, right: right.node };
    nextPos = right.nextPos;
  }

  return { node: left, nextPos };
}


// expression := or
// the named entry point for the chain above (primary -> postfix -> factor ->
// term -> comparison). every other parseX function that needs "any expression"
// calls this instead of parseComparison directly
function parseExpression(tokens: Token[], pos: number): { node: Expr, nextPos: number } {
  return parseOr(tokens, pos);
}


function parseBlock(tokens: Token[], pos: number, terminators: TokenType[]): { stmts: Stmt[], nextPos: number} {
  const stmts: Stmt[] = [];
  let nextPos = pos;
  openBlocks.push(terminators);
  try {
    while (true) {
      nextPos = skipNewLines(tokens, nextPos);
      const current = tokens[nextPos];
      if (!current || current.type === "EOF" || terminators.includes(current.type)) break;
  
      if (BLOCK_ENDERS.has(current.type)) {
        // something further out is waiting for this one
        // stop here and let the caller report its own closer as missing
        if (openBlocks.some(t => t.includes(current.type))) break;
        // nothing is waiting for it, so it is extra
        report(current.line, `Unexpected ${found(current)}, there is nothing for it to close.`);
        nextPos++;
        continue;
      }
  
      try {
        const stmt = parseStatement(tokens, nextPos);
        stmts.push(stmt.node);
        nextPos = skipNewLines(tokens, stmt.nextPos);
      } catch (e) {
        nextPos = recover(e, tokens, nextPos, skipToLineEnd);
      }
    }
  } finally {
    openBlocks.pop();
  }
  return { stmts, nextPos };
}

function parseIfStatement(tokens: Token[], pos: number): { node: Stmt, nextPos: number } {
  const head = parseHeader(tokens, pos, PLACEHOLDER, () => {
    const condition = parseExpression(tokens, pos + 1);
    return { value: condition.node, nextPos: expect(tokens, condition.nextPos, "THEN") };
  });
  
  const condition = head.value;
  let nextPos = head.nextPos;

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


interface ForHeader {
  name: string;
  from: Expr;
  dir: Direction;
  to: Expr;
}
const FOR_FALLBACK: ForHeader = { name: "", from: PLACEHOLDER, dir: "TO", to: PLACEHOLDER };

function parseForStatment(tokens: Token[], pos: number): { node: Stmt, nextPos: number } {
  const line = tokens[pos]!.line;

  const head = parseHeader<ForHeader>(tokens, pos, FOR_FALLBACK, () => {
    let nextPos = expect(tokens, pos + 1, "IDENTIFIER");
    const name = tokens[pos + 1]!.value;
    
    nextPos = expect(tokens, nextPos, "EQ");
  
    const from = parseExpression(tokens, nextPos);
    nextPos = from.nextPos;
  
    const dir = tokens[nextPos];
    if (dir?.type !== "TO" && dir?.type !== "DOWNTO") { 
      fail(tokens, nextPos, `Expected "to" or "downto" but found ${found(dir)}.`);
    }
    nextPos = expect(tokens, nextPos, dir.type);
    const to = parseExpression(tokens, nextPos);
    nextPos = expect(tokens, to.nextPos, "DO");
    
    return { value: { name, from: from.node, dir: dir.type, to: to.node }, nextPos };
  });

  const block = parseBlock(tokens, head.nextPos, ["ENDFOR"]);
  const nextPos = expect(tokens, block.nextPos, "ENDFOR");

  return { 
    node: { kind: "For", ...head.value, block: block.stmts, line },
    nextPos
  };
}


function parseWhileStatement(tokens: Token[], pos: number): { node: Stmt, nextPos: number } {
  const line = tokens[pos]!.line;
  const head = parseHeader(tokens, pos, PLACEHOLDER, () => {
    const condition = parseExpression(tokens, pos + 1);
    return { value: condition.node, nextPos: expect(tokens, condition.nextPos, "DO") };
  });
  
  const condition = head.value;
  let nextPos = head.nextPos;

  const block = parseBlock(tokens, nextPos, ["ENDWHILE"]);
  nextPos = expect(tokens, block.nextPos, "ENDWHILE");
  
  return {
    node: { kind: "While", condition, block: block.stmts, line },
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

  if (!next || next.type === "NEWLINE" || next.type === "EOF" || BLOCK_ENDERS.has(next.type)) {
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
  else fail(tokens, pos, `Expected a variable or "this" but found ${found(first)}.`);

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

  fail(tokens, t.nextPos, `Expected "=" or "(" after variable but found ${found(next)}`);
}


function parseCall(tokens: Token[], pos: number, callee: Target): { node: Call, nextPos: number } {
  let nextPos = expect(tokens, pos, "LPAREN");
  const args = parseArguments(tokens, nextPos);
  nextPos = expect(tokens, args.nextPos, "RPAREN");
  return { node: { kind: "Call", callee, args: args.args, line: callee.line }, nextPos };
}


interface FunctionHeader { name: string; params: Params };
const FUNCTION_FALLBACK: FunctionHeader = { name: "", params: [] as Params };

function parseFunctionDef(tokens: Token[], pos: number): { node: FunctionDef, nextPos: number } {
  const head = parseHeader<FunctionHeader>(tokens, pos, FUNCTION_FALLBACK, () => {
    let nextPos = expect(tokens, pos + 1, "IDENTIFIER");
    const name = tokens[pos + 1]!.value;
  
    nextPos = expect(tokens, nextPos, "LPAREN");
    const params = parseParameters(tokens, nextPos);
    nextPos = expect(tokens, params.nextPos, "RPAREN");
    
    return { value: { name, params: params.params }, nextPos };
  });

  const block = parseBlock(tokens, head.nextPos, ["ENDFUNCTION"]);
  const nextPos = expect(tokens, block.nextPos, "ENDFUNCTION");

  return {
    node: { kind: "Function", ...head.value, block: block.stmts, line: tokens[pos]!.line },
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

  // these are common mistakes with a likely cause
  // the likely error is reported as a single case
  if (token.type === "FUNCTION") {
    const f = parseFunctionDef(tokens, pos);
    throw new ParseError(
      `Functions can't be defined inside other blocks. If that's not what you meant, an "end..." keyword may be missing above this.`,
      token.line, f.nextPos);
  }
  if (token.type === "CLASS") {
    const c = parseClassDef(tokens, pos);
    throw new ParseError("Classes can only be defined at the top level.", token.line, c.nextPos);
  }
  // parseBlock deals with these itself, so this is only reached at the top level
  if (BLOCK_ENDERS.has(token.type)) {
    fail(tokens, pos, `Unexpected ${found(token)}, there is nothing for it to close.`);
  }

  fail(tokens, pos, `Unexpected ${found(token)}.`);
}


const DEFAULT_FIELD_ACCESS: Access = "private";
const DEFAULT_METHOD_ACCESS: Access = "public";

function parseAccess(tokens: Token[], pos: number): { access: Access | undefined, nextPos: number } {
  const type = tokens[pos]?.type;
  if (type === "PUBLIC") return  { access: "public", nextPos: pos + 1 };
  if (type === "PRIVATE") return { access: "private", nextPos: pos + 1 };
  return { access: undefined, nextPos: pos };
}


// fieldDef := ("public" | "private")? IDENTIFIER
function parseField(tokens: Token[], pos: number): { node: FieldDef, nextPos: number } {
  const { access, nextPos: afterAccess } = parseAccess(tokens, pos);
  const nextPos = expect(tokens, afterAccess, "IDENTIFIER");
  const token = tokens[nextPos - 1]!;
  return { node: { kind: "Field", name: token.value, access: access ?? DEFAULT_FIELD_ACCESS, line: token.line }, nextPos };
}


// constructor := "constructor" "(" parameters ")" statement* "endconstructor"
function parseConstructor(tokens: Token[], pos: number): { node: ConstructorDef, nextPos: number } {
  const line = tokens[pos]!.line;
  const head = parseHeader<Params>(tokens, pos, [] as Params, () => {
    let nextPos = expect(tokens, pos + 1, "LPAREN");
    const params = parseParameters(tokens, nextPos);
    nextPos = expect(tokens, params.nextPos, "RPAREN");
    return { value: params.params, nextPos};
  })
  const block = parseBlock(tokens, head.nextPos, ["ENDCONSTRUCTOR"]);
  const nextPos = expect(tokens, block.nextPos, "ENDCONSTRUCTOR");
  return { node: { kind: "Constructor", params: head.value, block: block.stmts, line }, nextPos };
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

  openBlocks.push(["ENDCLASS"]);
  try {
    while (true) {
      nextPos = skipNewLines(tokens, nextPos);
      const start = nextPos;
      const type = tokens[start]?.type;
      if (!type || type === "ENDCLASS" || type === "EOF") break;
  
      try {
        const { access, nextPos: afterAccess } = parseAccess(tokens, start);
        const hasAccess = afterAccess !== start;
        const kind = tokens[afterAccess]?.type;
  
        if (kind === "IDENTIFIER") {
          const field = parseField(tokens, start);
          if (ctor || methods.length > 0) {
            report(field.node.line, "Fields must be declared before the constructor and methods.");
          }
          fields.push(field.node);
          nextPos = field.nextPos;
          if (tokens[nextPos]?.type === "EQ") {
            report(tokens[nextPos]!.line, "Fields can't have a value where they're declared, assign them in the constructor with this.<name> = ...");
            nextPos = skipToLineEnd(tokens, nextPos);
          }
        } else if (kind === "CONSTRUCTOR") {
          const ctorLine = tokens[afterAccess]!.line;
          if (hasAccess) report(ctorLine, "A constructor can't be public or private.");
          if (ctor) report(ctorLine, "A class can only have one constructor.");
          else if (methods.length > 0) report(ctorLine, "The constructor must come before the methods.");
  
          const c = parseConstructor(tokens, afterAccess);
          ctor = ctor ?? c.node;
          nextPos = c.nextPos;
        } else if (kind === "FUNCTION") {
          const fn = parseFunctionDef(tokens, afterAccess);
          methods.push({ kind: "Method", access: access ?? DEFAULT_METHOD_ACCESS, fn: fn.node });
          nextPos = fn.nextPos;
        } else if (hasAccess) {
          fail(tokens, start,
            `Expected a field name or "function" after "${tokens[start]!.value}" but found ${found(tokens[afterAccess])}.`
          );
        } else {
          fail(tokens, start, `Unexpected ${found(tokens[start])} in a class body.`);
        }
      } catch (e) {
        nextPos = recover(e, tokens, start, skipToMemberEnd);
      }
    }
  } finally {
    openBlocks.pop();
  }

  nextPos = expect(tokens, nextPos, "ENDCLASS");
  return { node: { kind: "Class", name, fields, ctor, methods, line }, nextPos };
}


export function parseExpressionOnly(tokens: Token[]): Expr {
  errors = [];
  openBlocks = [];
  try {
    const start = skipNewLines(tokens, 0);
    const { node, nextPos } = parseExpression(tokens, start);
    const end = skipNewLines(tokens, nextPos);
    if (tokens[end] && tokens[end].type !== "EOF") fail(tokens, end, `Unexpected ${found(tokens[end])}.`);
    return node;
  } catch (e) {
    if (e instanceof ParseError) throw new CompileError([{ message: e.message, line: e.line }]);
    throw e;
  }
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
 * @throws {CompileError} on any token sequence that doesn't match the grammar
 */
export function parseProgram(tokens: Token[]): Program {
  errors = [];
  openBlocks = [];
  const program: Program = [];
  let pos = skipNewLines(tokens, 0);

  while (tokens[pos] && tokens[pos]!.type !== "EOF") {
    const start = pos;
    try {
      const type = tokens[pos]!.type;
      const { node, nextPos } =
        type === "FUNCTION" ? parseFunctionDef(tokens, pos) : 
        type === "CLASS"    ? parseClassDef(tokens, pos) :
        parseStatement(tokens, pos);
  
      program.push(node);
      pos = skipNewLines(tokens, nextPos);
    } catch (e) {
      pos = skipNewLines(tokens, recover(e, tokens, start, skipToLineEnd));
    }
  }
  
  if (errors.length > 0) throw new CompileError(errors);
  return program;
}