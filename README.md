# psdo-compiler

A lexer, parser, checker and tree-walking interpreter for **psdo**, a small pseudocode-style language for writing and stepping through classic algorithms.

Where this differs from a typical interpreter is that running a program doesn't return a single result. It returns an ordered list of **`Frame`s** with one snapshot per meaningful step of execution (assignments, comparisons, branches taken, swaps, function returns). Each frame has the full variable state, the running counters and the arrays in scope, so the program can be reconstructed at any point in time. That trace is what drives the step-by-step visualisations in `psdo-viz`.

The language itself (syntax, semantics, every error message, what isn't supported) is documented in [`docs/grammar.md`](docs/grammar.md). This README covers the package itself, how to use it, its API, and how to work on it.

## Using it in the workspace

This package is an npm workspace. Another workspace package depends on it by listing it as a plain dependency, as [`tools/psdo-vscode`](../../tools/psdo-vscode) does:

```json
{ "dependencies": { "psdo-compiler": "*" } }
```

`npm install` in the root `src/` folder symlinks it in, so no publishing or linking is needed while everything lives in the same repo.

Consumers import from `dist/` (`main` and `types` point there), so **rebuild after changing the compiler**, or keep `npm run dev` running in watch mode.

These commands run from the root `src/` folder:

| Command                | What it does                                                                                  |
| ---------------------- | --------------------------------------------------------------------------------------------- |
| `npm run psdo-build`   | builds `psdo-compiler`, then `psdo-viz` (which depends on the compiler's `dist/`)            |
| `npm run psdo-install` | installs the VS Code extension (runs `install-ext` in `tools/psdo-vscode`)                    |
| `npm run psdo-repl`    | starts the terminal REPL, see [The REPL](#the-repl)                                           |

## Quick start

`run()` chains the whole pipeline and returns the frames:

```ts
import { run } from "psdo-compiler";

const frames = run(`
  function increment(ref x)
    x = x + 1
    return
  endfunction

  n = 5
  increment(n)
`);

console.log(frames.at(-1)?.env); // { n: 6 }
```

To check source without running it (this is what the VS Code extension's diagnostics do), use `diagnose()`:

```ts
import { diagnose } from "psdo-compiler";

diagnose("y = nope");
// [{ message: 'Variable "nope" is not assigned before this point', line: 1 }]
```

To run and handle both kinds of failure:

```ts
import { run, CompileError, RuntimeError } from "psdo-compiler";

try {
  const frames = run(source);
  // ... play the frames back
} catch (e) {
  if (e instanceof CompileError) {
    for (const d of e.diagnostics) console.error(`line ${d.line}: ${d.message}`);
  } else if (e instanceof RuntimeError) {
    console.error(`${e.code} on line ${e.line}: ${e.detail}`);
  } else {
    throw e;
  }
}
```

## The REPL

```
npm run psdo-repl      # from the root src/ folder or this package
```

```
psdo REPL. :help for commands, :quit or Ctrl-D to leave.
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
```

- A lone expression is evaluated and its value printed. Anything else runs as statements.
- A block (`if`, `while`, `for`, `function`, `class`) keeps asking for lines (`...`) until it is closed.
- An input that fails changes nothing: variables, functions and counters are exactly as they were before it.
- **Ctrl+C** drops the input you were typing, including a half-finished block. The typed text stays on screen but is not carried into the next input. **Ctrl+D** or `:quit` leaves.

| Command  | What it does                                                                |
| -------- | --------------------------------------------------------------------------- |
| `:vars`  | shows the current variables                                                 |
| `:stats` | comparisons, swaps, visits and array cells so far                           |
| `:trace` | switches the frame trace on or off (prints each frame's event after a run)  |
| `:reset` | forgets everything                                                          |
| `:help`  | lists the commands                                                          |
| `:quit`  | leaves                                                                      |

The REPL script (`scripts/repl.mts`) only reads lines and prints results. All the behaviour lives in `Session` (see [Session](#session-the-repl-engine)), so a web page could drive the same thing with a text box.

## The pipeline

`run()` is shorthand for stages that are each exported on their own, so a caller can stop after any of them:

```ts
import { tokenise, parseProgram, interpret } from "psdo-compiler";

const tokens  = tokenise(sourceText);   // string  -> Token[]
const program = parseProgram(tokens);   // Token[] -> Program (an AST)
const frames  = interpret(program);     // Program -> Frame[]
```

| Stage        | Function                | Input     | Output    | Throws                                                         |
| ------------ | ----------------------- | --------- | --------- | -------------------------------------------------------------- |
| Lexing       | `tokenise(source)`      | `string`  | `Token[]` | `CompileError`: a character that is not part of the language (all of them reported together) |
| Parsing      | `parseProgram(tokens)`  | `Token[]` | `Program` | `CompileError`: invalid syntax (the parser recovers, so several errors can be reported at once) |
| Checking     | *(internal)*            | `Program` | problems  | `CompileError`: undefined names, wrong argument counts, missing returns, class rules |
| Interpreting | `interpret(program)`    | `Program` | `Frame[]` | `RuntimeError`: index out of bounds, wrong types, limits, private access, ... |

The checker is not exported on its own. It runs inside **`compile()`**, which is `tokenise` + `parseProgram` + check. Calling `parseProgram` and `interpret` yourself skips it, so errors the checker would catch show up (if at all) as runtime errors.

Errors are never plain `Error`s: see [Errors](#errors).

## API reference

### Functions

- **`run(source, inject = ""): Frame[]`**: `compile` then `interpret`. Throws `CompileError` or `RuntimeError`.
- **`compile(source, inject = ""): Program`**: lex, parse and check. Throws `CompileError` carrying every problem found sorted by line.
- **`diagnose(source, inject = ""): Diagnostic[]`**: like `compile` but returns the problems (`{ message, line }[]`, empty when the source is fine) instead of throwing. Meant for editors.
- **`tokenise(source): Token[]`**, **`parseProgram(tokens): Program`**, **`interpret(program): Frame[]`**: the individual stages.
- **`Session`**, **`isComplete(text)`**, **`formatValue(value)`**: the interactive session, see [below](#session-the-repl-engine).

#### `inject`

`inject` is host-supplied code that is placed in front of the user's source, for example to create the array a visualisation is bound to:

```ts
const frames = run("x = A[0] + A[1]", "A = [3, 1]");
frames.at(-1)?.env; // { A: [3, 1], x: 4 }
```

It runs like any other code, but every line number is reported **relative to `source`**, so the injected lines are invisible to the user. Frames produced by injected lines have `line: 0`. A compile problem inside the injected code is reported on line 1 with the prefix `In the injected code:`.

### Errors

- **`CompileError`**: `diagnostics: { message: string; line: number }[]`, de-duplicated and sorted by line. `message` is all of them joined with one per line and each ending `(line N)`.
- **`RuntimeError`**: `code` (a stable identifier such as `indexOutOfBounds` or `stackDepth`), `detail` (the message alone), `line` (the statement that failed, or `undefined`), and `message` (`detail` plus ` (line N)`).

The full list of messages and codes is in [`docs/grammar.md`](docs/grammar.md#13-compile-time-errors) (compile time) and [section 14](docs/grammar.md#14-runtime-errors-and-limits) (runtime, including the limits: 128 nested calls and 165,535 statements per run).

### Tokens

- **`Token`**: `{ type: TokenType; value: string; line: number }`. `line` is 1-indexed.
- **`TokenType`**: the union of every token kind the lexer produces (keywords, symbols, `NUMBER`, `IDENTIFIER`, `NEWLINE`, `EOF`). See [`docs/grammar.md`](docs/grammar.md#3-lexical-grammar) for the keyword and symbol tables.

### AST

- **`Program`**: `(Stmt | FunctionDef | ClassDef)[]`, the top-level result of parsing. Functions and classes only ever appear at this top level.
- **`Stmt`**, **`Expr`**, **`FunctionDef`**: the node shapes. They mirror the syntax grammar (one variant per rule), so read them alongside the [EBNF](docs/grammar.md#4-syntax-grammar) when adding a language feature.

### Frames and events

`run()` returns `Frame[]`. Each frame is a full snapshot:

```ts
interface Frame {
  line: number;               // source line that produced this frame (1-based)
  event: FrameEvent;          // what just happened
  structures: Structure[];    // arrays held directly in variables of the current scope
  env: Record<string, Value>; // deep copy of the current scope's variables
  counters: Counters;         // running totals: comparisons, swaps, visits
  memory: Memory;             // stackDepth + arrayCells for a memory view
  timestampMs: number;        // performance.now() when the frame was made
}
```

Switch on `event.kind` to decide how to render a frame:

| `event.kind` | Emitted                                              | Fields                                                            |
| ------------ | ---------------------------------------------------- | ----------------------------------------------------------------- |
| `assign`     | after every assignment                               | `name`, `value` (a copy), `location?`                             |
| `return`     | when a function or method returns                    | `name` (the function), `value`                                    |
| `branch`     | when an `if` condition has been evaluated            | `taken`                                                           |
| `compare`    | every time `< > <= >= == !=` is evaluated            | `a`, `b`, `result`, `aLocation?`, `bLocation?`                    |
| `swap`       | after the built-in `swap` returns                    | `a`, `b` (values before the swap), `aLocation?`, `bLocation?`     |
| `visit`      | reserved for graph/tree traversal, **never emitted yet** | `nodeId`                                                      |
| `end`        | the last frame of every run                          |                                                                   |

A `Location` is `{ structureId, indices }`: which array, and which cell inside it. It is present only when the value came from an array element, which is what lets a visualiser highlight the right bar:

```ts
for (const f of frames) {
  if (f.event.kind === "compare" && f.event.aLocation && f.event.bLocation) {
    highlight(f.event.aLocation, f.event.bLocation);
  }
}
```

Things worth knowing:

- **No frame** is made for entering a loop, evaluating arithmetic, or `and`/`or`/`not`. Loops are silent so you only see their bodies with the `compare` events from their conditions.
- **`env` and `structures` describe the current scope only.** A frame produced inside a function call shows that call's parameters and locals, not the caller's variables. If a global array seems to vanish from `env` when a function is called, this is why.
- **`structures[].id` is stable** for the life of an array and shared by every name that refers to it, so a visualiser can follow one array through assignments, calls and aliases.
- **`counters` are totals**: every frame includes everything counted so far. The `comparisons` counter only goes up when at least one side of a comparison is an array element, so it counts comparisons of data and not loop bookkeeping. `visits` is always `0` for now.
- **A runtime error discards the frames** collected before it because `run()` throws.

Full details and a worked trace are in [`docs/grammar.md`, section 15](docs/grammar.md#15-the-execution-trace-frames).

### Values and other exported types

- **`Value`**: `number | Value[] | ObjectValue`. There are no strings and no booleans (`true` and `false` are just `1` and `0`). See [`docs/grammar.md`](docs/grammar.md#5-values-and-types).
- **`ObjectValue`**: `{ kind: "object"; cls: string; fields: Record<string, Value> }`, an instance of a class.
- **`Structure`**: `{ kind: "array"; id; name; values }`. Arrays are the only structure the interpreter produces today and the graph variant is not wired up yet.
- **`Counters`** (`{ comparisons, swaps, visits }`) and **`COUNTERS_DEFAULT`**, **`Memory`** (`{ stackDepth, arrayCells }`) and **`Location`**.
- **`Env`** and **`Scope`**: the variable environment and the bundle passed around inside the interpreter. These are only useful if you are extending the interpreter itself.

### Session: the REPL engine

`Session` keeps variables, functions, classes and counters between inputs. It does no input or output itself.

```ts
import { Session, formatValue } from "psdo-compiler";

const session = new Session();
session.feed("x = 5");    // { kind: "ok", frames }
session.feed("x * 2");    // { kind: "value", value: 10, frames }
session.feed("x +");      // { kind: "error", error: { phase: "compile", diagnostics } }
```

| `kind`  | Meaning                                                                                 |
| ------- | --------------------------------------------------------------------------------------- |
| `ok`    | statements or definitions ran (a blank or comment-only input is `ok` with no frames)    |
| `value` | the input was one expression, and it produced a value                                   |
| `error` | `phase: "compile"` with `diagnostics`, or `phase: "runtime"` with `code`, `message`, `line` |

Other members: `variables()` (a copy of the current globals), `stats()` (`{ comparisons, swaps, visits, arrayCells }`) and `reset()`.

Two helpers are for frontends:

- **`isComplete(text)`** is `false` while a block is still open, so a terminal knows to show a continuation prompt and keep reading lines.
- **`formatValue(value)`** shows a value as a person would write it with numbers rounded to 12 significant digits, arrays as `[1, 2, 3]` and objects as `Counter { count: 2 }`.

The rules that differ from running a whole file are in [`docs/grammar.md`, section 16](docs/grammar.md#16-using-psdo-from-code-and-the-repl).

## The prelude and instrumentation

Built-in functions (`swap`, `abs`, `floor`, `ceil`, `gcd`, `ln`, `sin`, `cos`, `tan`) are ordinary psdo code, not special cases in the interpreter.

- They are written in [`src/prelude.psdo`](src/prelude.psdo) with one section per function, each starting with a `// :NAME` marker.
- `npm run prelude` turns that file into `src/prelude.ts` (**generated, don't edit it**). It runs automatically before `build` and `dev`.
- The interpreter loads the prelude on startup and registers its functions in every program. Their names are reserved so a user re-definition is `"abs" is already defined`.
- The first line of `prelude.psdo` is `// IGNORE_PRELUDE`, which tells `compile()` not to complain that the prelude defines names it already knows.
- Because the functions are real psdo, **their statements appear in the trace** with the prelude's own line numbers rather than the user's.

To add a built-in: add a `// :NAME` section to `prelude.psdo`, rebuild, and document it in [`docs/grammar.md`, section 12](docs/grammar.md#12-built-in-functions-the-prelude).

To make a built-in emit a trace event or bump a counter, add an entry to `INSTRUMENTATION` in [`src/instrumentation.ts`](src/instrumentation.ts). Only `swap` has one as of now -- it adds 1 to `swaps` and emits a `swap` event with the two arguments and their array locations (`$arg0`, `$argLoc0`, ...).

## Development

All scripts run from this package's folder (or with `-w packages/psdo-compiler` from the root).

| Script                 | What it does                                                                         |
| ---------------------- | ------------------------------------------------------------------------------------ |
| `npm run build`        | `tsc -p tsconfig.build.json` into `dist/` (`prebuild` first cleans `dist/` and regenerates the prelude) |
| `npm run dev`          | the same compile in watch mode, for iterating from a consumer workspace              |
| `npm run clean`        | deletes `dist/`                                                                      |
| `npm run prelude`      | regenerates `src/prelude.ts` from `src/prelude.psdo`                                 |
| `npm run typecheck`    | `tsc --noEmit`                                                                       |
| `npm test`             | `vitest run`                                                                         |
| `npm run check`        | typecheck, then tests: run this before committing                                    |
| `npm run repl`         | the terminal REPL                                                                    |
| `npm run lexer-test`, `ast-test`, `interp-test`, `run-test` | hand-run scripts in `manual/` that print what one stage produces, for debugging by eye |

The automated tests are in `test/` (vitest). The `manual/` scripts are not part of `npm test` -- check the top of each for the arguments it takes.

## Project layout

```
packages/psdo-compiler/
├── package.json
├── README.md
├── tsconfig.json
├── tsconfig.build.json
├── docs/
│   ├── outline.md             the language wiki/lesson outline
│   └── grammar.md             the language reference
├── scripts/
│   ├── build-prelude.ts       prelude.psdo -> src/prelude.ts
│   └── repl.mts               the terminal REPL
├── src/
│   ├── index.ts               public entry point: compile / run / diagnose, re-exports
│   ├── lexer.ts               source text -> tokens
│   ├── ast.ts                 tokens -> AST (the recursive-descent parser)
│   ├── checker.ts             compile-time checks: names, calls, class rules
│   ├── interpreter.ts         tree-walking interpreter that produces the frames
│   ├── session.ts             Session, isComplete, formatValue (the REPL engine)
│   │
│   ├── errors.ts              CompileError, RuntimeError, Diagnostic
│   ├── messages.ts            runtime error codes and messages
│   │
│   ├── instrumentation.ts     trace events / counters for built-in functions
│   ├── prelude.psdo           built-in functions, written in psdo
│   ├── prelude.ts             generated from prelude.psdo, do not edit
│   └── types.ts               AST and interpreter types (Frame, Value, ...)
├── manual/                    hand-run scripts for looking at one stage
└── test/                      vitest suites and fixtures
```

## Known limitations

[`docs/grammar.md`](docs/grammar.md#18-quirks-limits-and-what-is-not-supported) lists what the language doesn't support, the behaviours that surprise people, and the known issues. Check there before assuming something is a bug. The ones that matter most when using the package:

- Runtime errors discard the frames collected so far, so a visualiser can't show the steps leading up to the failing one.
- Frames from inside a prelude function carry the prelude's line numbers, not lines of the user's program.
- `visit` events and the `visits` counter exist in the types but are never produced, and only arrays (not graphs) appear in `structures`.