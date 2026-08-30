# psdo-compiler

A lexer, parser, and tree-walking interpreter for **psdo** -- a small pseudocode-like language for writing and stepping through classic algorithms.

Where this differs from a typical language interpreter is that `interpret()` doesn't return a single result value. It returns and order list of **`Frame`'s** -- one snapshot per meaningful step of execution (assignments, comparisons, branches taken, swaps, function returning) -- each carring the full variable state, running counters, and structure output of data allowing reconstruction at any point in time. This trace is designed to drive a step-by-step visualisation of the algorithms being run.

For the language syntax, semantics and what isn't supported yet, see [`src/grammar.md`](src/grammar.md). This README covers the compiler's API functionality.

## Status

This package can be imported as an npm workspace  inside this repo. Another workspace package depends on it the same way [`tools/psdo-vscode`](../../tools/psdo-vscode) does, by listing it as a plain dependency:

```json
{ "dependencies": { "psdo-compiler": "*" } }
```

npm workspaces resolves that into this folder automatically (`npm install` in the root `src/` folder symlinks it in), no publishing or linking is needed while both live in the same repo.

## Quick start

The fastest path from source text to a result is `run()`, which chains the whole pipeline:

```ts
import { run } from "psdo-compiler";

const frames = run(`
  function increment(ref x)
    x = x + 1
    return
  end

  n = 5
  increment(n)
`);

console.log(frames.at(-1)?.env); // { n: 6 }
```

## The pipeline

`run()` is shorthand for three independent stages, each exported on its own so a caller can stop after any of them (e.g. a syntax-checker only need the first to, this is exactly what the VS Code extension's diagnostics do):

```ts
import { tokenise, parseProgram, interpret } from "psdo-compiler";

const tokens  = tokenise(sourceText);   // string -> Token[]
const program = parseProgram(tokens);   // Token[] -> Program (an AST)
const frames  = interpret(program);     // Program -> Frame[]
```

| Stage        | Function              | Input          | Output      | Throws on                              |
| ------------ | ---------------------- | -------------- | ----------- | --------------------------------------- |
| Lexing       | `tokenise(source)`      | `string`       | `Token[]`   | a character that matches no token       |
| Parsing      | `parseProgram(tokens)`  | `Token[]`      | `Program`   | a token sequence that isn't valid psdo  |
| Interpreting | `interpret(program)`    | `Program`      | `Frame[]`   | a runtime error (undefined variable, out-of-bounds index, wrong arg count, missing return, ...) |

All three throw a plain `Error` -- see [Error handling](#error-handling).

## API reference

### Functions

- **`tokenise(source: string): Token[]`** -- turns source text into a token stream. Doesn't check that the tokens form a valid program, only that every character could be turned into *some* token.
- **`parseProgram(tokens: Token[]): Program`** -- recursive-decent parser. turns a token stram into an AST. Checks syntax, not runtime semantic
- **`interpret(program: Program): Frame[]`** -- walks the AST and executes it, returning the full list of frames produced along the way.
- **`run(source: string): Frame[]`** -- `interpret(parseProgram(tokenise(source)))`.

### Tokens

- **`Token`** -- `{ type: TokenType; value: string; line: number }`. `line` is 1-indexed and is what every thrown error's `(line N)`  refers to.
- **`TokenType`** -- the union of every token kind the lexer produces (keywords, symbols, comparison, `NUMBER`, `IDENTIFIER`, `NEWLINE`, `EOF`). See [the grammar reference](src/grammar.md) for the full keyword/symbol tables.

### AST

- **`Program`** -- `(Stmt | FunctionDef)[]`, the top-level result of parsing. Function definitions are only ever found at this top level (see [`src/grammar.md`](src/grammar.md#functions) for why).
- **`Stmt`** / **`Expr`** / **`FunctionDef`** -- the statement, expression, and function-definition node shapes. These mirror the syntax grammar directly (one `Stmt`/`Expr` variant per grammar rule) -- read them alongside `src/grammar.md`'s [EBNF](src/grammar.md#syntax-grammar) if you're adding a language feature.

### Frames & FrameEvents

Below is the interface definition of what a single frame looks like. The final JSON export is in this format as a list of `Frame`s.

- **`Frame`** -- one snapshot fo the program at a moment worth showing:
  ```ts
  interface Frame {
    line: number;              // source line that produced this frame
    event: FrameEvent;         // what just happened
    structures: Structure[];   // arrays/graphs currently in scope, for rendering
    env: Record<string, Value>;// full variable state at this instant
    counters: Counters;        // running totals (comparisons, swaps, visits)
    memory: Memory;            // stack depth + array cell count, for a memory view
    timestampMs: number;       // wall-clock time the frame was produced (perf.now())
  }
  ```
  `Frame`s are emitted for: every assignment, every comparison evaluated, every `if`/`while` branch decision, every function return, and every `swap()` call. Not for entering a loop, evaluating an arithmetic expression, or anything else with no visualisation worthy effect.

  **Easy to miss**: `env` (and `structures`) only reflect the scop that's currently executing. A frame which is produced inside a function call shows that call's own parameters and locals, not the caller's global variables. If a global array seems to vanish from `env` when a function is called, this is why.
- **`FrameEvent`** -- a discriminated union describing what a given frame repesents (`assign`, `compare`, `branch`, `return`, `swap`, `visit`). Switch on `event.kind` if different render flows for different events want to be shown.
- **`Counters`** -- `{ comparisons, swaps, visits }`, increading counters across the whole run (each `Frame`'s counters include every prior frame's). Useful for a running "N comparisons so far" display without re-feriving it from the frame list.
- **`Structure`** -- an array or graph snapshot suitable for rendering (`{ kind: "array", id, values }` or `{ kind: "graph", id, nodes, edges }`). Currently only arrays are ever produced by the interpreter.
- **`Memory`** -- `{ stackDepth, arrayCells }`, a rough cost for a memory-usage view.

### Internals (exported, but mainly for the interpreter's own use)

- **`Value`** -- `number | Value[]`. There is no boolean or string type. see [`src/grammar.md`](src/grammar.md#values).
- **`Env`** / **`Scope`** -- a variable environment and the `{ env, refs, depth }` bundle passed around the interpreter. Only useful if you're extending the interpreter itself.

## Development

```
npm run build        # tsc, then copies prelude.psdo/instrumentation.json into dist/
npm run dev          # tsc --watch, for iterating from a consumer workspace
npm run typecheck    # tsc --noEmit
npm run lexer-test   # tsx test/lexer-test.ts
npm run ast-test     # tsx test/ast-test.ts   (defaults to test/selectsort.psdo)
npm run interp-test  # tsx test/interp-test (defaults to test/selectsort.psdo, writes frames.json)
```

`ast-test` and `interp-test` both accept a filename argument to run against a different fixture, e.g. `npm run ast-test -- big-test.psdo`.

### Why `scripts/copy-assets.mjs` exists

`interpreter.ts` reads `prelude.psdo` and `instrumentation.json` off disk at runtime. `tsc` only compiles `.ts` files, so those two plain-text assets would be left behind in `src/` and missing from `dist/` without an explicit copy step after every build. If you add a third runtime-read asset, add it to that script too.

## Project layout

```
packages/psdo-compiler/
├── package.json
├── README.md
├── scripts
│   └── copy-assets.mjs
├── src
│   ├── ast.ts
│   ├── grammar.md
│   ├── index.ts
│   ├── instrumentation.json
│   ├── interpreter.ts
│   ├── lexer.ts
│   ├── prelude.psdo
│   └── types.ts
├── test
│   ├── arrays.psdo
│   ├── ast-test.ts
│   ├── big-test.psdo
│   ├── interp-test.ts
│   ├── lexer-test.ts
│   └── selectsort.psdo
└── tsconfig.json
```

## Known limitations

See [the end of `src/grammar.md`](src/grammar.md#not-yet-supported) for the full list of language features that don't exist yet (comments, floats, logical operators, etc.) -- check there first before assuming it's a bug just in case.