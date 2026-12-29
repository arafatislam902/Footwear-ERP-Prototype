/* Double-entry journal. Every module posts here; all statements are derived from it.
   Journal: { id, d, t:type, r:reference, n:narration, l:[[account, debit, credit, party?]] } */
const Fin = (() => {
  const A = { CASH: '1010', AR: '1310', RM: '1410', WIP: '1420', FG: '1430', VATIN: '1510', ADV: '1520', AP: '2010', GRNI: '2020', VATOUT: '2110', SAL: '2210', XCR: '2310', CAP: '3010', RE: '3020', RETAIL: '4010', WHOLE: '4020', DISC: '4090', SRET: '4095', COGS: '5010', LABS: '5110', OHABS: '5120', DLAB: '5130', VAR: '5140', ADJ: '5150', DMG: '5160', SALEXP: '6010', DEP: '6090' };
  let bal = new Map(), party = new Map();
  const apply = j => { for (const [a, dr, cr, p] of j.l) { const v = (dr || 0) - (cr || 0); bal.set(a, (bal.get(a) || 0) + v); if (p) party.set(a + '|' + p, (party.get(a + '|' + p) || 0) + v); } };
  const rebuild = () => { bal = new Map(); party = new Map(); for (const j of S.journal || []) apply(j); };
  const acc = id => DB.get('accounts', id);
  const debitNature = id => ['Assets', 'Expenses'].includes(acc(id)?.type);
  function post({ d, t, r, n, l }) {
    l = l.filter(x => Math.abs(x[1] || 0) > 0.00005 || Math.abs(x[2] || 0) > 0.00005).map(x => { const o = [x[0], U.r4(x[1] || 0), U.r4(x[2] || 0)]; if (x[3]) o.push(x[3]); return o; });
    if (!l.length) return null;
    const diff = U.sum(l, x => x[1]) - U.sum(l, x => x[2]);
    if (Math.abs(diff) > 0.01) throw new Error(`Unbalanced journal ${t} ${r}: ${diff}`);
    const j = { id: DB.next('JE', d), d: d || U.now(), t, r: r || '', n: n || '', l };
    S.journal.push(j); apply(j); return j;
  }
  /* Post the mirror image of every entry of a document (used when a document is cancelled). */
  function reverse(ref, types, d, note) { for (const j of S.journal.filter(j => j.r === ref && types.includes(j.t))) post({ d, t: 'Reversal', r: ref, n: note, l: j.l.map(x => [x[0], x[2], x[1], x[3]]) }); }
  const natural = (id, v) => debitNature(id) ? v : -v;
  const balance = id => natural(id, bal.get(id) || 0);
  const partyBal = (id, p) => natural(id, party.get(id + '|' + p) || 0);
  function movement(from, to, opt = {}) { // account → {dr, cr}
    const m = new Map();
    for (const j of S.journal) { if (!U.inRange(j.d, from, to)) continue; if (opt.skipClose && j.t === 'Closing') continue; for (const [a, dr, cr] of j.l) { const o = m.get(a) || m.set(a, { dr: 0, cr: 0 }).get(a); o.dr += dr || 0; o.cr += cr || 0; } }
    return m;
  }
  const ledger = (a, from, to, p) => {
    let open = 0; const rows = []; const list = S.journal.map((j, i) => [j, i]).filter(([j]) => j.l.some(x => x[0] === a && (!p || x[3] === p))).sort((x, y) => x[0].d < y[0].d ? -1 : x[0].d > y[0].d ? 1 : x[1] - y[1]);
    for (const [j] of list) for (const x of j.l) { if (x[0] !== a || (p && x[3] !== p)) continue; const v = natural(a, (x[1] || 0) - (x[2] || 0)); if (from && j.d.slice(0, 10) < from) open += v; else if (!to || j.d.slice(0, 10) <= to) rows.push({ d: j.d, j: j.id, t: j.t, r: j.r, n: j.n, p: x[3], dr: x[1] || 0, cr: x[2] || 0, v }); }
    let b = open; for (const r of rows) r.b = (b += r.v); return { open, rows, close: b };
  };
  const cashAccounts = () => S.accounts.filter(a => a.cash);
  function pnl(from, to) {
    const m = movement(from, to), v = id => { const x = m.get(id); return x ? natural(id, x.dr - x.cr) : 0; };
    const inc = S.accounts.filter(a => a.type === 'Income'), exp = S.accounts.filter(a => a.type === 'Expenses');
    const line = a => ({ id: a.id, name: a.name, v: v(a.id) });
    const revenue = inc.filter(a => a.grp === 'Sales').map(line), other = inc.filter(a => a.grp !== 'Sales').map(line);
    const cogs = line(acc(A.COGS));
    const factory = exp.filter(a => a.grp === 'Manufacturing' && a.id !== A.COGS).map(line), opex = exp.filter(a => a.grp !== 'Manufacturing').map(line);
    const net = U.sum(revenue, x => x.v), gross = net - cogs.v, fac = U.sum(factory, x => x.v), op = U.sum(opex, x => x.v), oth = U.sum(other, x => x.v);
    return { revenue, other, cogs, factory, opex, netSales: net, gross, factoryTotal: fac, opexTotal: op, otherTotal: oth, net: gross - fac - op + oth };
  }
  function balanceSheet(to) {
    const m = movement(null, to), v = a => { const x = m.get(a.id); return x ? natural(a.id, x.dr - x.cr) : 0; };
    const sec = t => S.accounts.filter(a => a.type === t).map(a => ({ id: a.id, name: a.name, grp: a.grp, v: v(a) })).filter(x => Math.abs(x.v) > 0.5);
    const assets = sec('Assets'), liabilities = sec('Liabilities'), equity = sec('Equity');
    equity.push({ name: 'Profit for the period', grp: 'Equity', v: pnl(null, to).net });
    return { assets, liabilities, equity, ta: U.sum(assets, x => x.v), tl: U.sum(liabilities, x => x.v), te: U.sum(equity, x => x.v) };
  }
  const CF = { 'Sale': 'Receipts from sales', 'Customer Payment': 'Collections from customers', 'Sales Return': 'Refunds to customers', 'Reversal': 'Cancelled transactions', 'Supplier Payment': 'Payments to suppliers', 'Expense': 'Operating & factory expenses', 'Payroll': 'Salaries & wages', 'Advance': 'Employee advances', 'Asset': 'Purchase of fixed assets', 'Capital': 'Capital & loans', 'Opening': '_open' };
  function cashFlow(from, to) {
    const cash = new Set(cashAccounts().map(a => a.id)); let open = 0; const m = new Map();
    for (const j of S.journal) { const v = U.sum(j.l.filter(x => cash.has(x[0])), x => (x[1] || 0) - (x[2] || 0)); if (!v || Math.abs(v) < .005) continue; if ((from && j.d.slice(0, 10) < from) || j.t === 'Opening') { if (!to || j.d.slice(0, 10) <= to) open += v; continue; } if (to && j.d.slice(0, 10) > to) continue; const k = CF[j.t] || 'Other receipts & payments'; m.set(k, (m.get(k) || 0) + v); }
    const sect = k => k === 'Purchase of fixed assets' ? 'Investing activities' : k === 'Capital & loans' ? 'Financing activities' : 'Operating activities';
    const lines = [...m].map(([name, v]) => ({ name, v, sec: sect(name) })); return { open, lines, net: U.sum(lines, x => x.v), close: open + U.sum(lines, x => x.v) };
  }
  const payAcc = (method, loc) => { const pm = S.settings.payMethods.find(x => x.id === method); if (!pm) return A.CASH; return pm.acc === 'TILL' ? (DB.get('warehouses', loc)?.cash || A.CASH) : pm.acc; };
  const refName = p => !p ? '' : DB.get('suppliers', p)?.company || DB.get('customers', p)?.name || DB.get('employees', p)?.name || p;
  function expense({ d, cat, amount, method, loc, note, vendor }) {
    const c = DB.get('expenseCats', cat), id = DB.next('EXP', d);
    S.expenses.push({ id, d: d || U.now(), cat, amount, method, loc: loc || '', note: note || '', vendor: vendor || '' });
    post({ d, t: 'Expense', r: id, n: note || c.name, l: [[c.acc, amount, 0, loc], [payAcc(method, loc), 0, amount]] }); DB.audit('Expense recorded', id); DB.save(); return id;
  }
  function voucher({ d, type, lines, narration }) {
    const pre = { Payment: 'PV', Receipt: 'RV', Journal: 'JV', Contra: 'CV', Expense: 'EV' }[type], id = DB.next(pre, d);
    S.vouchers.push({ id, d: d || U.now(), type, amount: U.sum(lines, x => x[1]), n: narration, by: S.ui?.user || 'U01' });
    post({ d, t: type === 'Contra' ? 'Contra' : type === 'Expense' ? 'Expense' : 'Voucher', r: id, n: narration, l: lines }); DB.audit(type + ' voucher posted', id); DB.save(); return id;
  }
  return { A, acc, post, reverse, rebuild, balance, partyBal, movement, ledger, cashAccounts, pnl, balanceSheet, cashFlow, payAcc, refName, expense, voucher, natural, debitNature, cashTotal: () => U.sum(cashAccounts(), a => balance(a.id)) };
})();
