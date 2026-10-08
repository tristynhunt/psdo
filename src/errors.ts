export interface Diagnostic {
  message: string;
  line: number;
}

export class CompileError extends Error {
  readonly diagnostics: Diagnostic[];

  constructor(diagnostics: Diagnostic[]) {
    const seen = new Set<string>();
    const unique = diagnostics.filter(d => {
      const key = `${d.line}:${d.message}`;
      return seen.has(key) ? false : (seen.add(key), true);
    });
    const sorted = unique.sort((a, b) => a.line - b.line);
    super(sorted.map(d => `${d.message} (line ${d.line})`).join("\n"));
    this.name = "CompileError";
    this.diagnostics  = sorted;
  }
}