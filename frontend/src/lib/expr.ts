// A small, safe math-expression language for AI-described simulations.
// Expressions are parsed into a tree and compiled into closures. Nothing is
// ever passed to eval/Function, only whitelisted functions can be called and
// only declared names can be read, so an expression cannot run code.
//
// Grammar (mirrored in backend/app/expr.py):
//   expr    := or ('?' expr ':' expr)?
//   or      := and ('||' and)*
//   and     := cmp ('&&' cmp)*
//   cmp     := add (('<' | '<=' | '>' | '>=' | '==' | '!=') add)?
//   add     := mul (('+' | '-') mul)*
//   mul     := unary (('*' | '/' | '%') unary)*
//   unary   := ('-' | '+' | '!') unary | power
//   power   := atom (('^' | '**') unary)?
//   atom    := number | name | name '(' args ')' | '(' expr ')'

export const MAX_EXPR_LENGTH = 400;
const MAX_DEPTH = 40;

export const FUNCTIONS: Record<string, { arity: [number, number]; fn: (...a: number[]) => number }> = {
  sin: { arity: [1, 1], fn: Math.sin },
  cos: { arity: [1, 1], fn: Math.cos },
  tan: { arity: [1, 1], fn: Math.tan },
  asin: { arity: [1, 1], fn: Math.asin },
  acos: { arity: [1, 1], fn: Math.acos },
  atan: { arity: [1, 1], fn: Math.atan },
  atan2: { arity: [2, 2], fn: Math.atan2 },
  sqrt: { arity: [1, 1], fn: Math.sqrt },
  abs: { arity: [1, 1], fn: Math.abs },
  exp: { arity: [1, 1], fn: Math.exp },
  log: { arity: [1, 1], fn: Math.log },
  log10: { arity: [1, 1], fn: Math.log10 },
  pow: { arity: [2, 2], fn: Math.pow },
  min: { arity: [1, 8], fn: Math.min },
  max: { arity: [1, 8], fn: Math.max },
  floor: { arity: [1, 1], fn: Math.floor },
  ceil: { arity: [1, 1], fn: Math.ceil },
  round: { arity: [1, 1], fn: Math.round },
  sign: { arity: [1, 1], fn: Math.sign },
  hypot: { arity: [2, 3], fn: Math.hypot },
  clamp: { arity: [3, 3], fn: (x, a, b) => Math.min(Math.max(x, a), b) },
  if: { arity: [3, 3], fn: (c, a, b) => (c ? a : b) },
  step: { arity: [1, 2], fn: (x, edge = 0) => (x >= edge ? 1 : 0) },
  lerp: { arity: [3, 3], fn: (a, b, t) => a + (b - a) * t },
  deg: { arity: [1, 1], fn: (r) => (r * 180) / Math.PI },
  rad: { arity: [1, 1], fn: (d) => (d * Math.PI) / 180 },
};

export const BUILTIN_NAMES: Record<string, number> = { pi: Math.PI, PI: Math.PI, e: Math.E, E: Math.E };

// Own-property checks only: inherited names such as "constructor" or "__proto__" must never resolve.
const own = (o: object, k: string) => Object.prototype.hasOwnProperty.call(o, k);
const isBuiltin = (n: string) => own(BUILTIN_NAMES, n);
const isFunction = (n: string) => own(FUNCTIONS, n);

export class ExprError extends Error {}

type Node =
  | { k: 'num'; v: number }
  | { k: 'name'; n: string }
  | { k: 'call'; n: string; a: Node[] }
  | { k: 'un'; op: string; a: Node }
  | { k: 'bin'; op: string; a: Node; b: Node }
  | { k: 'tern'; c: Node; a: Node; b: Node };

const TOKEN = /\s*(?:(\d+\.?\d*(?:[eE][+-]?\d+)?|\.\d+(?:[eE][+-]?\d+)?)|([A-Za-z_][A-Za-z0-9_]*)|(\*\*|<=|>=|==|!=|&&|\|\||[-+*/%^()<>!?:,]))/y;

function tokenize(src: string): string[] {
  if (src.length > MAX_EXPR_LENGTH) throw new ExprError(`expression longer than ${MAX_EXPR_LENGTH} characters`);
  const out: string[] = [];
  TOKEN.lastIndex = 0;
  let i = 0;
  while (i < src.length) {
    if (/^\s*$/.test(src.slice(i))) break;
    TOKEN.lastIndex = i;
    const m = TOKEN.exec(src);
    if (!m) throw new ExprError(`unexpected character "${src.slice(i).trim()[0]}"`);
    out.push(m[1] ?? m[2] ?? m[3]);
    i = TOKEN.lastIndex;
  }
  return out;
}

export function parse(src: string): Node {
  const t = tokenize(src);
  let p = 0;
  let depth = 0;
  const peek = () => t[p];
  const eat = (s?: string) => {
    const v = t[p];
    if (s !== undefined && v !== s) throw new ExprError(`expected "${s}" but found ${v === undefined ? 'the end' : `"${v}"`}`);
    p++;
    return v;
  };
  const nest = <T>(f: () => T): T => {
    if (++depth > MAX_DEPTH) throw new ExprError('expression nested too deeply');
    try { return f(); } finally { depth--; }
  };
  const expr = (): Node => nest(() => {
    const c = or();
    if (peek() === '?') {
      eat('?');
      const a = expr();
      eat(':');
      return { k: 'tern', c, a, b: expr() };
    }
    return c;
  });
  const chain = (next: () => Node, ops: string[]) => (): Node => {
    let a = next();
    while (ops.includes(peek())) {
      const op = eat();
      a = { k: 'bin', op, a, b: next() };
    }
    return a;
  };
  const unary = (): Node => nest(() => {
    if (peek() === '-' || peek() === '+' || peek() === '!') return { k: 'un', op: eat(), a: unary() };
    return power();
  });
  const mul = chain(unary, ['*', '/', '%']);
  const add = chain(mul, ['+', '-']);
  const cmp = (): Node => {
    const a = add();
    if (['<', '<=', '>', '>=', '==', '!='].includes(peek())) return { k: 'bin', op: eat(), a, b: add() };
    return a;
  };
  const and = chain(cmp, ['&&']);
  const or = chain(and, ['||']);
  function power(): Node {
    const a = atom();
    if (peek() === '^' || peek() === '**') {
      eat();
      return { k: 'bin', op: '^', a, b: unary() };
    }
    return a;
  }
  function atom(): Node {
    const v = peek();
    if (v === undefined) throw new ExprError('expression ended unexpectedly');
    if (v === '(') {
      eat('(');
      const e = expr();
      eat(')');
      return e;
    }
    if (/^[\d.]/.test(v)) {
      eat();
      const n = parseFloat(v);
      if (!Number.isFinite(n)) throw new ExprError(`bad number "${v}"`);
      return { k: 'num', v: n };
    }
    if (/^[A-Za-z_]/.test(v)) {
      eat();
      if (peek() === '(') {
        if (!isFunction(v)) throw new ExprError(`unknown function "${v}"`);
        const f = FUNCTIONS[v];
        eat('(');
        const a: Node[] = [];
        if (peek() !== ')') {
          a.push(expr());
          while (peek() === ',') { eat(','); a.push(expr()); }
        }
        eat(')');
        if (a.length < f.arity[0] || a.length > f.arity[1]) throw new ExprError(`${v}() takes ${f.arity[0] === f.arity[1] ? f.arity[0] : `${f.arity[0]}–${f.arity[1]}`} argument(s)`);
        return { k: 'call', n: v, a };
      }
      return { k: 'name', n: v };
    }
    throw new ExprError(`unexpected "${v}"`);
  }
  if (!t.length) throw new ExprError('empty expression');
  const tree = expr();
  if (p < t.length) throw new ExprError(`unexpected "${t[p]}"`);
  return tree;
}

/** Names an expression reads (to check them against what is declared). */
export function namesIn(node: Node, out = new Set<string>()): Set<string> {
  switch (node.k) {
    case 'name': out.add(node.n); break;
    case 'call': node.a.forEach((a) => namesIn(a, out)); break;
    case 'un': namesIn(node.a, out); break;
    case 'bin': namesIn(node.a, out); namesIn(node.b, out); break;
    case 'tern': namesIn(node.c, out); namesIn(node.a, out); namesIn(node.b, out); break;
  }
  return out;
}

export type Scope = Record<string, number>;
export type Compiled = (s: Scope) => number;

function compileNode(n: Node): Compiled {
  switch (n.k) {
    case 'num': { const v = n.v; return () => v; }
    case 'name': {
      const name = n.n;
      if (isBuiltin(name)) { const v = BUILTIN_NAMES[name]; return () => v; }
      return (s) => {
        const v = own(s, name) ? s[name] : undefined;
        if (typeof v !== 'number') throw new ExprError(`unknown name "${name}"`);
        return v;
      };
    }
    case 'call': {
      const f = FUNCTIONS[n.n].fn;
      const args = n.a.map(compileNode);
      if (n.n === 'if') { const [c, a, b] = args; return (s) => (c(s) ? a(s) : b(s)); }
      return (s) => f(...args.map((a) => a(s)));
    }
    case 'un': {
      const a = compileNode(n.a);
      if (n.op === '-') return (s) => -a(s);
      if (n.op === '!') return (s) => (a(s) ? 0 : 1);
      return a;
    }
    case 'tern': {
      const c = compileNode(n.c), a = compileNode(n.a), b = compileNode(n.b);
      return (s) => (c(s) ? a(s) : b(s));
    }
    case 'bin': {
      const a = compileNode(n.a), b = compileNode(n.b);
      switch (n.op) {
        case '+': return (s) => a(s) + b(s);
        case '-': return (s) => a(s) - b(s);
        case '*': return (s) => a(s) * b(s);
        case '/': return (s) => a(s) / b(s);
        case '%': return (s) => a(s) % b(s);
        case '^': return (s) => Math.pow(a(s), b(s));
        case '<': return (s) => +(a(s) < b(s));
        case '<=': return (s) => +(a(s) <= b(s));
        case '>': return (s) => +(a(s) > b(s));
        case '>=': return (s) => +(a(s) >= b(s));
        case '==': return (s) => +(a(s) === b(s));
        case '!=': return (s) => +(a(s) !== b(s));
        case '&&': return (s) => (a(s) ? b(s) : 0);
        case '||': return (s) => (a(s) || b(s));
      }
    }
  }
  throw new ExprError('unsupported expression');
}

/** Parse, check names against `known`, and compile. Numbers compile to constants. */
export function compile(src: string | number, known?: Set<string>): Compiled {
  if (typeof src === 'number') return () => src;
  const tree = parse(src);
  if (known) {
    for (const n of namesIn(tree)) if (!isBuiltin(n) && !known.has(n)) throw new ExprError(`unknown name "${n}"`);
  }
  return compileNode(tree);
}

/** "{speed:1} m/s" → text with expressions filled in. */
export function compileTemplate(tpl: string, known?: Set<string>): (s: Scope) => string {
  const parts: (string | { f: Compiled; digits: number })[] = [];
  const re = /\{([^{}]+?)(?::(\d))?\}/g;
  let last = 0;
  for (const m of tpl.matchAll(re)) {
    parts.push(tpl.slice(last, m.index));
    parts.push({ f: compile(m[1], known), digits: m[2] ? +m[2] : 2 });
    last = m.index! + m[0].length;
  }
  parts.push(tpl.slice(last));
  return (s) => parts.map((p) => {
    if (typeof p === 'string') return p;
    const v = p.f(s);
    return Number.isFinite(v) ? v.toFixed(p.digits) : '—';
  }).join('');
}

/** Syntax/name check without compiling (used by schema validation). Returns an error message or null. */
export function checkExpr(src: string | number, known: Set<string>): string | null {
  try {
    compile(src, known);
    return null;
  } catch (e) {
    return (e as Error).message;
  }
}

export function checkTemplate(tpl: string, known: Set<string>): string | null {
  try {
    compileTemplate(tpl, known);
    return null;
  } catch (e) {
    return (e as Error).message;
  }
}
