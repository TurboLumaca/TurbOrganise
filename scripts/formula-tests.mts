import { evalFormula } from "../src/components/db/formula";
const props: Record<string, unknown> = { Prezzo: 12.5, "Quantità": 4, Nome: "Mario", Fatto: true, Scadenza: "2026-12-20" };
const p = (n: string) => (props[n] ?? null) as never;
const cases: [string, unknown][] = [
  ['prop("Prezzo") * prop("Quantità")', 50],
  ['round(prop("Prezzo") / 3, 2)', 4.17],
  ['concat("Ciao ", prop("Nome"))', "Ciao Mario"],
  ['if(prop("Fatto"), "Sì", "No")', "Sì"],
  ['prop("Quantità") > 3 and not prop("Fatto")', false],
  ['length(prop("Nome")) + 1', 6],
  ['dateBetween(prop("Scadenza"), "2026-12-12", "days")', 8],
  ['max(1, 7, 3)', 7],
  ['"a" + 1', "a1"],
];
let bad = 0;
for (const [e, want] of cases) {
  const { value, error } = evalFormula(e, p);
  const ok = JSON.stringify(value) === JSON.stringify(want);
  if (!ok) bad++;
  console.log(ok ? "OK " : "BAD", e, "=>", value, error || "");
}
console.log(evalFormula('prop("x" +', p));
process.exit(bad);
