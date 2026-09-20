const SWAP = `
function swap(ref a, ref b)
  temp = a
  a = b
  b = temp
  return
end
` as const;

export const PRELUDE = [SWAP].join("\n\n");