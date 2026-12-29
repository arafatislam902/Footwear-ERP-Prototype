/* Requisition → PO → GRN → Material QC → Supplier bill → Payment → Return */
const Proc = (() => {
  const A = Fin.A;
  function calc(items, vatPct, other) {
    const gross = U.sum(items, x => x.q * x.price), disc = U.sum(items, x => x.q * x.price * (x.disc || 0) / 100), net = gross - disc, vat = net * (vatPct || 0) / 100;
    return { gross, disc, net, vat, other: +other || 0, total: net + vat + (+other || 0) };
  }
  const poTotal = po => calc(po.items, po.vatPct, po.other);
  function createPR({ d, items, need, note, source, by }) { const id = DB.next('PR', d); S.prs.push({ id, d: d || U.now(), items, need: need || U.addDays(d || U.today(), 7), note: note || '', source: source || 'Store', by: by || S.ui?.user || 'U01', status: 'Pending' }); DB.audit('Requisition created', id); DB.save(); return id; }
  function createPO({ d, supplier, items, vatPct, other, need, note, pr, status }) {
    const id = DB.next('PO', d); S.pos.push({ id, d: d || U.now(), supplier, items: items.map(x => ({ m: x.m, q: +x.q, price: +x.price, disc: +x.disc || 0, rec: 0 })), vatPct: +vatPct || 0, other: +other || 0, need: need || U.addDays(d || U.today(), 7), note: note || '', pr: pr || '', status: status || 'Draft' });
    if (pr) { const r = DB.get('prs', pr); if (r) { r.status = 'Ordered'; r.po = id; } } DB.audit('Purchase order created', id); DB.save(); return id;
  }
  /* Step 1 – goods arrive; they are quarantined on the GRN until inspected. */
  function receive({ d, po, lines, wh, challan }) {
    const id = DB.next('GRN', d), o = DB.get('pos', po); S.grns.push({ id, d: d || U.now(), po, supplier: o.supplier, wh: wh || 'WH-RM', challan: challan || '', items: lines.filter(x => x.q > 0).map(x => ({ m: x.m, q: +x.q, acc: 0, rej: 0 })), status: 'Pending QC' });
    if (o.status === 'Confirmed') o.status = 'Partially Received'; DB.audit('Goods received', id); DB.save(); return id;
  }
  /* Step 2 – inspection; only accepted quantity enters raw-material stock at landed cost. */
  function inspect({ d, grn, lines, inspector, remarks }) {
    const g = DB.get('grns', grn), o = DB.get('pos', g.po), t = poTotal(o), share = t.net ? t.other / t.net : 0; let val = 0;
    for (const l of lines) {
      const gi = g.items.find(x => x.m === l.m), pi = o.items.find(x => x.m === l.m); gi.acc = +l.acc; gi.rej = +l.rej; gi.note = l.note || ''; pi.rec = U.r4(pi.rec + gi.acc);
      const goods = gi.acc * pi.price * (1 - pi.disc / 100); gi.cost = goods * (1 + share); gi.goods = goods; val += gi.cost;
      if (gi.acc > 0) { Inv.receiveCost(l.m, gi.acc, gi.cost); Inv.move({ d, w: g.wh, i: l.m, q: gi.acc, t: 'Purchase', r: grn }); M(l.m).price = pi.price; }
    }
    g.status = g.items.some(x => x.rej > 0) ? 'Accepted with Rejection' : 'Accepted'; g.inspector = inspector || ''; g.remarks = remarks || ''; g.qcd = d || U.now(); g.value = val;
    Fin.post({ d, t: 'Goods Received', r: grn, n: 'Materials accepted from ' + DB.get('suppliers', g.supplier).company, l: [[A.RM, val, 0], [A.GRNI, 0, val]] });
    o.status = o.items.every(x => x.rec >= x.q - 0.001) ? 'Received' : 'Partially Received'; DB.audit('Material QC completed', grn); DB.save();
  }
  /* Step 3 – supplier bill moves the received value into Accounts Payable. */
  function bill({ d, grn, due, ref }) {
    const g = DB.get('grns', grn), o = DB.get('pos', g.po), goods = U.sum(g.items, x => x.goods), vat = goods * o.vatPct / 100, id = DB.next('BILL', d), total = g.value + vat;
    S.bills.push({ id, d: d || U.now(), grn, po: g.po, supplier: g.supplier, goods, other: g.value - goods, vat, total, paid: 0, ret: 0, due: due || U.addDays(d || U.today(), DB.get('suppliers', g.supplier).terms || 30), ref: ref || '', status: 'Unpaid' }); g.bill = id;
    Fin.post({ d, t: 'Supplier Bill', r: id, n: 'Bill against ' + grn, l: [[A.GRNI, g.value, 0], [A.VATIN, vat, 0], [A.AP, 0, total, g.supplier]] }); DB.audit('Supplier bill created', id); DB.save(); return id;
  }
  const open = b => U.r2(b.total - b.paid - b.ret);
  const setStatus = b => { b.status = open(b) <= 0.5 ? 'Paid' : b.paid + b.ret > 0 ? 'Partially Paid' : 'Unpaid'; };
  function pay({ d, supplier, amount, method, bill: bid, note }) {
    const id = DB.next('SPAY', d); let left = amount; const list = S.bills.filter(b => b.supplier === supplier && open(b) > 0).sort((a, b) => (a.id === bid ? -1 : b.id === bid ? 1 : a.d < b.d ? -1 : 1)); const alloc = [];
    for (const b of list) { if (left <= 0) break; const x = Math.min(left, open(b)); b.paid = U.r2(b.paid + x); left -= x; setStatus(b); alloc.push({ b: b.id, a: U.r2(x) }); }
    S.supPays.push({ id, d: d || U.now(), supplier, amount, method, alloc, note: note || '' }); Fin.post({ d, t: 'Supplier Payment', r: id, n: note || 'Payment to ' + DB.get('suppliers', supplier).company, l: [[A.AP, amount, 0, supplier], [Fin.payAcc(method), 0, amount]] }); DB.audit('Supplier paid', id); DB.save(); return id;
  }
  function returnGoods({ d, bill: bid, lines, reason }) {
    const b = DB.get('bills', bid), g = DB.get('grns', b.grn), id = DB.next('PRET', d); let atBill = 0, atAvg = 0, vat = 0; const o = DB.get('pos', b.po);
    for (const l of lines) if (Inv.qty(g.wh, l.m) < l.q) throw new Error(`Only ${U.qty(Inv.qty(g.wh, l.m))} ${M(l.m).unit} of ${M(l.m).name} in stock`);
    for (const l of lines) { const gi = g.items.find(x => x.m === l.m), u = gi.cost / gi.acc; atBill += l.q * u; vat += l.q * gi.goods / gi.acc * o.vatPct / 100; atAvg += l.q * Inv.cost(l.m); gi.ret = (gi.ret || 0) + l.q; Inv.move({ d, w: g.wh, i: l.m, q: -l.q, t: 'Purchase Return', r: id }); }
    const tot = atBill + vat, v = atBill - atAvg; b.ret = U.r2(b.ret + tot); setStatus(b); S.purReturns.push({ id, d: d || U.now(), bill: bid, supplier: b.supplier, items: lines, total: tot, reason: reason || '' });
    Fin.post({ d, t: 'Purchase Return', r: id, n: reason, l: [[A.AP, tot, 0, b.supplier], [A.RM, 0, atAvg], [A.VATIN, 0, vat], [A.VAR, Math.max(-v, 0), Math.max(v, 0)]] }); DB.audit('Purchase return', id); DB.save(); return id;
  }
  const due = s => Fin.partyBal(A.AP, s);
  return { calc, poTotal, createPR, createPO, receive, inspect, bill, open, pay, returnGoods, due };
})();
