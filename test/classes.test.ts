import { describe, expect, it } from "vitest";
import { run, type Frame } from "../src/index.js";


const final = (src: string) => run(src).at(-1)!.env;
const assigns = (frames: Frame[]) => frames.flatMap((f) => (f.event.kind === "assign" ? [f.event] : []));
const kinds = (frames: Frame[]) => frames.map((f) => f.event.kind);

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


// ====== Methods ====== //

const COUNTER =
`class Counter
  count
  step

  constructor(start, step)
    this.count = start
    this.step = step
  endconstructor
  
  function inc()
    this.count = this.count + this.step
    return this.count
  endfunction
  
  function get()
    return this.count
  endfunction
  
  function add(n)
    this.count = this.count + n
    return this.count
  endfunction
endclass
`;

const ACC = 
`class Acc
  total

  constructor()
    this.total = 0
  endconstructor

  function addTwice(n)
    this.add(n)
    this.add(n)
    return this.total
  endfunction

  function add(n)
    this.total = this.total + n
    return this.total
  endfunction
endclass
`;

describe("method calls", () => {
  it("calls a method as an expression and as a statement", () => {
    const env = final(COUNTER + "c = new Counter(0, 2)\nc.inc()\nx = c.inc()\ny = c.get()");
    expect(env.x).toBe(4);
    expect(env.y).toBe(4);
  });
 
  it("changes the original, not a copy", () => {
    const env = final(COUNTER + "c = new Counter(10, 1)\nc.add(5)");
    expect(env.c).toEqual({ kind: "object", cls: "Counter", fields: { count: 15, step: 1 } });
  });
 
  it("aliases see the change", () => {
    const env = final(COUNTER + "a = new Counter(0, 1)\nb = a\nb.inc()\nx = a.get()");
    expect(env.x).toBe(1);
  });
 
  it("passes arguments, including expressions", () => {
    const env = final(COUNTER + "c = new Counter(1, 1)\nn = 3\nx = c.add(n * 2)");
    expect(env.x).toBe(7);
  });
 
  it("works on objects held in arrays and in fields", () => {
    const src = COUNTER +
    `class Box
      public inner
      constructor(c)
        this.inner = c
      endconstructor
    endclass

    ps = [new Counter(0, 1), new Counter(5, 1)]
    ps[1].inc()
    x = ps[1].get()
    b = new Box(new Counter(7, 1))
    b.inner.inc()
    y = b.inner.get()
    `;
    const env = final(src);
    expect(env.x).toBe(6);
    expect(env.y).toBe(8);
  });
 
  it("methods can call other methods on this", () => {
    const src = ACC + "a = new Acc()\nx = a.addTwice(4)";
    expect(final(src).x).toBe(8);
  });
 
  it("a method's own variables do not leak into the caller", () => {
    const src = 
    `class T
      function f()
        local = 5
        return local
      endfunction
    endclass

    t = new T()
    x = t.f()`;
    const env = final(src);
    expect(env.x).toBe(5);
    expect(env.local).toBeUndefined();
  });
 
  it("a private method is rejected from outside but fine from inside", () => {
    const src = 
    `class A
      private function hidden()
        return 1
      endfunction
      
      function shown()
        return this.hidden()
      endfunction
    endclass
    
    a = new A()
    x = a.shown()`;
    
    expect(final(src).x).toBe(1);
    expect(() => run(src.replace("x = a.shown()", "x = a.hidden()"))).toThrow(/private/);
  });
 
  it("another instance of the same class can use private members (class-private)", () => {
    const src = 
    `class P
      v
      
      constructor(v)
        this.v = v
      endconstructor
      
      private function secret()
        return this.v
      endfunction
      
      function bigger(o)
        return this.v > o.v
      endfunction
      
      function peek(o)
        return o.secret()
      endfunction
    endclass
    
    a = new P(5)
    b = new P(3)
    x = a.bigger(b)
    y = a.peek(b)`;
    const env = final(src);
    expect(env.x).toBe(1);
    expect(env.y).toBe(3);
  });
 
  it("emits a return event named after the method, at the depth of the call", () => {
    const frames = run(COUNTER + "c = new Counter(0, 1)\nc.get()");
    const ret = frames.find((f) => f.event.kind === "return")!;
    expect(ret.event).toMatchObject({ kind: "return", name: "get", value: 0 });
    expect(ret.memory.stackDepth).toBe(1);
  });
 
  it("a method named swap does not trigger the swap instrumentation", () => {
    const src = 
    `class S
      a
      b
    
      constructor()
        this.a = 1
        this.b = 2
      endconstructor
    
      function swap()
        t = this.a
        this.a = this.b
        this.b = t
        return 0
      endfunction
    endclass
    
    s = new S()
    s.swap()`;
    const frames = run(src);
    expect(kinds(frames)).not.toContain("swap");
    expect(frames.at(-1)!.env.s).toMatchObject({ fields: { a: 2, b: 1 } });
  });
 
  it("builtin swap still works on fields reached through this", () => {
    const src = 
    `class Sorter
      data
    
      constructor(d)
        this.data = d
      endconstructor
    
      function swapFirst()
        swap(this.data[0], this.data[1])
        return 0
      endfunction
    endclass
    
    arr = [3, 1, 2]
    s = new Sorter(arr)
    s.swapFirst()`;
    const frames = run(src);
    expect(frames.at(-1)!.env.arr).toEqual([1, 3, 2]);
    expect(kinds(frames)).toContain("swap");
  });
 
  it("recursion through methods hits the depth limit instead of crashing", () => {
    const src = 
    `class R
      function loop()
        return this.loop()
      endfunction
    endclass
    
    r = new R()
    r.loop()`;
    expect(() => run(src)).toThrow(/Stack depth limit/);
  });
 
  it("objects can be passed to functions that call methods on them", () => {
    const src = COUNTER + "function bump(c)\nc.inc()\nreturn 0\nendfunction\nk = new Counter(0, 3)\nbump(k)\nx = k.get()";
    expect(final(src).x).toBe(3);
  });
 
  describe("errors the checker cannot see (receiver is a variable)", () => {
    const c = COUNTER + "c = new Counter(0, 1)\n";
    it("method on a non-object", () => {
      expect(() => run("x = 3\nx.foo()")).toThrow(/Can't call method "foo" on a number/);
    });
    it("unknown method", () => {
      expect(() => run(c + "c.nope()")).toThrow(/no method "nope"/);
    });
    it("wrong argument count", () => {
      expect(() => run(c + "c.get(1)")).toThrow(/expected 0 but got 1/);
    });
    it("calling a field", () => {
      expect(() => run(c + "c.count()")).toThrow(/field/);
    });
  });
});