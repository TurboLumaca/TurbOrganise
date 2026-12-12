import { planOrder } from "../src/lib/order";
let bad = 0;
const t = (name: string, cond: boolean) => { console.log(cond ? "OK " : "BAD", name); if (!cond) bad++; };
const mk = (ids: string[], vals: (number | undefined)[]) => new Map(ids.map((id, i) => [id, vals[i]]));
const apply = (ids: string[], cur: Map<string, number | undefined>) => {
  const up = planOrder(ids, cur);
  const merged = ids.map((id) => up.get(id) ?? (cur.get(id) as number));
  return { up, ok: merged.every((v, i) => i === 0 || v > merged[i - 1]) };
};
// ordine già consistente → nessun aggiornamento
let r = apply(["a", "b", "c"], mk(["a", "b", "c"], [0, 1, 2]));
t("nessun cambio", r.up.size === 0 && r.ok);
// c spostato in prima posizione → 1 solo aggiornamento
r = apply(["c", "a", "b"], mk(["a", "b", "c"], [0, 1, 2]));
t("spostamento in cima: 1 update", r.up.size === 1 && r.ok);
// a spostato in fondo → 1 update
r = apply(["b", "c", "a"], mk(["a", "b", "c"], [0, 1, 2]));
t("spostamento in fondo: 1 update", r.up.size === 1 && r.ok);
// in mezzo: punto medio
r = apply(["a", "c", "b"], mk(["a", "b", "c"], [0, 1, 2]));
t("scambio vicini: 1 update, ordine valido", r.up.size === 1 && r.ok);
// valori tutti uguali (dati vecchi): si ottiene un ordine valido
r = apply(["c", "a", "b"], mk(["a", "b", "c"], [0, 0, 0]));
t("tutti a 0: ordine valido", r.ok);
// pagina in arrivo da un altro genitore
r = apply(["a", "x", "b"], mk(["a", "x", "b"], [0, undefined, 1]));
t("pagina in arrivo: 1 update tra i vicini", r.up.size === 1 && r.up.get("x")! > 0 && r.up.get("x")! < 1);
// 1000 righe, spostamento di una → 1 update
const ids = Array.from({ length: 1000 }, (_, i) => `r${i}`);
const cur = mk(ids, ids.map((_, i) => i));
const moved = [...ids]; const [x] = moved.splice(900, 1); moved.splice(10, 0, x);
r = apply(moved, cur);
t("1000 righe, uno spostamento → 1 update", r.up.size === 1 && r.ok);
// spazio esaurito → rinumerazione completa e ordine valido
const order = ["a", "b"]; const c = mk(order, [0, 1e-9]);
r = apply(["a", "z", "b"], new Map([...c, ["z", undefined]]));
t("spazio esaurito: ordine comunque valido", r.ok);
process.exit(bad ? 1 : 0);
