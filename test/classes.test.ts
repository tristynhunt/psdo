import { describe, expect, it } from "vitest";
import { run, type Frame } from "../src/index.js";


const final = (src: string) => run(src).at(-1)!.env;
const assigns = (frames: Frame[]) => frames.flatMap((f) => (f.event.kind === "assign" ? [f.event] : []));

const POINT =
`class Point
  public x
  public y
  constructor(x, y)
    this.x = x
    this.y = y
  endconstructor
endclass
`;

describe("new, constructors, and public fields", () => {
  it("builds an object from the constructor", () => {
    const env = final(POINT + "p = new Point(3, 4)\na = p.x\nb = p.y");
    expect(env.p).toEqual({ kind: "object", cls: "Point", fields: { x: 3, y: 4 } });
    expect(env.a).toBe(3);
    expect(env.b).toBe(4);
  });
 
  it("lets a class be used before it is defined", () => {
    const env = final("p = new Point(6, 7)\na = p.x\nb= p.y\n" + POINT);
    expect(env.a).toBe(6);
    expect(env.b).toBe(7);
  });
 
  it("builds an object from a class with no constructor", () => {
    expect(final("class Marker\nendclass\nm = new Marker()").m).toEqual({ kind: "object", cls: "Marker", fields: {} });
  });
 
  it("aliases objects like arrays", () => {
    const env = final(POINT + "a = new Point(1, 2)\nb = a\nb.x = 9\nx = a.x");
    expect(env.x).toBe(9);
  });
 
  it("shares an object passed to a function", () => {
    const src = POINT + "function setX(p)\n  p.x = 7\n  return 0\nendfunction\np = new Point(1, 2)\nsetX(p)\nx = p.x";
    expect(final(src).x).toBe(7);
  });
 
  it("nests objects and reads through them", () => {
    const src = POINT + "class Line\n    public a\n    public b\n    constructor(a, b)\n        this.a = a\n        this.b = b\n    endconstructor\nendclass\nl = new Line(new Point(1, 2), new Point(3, 4))\nv = l.b.y";
    expect(final(src).v).toBe(4);
  });
 
  it("reads a field of an object stored in an array", () => {
    expect(final(POINT + "ps = [new Point(1, 2), new Point(5, 6)]\nv = ps[1].x").v).toBe(5);
  });
 
  it("writes into an array held by a field, with a location and a dotted name", () => {
    const src = 
    `class Box
      public items
      constructor()
        this.items = [0, 0, 0]
      endconstructor
    endclass
    b = new Box()
    b.items[1] = 5
    `;
    const frames = run(src);
    expect(frames.at(-1)!.env.b).toEqual({ kind: "object", cls: "Box", fields: { items: [0, 5, 0] } });
    const write = assigns(frames).find((e) => e.name === "b.items");
    expect(write?.location?.indices).toEqual([1]);
  });
 
  it("names a constructor's field writes after the field", () => {
    const names = assigns(run(POINT + "p = new Point(3, 4)")).map((e) => e.name);
    expect(names).toEqual(["this.x", "this.y", "p"]);
  });
 
  it("passes a field by reference", () => {
    expect(final(POINT + "p = new Point(1, 2)\nswap(p.x, p.y)").p).toEqual({ kind: "object", cls: "Point", fields: { x: 2, y: 1 } });
  });
 
  it("rejects private fields from outside the class", () => {
    const src = 
    `class Safe
      secret
      constructor(s)
        this.secret = s
      endconstructor
    endclass
    c = new Safe(1)
    `;
    expect(() => run(src + "x = c.secret")).toThrow(/private/);
    expect(() => run(src + "c.secret = 2")).toThrow(/private/);
  });
 
  it("never creates a field that was not declared", () => {
    expect(() => run(POINT + "p = new Point(1, 2)\nx = p.z")).toThrow(/no field "z"/);
    expect(() => run(POINT + "p = new Point(1, 2)\np.z = 1")).toThrow(/no field "z"/);
  });
 
  it("explains reading a field of a non-object", () => {
    expect(() => run("x = 3\ny = x.foo")).toThrow(/Can't read field "foo" of a number/);
  });
 
  it("does not allow arithmetic on an object", () => {
    expect(() => run(POINT + "p = new Point(1, 2)\nx = p + 1")).toThrow(/Expected a number but got an object \(Point\)/);
  });
});