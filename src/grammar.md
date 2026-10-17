# psdo grammar reference

`psdo` is a small pseudocode-like language. This document is a reference for its lexical rules, syntax, and runtime semantics. For a narror guide on how to use the compiler from code, see the package [README](../README.md)

## Notation

The syntax grammar below uses standard EBNF-style notation:

| Symbol        | Meaning                                          |
| ------------- | ------------------------------------------------ |
| `"text"`      | a literal token (keyword or symbol)              |
| `UPPERCASE`   | a lexical token produced by the lexer            |
| `a b`         | `a` followed by `b`                              |
| `a \| b`      | `a` or `b`                                       |
| `a*`          | zero or more repetitions of `a`                  |
| `a?`          | `a`, optionally (zero or none)                   |
| `(a b)`       | grouping, so `*`/`?` can apply to `a b` together |

Rules are named on the left of `:=` where the right-hand side is what it matches.

## Lexical grammar

Source text is scanned from left to right into a flattened token stream (see `lexer.ts`). `\r\n` and `\r` are normalised to `\n` before scanning.

- **Whitespace**: spaces and tabs are skipped and carry no meaning -- indentation is only cosmetic. A newline is **not** insignificant, it is emitted as its own `NEWLINE` token and is the only thing which separates one statment from the next (there is no delimiter like `;`). Blank lines and repeated newlines are allowed anywhere a statement boundary is allowed.
- **Identifiers**: (`IDENTIFIER`): start with an ASCII letter (`a-z`, `A-Z`), followed by any number of letters or numbers. **No underscores** are allowed, they are all currently invalid tokens and will fail to be tokenised by the lexer. Identifiers are case-sensitive and keywords are only recognised in lowercase (`IF` is and identifier, not `if` the keyword).
- **Numbers**: (`NUMBER`): one or more ASCII digits. There is no deciaml points, no exponent, and no sign. Negative numbers are produced at the *expression* level via unary `-` (see [Operator precedence](#operator-precedence)), not by the lexer.
- **Keywords**: (reserved and cannot be used as identifiers):
  
  | Keyword    | Token      |
  | ---------- | ---------- |
  | `and`      | `AND`      |
  | `or`       | `OR`       |
  | `if`       | `IF`       |
  | `then`     | `THEN`     |
  | `else`     | `ELSE`     |
  | `end`      | `END`      |
  | `while`    | `WHILE`    |
  | `for`      | `FOR`      |
  | `do`       | `DO`       |
  | `to`       | `TO`       |
  | `downto`   | `DOWNTO`   |
  | `function` | `FUNCTION` |
  | `return`   | `RETURN`   |
  | `ref`      | `REF`      |

- **Symbols**:

  | Symbol | Token   | Symbol | Token    |
  | ------ | ------- | ------ | -------- |
  | `+`    | `PLUS`  | `(`    | `LPAREN` |
  | `-`    | `MINUS` | `)`    | `RPAREN` |
  | `*`    | `STAR`  | `[`    | `LBRACK` |
  | `/`    | `SLASH` | `]`    | `RBRACK` |
  | `,`    | `COMMA` |        |          |

- **Comparisons**: `=`, `<`, `>`, `<=`, `>=`, `==`, `!=` tokenise to `EQ`, `LT`, `GT`, `LE`, `GE`, `EQEQ`, `NE` respectively. A lone `!` is not a valid token on its own, the lexer throws immediately with a "did you mean `!=`?" hint rather than deffering the error to the parser.
- **EOF**: an explicit `EOF` token is appended after the last real token, so the parser never has to check for running off the end of the array.

Anything that isn't whitespace, a letter, a digit, a recognised symbol, or part of a comparison operator is a lexer error. Notably: **there is no comment syntax**. `//` tokenises as two seperate `SLASH` tokens, which will fail to pase as a statement.

## Syntax grammar

```ebnf
program        := (functionDef | classDef | statement)*
classDef       := "class" IDENTIFIER fieldDef* constructor? (("public" | "private")? functionDef)* "endclass"
fieldDef       := ("public" | "private")? IDENTIFIER
constructor    := "constructor" "(" parameters ")" statement* "endconstructor"
statement      := assignment | ifStatement | whileStatement | forStatment | returnStmt | callStatement
assignment     := target "=" expression
functionDef    := "function" IDENTIFIER "(" parameters ")" statement* "endfunction"
returnStmt     := "return" expression
parameters     := (("ref")? IDENTIFIER ("," ("ref")? IDENTIFIER)*)?
arguments      := (expression ("," expression)*)?
whileStatement := "while" expression "do" statement* "endwhile"
forStatment    := "for" IDENTIFIER "=" expression ("to" | "downto") expression "do" statement* "endfor"
ifStatement    := "if" expression "then" statement* ("else" statement*)? "endif"

callStatement  := target call
target         := ("this" | IDENTIFIER) accessor*
accessor       := ("." IDENTIFIER) | ("[" expression "]")
call           := "(" arguments ")"

expression 	   := logic
logic          := comparison (("and" | "or") comparison)?
comparison 	   := arithmetic (("<" | ">" | "<=" | ">=" | "==" | "!=") arithmatic)?
arithmetic     := term (("+" | "-") term)*
term           := factor (("*" | "/" | "%") factor)*
factor         := "-" factor | postfix
power          := postfix ("^" postfix)*
postfix        := primary | (target call?)
primary        := NUMBER | arrayLiteral | "(" expression ")" | "new" IDENTIFIER "(" arguments ")"
arrayLiteral   := "[" (expression ("," expression)*)? "]"
```

A note on why `factor`/`postfix`/`primary` are split up the way they are: array indexing (`A[i]`) had to be pulled out of `factor` into its own `postfix` rule. Defining it directly as `factor := factor "[" expression "]" | ...` is left-recursive, which would send the naive recursive-decent parses (`praseFactor()`) into infinite loops before it consumes a single token.

Function definitions are restricted to the top level of the program (they cannot be nested within another function or block). This avoids having to give nested functions a captured enclosed scope. Every function starts from a single global scope plus its own fresh parameter scope (see [Scoping](#scoping))

### Operator precedence

From lowest to highest (reflects the grammar rule nesting above):

| Precedence  | Operators                         | Associativity  |
| ----------- | --------------------------------- | -------------- |
| 1 (lowest)  | `and` `or` (binary)               | left           |
| 2           | `<` `>` `<=` `>=` `==` `!=`       | none (non-chaining) |
| 3           | `+` `-` (binary)                  | left           |
| 4           | `*` `/`                           | left           |
| 5           | `-` (unary negation)              | right (prefix) |
| 6 (highest) | `[...]` (indexing), `(...)` (grouping/call) | left |

There are no logical operators as of yet (`and`/`or`/`not`). The only way to combine condition right now is by using neted `if`.

## Semantics

### Values

There is only one scalar type being numbers (integers only and no floats). There is no boolean type with all comparisons and `if`/`while` conditions evaluate a condition to `1` (true) and `0` (false), but `psdo` code never writes `1` or `0` for this and just reuses the comparison expression directly. There is no type for strings.

Arrays are the only compound type, written as `[e1, e2, ...]` (including `[]` for empty) and are 0-indexed. They can be nested to build matricies or other structures.

```
matrix = [[1, 2], [3, 4], [5, 6]]
x = matrix[1][0]    // 3
matrix[1][1] = 20   // => [[1, 2], [3, 20], [5, 6]]
```
Indexing out of bounds (`arr[10]` on a 3-element array) is a runtime error, not a parse-time one.

### Scoping

There are no block scope and no closures. A running program has:

- one global scope, holding every top-level variable
- a fresh, empty scope per function call, holding only that call's parameters and any variables it assigns.

A function body cannot see the caller's variables unless they are passed in as arguments. There are no globals visible from inside a function. A `for` loop's induction varible is removed from its scope once the loop finishes.

### Control flow

`if`/`while`/`for` all require a matching `end`. `for` runs its body once per value from the first expression to the second, inclusive of both end and stepping `+1` for `to` and `-1` for `downto`:

```
for i = 0 to 3 do     // i takes 0, 1, 2, 3
for i = 3 downto 0 do // i takes 3, 2, 1, 0
```

An empty range (e.g. `for i = 5 to 2 do`) simply runs zero times.

### Functions

- Must be defined at the top levl (see [Syntax grammar](#syntax-grammar)).
- Parameters are by value unless marked by `ref` (see [Reference parameters](#reference-parameters-ref)).
- `return` with no expression is only valid for a function whos result is never used as a value (called only as a statement). Calling such a function within an expression (`x = f() + 1` where `f` returns nothing) is a runtime error.
- Every executable path from within a function must reach a `return`. If execution runs off the end of a function without hitting one, that is a runtime error. This is **not** checked at parse time, so a function that forgets a `return` on one  branch of an `if` will only fail the first time that branch is taken.
- Functions can call themselves or each other (including references to function defined later in the file) and recursion is fully supported. 

### Reference parameters (`ref`)

A parameter marked `ref` is bound to the caller's actual storage instead of a copy -- assignments to it inside the function are visible to the caller once the call returns. Only variables and array elements are valid arguments for a `ref` parameter (anything else, e.g. a literal or an arithmetic expression, has nowhere to write back to and is legal at parse-time but is a runtime error).

```
function increment(ref x)
  x = x + 1
  return
end

n = 5
increment(n)
// n is now 6
```

### Built-in: swap(a, b)

`swap` is reserved -- it is not a regular user-definable function, and cannot be defined by a `function swap(...)` definition. This is checked as soon as a program starts running (before any of its statements execute), not deferred until `swap` is actually called. Both arguments must be variables orarray elements (the same restriction as `ref` parameters, since swap needs to write back to both). 

```
swap(A[i], A[j])
```

Under the hood, `swap` isn't a special-case in the interpreter, it's an ordinary `ref`-parameter function defined in `prelude.psdo` and is silently loaded into every program's function table. What makes it different is an entry within `instrumentation.json` that fires whenever `swap` is called. It automatically increments `counters.swaps` and emits a `swap` `FrameEvent` (see the compilers [`Frame`/`FrameEvent` types](../README.md#frames--frameevents)), which a hand-written swap function via `ref`-based-params would not get. `swap` is currently the only instrumented built-in, the whole mechanism exists so more can be added later without compiler changes.

## Worked example

Selection sort, using nested loops, `if`, array indexing, and `swap`:

```
function selectionSort(A, n)
  for i = 0 to n - 2 do
    minIndex = i

    for j = i + 1 to n - 1 do
      if A[j] < A[minIndex] then
        minIndex = j
      end
    end

    if minIndex != i then
      swap(A[i], A[minIndex])
    end
  end
  return
end

arr  = [7, 1, 2, 8, 45, 5, 0]
size = 7
selectionSort(arr, size)
```

## Not yet supported

Some things worth knowing if something seems like it should work and doesn't -- none of these are bugs, just not part of the language yet:

- Comments of any kind.
- Floating-point or negative numeric literals (negative values only using
  unary `-` on an expression).
- Logical operators (`and`/`or`/`not`).
- `break` / `continue`.
- String values.
- Nested or anonymous function definitions.
- Compound assignment (`+=`, etc.) or increment/decrement (`++`).
- User-defined instrumentation -- only the compiler's own prelude functions
  (currently just `swap`) can emit synthetic `FrameEvent`s.