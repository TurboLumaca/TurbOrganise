/**
 * Formula semplice per le proprietà di database, valutata senza eval.
 * Sintassi: prop("Nome"), numeri, "testo", true/false, + - * / %, confronti (== != < <= > >=),
 * and/or/not, parentesi e funzioni: if, concat, round, floor, ceil, abs, min, max, sum,
 * length, upper, lower, contains, empty, now, today, dateBetween(a, b, "days"|"hours"|"months"|"years"),
 * format, toNumber.
 */
export type FormulaValue = number | string | boolean | null | Date | FormulaValue[];

type Tok = { t: "num" | "str" | "id" | "op" | "(" | ")" | ","; v: string };

function tokenize(src: string): Tok[] {
  const out: Tok[] = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (/\s/.test(c)) { i++; continue; }
    if (/[0-9.]/.test(c)) {
      let j = i;
      while (j < src.length && /[0-9.]/.test(src[j])) j++;
      out.push({ t: "num", v: src.slice(i, j) });
      i = j;
      continue;
    }
    if (c === '"' || c === "'" || c === "“" || c === "”") {
      const close = c === "“" ? "”" : c;
      let j = i + 1;
      let s = "";
      while (j < src.length && src[j] !== close && !(close === '"' && src[j] === "”")) {
        if (src[j] === "\\" && j + 1 < src.length) { s += src[j + 1]; j += 2; continue; }
        s += src[j++];
      }
      if (j >= src.length) throw new Error("Testo senza virgolette di chiusura");
      out.push({ t: "str", v: s });
      i = j + 1;
      continue;
    }
    if (/[A-Za-zÀ-ÿ_]/.test(c)) {
      let j = i;
      while (j < src.length && /[A-Za-zÀ-ÿ_0-9]/.test(src[j])) j++;
      out.push({ t: "id", v: src.slice(i, j) });
      i = j;
      continue;
    }
    const two = src.slice(i, i + 2);
    if (["==", "!=", "<=", ">=", "&&", "||"].includes(two)) { out.push({ t: "op", v: two }); i += 2; continue; }
    if ("+-*/%<>!".includes(c)) { out.push({ t: "op", v: c }); i++; continue; }
    if (c === "(" || c === ")" || c === ",") { out.push({ t: c, v: c }); i++; continue; }
    throw new Error(`Carattere non valido: ${c}`);
  }
  return out;
}

type Node =
  | { k: "lit"; v: FormulaValue }
  | { k: "call"; name: string; args: Node[] }
  | { k: "bin"; op: string; a: Node; b: Node }
  | { k: "un"; op: string; a: Node };

function parse(tokens: Tok[]): Node {
  let p = 0;
  const peek = () => tokens[p];
  const eat = (t?: string, v?: string) => {
    const tok = tokens[p];
    if (!tok || (t && tok.t !== t) || (v && tok.v !== v)) throw new Error("Formula non valida");
    p++;
    return tok;
  };
  const isOp = (...ops: string[]) => peek()?.t === "op" && ops.includes(peek().v) || (peek()?.t === "id" && ops.includes(peek().v));
  const bin = (next: () => Node, ops: string[]) => () => {
    let left = next();
    while (isOp(...ops)) {
      let op = eat().v;
      if (op === "and") op = "&&";
      if (op === "or") op = "||";
      left = { k: "bin", op, a: left, b: next() };
    }
    return left;
  };
  const primary = (): Node => {
    const tok = peek();
    if (!tok) throw new Error("Formula incompleta");
    if (tok.t === "num") { p++; return { k: "lit", v: Number(tok.v) }; }
    if (tok.t === "str") { p++; return { k: "lit", v: tok.v }; }
    if (tok.t === "(") { p++; const e = or(); eat(")"); return e; }
    if (tok.t === "op" && (tok.v === "-" || tok.v === "!")) { p++; return { k: "un", op: tok.v, a: primary() }; }
    if (tok.t === "id") {
      p++;
      if (tok.v === "true" || tok.v === "false") return { k: "lit", v: tok.v === "true" };
      if (tok.v === "not") return { k: "un", op: "!", a: primary() };
      eat("(");
      const args: Node[] = [];
      if (peek()?.t !== ")") {
        args.push(or());
        while (peek()?.t === ",") { p++; args.push(or()); }
      }
      eat(")");
      return { k: "call", name: tok.v.toLowerCase(), args };
    }
    throw new Error("Formula non valida");
  };
  const mul = bin(primary, ["*", "/", "%"]);
  const add = bin(mul, ["+", "-"]);
  const cmp = bin(add, ["<", "<=", ">", ">=", "==", "!="]);
  const and = bin(cmp, ["&&", "and"]);
  const or = bin(and, ["||", "or"]);
  const tree = or();
  if (p < tokens.length) throw new Error("Formula non valida");
  return tree;
}

const num = (v: FormulaValue) => (v instanceof Date ? v.getTime() : typeof v === "number" ? v : Number(v ?? 0));
const str = (v: FormulaValue): string => {
  if (v === null || v === undefined) return "";
  if (v instanceof Date) return v.toLocaleDateString("it-IT");
  if (Array.isArray(v)) return v.map(str).join(", ");
  if (typeof v === "number") return Number.isInteger(v) ? String(v) : String(Math.round(v * 1e6) / 1e6);
  return String(v);
};
const truthy = (v: FormulaValue) => !(v === null || v === false || v === 0 || v === "" || (Array.isArray(v) && v.length === 0));
const asDate = (v: FormulaValue) => (v instanceof Date ? v : typeof v === "string" && v ? new Date(v) : typeof v === "number" ? new Date(v) : null);

function evaluate(n: Node, prop: (name: string) => FormulaValue): FormulaValue {
  if (n.k === "lit") return n.v;
  if (n.k === "un") {
    const a = evaluate(n.a, prop);
    return n.op === "-" ? -num(a) : !truthy(a);
  }
  if (n.k === "bin") {
    if (n.op === "&&") return truthy(evaluate(n.a, prop)) && truthy(evaluate(n.b, prop));
    if (n.op === "||") return truthy(evaluate(n.a, prop)) || truthy(evaluate(n.b, prop));
    const a = evaluate(n.a, prop);
    const b = evaluate(n.b, prop);
    switch (n.op) {
      case "+": return typeof a === "string" || typeof b === "string" ? str(a) + str(b) : num(a) + num(b);
      case "-": return num(a) - num(b);
      case "*": return num(a) * num(b);
      case "/": return num(b) === 0 ? null : num(a) / num(b);
      case "%": return num(b) === 0 ? null : num(a) % num(b);
      case "==": return str(a) === str(b);
      case "!=": return str(a) !== str(b);
      case "<": return num(a) < num(b);
      case "<=": return num(a) <= num(b);
      case ">": return num(a) > num(b);
      case ">=": return num(a) >= num(b);
    }
  }
  if (n.k === "call") {
    if (n.name === "prop") return prop(str(evaluate(n.args[0], prop)));
    if (n.name === "if") return truthy(evaluate(n.args[0], prop)) ? evaluate(n.args[1], prop) : n.args[2] ? evaluate(n.args[2], prop) : null;
    const args = n.args.map((a) => evaluate(a, prop));
    const flat = args.flatMap((a) => (Array.isArray(a) ? a : [a]));
    switch (n.name) {
      case "concat": return args.map(str).join("");
      case "round": { const d = Math.pow(10, num(args[1] ?? 0)); return Math.round(num(args[0]) * d) / d; }
      case "floor": return Math.floor(num(args[0]));
      case "ceil": return Math.ceil(num(args[0]));
      case "abs": return Math.abs(num(args[0]));
      case "min": return flat.length ? Math.min(...flat.map(num)) : null;
      case "max": return flat.length ? Math.max(...flat.map(num)) : null;
      case "sum": return flat.reduce<number>((acc, v) => acc + num(v), 0);
      case "length": return Array.isArray(args[0]) ? args[0].length : str(args[0]).length;
      case "upper": return str(args[0]).toUpperCase();
      case "lower": return str(args[0]).toLowerCase();
      case "contains": return Array.isArray(args[0]) ? args[0].map(str).includes(str(args[1])) : str(args[0]).includes(str(args[1]));
      case "empty": return !truthy(args[0]);
      case "tonumber": return Number(str(args[0]).replace(",", ".")) || 0;
      case "format": return str(args[0]);
      case "now": return new Date();
      case "today": { const d = new Date(); d.setHours(0, 0, 0, 0); return d; }
      case "datebetween": {
        const a = asDate(args[0]);
        const b = asDate(args[1]);
        if (!a || !b) return null;
        const ms = a.getTime() - b.getTime();
        const unit = str(args[2] ?? "days");
        if (unit.startsWith("hour") || unit.startsWith("or")) return Math.trunc(ms / 3.6e6);
        if (unit.startsWith("month") || unit.startsWith("mes")) return (a.getFullYear() - b.getFullYear()) * 12 + a.getMonth() - b.getMonth();
        if (unit.startsWith("year") || unit.startsWith("ann")) return a.getFullYear() - b.getFullYear();
        return Math.trunc(ms / 864e5);
      }
    }
    throw new Error(`Funzione sconosciuta: ${n.name}`);
  }
  return null;
}

const cache = new Map<string, Node>();

export function evalFormula(expr: string, prop: (name: string) => FormulaValue): { value: FormulaValue; error?: string } {
  if (!expr?.trim()) return { value: null };
  try {
    let tree = cache.get(expr);
    if (!tree) {
      tree = parse(tokenize(expr));
      cache.set(expr, tree);
    }
    return { value: evaluate(tree, prop) };
  } catch (e) {
    return { value: null, error: (e as Error).message };
  }
}

export function formatFormulaValue(v: FormulaValue): string {
  if (typeof v === "boolean") return v ? "✓" : "✗";
  return str(v);
}
