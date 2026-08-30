export type TokenType = 
  | "NUMBER" | "IDENTIFIER" 
  | "IF" | "THEN" | "ELSE" | "END"
  | "FOR" | "WHILE" | "DO" | "TO" | "DOWNTO"
  | "FUNCTION" | "RETURN" | "REF"
  | "PLUS" | "MINUS" | "STAR" | "SLASH"
  | "EQ" | "LT" | "GT" | "LE" | "GE" | "EQEQ" | "NE"
  | "LPAREN" | "RPAREN" | "LBRACK" | "RBRACK" | "COMMA"
  | "NEWLINE" | "EOF";

export interface Token {
  type: TokenType;
  value: string;
  line: number;
}

function scanNumber(source: string, start: number, line: number): { token: Token, nextPos: number} {
  let end = start;
  while (end < source.length && /[0-9]/.test(source[end]!)) {
    end++;
  }
  const text = source.slice(start, end);
  return {token: { type: "NUMBER", value: text, line }, nextPos: end};
}

const KEYWORDS: Record<string, TokenType> = {
  if: "IF", then: "THEN", else: "ELSE", end: "END",
  while: "WHILE", for: "FOR", do: "DO", to: "TO", downto: "DOWNTO",
  function: "FUNCTION", return: "RETURN", ref: "REF"
};

function scanWord(source: string, start: number, line: number): { token: Token, nextPos: number} {
  let end = start;
  while (end < source.length && /[a-zA-Z0-9]/.test(source[end]!)) {
    end++;
  }
  const value = source.slice(start, end);
  const type = KEYWORDS[value] ?? "IDENTIFIER";
  return { token: { type, value, line}, nextPos: end };
}

const COMPARISON: Record<string, TokenType> = {
  "=": "EQ", "<": "LT", ">": "GT", 
  "<=": "LE", ">=": "GE", "==": "EQEQ", "!=": "NE"
};

function scanComp(source: string, start: number, line: number): { token: Token, nextPos: number} {
  let end = start + 1;
  if (source[end] === "=") {
    end++;
  }
  const value = source.slice(start, end);
  if (value === "!") {
    throw new Error(`Unexpected char "!" on line ${line} - did you mean "!="?`);
  }
  const type = COMPARISON[value]!;
  return { token: { type, value, line}, nextPos: end };
}

const SYMBOLS: Record<string, TokenType> = {
 "+": "PLUS", "-": "MINUS","*": "STAR", "/": "SLASH", ",": "COMMA",
 "(": "LPAREN", ")": "RPAREN", "[": "LBRACK", "]": "RBRACK"
};

export function tokenise(source: string): Token[] {
  source = source.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  
  let line = 1;
  let pos = 0;
  const tokens: Token[] = [];

  while (pos < source.length) {
    const char = source[pos]!;
    if (char === " " || char === "\t") { pos++; continue; }

    if (char === "\n") {
      tokens.push({ type: "NEWLINE", value: "\n", line });
      line++; pos++; continue;
    }

    if (/[0-9]/.test(char)) {
      const { token, nextPos } = scanNumber(source, pos, line);
      tokens.push(token);
      pos = nextPos;
      continue;
    }

    if (/[a-zA-Z]/.test(char)) {
      const { token, nextPos } = scanWord(source, pos, line);
      tokens.push(token);
      pos = nextPos;
      continue;
    }

    if (/[<>=!]/.test(char)) {
      const { token, nextPos } = scanComp(source, pos, line);
      tokens.push(token);
      pos = nextPos;
      continue;
    }

    if (/[-+*/()\[\],]/.test(char)) {
      const type: TokenType = SYMBOLS[char]!;
      tokens.push({ type, value: char, line });
      pos++;
      continue;
    }

    throw new Error(`Unexpected character "${char}" on line ${line}`);
  }

  tokens.push({ type: "EOF", value: "", line });
  return tokens;
}