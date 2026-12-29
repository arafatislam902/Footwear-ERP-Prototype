/* Stock balances per warehouse + movement ledger. Item ids: material ids start with 'RM-', otherwise variant SKU. */
const Inv = (() => {
  const isMat = i => i.startsWith('RM-');
  const VALUED = w => w.type !== 'Damaged';
  const qty = (w, i) => S.stock[w]?.[i] || 0;
  const total = (i, pred = VALUED) => { let t = 0; for (const w of S.warehouses) if (pred(w)) t += qty(w.id, i); return t; };
  const costObj = i => isMat(i) ? M(i) : P(V(i)?.p);
  const cost = i => costObj(i)?.avg || 0;
  const variantsOf = p => S.variants.filter(v => v.p === p);
  const productQty = (p, w) => U.sum(variantsOf(p), v => w ? qty(w, v.id) : total(v.id));
  function move({ d, w, i, q, t, r, n }) {
    if (!q) return; const s = S.stock[w] || (S.stock[w] = {}); const b = U.r4((s[i] || 0) + q);
    if (b < -0.0001) throw new Error(`Insufficient stock for ${label(i)} at ${DB.name('warehouses', w)}`);
    if (b) s[i] = b; else delete s[i];
    const m = { d: d || U.now(), w, i, q: U.r4(q), t, r, b }; if (n) m.n = n; S.moves.push(m);
  }
  /* Moving-average costing. Call BEFORE the inbound move. */
  function receiveCost(i, q, value) {
    const o = costObj(i), mine = isMat(i) ? x => x === i : x => V(x)?.p === o.id; const transit = U.sum(S.transfers.filter(t => t.status === 'In Transit'), t => U.sum(t.items.filter(x => mine(x.v)), x => x.q));
    const have = (isMat(i) ? total(i) : productQty(o.id)) + transit;
    o.avg = have + q > 0 ? (have * (o.avg || 0) + value) / (have + q) : o.avg;
  }
  const label = i => { if (isMat(i)) return M(i)?.name || i; const v = V(i); return v ? `${P(v.p).name} · ${DB.name('colors', v.c)} · ${v.s}` : i; };
  const unit = i => isMat(i) ? M(i)?.unit : 'Pair';
  const value = w => U.sum(Object.entries(S.stock[w] || {}), ([i, q]) => q * cost(i));
  const valueAll = mat => U.sum(S.warehouses.filter(VALUED), w => U.sum(Object.entries(S.stock[w.id] || {}), ([i, q]) => isMat(i) === mat ? q * cost(i) : 0));
  const units = (w, mat = false) => U.sum(Object.entries(S.stock[w] || {}), ([i, q]) => isMat(i) === mat ? q : 0);
  const showrooms = () => S.warehouses.filter(w => w.type === 'Showroom');

  /* Transfer workflow: create (Pending) → dispatch (In Transit) → receive (Received) */
  function transfer({ d, from, to, lines, note, by }) {
    const id = DB.next('TRF', d); const t = { id, d: d || U.now(), from, to, items: Object.entries(lines).filter(x => x[1] > 0).map(([v, q]) => ({ v, q })), note: note || '', by: by || S.ui?.user, status: 'Pending' };
    S.transfers.push(t); DB.audit('Transfer created', id); DB.save(); return t;
  }
  function dispatch(id, d) {
    const t = DB.get('transfers', id); const bad = t.items.find(x => qty(t.from, x.v) < x.q); if (bad) throw new Error(`Only ${U.qty(qty(t.from, bad.v))} available: ${label(bad.v)}`);
    for (const x of t.items) move({ d, w: t.from, i: x.v, q: -x.q, t: 'Transfer Out', r: id }); t.status = 'In Transit'; t.sent = d || U.now(); DB.save();
  }
  function receiveTransfer(id, d) {
    const t = DB.get('transfers', id); for (const x of t.items) move({ d, w: t.to, i: x.v, q: x.q, t: 'Transfer In', r: id });
    t.status = 'Received'; t.recd = d || U.now(); DB.audit('Transfer received', id); DB.save();
  }
  const inTransitValue = () => U.sum(S.transfers.filter(t => t.status === 'In Transit'), t => U.sum(t.items, x => x.q * cost(x.v)));
  function adjust({ d, w, lines, reason, note }) { // lines: [{i, q (signed)}]
    const id = DB.next('ADJ', d); let rm = 0, fg = 0; const items = [];
    for (const { i, q } of lines) if (q < 0 && qty(w, i) + q < 0) throw new Error(`Only ${U.qty(qty(w, i))} available: ${label(i)}`);
    for (const { i, q } of lines) { if (!q) continue; const c = q * cost(i); isMat(i) ? rm += c : fg += c; move({ d, w, i, q, t: reason === 'Damaged' ? 'Damaged' : 'Adjustment', r: id, n: reason }); items.push({ i, q, c: cost(i) }); if (reason === 'Damaged' && q < 0) move({ d, w: 'WH-DMG', i, q: -q, t: 'Damaged', r: id, n: 'From ' + DB.name('warehouses', w) }); }
    const loss = reason === 'Damaged' ? Fin.A.DMG : Fin.A.ADJ;
    Fin.post({ d, t: 'Stock Adjustment', r: id, n: `${reason}${note ? ': ' + note : ''}`, l: [[Fin.A.RM, Math.max(rm, 0), Math.max(-rm, 0)], [Fin.A.FG, Math.max(fg, 0), Math.max(-fg, 0)], [loss, Math.max(-(rm + fg), 0), Math.max(rm + fg, 0)]] });
    S.adjustments.push({ id, d: d || U.now(), w, reason, note: note || '', items, value: rm + fg, by: S.ui?.user || 'U01' }); DB.audit('Stock adjusted', id); DB.save(); return id;
  }
  const lowMaterials = () => S.materials.filter(m => m.status !== 'Inactive' && total(m.id) <= m.min);
  const outVariants = () => S.variants.filter(v => P(v.p)?.status === 'Active' && total(v.id) <= 0);
  const lowVariants = () => S.variants.filter(v => { const t = total(v.id); return P(v.p)?.status === 'Active' && t > 0 && t <= (P(v.p).reorder || 20); });
  return { isMat, qty, total, cost, costObj, move, receiveCost, label, unit, value, valueAll, units, showrooms, variantsOf, productQty, transfer, dispatch, receiveTransfer, inTransitValue, adjust, lowMaterials, outVariants, lowVariants, VALUED };
})();
