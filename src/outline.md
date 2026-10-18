# psdo lesson/wiki order

section numbers (1, 2,...) point to `grammar.md` where each topic is covered in full (or will be...)

## 1. Your first program (1, 3, 7)

- Run code and see a result
- Comments: `//` and `/* */`
- Variables are created on first assignment, with no declarations or types
- Names are letters and digits only (use camelCase), and are case-sensitive
- Only numbers exist (no strings), and `true`/`false` are just `1` and `0`

## 2. Arithmetic (6)

- `+ - * / % ^`
- `/` is real division, use `floor(a / b)` for whole numbers
- `%` gives the remainder
- Brackets and precedence (`^` binds tighter than unary minus, so `-2 ^ 2` is `-4`)
- Division by zero gives `Infinity` or `NaN`, not an error (might change this)

## 3. Comparisons and logic (6)

- `== != < > <= >=` give `1` or `0`
- Comparisons don't chain
- `0` is false and anything else is true
- `and`, `or`, `not`, with `and` tighter than `or`, and `not` covering a whole comparison
- Short-circuiting makes guards like `i < n and A[i] > 0` safe

## 4. Making decisions (9)

- `if ... then ... else ... endif`
- Every block has its own closer
- There is no `else if`, so nest another `if` with its own `endif`
- Indentation is cosmetic

## 5. Loops (9)

- `while cond do ... endwhile`
- `for i = a to b do ... endfor` and `downto`, with step 1 and both ends inclusive
- The loop variable disappears after the loop and can't reuse an existing name
- Infinite loops are stopped by the execution limit

## 6. Arrays (8)

- `[1, 2, 3]`, nested arrays, and 0-based indexing
- Reading and writing with `A[i]`, and the out-of-bounds error
- Grow an array by writing at index == size
- There is no length function, so pass the size around
- Arrays are shared, not copied, so `b = a` gives two names for one array

## 7. Functions (10, 7)

- `function name(params) ... return ... endfunction`
- Defined at the top level only, and may be called before the definition
- Must return on every path, a bare `return` means "no value"
- Functions see only their parameters, never globals
- Recursion, and the depth limit of 128

## 8. Passing things in (10, 12)

- Numbers are passed by value, arrays and objects are shared
- `ref` parameters bind to the caller's variable, element or field (like pointers in C)
- The built-in `swap(A[i], A[j])` is the classic example of `ref`

## 9. Built-in functions (12)

- `abs floor ceil gcd ln sin cos tan swap`
- These names are reserved
- No `sqrt` or `exp`: use `x ^ 0.5` and `E ^ x` (define `PI` and `E` yourself)
- The maths functions are approximations

## 10. Classes and objects (11)

- Fields, then an optional constructor, then methods
- `new ClassName(args)` and `this.` inside the class
- Fields are private by default and methods are public, `public`/`private` can change that
- Objects are shared references, like arrays
- There is no inheritance and no `==` on objects

## 11. Putting it together (17)

- Worked examples: binary search, prime sieve, Newton's square root, a Queue class

## 12. Reading errors (13, 14)

- Compile errors are all reported before anything runs
- Runtime errors stop the program at the failing line
- The common messages and their fixes
- The limits: 128 nested calls and 165,535 statements

## 14. Cheat sheet of surprises (18)

- The "behaviour that surprises people" table as a one-page recap
- Known issues