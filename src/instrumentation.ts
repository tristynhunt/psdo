import type { Counters } from "./types.js"

export interface InstrumentationEntry {
  counters?: Partial<Counters>;
  event?: Record<string, unknown>;
}

export const INSTRUMENTATION: Record<string, InstrumentationEntry> = {
  swap: {
    counters: { swaps: 1 },
    event: { kind: "swap", a: "$arg0", b: "$arg1", aLocation: "$argLoc0", bLocation: "$argLoc1" }
  }
}