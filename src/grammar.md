this logically explains the grammar system for the pseudocode. 
rules on the left are defined as the pattern matching on the right.

when implementing array reading, `factor` had to be split into postfix and primary operations as if it were defined as `factor := factor "[" expression "]" | ...` it would be left-recursive, causing an infinite loop when trying to parse the tokens in `praseFactor()`. 

function definitions will be limited to appearing at the top level of the program. this avoids having nested functions where each will have to remember the scope it was defined in.

```
program        := (functionDef | statement)*
statement      := assignment | ifStatement | whileStatement | forStatment | returnStmt | callStatement
assignment     := target "=" expression
target         := IDENTIFIER ("[" expression "]")*
functionDef    := "function" IDENTIFIER "(" parameters ")" statement* "end"
callStatement  := IDENTIFIER "(" arguments ")"
returnStmt     := "return" expression
parameters     := (("ref")? IDENTIFIER (("," ("ref")? IDENTIFIER)*)?
arguments      := (expression ("," expression)*)?
whileStatement := "while" expression "do" statement* "end"
forStatment    := "for" IDENTIFIER "=" expression ("to" | "downto") expression "do" statement* "end"
ifStatement    := "if" expression "then" statement* ("else" statement*)? "end"
expression 	   := comparison
comparison 	   := arithmetic (("<" | ">" | "<=" | ">=" | "==" | "!=") arithmatic)?
arithmetic     := term (("+" | "-") term)*
term           := factor (("*" | "/") factor)*
factor         := "-" factor | postfix
postfix        := primary ("[" expression "]")*
primary        := NUMBER | arrayLiteral | "(" expression ")" | IDENTIFIER ("(" arguments ")")?
arrayLiteral   := "[" (expression ("," expression)*)? "]"
```

## Reference parameters (`ref`)

A parameter marked `ref` is bound to the caller's actual storage instead of a copy --
assignments to it inside the function are visible to the caller once the call returns.
Only variables and array elements are valid arguments for a `ref` parameter (anything
else, e.g. a literal or an arithmetic expression, has nowhere to write back to and is
legal at parse-time but is a runtime error).

```
function increment(ref x)
  x = x + 1
  return
end

n = 5
increment(n)
// n is now 6
```

## Built-in: swap(a, b)

`swap` is reserved -- it is not a regular user-definable function, and cannot be
defined by a `function swap(...)` definition. Both arguments must be variables or
array elements (the same restriction as `ref` parameters, since swap needs to write
back to both). It automatically increments `counters.swaps` and emits a `swap`
FrameEvent, which a hand-written `ref`-based swap function would not get.

```
swap(A[i], A[j])
```