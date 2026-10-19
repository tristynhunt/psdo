/**
 * The lexer program is the first step in the lanugage interpreting pipeline.
 * It is responsible for taking the source text file and converting that into a 
 * stream of tokens. These tokens are any single blocks of information within the
 * source code file, such as a single variable identifier or any operation symbols.
 * 
 * The lexer does not determine any program correctness and is only responsible for
 * converting the source into tokens, as such the only errors it throws are fundamental
 * formating errors where the input block of text cannot be matched to any know tokens.
 * 
 * This stream of tokens is then handed over to the parser later which program 
 * correctness is verified then.
 */

import { CompileError } from "./errors.js";
import type { Diagnostic } from "./errors.js";

/** Every kind of token `tokenise()` can produce. see `grammar.md` for more details */
export type TokenType = 
  | "NUMBER" | "IDENTIFIER" 
  | "IF" | "THEN" | "ELSE" | "END" | "ENDIF"
  | "FOR" | "WHILE" | "DO" | "TO" | "DOWNTO" | "ENDFOR" | "ENDWHILE"
  | "FUNCTION" | "RETURN" | "REF" | "ENDFUNCTION"
  | "PLUS" | "MINUS" | "STAR" | "SLASH" | "PERCENT"
  | "EQ" | "LT" | "GT" | "LE" | "GE" | "EQEQ" | "NE"
  | "AND" | "OR" | "NOT" | "TRUE" | "FALSE" | "CARET"
  | "LPAREN" | "RPAREN" | "LBRACK" | "RBRACK" | "COMMA" | "DOT"
  | "CONSTRUCTOR" | "CLASS" | "PUBLIC" | "PRIVATE" | "NEW"
  | "ENDCONSTRUCTOR" | "ENDCLASS" | "THIS"
  | "NEWLINE" | "EOF";

/** 
 * A single token produced by `tokenise()`
 * 
 * `value` is always the exact source text which was scanned to produce the
 * token (so a `NUMBER` token's value is still a string, e.g. `"42"` not `42`).
 * The parser is responsible for converting it to the type it actually needs.
 * 
 * `line` is 1-indexed and is what every `"(line N)"` error message comes from.  
 * 
 */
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
  if (source[end] === ".") {
    end++;
    while (end < source.length && /[0-9]/.test(source[end]!)) {
      end++;
    }
  }
  const text = source.slice(start, end);
  
  return {token: { type: "NUMBER", value: text, line }, nextPos: end};
}

// reserved words -- anything scanned by scanWord() that isn't here is an IDENTIFIER
export const KEYWORDS = new Map<string, TokenType>([
  ["if", "IF"], ["then", "THEN"], ["else", "ELSE"], ["endif", "ENDIF"],
  ["while", "WHILE"], ["for", "FOR"], ["do", "DO"], ["to", "TO"], ["downto", "DOWNTO"],
  ["endwhile", "ENDWHILE"], ["endfor", "ENDFOR"], ["endfunction", "ENDFUNCTION"],
  ["function", "FUNCTION"], ["return", "RETURN"], ["ref", "REF"], 
  ["and", "AND"], ["or", "OR"], ["this", "THIS"], ["not", "NOT"],
  ["public", "PUBLIC"], ["private", "PRIVATE"], ["new", "NEW"],
  ["class", "CLASS"], ["constructor", "CONSTRUCTOR"],
  ["endclass", "ENDCLASS"], ["endconstructor", "ENDCONSTRUCTOR"],
  ["true", "TRUE"], ["false", "FALSE"]
]);

function scanWord(source: string, start: number, line: number): { token: Token, nextPos: number} {
  let end = start;
  while (end < source.length && /[a-zA-Z0-9]/.test(source[end]!)) {
    end++;
  }
  const value = source.slice(start, end);
  const type = KEYWORDS.get(value) ?? "IDENTIFIER";
  return { token: { type, value, line}, nextPos: end };
}

const COMPARISON: Record<string, TokenType> = {
  "=": "EQ", "<": "LT", ">": "GT", 
  "<=": "LE", ">=": "GE", "==": "EQEQ", "!=": "NE"
};

function scanComp(source: string, start: number, line: number): { token: Token, nextPos: number} | { error: string, nextPos: number } {
  let end = start + 1;
  if (source[end] === "=") {
    end++;
  }
  const value = source.slice(start, end);
  if (value === "!") {
    return { error: `Unexpected char "!" - did you mean "!="?`, nextPos: end };
  }
  const type = COMPARISON[value]!;
  return { token: { type, value, line}, nextPos: end };
}

const SYMBOLS: Record<string, TokenType> = {
 "+": "PLUS", "-": "MINUS","*": "STAR", "/": "SLASH", "%": "PERCENT",
 "(": "LPAREN", ")": "RPAREN", "[": "LBRACK", "]": "RBRACK",
 ".": "DOT", ",": "COMMA", "^": "CARET"
};

/**
 * Scans source text into an array of tokens, ending with a `EOF` token so
 * the parser knows when a programs token stream has finished.
 * 
 * This only validates that every character can be turned into *some* token --
 * it has no idea on the resulting sequences correctness. `parseProgram()` is
 * what will reject incorrect program syntax.
 * 
 * @param source input raw source code text file as a string
 * @returns a stream of tokens
 * @throws {Error} an any character that cannot start a valid token
 */
export function tokenise(source: string): Token[] {
  source = source.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  
  let line = 1;
  let pos = 0;
  const tokens: Token[] = [];
  const errors: Diagnostic[] = [];
  let badRunEnd = -1;

  while (pos < source.length) {
    const char = source[pos]!;
    if (char === " " || char === "\t") { pos++; continue; }

    if (char === "\n") {
      tokens.push({ type: "NEWLINE", value: "\n", line });
      line++; pos++; continue;
    }

    if (char === '/') {
      const next = source[pos + 1];
      if (next === '/') {
        pos += 2;
        while (source[pos] !== undefined && source[pos] !== '\n') {
          pos++;
        }
        continue;
      }
      if (next === '*') {
        pos += 2;
        while (source[pos] !== undefined) {
          if (source[pos] === '*' && source[pos + 1] === '/') {
            pos += 2
            break;
          }
          if (source[pos] === '\n') line++;
          pos++;
        }
        continue;
      }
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
      const scanned = scanComp(source, pos, line);
      if ("error" in scanned) errors.push({ message: scanned.error, line });
      else tokens.push(scanned.token);
      pos = scanned.nextPos;
      continue;
    }

    if (/[-+*/()\[\],.%^]/.test(char)) {
      const type: TokenType = SYMBOLS[char]!;
      tokens.push({ type, value: char, line });
      pos++;
      continue;
    }

    if (pos !== badRunEnd) errors.push({ message: `Unexpected character "${char}"`, line });
    badRunEnd = pos + 1;
    pos++;
  }

  if (errors.length > 0) throw new CompileError(errors);

  tokens.push({ type: "EOF", value: "", line });
  return tokens;
}