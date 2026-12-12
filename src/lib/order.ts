/**
 * Ordinamento frazionario: `sortOrder` è un Float, quindi spostare una pagina tra due vicine
 * richiede UN solo aggiornamento (punto medio) invece di riscrivere tutti i fratelli.
 */

/** Indici degli elementi di `values` che formano la più lunga sottosequenza strettamente crescente (undefined esclusi). */
function lis(values: (number | undefined)[]): Set<number> {
  const tails: number[] = []; // indici
  const prev: number[] = new Array(values.length).fill(-1);
  for (let i = 0; i < values.length; i++) {
    const v = values[i];
    if (v === undefined) continue;
    let lo = 0, hi = tails.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if ((values[tails[mid]] as number) < v) lo = mid + 1; else hi = mid;
    }
    prev[i] = lo > 0 ? tails[lo - 1] : -1;
    tails[lo] = i;
  }
  const out = new Set<number>();
  let k = tails.length ? tails[tails.length - 1] : -1;
  while (k >= 0) { out.add(k); k = prev[k]; }
  return out;
}

const MIN_GAP = 1e-6;

/**
 * Dato il nuovo ordine (`ids`) e i valori attuali di sortOrder (undefined = pagina che arriva da un altro genitore),
 * restituisce solo i sortOrder da cambiare. Se tra due vicine non c'è più spazio, rinumera tutto (0,1,2…).
 */
export function planOrder(ids: string[], current: Map<string, number | undefined>): Map<string, number> {
  const values = ids.map((id) => current.get(id));
  const keep = lis(values);
  const updates = new Map<string, number>();
  let i = 0;
  let ok = true;
  while (i < ids.length) {
    if (keep.has(i)) { i++; continue; }
    let j = i;
    while (j < ids.length && !keep.has(j)) j++;
    const lo = i > 0 ? (values[i - 1] as number | undefined) : undefined;
    const hi = j < ids.length ? (values[j] as number) : undefined;
    // i valori dei vicini a sinistra possono essere stati appena riassegnati
    const left = i > 0 && !keep.has(i - 1) ? updates.get(ids[i - 1]) : lo;
    const n = j - i;
    for (let k = 0; k < n; k++) {
      let v: number;
      if (left === undefined && hi === undefined) v = k;
      else if (hi === undefined) v = (left as number) + (k + 1);
      else if (left === undefined) v = hi - (n - k);
      else v = left + ((hi - left) * (k + 1)) / (n + 1);
      if (hi !== undefined && left !== undefined && hi - left < MIN_GAP * (n + 1)) ok = false;
      updates.set(ids[i + k], v);
    }
    i = j;
  }
  if (!ok) {
    const all = new Map<string, number>();
    ids.forEach((id, idx) => all.set(id, idx));
    return all;
  }
  return updates;
}
