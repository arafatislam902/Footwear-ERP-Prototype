/* Attendance, advances and monthly payroll. */
const HR = (() => {
  const A = Fin.A;
  const factory = e => ['WH-FC', 'WH-RM'].includes(e.loc);
  const gross = e => e.basic + e.house + e.medical + e.transport;
  const advDue = id => Fin.partyBal(A.ADV, id);
  const att = (id, k) => S.attendance[k]?.[id] || '';
  function advance({ d, emp, amount, method, note }) { const id = DB.next('ADV', d); S.advances.push({ id, d: d || U.now(), emp, amount, method, note: note || '' }); Fin.post({ d, t: 'Advance', r: id, n: 'Advance to ' + DB.name('employees', emp), l: [[A.ADV, amount, 0, emp], [Fin.payAcc(method), 0, amount]] }); DB.audit('Employee advance', id); DB.save(); return id; }
  function calc(e, k) {
    const a = att(e.id, k), days = +U.monthEnd(k).slice(8), abs = [...a].filter(c => c === 'A').length, g = gross(e), dA = Math.round(g / days * abs), ot = Math.round((e.otRate || 0) * (e.ot || 0)), adv = Math.min(Math.max(0, Math.round(advDue(e.id))), Math.round(g * .25));
    return { emp: e.id, gross: g, abs, absent: dA, ot, adv, net: g - dA + ot - adv };
  }
  /* Generates the sheet and books the liability; payment is a separate step. */
  function run(k, d = k < U.ym(U.today()) ? U.monthEnd(k) + 'T18:00' : U.now()) {
    const id = 'PAY-' + k.slice(2).replace('-', ''), emps = S.employees.filter(e => e.status === 'Active' && e.join <= U.monthEnd(k)), lines = emps.map(e => calc(e, k)); let fac = 0, adm = 0; lines.forEach((l, i) => { const x = l.gross - l.absent + l.ot; factory(emps[i]) ? fac += x : adm += x; });
    const net = U.sum(lines, l => l.net); S.payrolls.push({ id, k, d: d || U.now(), lines, net, status: 'Unpaid' });
    Fin.post({ d, t: 'Payroll Accrual', r: id, n: 'Salary for ' + U.ymLabel(k), l: [[A.DLAB, fac, 0], [A.SALEXP, adm, 0], [A.SAL, 0, net], ...lines.filter(l => l.adv).map(l => [A.ADV, 0, l.adv, l.emp])] }); DB.audit('Payroll generated', id); DB.save(); return id;
  }
  function pay(id, method, d) { const p = DB.get('payrolls', id); Fin.post({ d, t: 'Payroll', r: id, n: 'Salary paid for ' + U.ymLabel(p.k), l: [[A.SAL, p.net, 0], [Fin.payAcc(method), 0, p.net]] }); p.status = 'Paid'; p.paidOn = d || U.now(); p.method = method; DB.audit('Payroll paid', id); DB.save(); }
  return { gross, advDue, att, advance, calc, run, pay, factory };
})();
