// =========== AST Types =========== //

export type Binary = | "+" | "-" | "*" | "/" | "%" | "^";
export type Bool   = | "<" | ">" | "<=" | ">=" | "==" | "!=";
export type Logic  = | "and" | "or";
export type Unary  = "-" | "not";
export type Direction = | "TO" | "DOWNTO";

export type Args = Expr[];
export type Param = { name: string; byRef: boolean };
export type Params = Param[];

export type Accessor =
| { kind: "Field"; name: string; }
| { kind: "Index"; index: Expr };

export type Root = { kind: "This" } | { kind: "Name"; name: string };
export type Target = { root: Root; path: Accessor[]; line: number };

export type Call = { kind: "Call"; callee: Target; args: Args; line: number };

export type Expr = 
  | { kind: "Number"; value: number }
  | { kind: "Array"; elements: Expr[] }
  | { kind: "Path"; target: Target }
  | { kind: "Binary"; op: Binary | Bool | Logic; left: Expr; right: Expr }
  | { kind: "Unary"; op: Unary; operand: Expr }
  | { kind: "New"; name: string; args: Args; line: number }
  | Call;

export type Stmt =
  | { kind: "Assign"; target: Target; value: Expr; line: number }
  | { kind: "If"; condition: Expr; thenBranch: Stmt[]; elseBranch: Stmt[] | null; line: number }
  | { kind: "While"; condition: Expr; block: Stmt[]; line: number }
  | { kind: "For"; name: string; from: Expr; dir: Direction; to: Expr; block: Stmt[]; line: number }
  | { kind: "Return"; value: Expr | undefined; line: number }
  | Call;

export type FunctionDef = { kind: "Function"; name: string; params: Params; block: Stmt[]; line: number };

export type Access = "public" | "private";
export type FieldDef = { kind: "Field"; name: string; access: Access; line: number };
export type MethodDef = { kind: "Method"; access: Access; fn: FunctionDef };
export type ConstructorDef = { kind: "Constructor"; params: Params; block: Stmt[]; line: number };
export type ClassDef = {
  kind: "Class"; name: string; 
  fields: FieldDef[]; ctor: ConstructorDef | null; methods: MethodDef[];
  line: number;
};

export type Program = (Stmt | FunctionDef | ClassDef)[];

// ======= Interpreter Types ======= //

export interface GraphNode {
  id: string;
  value: number;
}

export interface GraphEdge {
  from: string;
  to: string;
  weight?: number;
}

export type Structure = 
  | { kind: "array"; id: string; name: string; values: Value[] };
  // | { kind: "graph"; id: string; name: string; nodes: GraphNode[]; edges: GraphEdge[] };

export type FrameEvent =
  | { kind: "assign"; name: string; value: Value; location?: Location }
  | { kind: "return"; name: string; value: Value }
  | { kind: "branch"; taken: boolean }
  | { kind: "compare"; a: number; b: number; result: boolean; aLocation?: Location; bLocation?: Location; }
  | { kind: "swap"; a: number; b: number; aLocation?: Location; bLocation?: Location; }
  | { kind: "visit"; nodeId: string }
  | { kind: "end"; };

export type Location = { structureId: string, indices: number[] }

export interface Counters {
  comparisons: number;
  swaps: number;
  visits: number;
}

export const COUNTERS_DEFAULT: Counters = {
  comparisons: 0,
  swaps: 0,
  visits: 0
} as const;

export type ObjectValue = { kind: "object"; cls: string; fields: Record<string, Value> };

export type Value = number | Value[] | ObjectValue;

export type Env = Map<string, Value>;
export type FunctionMap = Map<string, FunctionDef>;
export type ClassMap = Map<string, ClassDef>;

export type Ref = { get(): Value; set(v: Value): void, location?: Location };
export type RefEnv = Map<string, Ref>;

export interface Scope {
  env: Env;
  refs: RefEnv;
  depth: number;
  // only set when within a class
  self?: ObjectValue;
}

export interface Memory {
  stackDepth: number;
  arrayCells: number;
  // TODO: add graph cells
}

export const MEMORY_DEFAULTS: Memory = {
  stackDepth: 0,
  arrayCells: 0,
} as const;

export type SessionStats = Counters & { arrayCells: number };

export interface Frame {
  line: number;
  event: FrameEvent;
  structures: Structure[];
  env: Record<string, Value>;
  counters: Counters;
  memory: Memory;
  timestampMs: number;
}