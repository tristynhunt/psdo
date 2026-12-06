# psdo language reference

`psdo` is a small pseudocode-style programming language for teaching algorithms. This document is the complete reference for what the language accepts and what it does: lexical rules, the grammar, every language feature with examples of how to use it, the built-in functions, the checks the compiler makes, the runtime errors and limits, the execution trace, and the interactive REPL session.

For how to call the compiler from code, see the package README. The source files that implement each part are named in the headings below.

## Contents

1. [A quick tour](#1-a-quick-tour)
2. [Notation](#2-notation)
3. [Lexical grammar](#3-lexical-grammar) (`lexer.ts`)
4. [Syntax grammar](#4-syntax-grammar) (`ast.ts`)
5. [Values and types](#5-values-and-types)
6. [Expressions and operators](#6-expressions-and-operators)
7. [Variables, assignment and scope](#7-variables-assignment-and-scope)
8. [Arrays](#8-arrays)
9. [Control flow](#9-control-flow)
10. [Functions](#10-functions)
11. [Classes and objects](#11-classes-and-objects)
12. [Built-in functions (the prelude)](#12-built-in-functions-the-prelude)
13. [Compile-time errors](#13-compile-time-errors) (`checker.ts`)
14. [Runtime errors and limits](#14-runtime-errors-and-limits) (`messages.ts`, `interpreter.ts`)
15. [The execution trace (frames)](#15-the-execution-trace-frames)
16. [Using psdo from code, and the REPL](#16-using-psdo-from-code-and-the-repl) (`index.ts`, `session.ts`)
17. [Worked examples](#17-worked-examples)
18. [Quirks, limits and what is not supported](#18-quirks-limits-and-what-is-not-supported)

---

## 1. A quick tour

This one program uses most of the language. Everything in it is explained in the sections that follow.

```psdo
// A function. Arrays are passed by reference, so this sorts the caller's array.
function bubbleSort(A, n)
  for pass = 0 to n - 2 do
    for i = 0 to n - 2 - pass do
      if A[i] > A[i + 1] then
        swap(A[i], A[i + 1])          // built-in: counted and traced
      endif
    endfor
  endfor
  return                              // no value, so call it as a statement
endfunction

function average(A, n)
  total = 0
  for i = 0 to n - 1 do
    total = total + A[i]
  endfor
  return total / n                    // "/" is real division
endfunction

/* A class: fields first, then an optional constructor, then methods. */
class Counter
  count
  step
  constructor(start, step)
    this.count = start
    this.step = step
  endconstructor

  function next()
    this.count = this.count + this.step
    return this.count
  endfunction
endclass

data = [5, 3, 8, 1]
bubbleSort(data, 4)
first = data[0]                       // => 1
mean = average(data, 4)               // => 4.25
c = new Counter(10, 5)
a = c.next()                          // => 15
b = c.next()                          // => 20

k = 0
while k < 3 and data[k] < 5 do        // "and" short-circuits
  k = k + 1
endwhile                              // k => 2
mix = floor(mean) % 3 + 2 ^ 3         // => 9  (floor is a built-in)

found = false                         // true and false are the numbers 1 and 0
for i = 0 to 3 do
  if data[i] == 8 then
    found = true
  endif
endfor
missing = not found                   // => 0
```

---

## 2. Notation

The grammar in [section 4](#4-syntax-grammar) uses EBNF:

| Symbol      | Meaning                                                  |
| ----------- | -------------------------------------------------------- |
| `"text"`    | a literal token (a keyword or symbol)                    |
| `UPPERCASE` | a token produced by the lexer (`NUMBER`, `IDENTIFIER`)   |
| `a b`       | `a` followed by `b`                                      |
| `a \| b`    | `a` or `b`                                               |
| `a*`        | zero or more `a`                                         |
| `a+`        | one or more `a`                                          |
| `a?`        | `a` or nothing                                           |
| `( ... )`   | grouping                                                 |

Rules are written `name := what it matches`.

In code samples, `// => value` after a statement shows the value that statement produces. Comments of the form `// ERROR: text` mark a sample that is rejected, with the message you get.

---

## 3. Lexical grammar

The lexer turns source text into a flat list of tokens. It only checks that every character can be part of some token -- whether the tokens form a valid program is the parser's job.

**Line endings.** `\r\n` and `\r` are converted to `\n` before scanning. Line numbers in every message start at 1.

**Whitespace.** Spaces and tabs are skipped. Indentation is purely cosmetic. A newline is a token of its own (`NEWLINE`), see [Newlines](#newlines) in the next section for where it matters.

**Comments.** Comments are removed by the lexer.

```psdo
x = 1          // a line comment runs to the end of the line
/* a block comment can span
   several lines, and line numbers still count correctly */
y = 2 /* or sit in the middle of a line */ + 1
```

Block comments do not nest. A block comment that is never closed silently swallows the rest of the file (there is no error). A single `/` that is not followed by `/` or `*` is division.

**Identifiers** (`IDENTIFIER`) start with an ASCII letter and continue with letters and digits: `[A-Za-z][A-Za-z0-9]*`. Underscores are not allowed (`snake_case` is a lexer error), so use `camelCase`. Identifiers are case-sensitive, and keywords are only recognised in lower case, so `If` is an ordinary identifier and `abs` and `Abs` are different names.

**Numbers** (`NUMBER`) are `DIGIT+ ("." DIGIT*)?`: whole numbers (`42`, `007`) and decimals (`3.14`, `0.5`). Notes:

- A leading dot (`.5`) is not a number, must write `0.5`.
- There is no exponent form (`1e3` is an error).
- A trailing dot is accepted (`2.` is `2`) but pointless.
- There is no sign in a number literal. Negative numbers come from the unary `-` operator.

**Keywords.** These are reserved and cannot be used as variable, function, class or field names.

| Group            | Keywords (all lower case)                                                      |
| ---------------- | ------------------------------------------------------------------------------ |
| Conditionals     | `if` `then` `else` `endif`                                                     |
| Loops            | `while` `do` `endwhile` · `for` `to` `downto` `do` `endfor`                     |
| Functions        | `function` `endfunction` `return` `ref`                                        |
| Classes          | `class` `endclass` `constructor` `endconstructor` `public` `private` `new` `this` |
| Logic            | `and` `or` `not` (see [section 6](#logic))                                     |
| Literals         | `true` `false` (the numbers `1` and `0`)                                       |

There is no singular `end` keyword -- every block has its own closer (`endif`, `endwhile`, `endfor`, `endfunction`, `endclass`, `endconstructor`).

**Symbols.**

| Symbol | Token     | Symbol | Token    | Symbol | Token   |
| ------ | --------- | ------ | -------- | ------ | ------- |
| `+`    | `PLUS`    | `(`    | `LPAREN` | `=`    | `EQ`    |
| `-`    | `MINUS`   | `)`    | `RPAREN` | `==`   | `EQEQ`  |
| `*`    | `STAR`    | `[`    | `LBRACK` | `!=`   | `NE`    |
| `/`    | `SLASH`   | `]`    | `RBRACK` | `<`    | `LT`    |
| `%`    | `PERCENT` | `.`    | `DOT`    | `>`    | `GT`    |
| `^`    | `CARET`   | `,`    | `COMMA`  | `<=`   | `LE`    |
|        |           |        |          | `>=`   | `GE`    |

`=` is assignment only (and the `=` in a `for` header). Equality in a condition is `==`. A lone `!` is a lexer error with a "did you mean `!=`?" hint.

**End of input.** An `EOF` token is appended after the last real token.

**Lexer errors.** Anything else (`_`, `@`, `;`, `"`, `'`, `&`, ...) is `Unexpected character "c"`. The lexer collects every bad character in the file and reports them all together -- if it finds any then no parsing happens.

---

## 4. Syntax grammar

```ebnf
program        := (functionDef | classDef | statement)*

(* ---- definitions: top level only ---- *)
functionDef    := "function" IDENTIFIER "(" parameters ")" statement* "endfunction"
parameters     := (parameter ("," parameter)*)?
parameter      := "ref"? IDENTIFIER

classDef       := "class" IDENTIFIER fieldDef* constructor? methodDef* "endclass"
fieldDef       := access? IDENTIFIER
constructor    := "constructor" "(" parameters ")" statement* "endconstructor"
methodDef      := access? functionDef
access         := "public" | "private"

(* ---- statements ---- *)
statement      := assignment | callStatement | ifStatement
                | whileStatement | forStatement | returnStatement
assignment     := target "=" expression
callStatement  := call
ifStatement    := "if" expression "then" statement* ("else" statement*)? "endif"
whileStatement := "while" expression "do" statement* "endwhile"
forStatement   := "for" IDENTIFIER "=" expression ("to" | "downto") expression
                  "do" statement* "endfor"
returnStatement:= "return" expression?

(* ---- places and calls ---- *)
target         := ("this" | IDENTIFIER) accessor*
accessor       := "." IDENTIFIER | "[" expression "]"
call           := target "(" arguments ")"
arguments      := (expression ("," expression)*)?

(* ---- expressions, lowest precedence first ---- *)
expression     := orExpr
orExpr         := andExpr ("or" andExpr)*
andExpr        := notExpr ("and" notExpr)*
notExpr        := "not" notExpr | comparison
comparison     := arithmetic (("<" | ">" | "<=" | ">=" | "==" | "!=") arithmetic)?
arithmetic     := term (("+" | "-") term)*
term           := factor (("*" | "/" | "%") factor)*
factor         := "-" factor | power
power          := postfix ("^" postfix)*
postfix        := call | target | primary
primary        := NUMBER | "true" | "false" | arrayLiteral | "(" expression ")"
                | "new" IDENTIFIER "(" arguments ")"
arrayLiteral   := "[" (expression ("," expression)*)? "]"
```

`program` also allows blank lines anywhere between items.

### Operator precedence

From the loosest binding to the tightest (this is the nesting order of the rules above):

| Level | Operators                                   | Associativity                     |
| ----- | ------------------------------------------- | --------------------------------- |
| 1     | `or`                                        | left                              |
| 2     | `and`                                       | left                              |
| 3     | `not`                                       | prefix                            |
| 4     | `<` `>` `<=` `>=` `==` `!=`                 | none (no chaining)                |
| 5     | `+` `-` (binary)                            | left                              |
| 6     | `*` `/` `%`                                 | left                              |
| 7     | `-` (unary negation)                        | prefix                            |
| 8     | `^`                                         | left                              |
| 9     | `a[i]` `a.b` `f(x)` `new C(x)` `(...)`      | left                              |

A few consequences are easy to trip over:

- **`^` binds tighter than unary minus**, so `-2 ^ 2` is `-(2 ^ 2)`, which is `-4`. Write `(-2) ^ 2` for `4`.
- **The right-hand side of `^` cannot start with `-`**: `2 ^ -1` is a syntax error. Write `2 ^ (-1)`.
- **`^` is left-associative**: `2 ^ 3 ^ 2` is `(2 ^ 3) ^ 2`, which is `64`, not `512`.
- **`and` binds tighter than `or`**: `1 or 0 and 0` is `1 or (0 and 0)`, which is `1`.
- **`not` is looser than comparison**, so it covers a whole comparison: `not a < b` is `not (a < b)`. It is tighter than `and` and `or`: `not a and b` is `(not a) and b`.
- **`not` cannot be the operand of arithmetic, a comparison, unary `-` or `^`.** `2 == not 0`, `2 + not 1` and `-not 1` are syntax errors so add brackets: `2 == (not 0)`.
 
Comparisons allow only one operator per level (`a < b < c` is a syntax error so write `a < b and b < c`). `and` and `or` chain freely (see [section 6](#logic)).

### Notes on the grammar

**Where things may appear.**

| Construct                           | Allowed                                   | Otherwise                                                                      |
| ----------------------------------- | ----------------------------------------- | ------------------------------------------------------------------------------ |
| `function`, `class`                 | top level only                            | `Functions can't be defined inside other blocks...` / `Classes can only be defined at the top level.` |
| `return`                            | inside functions and methods              | `"return" can only be used inside a function` (also `A constructor can't return`) |
| `this`                              | inside methods and the constructor        | `"this" can only be used inside a class`                                       |
| `new C(...)`, array literals, calls | wherever an expression is allowed         |                                                                                |

**Statements.** The only statements are assignment, a call, `if`, `while`, `for` and `return`. An expression on its own is not a statement: `x + 1` and a bare `x` are syntax errors. (The REPL is the exception: it evaluates a lone expression and prints it, see [section 16](#16-using-psdo-from-code-and-the-repl).)

**Targets.** A `target` is a place you can assign to or read from: a name, optionally followed by any mix of `.field` and `[index]`: `x`, `a[i]`, `m[i][j]`, `this.items[k]`, `s.top.value`.

**What cannot be followed by `.` or `[`.** A call, a `new` expression, an array literal and a parenthesised expression are complete as written. These are all syntax errors:

```
[10, 20, 30][1]           // index into a literal
f(x)[0]                   // index the result of a call
new Counter(0, 1).count   // field of a new object
obj.make().value          // field of a method's result
(a)[0]                    // index a parenthesised expression
```

Put the value in a variable first (`t = f(x)` then `t[0]`).

**There is no `else if`.** `else` is followed by statements, so a second condition is a nested `if`, and it needs its own `endif`:

```psdo
x = 2
if x == 1 then
  label = 10
else
  if x == 2 then
    label = 20
  else
    label = 30
  endif
endif
// label => 20
```

#### Newlines

Newlines are tokens, and the parser skips them between statements and between a block's keywords and its statements. Inside a single construct they are **not** skipped. These must each be written on one line:

- an expression (`x = 1 +` followed by a newline is an error: you cannot continue an expression on the next line),
- an argument list or array literal (`[1,` newline `2]` is an error),
- a block header (`if cond then`, `while cond do`, `for i = a to b do`, `function f(a, b)`).

By convention each statement is on its own line. The parser does not actually require it, so `if 1 then x = 1 endif` happens to parse, but code written that way is unusual and not guaranteed to stay valid.

#### Why `postfix` and `primary` are separate rules

Indexing (`A[i]`) was pulled out of `factor` into the `target`/`postfix` rules. Writing it as `factor := factor "[" expression "]"` is left-recursive, which sends a recursive-descent parser into an infinite loop before it consumes a token.

#### Error recovery

The parser does not stop at the first problem. After a bad statement it skips to the end of the line (or the next block closer) and carries on, so one run reports several syntax errors at once. Messages name tokens by type (`Expected THEN but found end of line.`, `Expected RPAREN but found ...`). Syntax errors are reported without running the checker -- checker errors ([section 13](#13-compile-time-errors)) only appear once the file actually parses.

---

## 5. Values and types

A psdo value is one of three things:

| Type   | Written as                          | Notes                                                         |
| ------ | ----------------------------------- | ------------------------------------------------------------- |
| number | `42`, `3.14`, `-7`, `true`, `false` | one numeric type for whole numbers and decimals (64-bit float). `true` is `1` and `false` is `0` |
| array  | `[1, 2, 3]`, `[]`, `[[1, 2], [3]]`  | ordered, 0-indexed, can nest and can mix element types        |
| object | `new Counter(0, 1)`                 | an instance of a class ([section 11](#11-classes-and-objects)) |

There are **no strings, no boolean type and no null/nothing value**. Truth is a number: `0` is false and anything else is true, and `true` and `false` are just ways to write `1` and `0` (see [section 6](#logic)). Variables are not typed: the same variable can hold a number now and an array later.

Division by zero and similar operations do not raise errors, they produce the floating-point special values `Infinity`, `-Infinity` and `NaN` (there is no literal for them).

---

## 6. Expressions and operators

An expression computes a value. Operands of every arithmetic, comparison and logic operator must be numbers -- using an array or object there is the runtime error `Expected a number but got an array`.

### Arithmetic

| Operator | Meaning                  | Example         | Result |
| -------- | ------------------------ | --------------- | ------ |
| `+`      | add                      | `2 + 3`         | `5`    |
| `-`      | subtract / negate        | `2 - 3`, `-x`   | `-1`   |
| `*`      | multiply                 | `4 * 2.5`       | `10`   |
| `/`      | **real** (float) divide  | `7 / 2`         | `3.5`  |
| `%`      | remainder                | `7 % 3`         | `1`    |
| `^`      | power                    | `2 ^ 10`        | `1024` |

```psdo
a = 7 / 2          // => 3.5
b = 7 % 3          // => 1
c = -7 % 3         // => -1      (the remainder takes the sign of the left operand)
d = 5.5 % 2        // => 1.5     (% works on decimals too)
e = 2 ^ 10         // => 1024
f = 2 ^ 0.5        // => 1.41421356237   (a fractional power is a root)
g = 2 + 3 * 4      // => 14      (* binds tighter than +)
h = 10 - 4 - 3     // => 3       (left to right)
i = (2 + 3) * 4    // => 20
```

**There is no integer division operator.** `/` always divides as decimals. Use the built-in `floor` ([section 12](#12-built-in-functions-the-prelude)):

```psdo
q = floor(7 / 2)           // => 3        integer quotient
r = 7 - 2 * floor(7 / 2)   // => 1        remainder, same as 7 % 2
mid = floor((0 + 7) / 2)   // => 3        the usual binary-search midpoint
```

**Decimals are binary floating point**, so `0.1 + 0.2` is `0.30000000000000004` and `0.1 + 0.2 == 0.3` is `0` (false). Compare decimals with a tolerance when it matters:

```psdo
x = 0.1 + 0.2
same = abs(x - 0.3) < 0.000001      // => 1
exact = x == 0.3                    // => 0
```

(The REPL and `formatValue` show numbers rounded to 12 significant digits, so `0.1 + 0.2` is displayed as `0.3` even though the stored value is not exactly `0.3`.)

**Division and remainder by zero are not errors.**
*(i might change this)*

```psdo
a = 1 / 0          // => Infinity
b = -1 / 0         // => -Infinity
c = 0 / 0          // => NaN
d = 5 % 0          // => NaN
```

`NaN` is not equal to anything, itself included (`c == c` is `0`), but it **counts as true** in a condition because it is not `0`. If a loop or branch behaves strangely, check for a stray `NaN`.

### Unary minus

`-x` negates a number and can be repeated (`--3` is `3`). It binds looser than `^` and tighter than `*`:

```psdo
a = -2 ^ 2         // => -4      (that is -(2 ^ 2))
b = (-2) ^ 2       // => 4
c = 2 * -3         // => -6
d = 3 - -3         // => 6
e = 2 ^ (-1)       // => 0.5     (parentheses are required after ^)
```

### Comparison

`<` `>` `<=` `>=` `==` `!=` compare two numbers and give `1` (true) or `0` (false). Equality is `==` (single `=` is assignment and is a syntax error in a condition).

```psdo
a = 3 < 4          // => 1
b = 3 == 4         // => 0
c = 3 != 4         // => 1
d = 2 + 3 < 4 * 2  // => 1      (arithmetic is done first)
e = (3 > 2) + (1 == 1) + (2 > 3)   // => 2   (comparisons are plain numbers)
```

Comparisons **do not chain**: `a < b < c` is a syntax error. Use `a < b and b < c`.

Arrays and objects cannot be compared, `[1] == [1]` is a runtime error. Compare elements instead.

### Logic
 
`and`, `or` and `not` work on truth values. A truth value is a number where `0` is false and anything else is true.
 
```psdo
x = 5
a = x > 1 and x < 10      // => 1
b = x < 1 or x > 3        // => 1
c = 5 and 7               // => 1   the result is always 1 or 0, never an operand
d = 0 or 7                // => 1
e = not 0                 // => 1
f = not 5                 // => 0
g = true and not false    // => 1
```
 
- Anything other than `0` is true, `0` (and `-0`) is false. `and`, `or` and `not` always give `1` or `0`.
- **`true` and `false`** are keywords for the numbers `1` and `0`. There is no separate boolean type, so `done = false` stores `0`, and the REPL and the trace show `0`, not `false`. They are reserved (they cannot be variable, function or parameter names) and lower case only: `True` is an ordinary name.
- **Short-circuit:** in `p and q`, `q` is not evaluated when `p` is false, in `p or q`, `q` is not evaluated when `p` is true. The same holds all the way down a chain, and it makes guards safe:
 
```psdo
A = [4, 7]
i = 5
ok = i < 2 and A[i] > 0     // => 0    A[5] is never evaluated, so there is no error
okToo = i >= 2 or A[i] > 0 or A[0] > 0   // => 1   stops at the first true operand
```
 
- **`and` and `or` chain** like `+` and `*`: `a and b and c` and `a or b or c` need no brackets. A chain of `and`s is true only if every operand is and a chain of `or`s is true if any operand is.
 
```psdo
x = 5
inRange = x > 0 and x < 10 and x != 7     // => 1
anyHit = x == 1 or x == 5 or x == 9       // => 1
```
 
- **`and` binds tighter than `or`**, and **`not` binds tighter than `and`**. Brackets override both:
 
```psdo
a = 1 or 0 and 0          // => 1    1 or (0 and 0)
b = (1 or 0) and 0        // => 0    brackets win
c = not 0 and 0           // => 0    (not 0) and 0
d = not (0 and 0)         // => 1
```
 
- **`not` covers a whole comparison**, so it needs no brackets. `not x == 1` means `not (x == 1)`. (This is how `not` works in Python and in most textbook pseudocode -- it is *not* how `!` works in C.) Comparisons themselves still do not chain.
 
```psdo
x = 3
a = not x < 2             // => 1    not (x < 2)
b = not x == 3            // => 0    not (x == 3)
c = not not x             // => 1    not can be repeated
```
 
- **`not` is only allowed where a whole logical operand is allowed.** It cannot appear directly after an arithmetic or comparison operator, `-` or `^`. These are syntax errors, so put the `not` in brackets:
 
```psdo
// ERROR: Unexpected not.
x = 2 == not 0
```
 
```psdo
x = 2 == (not 0)          // => 0    2 == 1
```
 
- A condition such as `if not done then` or `while not found do` reads naturally:
 
```psdo
done = false
n = 0
while not done do
  n = n + 1
  done = n >= 3
endwhile
// n => 3
```

### Calls and `new` in expressions

A function or method call that returns a value can be used anywhere an expression can (`x = f(1) + 2`), and `new ClassName(args)` creates an object. See [section 10](#10-functions) and [section 11](#11-classes-and-objects).

---

## 7. Variables, assignment and scope

**Creating variables.** A variable comes into existence the first time it is assigned. There are no declarations and no types.

```psdo
count = 0
count = count + 1        // => 1
items = [count, 2]       // a variable may hold a different kind of value later
```

**Assignment** is `place = expression`. The place can be a name or any `target`:

```psdo
x = 5
A = [[1, 2], [3, 4]]
A[1][0] = 30              // an element
A[0] = [9, 9]             // a whole row
```

(Fields of objects are assigned the same way, `obj.field = value` and `this.field = value`, see [section 11](#11-classes-and-objects).) Assignment is a statement, not an expression, so `a = b = 1` and `x += 1` are not valid. The right-hand side is evaluated first.

**A variable must be assigned before it is read, on every path that reaches the read.** The compiler checks this before running anything:

```psdo
// ERROR: Variable "y" is not assigned before this point
x = 1
if x > 0 then
  y = 1
endif
z = y                    // y is only set when the condition holds
```

The rules for what counts as "assigned":

| Situation                                              | Is the variable assigned afterwards? |
| ------------------------------------------------------ | ------------------------------------ |
| assigned in both the `then` and the `else` branch      | yes                                  |
| assigned in only one branch (or `if` with no `else`)   | no                                   |
| assigned inside a `while` or `for` body                | no (the body might run zero times)   |
| a function parameter                                   | yes, inside that function            |
| a `for` loop variable                                  | only inside the loop body            |

To fix the error above, give `y` a value before the `if` (`y = 0`), or assign it in an `else`.

### Scope

There is no block scope and there are no closures. Only these scopes exist:

- **The global scope** holds every variable assigned at the top level of the program.
- **Each call of a function, method or constructor** gets a fresh scope containing only its parameters and the variables it assigns itself. It is discarded when the call returns.
- **A `for` loop variable** exists only for the duration of the loop and is removed when the loop ends.

A function **cannot see the caller's variables or the globals**, pass what it needs as arguments. Reading a global from inside a function is a compile error:

```psdo
// ERROR: Variable "limit" is not assigned before this point
limit = 10
function tooBig(n)
  return n > limit
endfunction
x = tooBig(3)
```

Because scopes are separate, a function's local `i` and the caller's `i` never interfere, and a parameter may reuse the name of a global.

**Namespaces.** Variables live in their own namespace, so a variable may share a name with a function (`abs = 3` is allowed and `abs(-1)` still calls the function). Functions and classes share one namespace and every name in it must be unique, prelude names included. Writing a function or class name where a variable is expected is an error with a hint (`"f" is a function, call it with "f()"`).

---

## 8. Arrays

An array literal is a comma-separated list in square brackets. Elements can be any value and can be expressions.

```psdo
empty = []
nums = [3, 1 + 1, 2 * 2]       // => [3, 2, 4]
grid = [[1, 2, 3], [4, 5, 6]]
x = nums[0]                    // => 3
y = grid[1][2]                 // => 6
i = 1
z = nums[i + 1]                // => 4     any expression can be an index
grid[0][1] = 20                // grid is now [[1, 20, 3], [4, 5, 6]]
```

**Indexing** is zero-based. Reading an index that is negative, past the end, or not a whole number (`nums[0.5]`) is the runtime error `Index N out of bounds`. The index must be a number. When indexing a number, or indexing with an array, it results in `Expected an array but got a number` / `Expected a number but got an array` errors.

**There is no length operator or function.** Pass the size alongside the array (`bubbleSort(A, n)`), as the examples in this document do. *(i might add this though, because of whats said below..)*

**Growing an array.** Assigning to the index just past the end appends:

```psdo
list = []
list[0] = 5
list[1] = 6
list[2] = 7                    // => list is [5, 6, 7]
```

Assigning further past the end than that does not raise an error but leaves unreadable gaps (reading a gap is an out-of-bounds error). Only append at index equal to the current size. A negative or fractional index is an error on assignment too. *(these gaps will cause massive issues without a length operator or null value)*

### Arrays are shared, not copied

Arrays (and objects) are **references**. Assigning one to another name, or passing it to a function, does not copy it and both names refer to the same array.

```psdo
a = [1, 2, 3]
b = a                          // b and a are the same array
b[0] = 99
first = a[0]                   // => 99
```

The same applies to function arguments, which is why `bubbleSort(A, n)` can sort the caller's array without `ref`. To get an independent copy, build a new array element by element *(might make this a prelude)*:

```psdo
function copyArray(A, n)
  B = []
  for i = 0 to n - 1 do
    B[i] = A[i]
  endfor
  return B
endfunction

a = [1, 2, 3]
b = copyArray(a, 3)
b[0] = 99
first = a[0]                   // => 1
```

A nested array is shared too, after `m = [r, r]` both rows are the same array. Numbers, by contrast, are copied on assignment and on being passed.

---

## 9. Control flow

### `if` / `else`

```psdo
x = 12
if x > 10 then
  size = 3
else
  size = 1
endif
// size => 3
```

The `else` part is optional. The condition must be a number, `0` is false and everything else is true. A condition that is an array or an object is a runtime error. There is no `else if`, nest another `if` inside the `else` (see [section 4](#notes-on-the-grammar)).

### `while`

```psdo
n = 27
steps = 0
while n != 1 do
  if n % 2 == 0 then
    n = n / 2
  else
    n = 3 * n + 1
  endif
  steps = steps + 1
endwhile
// steps => 111
```

The condition is checked before every pass, so the body may run zero times.

### `for`

```psdo
total = 0
for i = 1 to 5 do
  total = total + i
endfor
// total => 15

digits = 0
for i = 3 downto 1 do
  digits = digits * 10 + i
endfor
// digits => 321
```

- `for v = a to b` counts **up** by 1 and `for v = a downto b` counts **down** by 1. Both ends are **inclusive**.
- The loop runs **zero times** if the range is empty (`for i = 5 to 2`, or `for i = 1 downto 3`).
- `a` and `b` are evaluated **once**, before the first pass. Changing the variable `b` came from inside the body does not change how many passes happen.
- The step is always 1. For another step, use a `while` loop, or compute the value from the counter (`2 * i`). The bounds may be decimals (`for x = 0.5 to 3` visits `0.5`, `1.5`, `2.5`).
- The loop variable is **created by the loop** and **removed when it ends**. It cannot be read after the loop, and it cannot reuse the name of a variable that already exists, including an enclosing loop's variable (`Loop variable "i" is already in use`).
- You can assign to the loop variable inside the body, but the next pass overwrites it, so the assignment has no effect on the iteration.

Use two different names for nested loops:

```psdo
count = 0
for row = 1 to 3 do
  for col = 1 to row do
    count = count + 1
  endfor
endfor
// count => 6
```

### `return`

`return` leaves the current function immediately, optionally with a value (see [section 10](#10-functions)). It can sit inside loops and branches. There is no `break` or `continue` *(which i may also add)*.

### Loop limits

A program may execute at most 165,535 statements in one run (one input in the REPL). A runaway loop stops with `Execution limit of 165535 reached, ensure there are no infinite loops` instead of freezing the page.

---

## 10. Functions

### Defining and calling

```psdo
function double(n)
  return n * 2
endfunction

function sumTo(n)
  total = 0
  for i = 1 to n do
    total = total + i
  endfor
  return total
endfunction

a = double(4)              // => 8
b = sumTo(4) + double(1)   // => 12
```

A function is defined at the **top level** only (not inside another function, an `if` or a loop -- inside a class it is a method, see [section 11](#11-classes-and-objects)). It may be called **before** its definition in the file, and functions may call each other and themselves:

```psdo
isEven = even(10)          // even() is defined below

function even(n)
  if n == 0 then
    return 1
  endif
  return odd(n - 1)
endfunction

function odd(n)
  if n == 0 then
    return 0
  endif
  return even(n - 1)
endfunction
```

The compiler checks every call: the function must exist and the number of arguments must match (`Function "f" takes 2 arguments but got 1`). Arguments are evaluated left to right in the caller's scope.

A call is a statement when its result is not needed (`bubbleSort(data, n)`), and an expression when it is (`x = f(1)`).

### `return`

- `return expression` ends the call and gives that value back. Any value can be returned such as a number, an array or an object.
- A bare `return` ends the call with **no value**. Such a function can only be called as a statement. Using its result (`x = f() + 1`) is the runtime error `Function "f" does not have a return value`.
- **Every path through a function must end in a `return`** (a compile error otherwise: `Function "f" must return on every path`). An `if` counts only if both branches return. A `return` inside a `while` or `for` body does not count, because the loop might not run, so put one after the loop:

```psdo
function firstOver(A, n, limit)
  for i = 0 to n - 1 do
    if A[i] > limit then
      return i
    endif
  endfor
  return -1                    // required: the loop may finish without returning
endfunction

pos = firstOver([3, 8, 20, 5], 4, 10)   // => 2
```

A function that only has side effects still needs a final bare `return`:

```psdo
function clear(A, n)
  for i = 0 to n - 1 do
    A[i] = 0
  endfor
  return
endfunction

data = [4, 5, 6]
clear(data, 3)                 // data => [0, 0, 0]
```

### Parameters: by value, and `ref`

A normal parameter receives a **copy of a number**, or a **reference to an array or object** (see [section 8](#arrays-are-shared-not-copied)). So assigning to a number parameter never affects the caller, but changing an array's elements does:

```psdo
function bump(n, A)
  n = n + 1                    // changes only the local copy
  A[0] = A[0] + 1              // changes the caller's array
  return
endfunction

x = 1
list = [10, 20]
bump(x, list)
// x => 1,  list => [11, 20]
```

A parameter marked `ref` is bound to the caller's **variable or element** itself. Anything assigned to it inside the function is visible to the caller, including replacing a whole array:

```psdo
function increment(ref n)
  n = n + 1
  return
endfunction

function reset(ref A)
  A = [0, 0]                   // replaces the caller's variable
  return
endfunction

count = 5
increment(count)               // count => 6
values = [1, 2, 3]
increment(values[2])           // values => [1, 2, 4]
reset(values)                  // values => [0, 0]
```

The argument for a `ref` parameter must be a **variable, an array element or an object field**, since it has to be a place that can be written to. A literal or a calculation is a compile error:

```psdo
// ERROR: Argument 1 of Function "increment" is passed by ref, so it must be a variable
function increment(ref n)
  n = n + 1
  return
endfunction
increment(3)
```

### Scope inside a function

A call starts with only its parameters. Locals live until the call returns. See [section 7](#scope).

### Recursion and limits

Recursion is fully supported:

```psdo
function fact(n)
  if n <= 1 then
    return 1
  endif
  return n * fact(n - 1)
endfunction
x = fact(10)                   // => 3628800
```

At most **128 calls may be active at once** (function, method and constructor calls all count). Going deeper is the runtime error `Stack depth limit of 128 reached, ensure there are no infinite loops`.

### What functions are not

Functions are not values: you cannot store one in a variable or pass one as an argument. There are no default or optional arguments, no overloading (one function per name) and no nested or anonymous functions.

---

## 11. Classes and objects

A class bundles data (**fields**) with the code that works on it (**methods**). Objects are created with `new`.

### A complete example

```psdo
class Stack
  public size            // a field: just its name
  items                  // fields are private unless marked public
  capacity

  constructor(capacity)  // runs on `new`
    this.items = [0, 0, 0, 0]
    this.size = 0
    this.capacity = capacity
  endconstructor

  function push(value)   // methods are public unless marked private
    if this.isFull() then
      return -1
    endif
    this.items[this.size] = value
    this.size = this.size + 1
    return this.size
  endfunction

  function pop()
    this.size = this.size - 1
    return this.items[this.size]
  endfunction

  private function isFull()
    return this.size >= this.capacity
  endfunction
endclass

s = new Stack(4)
s.push(10)
s.push(20)
top = s.pop()            // => 20
count = s.size           // => 1   (size is public)
```

### Shape of a class

```
class Name
  field declarations          (zero or more, FIRST)
  constructor(...) ... endconstructor     (zero or one, next)
  method definitions          (zero or more, LAST)
endclass
```

- **Fields** are declared by name only (no value, no type): `count`, `public count`, `private count`. The default is **private**. A field cannot be given a value where it is declared (`count = 0` in the body is an error), assign it in the constructor.
- **The constructor** is optional, takes parameters like a function, and cannot be marked `public` or `private`. A class has at most one. **A class that declares fields must have a constructor**, and the constructor must assign **every** field.
- **Methods** are written like functions inside the class. The default is **public** -- `private function` makes one usable only from inside the class.
- Declaring fields after the constructor or a method, a second constructor, or a constructor after a method is a compile error.
- A class can only be defined at the top level. A class and a function cannot share a name.

### `this`

Inside the constructor and methods, `this` is the object being worked on. Fields and other methods are reached through it:

```
this.count = 0               // assign a field
x = this.count               // read a field
this.items[i] = v            // index into an array field
y = this.helper(3)           // call another method of the same object
```

You **must** write `this.`: a bare `count` inside a method is a compile error with a hint (`"count" is a field, use "this.count"`). `this` itself cannot be assigned or indexed, but it can be returned or passed to a function.

Inside the constructor, the compiler tracks which fields are set so far and a field cannot be read before it is assigned, no method may be called until every field is assigned, and `return` is not allowed in a constructor.

### Creating and using objects

`new Name(arguments)` is an expression. The number of arguments is checked against the constructor when the program is compiled (a class without a constructor takes none).

```psdo
class Point
  public x
  public y
  constructor(x, y)
    this.x = x
    this.y = y
  endconstructor

  function distanceSquared()
    return this.x ^ 2 + this.y ^ 2
  endfunction

  function moveBy(dx, dy)
    this.x = this.x + dx
    this.y = this.y + dy
    return
  endfunction
endclass

p = new Point(3, 4)
d = p.distanceSquared()        // => 25
p.moveBy(1, 1)                 // a method used as a statement
px = p.x                       // => 4
p.y = 10                       // a public field can be assigned from outside
```

(In the constructor above the parameters `x` and `y` and the fields `this.x` and `this.y` have the same names, that is fine because the fields always need `this.`.)

Objects can be stored in variables, in arrays (`list = [new Point(0, 0), new Point(1, 1)]`, then `list[1].x`), and in other objects fields, and they can be passed to and returned from functions.

### Objects are references

Like arrays, objects are shared and not copied:

```psdo
class Box
  public value
  constructor(v)
    this.value = v
  endconstructor
endclass

a = new Box(1)
b = a                          // the same object
b.value = 50
v = a.value                    // => 50
```

### Public and private

Access is checked **per class**, when the program runs:

- A **private** field or method may only be used by code inside the same class. That includes methods called on a *different* object of that class (`other.v` inside a method of the same class is allowed).
- Code outside the class (top-level code, plain functions, other classes) can use only `public` members.
- Breaking the rule is a runtime error, not a compile error, because the compiler does not know which class a variable holds:
  `Field "step" of Counter is private, declare it as "public step" to use it outside the class`.

A common pattern is private fields with public getter methods:

```psdo
class Counter
  count

  constructor()
    this.count = 0
  endconstructor

  function increment()
    this.count = this.count + 1
    return this.count
  endfunction

  function get()
    return this.count
  endfunction
endclass

c = new Counter()
c.increment()
c.increment()
n = c.get()                    // => 2
```

### Methods

Methods follow every rule of functions ([section 10](#10-functions)). They must return on every path, a bare `return` makes them void, parameters can be `ref`, and the same call depth limit applies. Methods are called as `object.method(args)`, either as a statement or inside an expression. The object can be any target: `list[2].move(1, 1)`, `this.child.update()`.

### What classes do not have

There is no inheritance, no interfaces, no static members and no way to compare objects with `==` (it is a runtime error, compare fields instead). Objects print in the REPL as `Counter { count: 2 }`.

*(i wanted to make overrides like defining `eq()` for classes but i ran out of time)*

---

## 12. Built-in functions (the prelude)

The built-in functions are ordinary psdo functions written in `prelude.psdo` (compiled into `prelude.ts`) and loaded into every program. You call them like your own functions, from top-level code or from inside functions and methods. Because they are defined in psdo itself, their names are **reserved**: defining a function or class with one of these names is the compile error `"abs" is already defined`.

| Function          | Returns                                              | Example (result)                      |
| ----------------- | ---------------------------------------------------- | ------------------------------------- |
| `swap(ref a, ref b)` | nothing -- exchanges two places                   | `swap(A[i], A[j])`                    |
| `len(A)`          | the number of elements in array `A`                  | `len([4, 7, 1])` -> `3`                |
| `abs(x)`          | the absolute value                                   | `abs(-2.5)` -> `2.5`                   |
| `floor(x)`        | the largest whole number not above `x`               | `floor(2.7)` -> `2`, `floor(-2.5)` -> `-3` |
| `ceil(x)`         | the smallest whole number not below `x`              | `ceil(2.1)` -> `3`, `ceil(-2.1)` -> `-2` |
| `gcd(a, b)`       | the greatest common divisor (Euclid's algorithm)     | `gcd(12, 18)` -> `6`                   |
| `ln(x)`           | the natural logarithm of `x`                         | `ln(1)` -> `0`                         |
| `log(x, n)`       | the logarithm of `x` in base `n`                     | `log(8, 2)` -> `3`                     |
| `sin(x)`          | sine, `x` in radians                                 | `sin(0)` -> `0`                        |
| `cos(x)`          | cosine, `x` in radians                               | `cos(0)` -> `1`                        |
| `tan(x)`          | tangent, `x` in radians                              | `tan(0)` -> `0`                        |

All arguments must be numbers, except `len`, which needs an array. Giving an array where a number is expected is `Expected a number but got an array`, giving `len` a number is `Expected an array but got a number`, and the wrong number of arguments is a compile error.

### `swap`

`swap(a, b)` exchanges the values of two places. Both arguments must be **variables, array elements or object fields** (anything you could assign to), because `swap` writes back to both. Literals and calculations are compile errors (`Argument 1 of Function "swap" is passed by ref, so it must be a variable`).

```psdo
A = [3, 1, 2]
swap(A[0], A[2])               // A => [2, 1, 3]
x = 10
y = 20
swap(x, y)                     // x => 20, y => 10
```

`swap` is also **instrumented**, after it runs, the trace gets a `swap` event and the `swaps` counter goes up by one (see [section 15](#15-the-execution-trace-frames)). A hand-written swap function does not get that. `swap` is currently the only instrumented function and the table that does this is in `instrumentation.ts`.

### `len`

`len(A)` is the number of elements in `A`, so loops no longer need the size passed in:

```psdo
A = [5, 3, 8]
n = len(A)                     // => 3
len([])                        // => 0
len([[1, 2], [3]])             // => 2    only the outer array is counted
A[len(A)] = 9                  // appends: A => [5, 3, 8, 9]
```

`len` is built into the interpreter rather than written in psdo, so it adds **no frames** to the trace and changes no counters.

### Maths functions

```psdo
a = floor(7 / 2)               // => 3
b = ceil(7 / 2)                // => 4
c = abs(3 - 10)                // => 7
d = gcd(84, 36)                // => 12
e = gcd(-12, 18)               // => 6    signs are ignored
f = floor(-0.5)                // => -1
g = ln(1)                      // => 0
h = sin(0)                     // => 0
i = log(8, 2)                  // => 3
```

Things to know:

- **They are approximations.** `ln`, `sin`, `cos` and `tan` are computed with series expansions written in psdo, so results agree with a maths library to roughly 15 digits but are not bit-for-bit identical. `cos(0)` is `1.0000000000000002` and `sin(3.141592653589793)` is about `2.5e-16`, not `0`. Never compare their results with `==` and use a tolerance instead: `abs(sin(x)) < 0.000001`.
- **`ln(x)` needs `x > 0`.** For `0` or a negative number it never finishes and stops at the execution limit.
- **`tan` does not raise an error** near π/2 and just returns a very large number.
- `floor` and `ceil` use `%`, so they work for any finite number. `gcd` is meant for whole numbers.
- **Every prelude call appears in the trace**, because the functions are real psdo code, a call adds the frames of every statement the function runs. So `swap` is a handful, `gcd` adds a few per loop pass, and `sin`, `cos`, `tan` and `ln` (which loop to build up a series) add dozens to hundreds. Frames produced inside a prelude function carry the prelude's own line numbers, not your program's. Tools that draw the trace usually ignore them.
- **`log(x, n)` is `ln(x) / ln(n)`**, so it is an approximation, and it has the same rule as `ln`: `x` and `n` must be above `0`. A base of `1` gives `Infinity`.

### What is not built in, and how to get it

There are no built-in constants and no `sqrt`, `exp`, `min`, `max` or `round`. The operators cover most of them:

```psdo
PI = 3.141592653589793
E = 2.718281828459045

root = 16 ^ 0.5                 // => 4         square root
cube = 27 ^ (1 / 3)             // => 3         any root
growth = E ^ 0                  // => 1         exp(x) is E ^ x
log2 = log(8, 2)                // => 3         log of any base
rounded = floor(2.5 + 0.5)      // => 3         round half up
```

`min` and `max` are a few lines each:

```psdo
function max(a, b)
  if a > b then
    return a
  endif
  return b
endfunction
big = max(3, 9)                 // => 9
```

(`min` and `max` are not reserved, so defining them is allowed.)

---

## 13. Compile-time errors

`compile()` runs the lexer, the parser and then the checker. If any of them finds a problem it throws one `CompileError` that carries **every** problem found, sorted by line, each as `{ message, line }`. Nothing runs until the program is clean. Lexer errors stop the process before parsing, parser errors stop it before checking.

The messages below show the wording, `<...>` is filled in.

### Lexer and parser

| Message                                                                  | When                                                                            |
| ------------------------------------------------------------------------ | ------------------------------------------------------------------------------- |
| `Unexpected character "<c>"`                                             | a character that is not part of the language (`_`, `@`, `;`, `"`, `&`, ...)     |
| `Unexpected char "!" - did you mean "!="?`                               | a lone `!`                                                                      |
| `Unexpected <token>.`                                                    | a token that cannot start or continue what is being parsed                      |
| `Expected <TYPE> but found <token>.`                                     | a required token is missing (`THEN`, `DO`, `ENDIF`, `ENDFOR`, `RPAREN`, `RBRACK`, `IDENTIFIER`, `LPAREN`, `EQ`, ...) |
| `Expected "to" or "downto" but found <token>.`                           | a `for` header without a direction                                              |
| `Expected "=" or "(" after variable but found <token>`                   | a statement that starts with a name but is neither an assignment nor a call (`x`, `x + 1`, `x += 1`, `x++`) |
| `Unexpected <token>, there is nothing for it to close.`                  | a stray `endif`, `endwhile`, `else`, ... with no open block                     |
| `Functions can't be defined inside other blocks. If that's not what you meant, an "end..." keyword may be missing above this.` | `function` inside a block (often a forgotten closer) |
| `Classes can only be defined at the top level.`                          | `class` inside a block                                                          |

`<token>` is the source text of the token, or `end of line` / `end of input`.

Class bodies have their own messages:

| Message                                                                                     |
| ------------------------------------------------------------------------------------------- |
| `Fields must be declared before the constructor and methods.`                               |
| `A class can only have one constructor.`                                                    |
| `The constructor must come before the methods.`                                             |
| `A constructor can't be public or private.`                                                 |
| `Fields can't have a value where they're declared, assign them in the constructor with this.<name> = ...` |
| `Unexpected <token> in a class body.`                                                       |
| `Expected a field name or "function" after "public" but found <token>.` (also for `"private"`) |

### Checker

The checker validates names, calls and class usage without running the program.

**Variables and names**

| Message                                                         | Cause                                                              |
| --------------------------------------------------------------- | ------------------------------------------------------------------ |
| `Variable "<x>" is not assigned before this point`              | read of a variable not set on every path (also a global read inside a function or a loop variable read after the loop) |
| `Loop variable "<i>" is already in use`                         | a `for` variable with the name of an existing variable or outer loop variable |
| `"<f>" is a function, call it with "<f>()"`                     | a function name used as a value                                    |
| `"<C>" is a class, create one with "new <C>()"`                 | a class name used as a value or called like a function             |
| `"<m>" is a method, call it with "this.<m>()"`                  | a bare method name called inside a class                           |
| `"<x>" is already defined`                                      | two functions/classes with one name, or a name from the prelude    |
| `Parameter "<a>" is declared twice`                             | duplicate parameter names                                          |

**Functions and calls**

| Message                                                                      | Cause                                              |
| ---------------------------------------------------------------------------- | -------------------------------------------------- |
| `Function "<f>" is not defined`                                              | call of an unknown function                        |
| `Function "<f>" takes <n> argument(s) but got <m>`                           | wrong number of arguments                          |
| `Argument <i> of Function "<f>" is passed by ref, so it must be a variable`  | a literal or calculation given to a `ref` parameter |
| `Function "<f>" must return on every path`                                   | a path that ends without `return` (also for methods) |
| `"return" can only be used inside a function`                                | `return` at the top level                          |
| `Only functions and methods can be called, not array elements`               | `A[0](x)`                                          |

**Classes**

| Message                                                                  | Cause                                                              |
| ------------------------------------------------------------------------ | ------------------------------------------------------------------ |
| `Class "<C>" is not defined`                                             | `new` of an unknown class                                          |
| `Constructor of <C> takes <n> argument(s) but got <m>`                   | wrong arguments to `new` (a class with no constructor takes none)  |
| `Class <C> has fields but no constructor to assign them`                 | fields declared, no constructor                                    |
| `Field "<x>" is never assigned in the constructor of <C>`                | the constructor leaves a field unset                               |
| `Field "<x>" is used in the constructor before it is assigned`           | `this.x` read too early                                            |
| `Method "<m>" can't be used in the constructor until every field is assigned (missing: <list>)` | `this.m()` or bare `this` too early       |
| `A constructor can't return`                                             | `return` in a constructor                                          |
| `Field "<x>" is declared twice in class <C>`                             |                                                                    |
| `Method "<m>" is defined twice in class <C>`                             |                                                                    |
| `"<m>" is both a field and a method in class <C>`                        |                                                                    |
| `Class <C> has no field "<x>"` / `Class <C> has no method "<m>"`        | `this.x` or `this.m()` that does not exist                         |
| `"this.<x>" is a method, not a field` / `"this.<x>" is a field, not a method` | field/method mix-up                                           |
| `"<x>" is a field, use "this.<x>"`                                       | a bare field name inside a method                                  |
| `"this" can only be used inside a class`                                 | `this` in a plain function or at top level                         |
| `Can't assign to "this" itself` / `"this" can't be indexed` / `"this" can't be called` | misuse of `this`                                     |

The checker knows the classes by name only. It cannot tell what class a variable holds, so it does **not** check `obj.field`, `obj.method(...)`, access control or the arguments of a method call. Those are runtime errors.

---

## 14. Runtime errors and limits

A runtime error stops the program at once. It carries a stable `code`, a message (`detail`) and the source `line` of the statement that failed. In code, `RuntimeError.message` is the detail with ` (line N)` appended, `RuntimeError.detail` is the message alone. Frames collected before the error are discarded, because the run throws.

**Errors a correct-looking program can hit**

| `code`              | Message                                                                  | Cause                                                           |
| ------------------- | ------------------------------------------------------------------------ | --------------------------------------------------------------- |
| `expectedNumber`    | `Expected a number but got an array` / `an object (Cls)`                 | an operator, condition, index or loop bound that is not a number |
| `expectedArray`     | `Expected an array but got a number`                                     | indexing something that is not an array                         |
| `indexOutOfBounds`  | `Index <n> out of bounds`                                                | read outside `0..size-1`, a fractional index, or a bad write index |
| `noReturnValue`     | `Function "<f>" does not have a return value`                            | using the result of a function that does a bare `return`        |
| `stackDepth`        | `Stack depth limit of 128 reached, ensure there are no infinite loops`   | more than 128 active calls                                      |
| `executionLimit`    | `Execution limit of 165535 reached, ensure there are no infinite loops`  | more than 165,535 statements and loop passes in one run                         |
| `fieldOfNonObject`  | `Can't read field "<f>" of a number` (or `an array`)                    | `x.f` where `x` is not an object                                |
| `methodOnNonObject` | `Can't call method "<m>" on a number` (or `an array`)                   | `x.m()` where `x` is not an object                              |
| `noSuchField`       | `Class <C> has no field "<f>"`                                           | unknown field on an object                                      |
| `noSuchMethod`      | `Class <C> has no method "<m>"`                                          | unknown method on an object                                     |
| `fieldIsMethod`     | `"<x>" is a method of <C>, not a field`                                  | reading a method like a field                                   |
| `methodIsField`     | `"<x>" is a field of <C>, not a method`                                  | calling a field like a method                                   |
| `privateField`      | `Field "<f>" of <C> is private, declare it as "public <f>" to use it outside the class` | access control                              |
| `privateMethod`     | `Method "<m>" of <C> is private, declare it as "public function <m>()" to use it outside the class` | access control                  |
| `wrongArgCount`     | `Method <m> expected <n> but got <k>`                                    | wrong argument count in `obj.m(...)` (not checked at compile time) |
| `byRefNeedsVariable`| `Only variables and array elements can be passed by reference`           | a literal or calculation given to a `ref` parameter of a method |

**Safety nets.** These codes exist in `messages.ts` but the compile-time checks normally make them unreachable: `undefinedVariable`, `undefinedFunction`, `reservedName`, `missingReturn`, `notCallable`, `unknownClass`, `thisOutsideClass`, `cannotAssignThis`, `unassignedField`.

**Limits**

| Limit                     | Value   | Notes                                                              |
| ------------------------- | ------- | ------------------------------------------------------------------ |
| Active calls (call depth) | 128     | functions, methods and constructors together                       |
| Statements per run        | 165,535 | counted for every statement executed and every loop pass, including inside functions, the count restarts for each REPL input |

**Where the line number points.** The `line` is the statement being executed when the error happened in your source. An error inside a function is reported on the failing line **inside the function**. An error raised inside a prelude function (for example `abs([1])`) reports a line number from the prelude text, which means nothing in your file.

---

## 15. The execution trace (frames)

Running a program (`run(source)`, [section 16](#16-using-psdo-from-code-and-the-repl)) does not just compute a result but also returns the whole execution as a list of **frames**, one per step, which a visualiser such as psdo-viz plays back. Every frame is a full snapshot.

| Field         | Meaning                                                                                              |
| ------------- | ---------------------------------------------------------------------------------------------------- |
| `line`        | the source line the step belongs to (1-based)                                                        |
| `event`       | what happened, see the table below                                                                   |
| `structures`  | the arrays held directly in variables of the current scope: `{ kind: "array", id, name, values }`     |
| `env`         | a deep copy of the variables of the current scope                                                    |
| `counters`    | running totals `{ comparisons, swaps, visits }`                                                       |
| `memory`      | `{ stackDepth, arrayCells }`: current call depth and the number of array cells in the current scope   |
| `timestampMs` | `performance.now()` when the frame was made                                                          |

`structures[].id` is **stable for the life of the array** and is shared by every name that refers to the same array, so a visualiser can follow one array through assignments, calls and aliases. `env` and `structures` describe the **current scope** -- the globals at top level and the function's own locals inside a call. A `ref` parameter is not a local, so it does not appear there. Arrays held inside object fields are not listed in `structures`.

### Events

| `event.kind` | Emitted                                                  | Fields                                                            |
| ------------ | -------------------------------------------------------- | ----------------------------------------------------------------- |
| `assign`     | after every assignment                                   | `name`, `value` (a copy), `location?`                             |
| `return`     | when a function or method returns                        | `name` (the function), `value` (`0` for a bare `return`)          |
| `branch`     | when an `if` condition has been evaluated                | `taken`                                                           |
| `compare`    | every time `<` `>` `<=` `>=` `==` `!=` is evaluated        | `a`, `b` (the numbers), `result`, `aLocation?`, `bLocation?`    |
| `swap`       | after the built-in `swap` returns                        | `a`, `b` (the values before the swap), `aLocation?`, `bLocation?` |
| `visit`      | reserved for graph/tree traversal, **not emitted yet**   | `nodeId`                                                          |
| `end`        | the last frame of every run                              |                                                                   |

A `location` is `{ structureId, indices }`: it says which array, and which cell inside it (`indices` is the path, so `[2, 0]` is `grid[2][0]`). It is present only when the value came from an array element, which is what lets a visualiser highlight the right bar.

Details worth knowing:

- **`assign` names.** A plain variable is its name (`x`). Writing an element reports the array's name (`A` for `A[2] = 5`) plus a `location`. A field write reports the root and the fields, without indices: `c.v`, `this.count`, and `this.items` for `this.items[2] = 5`.
- **`compare` and the `comparisons` counter.** Every comparison emits a `compare` event, so `i < n` in a `while` header is visible. The `comparisons` **counter** only goes up when at least one side is an array element (`A[i] > A[j]`), so it counts comparisons of *data*, not loop bookkeeping. `and`, `or` and `not` emit no events of their own, only the comparisons inside them do.
- **`swaps`** goes up by one per `swap(...)` call. **`visits`** is always `0` for now.
- **Loops are silent.** `while` and `for` emit no event of their own and a `for` does not emit an `assign` for its loop variable. You see their bodies, and any `compare` events from their conditions.
- **The `end` frame** carries the line of the last top-level statement (line `0` for an empty program).
- **Counters are totals**, so every frame includes everything counted so far.
- **Lines are source lines.** If an `inject` prefix was supplied ([section 16](#the-compiler-api-indexts)), its lines are removed from every `line` in every frame.

### Example

```psdo
A = [3, 1]
if A[0] > A[1] then
  swap(A[0], A[1])
endif
x = A[0]
```

```text
line event    what                                   comparisons swaps depth
 1   assign   A = [3, 1]                                  0        0     0
 2   compare  3 > 1 -> true  (A[0] vs A[1])               1        0     0
 2   branch   taken                                       1        0     0
 .   assign   temp = 3     ┐                              1        0     1
 .   assign   a = 1        │ inside the prelude's swap:   1        0     1
 .   assign   b = 3        │ prelude line numbers         1        0     1
 .   return   swap -> 0    ┘                              1        0     1
 3   swap     3 <-> 1  (A[0], A[1])                       1        1     0
 5   assign   x = 1                                       1        1     0
 5   end                                                  1        1     0
```

After the `swap` frame, `env` shows `A = [1, 3]`.

---

## 16. Using psdo from code, and the REPL

### The compiler API (`index.ts`)

| Export                                   | What it does                                                                    |
| ---------------------------------------- | ------------------------------------------------------------------------------- |
| `compile(source, inject = "")`           | lex, parse and check -- returns the `Program` or throws `CompileError`            |
| `run(source, inject = "")`               | `compile` then execute -- returns `Frame[]` or throws `CompileError` / `RuntimeError` |
| `diagnose(source, inject = "")`          | like `compile` but returns the list of `{ message, line }` instead of throwing  |
| `tokenise`, `parseProgram`, `interpret`  | the individual stages                                                           |
| `Session`, `isComplete`, `formatValue`   | the interactive session, below                                                  |

`inject` is host-supplied code placed in front of the source (for example, to create the array a visualisation is bound to). It runs like any other code, but every line number in diagnostics and frames is reported relative to `source`, so the injected lines are invisible to the user. A problem inside the injected code is reported on line 1 with the prefix `In the injected code:`.

### The REPL session (`session.ts`)

A `Session` keeps its variables, functions, classes and counters between inputs. You give it text and it gives back an `Outcome`. It does no input or output itself, so a terminal or a web page can drive it.

```ts
const session = new Session();
session.feed("x = 5");          // { kind: "ok", frames }
session.feed("x * 2");          // { kind: "value", value: 10, frames }
session.feed("x +");            // { kind: "error", error: { phase: "compile", diagnostics } }
```

| `kind`    | Meaning                                                                                  |
| --------- | ---------------------------------------------------------------------------------------- |
| `ok`      | statements or definitions ran (a blank or comment-only input is `ok` with no frames)     |
| `value`   | the input was one expression and it produced a value                                     |
| `error`   | `phase: "compile"` with `diagnostics`, or `phase: "runtime"` with `code`, `message`, `line` |

Rules that differ from running a whole file:

- **An input that is exactly one expression is evaluated and its value returned**: `1 + 2`, `double(4)`, `new Counter(0, 1)`, `A[2]`, `x`. A call to a function that returns nothing is `ok` instead. Anything else is parsed as statements. When an input fails both ways, the error comes from the kind of input it looks like -- if it starts like a statement (a name, `if`, `while`, `for`, `function`, `class`, `return`, `this`), the statement error is shown, otherwise the expression error.
- **All or nothing.** If an input has a compile error or a runtime error, variables, functions, classes and counters are exactly as they were before it, even if some of its statements already ran.
- **Variables the session already has are trusted.** The "assigned on every path" rule applies *within* one input, but across inputs the checker only asks whether the name exists now. So a variable set inside an `if` that really ran is usable afterwards, and one set inside an `if` that did not run is not. (Functions still cannot see globals.)
- **Functions and classes cannot be redefined.** The second `function double` throws `"double" is already defined`. Use `reset()` to start over.
- **A function defined in one input is usable in the next**, and a loop variable is gone once its loop is done.
- **Line numbers are relative to the input.** The first line of every input is line 1. (A runtime error inside a function defined by an earlier input reports a line relative to that earlier input.)
- **Counters are cumulative** for the whole session. `feed` returns only the frames of that input, and every successful non-blank input ends with an `end` frame. The 165,535-statement limit applies to each input separately.

Other methods: `variables()` returns a copy of the current globals, `stats()` returns `{ comparisons, swaps, visits, arrayCells }`, and `reset()` forgets everything.

Two helpers are exported for front ends:

- `isComplete(text)` is `false` while a block is still open (an `if` without `endif`, a `function` without `endfunction`, ...), so a terminal knows to show a continuation prompt and keep reading lines. It counts block openers and closers over tokens, so keywords in comments are ignored. A stray closer, or text the lexer rejects, counts as complete -- the user should see the error immediately rather than wait for more input.
- `formatValue(value)` shows a value the way a person would write it with numbers rounded to 12 significant digits, arrays as `[1, 2, 3]`, objects as `Counter { count: 2, step: 1 }` (`Empty {}` with no fields), and a reference cycle as `...`.

### A session in the terminal

`src/cli.ts` is a small terminal front end (the `psdo` command, or `npm run psdo-repl` in the repo). Lines starting with `:` are commands: `:load <file>`, `:reload`, `:vars`, `:stats`, `:trace` (print the frame events each input produces), `:reset`, `:help`, `:quit`. Ctrl-C drops a half-typed block, Ctrl-D leaves.

```repl
>>> x = 5
>>> x * 2
10
>>> function double(n)
...   return n * 2
... endfunction
>>> double(x)
10
>>> a = [3, 1, 2]
>>> swap(a[0], a[1])
>>> a
[1, 3, 2]
>>> a[9]
runtime error: Index 9 out of bounds
>>> 1 +
error: Unexpected end of input.
>>> y = nope
error: Variable "nope" is not assigned before this point
>>> class Counter
...   count
...   constructor(start)
...     this.count = start
...   endconstructor
... endclass
>>> c = new Counter(7)
>>> c
Counter { count: 7 }
>>> function double(n)
...   return n * 3
... endfunction
error: "double" is already defined (line 1)
```

A multi-line input shows `(line N)` after its error message and a one-line input does not.

---

## 17. Worked examples

**Selection sort** (nested loops, `if`, array indexing, `swap`):

```psdo
function selectionSort(A, n)
  for i = 0 to n - 2 do
    minIndex = i
    for j = i + 1 to n - 1 do
      if A[j] < A[minIndex] then
        minIndex = j
      endif
    endfor
    if minIndex != i then
      swap(A[i], A[minIndex])
    endif
  endfor
  return
endfunction

arr = [7, 1, 2, 8, 45, 5, 0]
selectionSort(arr, 7)
smallest = arr[0]               // => 0
largest = arr[6]                // => 45
```

**Binary search** (integer midpoint with `floor`, early `return`):

```psdo
function binarySearch(A, n, target)
  lo = 0
  hi = n - 1
  
  while lo <= hi do
    mid = floor((lo + hi) / 2)
    if A[mid] == target then
      return mid
    endif
    
    if A[mid] < target then
      lo = mid + 1
    else
      hi = mid - 1
    endif
  endwhile
  return -1
endfunction

sorted = [2, 5, 8, 12, 16, 23, 38, 56, 67, 91]
found = binarySearch(sorted, 10, 23)     // => 5
missing = binarySearch(sorted, 10, 7)    // => -1
```

**Sieve of Eratosthenes** (building an array by appending, `%`-free stepping with `while`):

```psdo
function countPrimes(limit)
  isPrime = []

  for i = 0 to limit do
    isPrime[i] = 1               // appends: each index is the current size
  endfor
  
  isPrime[0] = 0
  isPrime[1] = 0

  for p = 2 to limit do
    if isPrime[p] == 1 then
      m = p * p
      while m <= limit do
        isPrime[m] = 0
        m = m + p
      endwhile
    endif
  endfor
  
  count = 0
  for k = 0 to limit do
    count = count + isPrime[k]
  endfor
  
  return count
endfunction

primes = countPrimes(30)         // => 10
```

**Newton's method** (decimals, a tolerance, a built-in):

```psdo
function newtonSqrt(x)
  guess = x
  
  if guess < 1 then
    guess = 1
  endif
  
  while abs(guess * guess - x) > 0.000000001 do
    guess = (guess + x / guess) / 2
  endwhile
  
  return guess
endfunction

root = newtonSqrt(2)             // => 1.41421356237
```

**A queue as a class** (private storage, public operations):

```psdo
class Queue
  items
  head
  tail
  
  constructor()
    this.items = []
    this.head = 0
    this.tail = 0
  endconstructor

  function enqueue(value)
    this.items[this.tail] = value
    this.tail = this.tail + 1
    return this.tail - this.head
  endfunction

  function dequeue()
    value = this.items[this.head]
    this.head = this.head + 1
    return value
  endfunction

  function size()
    return this.tail - this.head
  endfunction
endclass

q = new Queue()
q.enqueue(4)
q.enqueue(9)
first = q.dequeue()              // => 4
left = q.size()                  // => 1
```

---

## 18. Quirks, limits and what is not supported

### Not part of the language

- **Types:** strings, a real boolean type (`true` and `false` are only the numbers `1` and `0`), `null`/nothing, and an integer type or integer-division operator (use `floor(a / b)`).
- **Operators:** `&&`/`||`/`!`, `<>`, compound assignment (`+=`, `-=`, ...), `++`/`--`, and chained comparisons.
- **Control flow:** `break`, `continue`, `else if`, `switch`, `do ... while`, and a `for` step other than 1.
- **Expressions:** indexing or `.field` access directly on a call result, a `new` expression or an array literal. expressions that continue over several lines.
- **Functions:** nested or anonymous functions, closures, functions as values, default or variable-length arguments, overloading.
- **Classes:** inheritance, interfaces, static members, field initialisers, destructors, comparing objects.
- **Library:** built-in constants (`PI`, `E`), `sqrt`/`exp`/`min`/`max`/`round`, string or input/output functions.
- **Instrumentation:** only the compiler's own prelude functions can emit synthetic frame events (currently only `swap`).

### Behaviour that surprises people

| What you write                           | What happens                                                                              |
| ---------------------------------------- | ----------------------------------------------------------------------------------------- |
| `-2 ^ 2`                                 | `-4`: `^` binds tighter than unary minus                                                  |
| `2 ^ -1`                                 | syntax error: use `2 ^ (-1)`                                                              |
| `2 ^ 3 ^ 2`                              | `64`: `^` is left-associative                                                             |
| `a < b < c`                              | syntax error: comparisons do not chain (write `a < b and b < c`)                          |
| `1 or 0 and 0`                           | `1`: `and` binds tighter than `or`                                                        |
| `not a < b`                              | `not (a < b)`: `not` is looser than comparison, unlike `!` in C                           |
| `2 == not 0`, `2 + not 1`                | syntax errors: put the `not` in brackets, `2 == (not 0)`                                  |
| `x = true`                               | stores `1`, the REPL and the trace show `1`, never `true`                                 |
| `x = 5 and 7`                            | `1`: logic gives `1` or `0`, not one of the operands                                      |
| `7 / 2`                                  | `3.5`: use `floor(7 / 2)` for `3`                                                         |
| `1 / 0`                                  | `Infinity`, no error. `0 / 0` is `NaN`, and `NaN` counts as **true** in a condition       |
| `0.1 + 0.2 == 0.3`                       | `0`: floating-point rounding, compare with a tolerance                                    |
| `b = a` for arrays and objects           | `b` and `a` are the **same** array/object, assignments through one show in the other      |
| `f(arr)` that changes `arr[0]`           | the caller's array changes even without `ref`                                             |
| reading an array past its end            | runtime error, **writing** exactly at index = size appends, writing further leaves gaps   |
| a `for` variable after the loop          | not assigned: it is removed when the loop ends                                            |
| `i` assigned inside the loop body        | cannot be used after the loop (the body might not run)                                    |
| `function` that reads a global           | compile error: functions only see their parameters                                        |
| `sin(x) == 0`, `cos(0) == 1`             | usually false: the maths functions are series approximations                              |
| `ln(0)`, `ln(-1)`                        | never finish, stopped by the 165,535-statement limit                                      |
| a private field read from outside        | a *runtime* error (the compiler does not know the object's class)                         |
| wrong argument count in `obj.m(1, 2)`    | a *runtime* error (`Method m expected 1 but got 2`), unlike plain functions               |

### Known issues

These are bugs or gaps in the current implementation rather than language rules.

- **Statements do not need a newline between them** (`x = 1 y = 2` and `if 1 then x = 1 endif` parse), but don't rely on it.
- **Frames and error lines from inside a prelude function** use the prelude's line numbers, not lines of your program.
- **After a failed REPL input**, arrays are restored from a copy and receive new structure ids (their contents are intact).
- **Runtime errors discard the frames collected so far**, so a visualiser cannot show the steps leading up to the failing one.