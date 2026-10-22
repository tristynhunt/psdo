// AUTO-GENERATED from src/prelude.psdo by scripts/build-prelude.ts. Do not edit.

const SWAP = `
function swap(ref a, ref b)
  temp = a
  a = b
  b = temp
  return
endfunction
` as const;

const LEN = `
function len(A)
  return 0
endfunction
` as const;

const ABS = `
function abs(x)
  if x >= 0 then
    return x
  else 
    return -x
  endif
endfunction
` as const;

const FLOOR = `
function floor(x)
  r = x % 1
  if r < 0 then
    r = r + 1
  endif
  return x - r
endfunction
` as const;

const CEIL = `
function ceil(x)
  return -floor(-x)
endfunction
` as const;

const GCD = `
function gcd(a, b)
  a = abs(a)
  b = abs(b)
  while b != 0 do
    tmp = b
    b = a % b
    a = tmp
  endwhile
  return a
endfunction
` as const;

const LN = `
function ln(x)
  LN2 = 0.6931471805599453
  k = 0
  while x > 1.5 do
    x = x / 2
    k = k + 1
  endwhile

  while x < 0.75 do
    x = x * 2
    k = k - 1
  endwhile

  z = (x - 1) / (x + 1)
  term = z
  total = 0
  
  n = 1
  while n <= 40 do
    total = total + (term / n)
    term = term * z * z
    n = n + 2
  endwhile

  return 2 * total + k * LN2
endfunction
` as const;

const LOG = `
function log(x, n)
  return ln(x) / ln(n)
endfunction
` as const;

const SIN = `
function sin(x)
  PI = 3.141592653589793
  x = x - 2 * PI * floor(x / (2 * PI))
  if x > PI then
    x = x - 2 * PI
  endif

  term = x
  total = x

  for n = 1 to 15 do
    term = term * (-x * x / ((2 * n) * (2 * n + 1)))
    total = total + term
  endfor

  return total
endfunction
` as const;

const COS = `
function cos(x)
  PI = 3.141592653589793
  return sin(x + PI / 2)
endfunction
` as const;

const TAN = `
function tan(x)
  return sin(x) / cos(x)
endfunction
` as const;

export const PRELUDE = [
  SWAP,
  LEN,
  ABS,
  FLOOR,
  CEIL,
  GCD,
  LN,
  LOG,
  SIN,
  COS,
  TAN,
].join("\n\n");
