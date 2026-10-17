import { RuntimeError } from "./errors.js";

export const RUNTIME = {
  // === values === //
  expectedNumber: (p: { got: string }) => `Expected a number but got ${p.got}`,
  expectedArray: (p: { got: string }) => `Expected an array but got ${p.got}`,
  indexOutOfBounds: (p: { idx: number }) => `Index ${p.idx} out of bounds`,
 
  // === variables, functions and calls === //
  undefinedVariable: (p: { name: string }) => `Undefined variable "${p.name}"`,
  undefinedFunction: (p: { name: string }) => `Function "${p.name}" is undefined`,
  reservedName: (p: { name: string }) => `"${p.name}" is a reserved built-in and cannot be redefined`,
  wrongArgCount: (p: { kind: "Function" | "Method" | "Constructor"; name: string; expected: number; got: number }) =>
    `${p.kind} ${p.name} expected ${p.expected} but got ${p.got}`,
  noReturnValue: (p: { name: string }) => `Function "${p.name}" does not have a return value`,
  missingReturn: (p: { name: string }) => `No return statement specified for function "${p.name}"`,
  byRefNeedsVariable: () => `Only variables and array elements can be passed by reference`,
  notCallable: () => `Only functions and methods can be called, not array elements`,
 
  // === limits === //
  stackDepth: (p: { limit: number }) => `Stack depth limit of ${p.limit} reached, ensure there are no infinite loops`,
  executionLimit: (p: { limit: number }) => `Execution limit of ${p.limit} reached, ensure there are no infinite loops`,
 
  // === classes and objects === //
  unknownClass: (p: { name: string }) => `Class definition for ${p.name} does not exist`,
  thisOutsideClass: () => `"this" can only be used inside a class`,
  cannotAssignThis: () => `Can't assign to "this"`,
  fieldOfNonObject: (p: { field: string; got: string }) => `Can't read field "${p.field}" of ${p.got}`,
  noSuchField: (p: { cls: string; name: string }) => `Class ${p.cls} has no field "${p.name}"`,
  fieldIsMethod: (p: { cls: string; name: string }) => `"${p.name}" is a method of ${p.cls}, not a field`,
  privateField: (p: { cls: string; name: string }) =>
    `Field "${p.name}" of ${p.cls} is private, declare it as "public ${p.name}" to use it outside the class`,
  unassignedField: (p: { name: string }) => `Field "${p.name}" has not been assigned`,
  methodOnNonObject: (p: { name: string; got: string }) => `Can't call method "${p.name}" on ${p.got}`,
  noSuchMethod: (p: { cls: string; name: string }) => `Class ${p.cls} has no method "${p.name}"`,
  methodIsField: (p: { cls: string; name: string }) => `"${p.name}" is a field of ${p.cls}, not a method`,
  privateMethod: (p: { cls: string; name: string }) =>
    `Method "${p.name}" of ${p.cls} is private, declare it as "public function ${p.name}()" to use it outside the class`,
};

export type RuntimeCode = keyof typeof RUNTIME;

export type RuntimeParams<C extends RuntimeCode> =
  Parameters<(typeof RUNTIME)[C]> extends [infer P] ? [params: P] : [];


export function makeError<C extends RuntimeCode>(code: C, ...params: RuntimeParams<C>): RuntimeError {
  const build = RUNTIME[code] as (...args: unknown[]) => string;
  return new RuntimeError(code, build(...params));
}

export function fail<C extends RuntimeCode>(code: C, ...params: RuntimeParams<C>): never {
  throw makeError(code, ...params);
}