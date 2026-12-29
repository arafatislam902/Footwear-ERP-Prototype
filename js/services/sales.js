/* POS + wholesale invoicing, returns, exchanges, collections. All invoice amounts are whole Taka. */
const Sales = (() => {
  const A = Fin.A, R = Math.round;
  function totals(items, idisc = 0, vatPct = 0) {
    const gross = U.sum(items, x => x.q * x.p), ds = U.sum(items, x => x.ds || 0), net = Math.max(0, gross - ds - idisc), vat = R(net * vatPct / 100);
    return { gross, ds, idisc, net, vat, total: net + vat };
  }
  function checkout({ d, type = 'POS', loc, cust = 'C-WALK', by, items, idisc = 0, vatPct = 0, pays = [], so, note }) {
    for (const [v, l] of U.group(items, x => x.v)) { const q = U.sum(l, x => x.q); if (Inv.qty(loc, v) < q) throw new Error(`Only ${Inv.qty(loc, v)} in stock: ${Inv.label(v)}`); }
    const t = totals(items, idisc, vatPct), paid = U.sum(pays, x => x.a), due = t.total - paid; if (due > 0 && cust === 'C-WALK') throw new Error('Select a registered customer to sell on credit.'); if (due < 0) throw new Error('Payment is more than the invoice total.');
    const id = DB.next(type === 'POS' ? 'INV' : 'WSI', d), when = d || U.now(); let cogs = 0;
    const its = items.map(x => { const c = Inv.cost(x.v); cogs += c * x.q; return { v: x.v, q: x.q, p: x.p, ds: x.ds || 0, c: U.r4(c) }; });
    for (const x of its) Inv.move({ d, w: loc, i: x.v, q: -x.q, t: 'Sale', r: id });
    const inv = { id, d: when, type, loc, cust, by, items: its, gross: t.gross, disc: t.ds + idisc, idisc, vatPct, vat: t.vat, total: t.total, pays: pays.filter(x => x.a > 0), paid, due, status: due > 0 ? (paid ? 'Partial' : 'Due') : 'Paid' }; if (so) inv.so = so; if (note) inv.note = note; S.invoices.push(inv);
    Fin.post({ d, t: 'Sale', r: id, n: (type === 'POS' ? 'POS sale' : 'Wholesale invoice') + ' – ' + DB.name('customers', cust), l: [...inv.pays.map(p => [p.m === 'Exchange Credit' ? A.XCR : Fin.payAcc(p.m, loc), p.a, 0]), [A.AR, due, 0, cust], [A.DISC, inv.disc, 0], [type === 'POS' ? A.RETAIL : A.WHOLE, 0, t.gross, loc], [A.VATOUT, 0, t.vat]] });
    Fin.post({ d, t: 'Cost of Sale', r: id, n: 'COGS', l: [[A.COGS, cogs, 0, loc], [A.FG, 0, cogs]] });
    if (!DB.bulk) DB.audit(type === 'POS' ? 'POS sale completed' : 'Wholesale invoice created', id); DB.save(); return inv;
  }
  const netLine = (inv, x) => { const base = U.sum(inv.items, i => i.q * i.p - i.ds), l = x.q * x.p - x.ds; return base ? l - inv.idisc * l / base : 0; };
  /* Refund value for q units of an invoice line, including its share of invoice discount and VAT. */
  const refundOf = (inv, idx, q) => { const x = inv.items[idx], n = netLine(inv, x) * q / x.q; return { net: n, vat: n * inv.vatPct / 100 }; };
  function returnSale({ d, inv: iid, lines, method, reason, exchange }) { // lines [{idx,q,cond}]
    const inv = DB.get('invoices', iid), id = DB.next(exchange ? 'EXC' : 'SRET', d); let net = 0, vat = 0, good = 0, bad = 0; const items = [];
    for (const l of lines) { const x = inv.items[l.idx]; if (l.q > x.q - (x.rq || 0)) throw new Error('Return quantity exceeds quantity sold.'); }
    for (const l of lines) {
      if (!l.q) continue; const x = inv.items[l.idx], r = refundOf(inv, l.idx, l.q); net += r.net; vat += r.vat; x.rq = (x.rq || 0) + l.q; const c = x.c * l.q; items.push({ v: x.v, q: l.q, p: x.p, cond: l.cond, amt: R(r.net + r.vat) });
      if (l.cond === 'Damaged') { bad += c; Inv.move({ d, w: 'WH-DMG', i: x.v, q: l.q, t: 'Sales Return', r: id, n: 'Damaged' }); } else { good += c; Inv.receiveCost(x.v, l.q, c); Inv.move({ d, w: inv.loc, i: x.v, q: l.q, t: 'Sales Return', r: id }); }
    }
    const total = R(net + vat); net = total - vat; const offDue = exchange ? 0 : Math.min(inv.due, total), cash = total - offDue; inv.due -= offDue; inv.ret = (inv.ret || 0) + total; if (inv.items.every(x => x.rq === x.q)) inv.status = 'Returned'; else if (!inv.due && inv.status !== 'Paid') inv.status = 'Paid';
    S.returns.push({ id, d: d || U.now(), inv: iid, loc: inv.loc, cust: inv.cust, items, net, vat, total, method: exchange ? 'Exchange Credit' : cash ? method : 'Adjusted with due', reason: reason || '', kind: exchange ? 'Exchange' : 'Return', cost: good + bad });
    Fin.post({ d, t: 'Sales Return', r: id, n: `${exchange ? 'Exchange' : 'Return'} against ${iid}`, l: [[A.SRET, net, 0, inv.loc], [A.VATOUT, vat, 0], [A.AR, 0, offDue, inv.cust], [exchange ? A.XCR : Fin.payAcc(method, inv.loc), 0, cash], [A.FG, good, 0], [A.DMG, bad, 0], [A.COGS, 0, good + bad, inv.loc]] });
    DB.audit(exchange ? 'Exchange return' : 'Sales return', id); DB.save(); return S.returns[S.returns.length - 1];
  }
  /* Exchange = return into credit + new invoice settled with that credit and any difference. */
  function exchange({ inv: iid, lines, items, method, reason }) {
    const inv = DB.get('invoices', iid), credit = R(U.sum(lines, l => { const r = refundOf(inv, l.idx, l.q); return r.net + r.vat; })), t = totals(items, 0, inv.vatPct), diff = t.total - credit;
    for (const x of items) if (Inv.qty(inv.loc, x.v) + U.sum(lines.filter(l => inv.items[l.idx].v === x.v && l.cond !== 'Damaged'), l => l.q) < x.q) throw new Error('Replacement size is out of stock: ' + Inv.label(x.v));
    const ret = returnSale({ inv: iid, lines, reason, exchange: true }), use = Math.min(ret.total, t.total), pays = [{ m: 'Exchange Credit', a: use }]; if (diff > 0) pays.push({ m: method, a: t.total - use });
    const ni = checkout({ type: 'POS', loc: inv.loc, cust: inv.cust, by: me().name, items, vatPct: inv.vatPct, pays, note: 'Exchange for ' + iid }); ret.newInv = ni.id;
    if (ret.total > use) { Fin.post({ t: 'Sales Return', r: ret.id, n: 'Exchange difference refunded', l: [[A.XCR, ret.total - use, 0], [Fin.payAcc(method, inv.loc), 0, ret.total - use]] }); ret.refund = ret.total - use; } DB.save(); return { ret, inv: ni };
  }
  function voidInvoice(id, reason) {
    const inv = DB.get('invoices', id); if (inv.items.some(x => x.rq)) throw new Error('This invoice already has a return and cannot be cancelled.'); if (S.custPays.some(p => p.alloc.some(a => a.i === id))) throw new Error('A later payment is allocated to this invoice.');
    for (const x of inv.items) { Inv.receiveCost(x.v, x.q, x.c * x.q); Inv.move({ w: inv.loc, i: x.v, q: x.q, t: 'Sale Cancelled', r: id }); } 
    const cg = U.sum(inv.items, x => x.c * x.q), sale = S.journal.find(j => j.r === id && j.t === 'Sale'); Fin.post({ t: 'Reversal', r: id, n: 'Cancelled: ' + reason, l: sale.l.map(x => [x[0], x[2], x[1], x[3]]) }); Fin.post({ t: 'Cost of Sale', r: id, n: 'COGS reversed', l: [[A.FG, cg, 0], [A.COGS, 0, cg, inv.loc]] });
    inv.status = 'Cancelled'; inv.due = 0; inv.void = reason; if (inv.so) { const s = DB.get('sos', inv.so); if (s) s.status = 'Cancelled'; } DB.audit('Invoice cancelled', id); DB.save();
  }
  function collect({ d, cust, amount, method, inv: iid, note, loc }) {
    const id = DB.next('CPAY', d); let left = amount; const alloc = [];
    for (const v of S.invoices.filter(x => x.cust === cust && x.due > 0).sort((a, b) => a.id === iid ? -1 : b.id === iid ? 1 : a.d < b.d ? -1 : 1)) { if (left <= 0) break; const x = Math.min(left, v.due); v.due -= x; v.paid += x; left -= x; v.status = v.due > 0 ? 'Partial' : 'Paid'; alloc.push({ i: v.id, a: x }); }
    S.custPays.push({ id, d: d || U.now(), cust, amount, method, alloc, note: note || '' }); Fin.post({ d, t: 'Customer Payment', r: id, n: note || 'Received from ' + DB.name('customers', cust), l: [[Fin.payAcc(method, loc), amount, 0], [A.AR, 0, amount, cust]] }); DB.audit('Customer payment received', id); DB.save(); return id;
  }
  function order({ d, cust, wh, items, idisc, vatPct, date, note }) { const id = DB.next('SO', d); S.sos.push({ id, d: d || U.now(), cust, wh, items, idisc: +idisc || 0, vatPct: +vatPct || 0, need: date || '', note: note || '', status: 'Confirmed' }); DB.audit('Sales order created', id); DB.save(); return id; }
  /* Delivering an order issues stock, raises the invoice and creates a challan. */
  function deliver({ d, so, pays = [], carrier, vehicle, by }) {
    const o = DB.get('sos', so), inv = checkout({ d, type: 'WS', loc: o.wh, cust: o.cust, by: by || 'Sales Desk', items: o.items, idisc: o.idisc, vatPct: o.vatPct, pays, so }), id = DB.next('DC', d);
    S.deliveries.push({ id, d: d || U.now(), so, inv: inv.id, cust: o.cust, carrier: carrier || 'Own Transport', vehicle: vehicle || '', qty: U.sum(o.items, x => x.q), status: 'In Transit' }); o.status = 'Delivered'; o.inv = inv.id; DB.save(); return { inv, id };
  }
  const due = c => Fin.partyBal(A.AR, c), active = () => S.invoices.filter(i => i.status !== 'Cancelled');
  const lineNet = netLine; const revenue = i => i.gross - i.disc; const costOf = i => U.sum(i.items, x => x.q * x.c);
  return { totals, checkout, refundOf, returnSale, exchange, voidInvoice, collect, order, deliver, due, active, lineNet, revenue, costOf };
})();
