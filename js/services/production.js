/* BOM → plan → order → requisition → issue → stages → QC → packing → finished goods */
const Mfg = (() => {
  const A = Fin.A;
  const bom = p => S.boms.find(b => b.p === p && b.status === 'Active');
  const bomCost = b => { const mat = U.sum(b.items, x => x.q * (1 + (x.w || 0) / 100) * Inv.cost(x.m)); return { mat, lab: +b.labor, oh: +b.overhead, total: mat + +b.labor + +b.overhead }; };
  const RMW = () => S.warehouses.filter(w => w.type === 'Raw Material' || w.type === 'Factory');
  const avail = m => U.sum(RMW(), w => Inv.qty(w.id, m));
  const COUNT = ['Pair', 'Piece', 'Sheet']; // whole units only
  function requirement(p, qty) {
    const b = bom(p); if (!b) return [];
    return b.items.map(x => { const net = x.q * qty, raw = U.r2(net * (1 + (x.w || 0) / 100)), need = COUNT.includes(M(x.m).unit) ? Math.ceil(raw) : raw, av = avail(x.m); return { m: x.m, per: x.q, w: x.w || 0, net, need, avail: av, short: Math.max(0, U.r2(need - av)), cost: need * Inv.cost(x.m) }; });
  }
  const stageDefs = route => (DB.get('routes', route)?.stages || S.stages.filter(s => s.on).map(s => s.id)).map(id => DB.get('stages', id)).filter(s => s && s.on);
  function plan({ d, product, qty, month, priority, note }) { const id = DB.next('PLN', d); S.plans.push({ id, d: d || U.now(), product, qty: +qty, month, priority: priority || 'Normal', note: note || '', status: 'Planned' }); DB.audit('Production plan created', id); DB.save(); return id; }
  function create({ d, product, lines, target, priority, unit, supervisor, plan: pl, note }) {
    const id = DB.next('PRO', d), qty = U.sum(Object.values(lines)), b = bom(product), c = bomCost(b), pr = P(product);
    const o = { id, d: d || U.now(), product, lines: Object.fromEntries(Object.entries(lines).filter(x => x[1] > 0)), qty, target, priority: priority || 'Normal', unit: unit || 'Unit 1 – Savar', supervisor: supervisor || '', plan: pl || '', note: note || '', bom: b.id, status: 'Planned', stages: stageDefs(pr.route).map(s => ({ id: s.id, name: s.name, kind: s.kind || '', wt: +s.weight || 1, in: 0, done: 0, rej: 0, rw: 0 })), rejV: {}, qcV: {}, recV: {}, est: { mat: c.mat * qty, lab: c.lab * qty, oh: c.oh * qty }, act: { mat: 0, lab: 0, oh: 0 }, recCost: 0, rec: 0, log: [] };
    S.orders.push(o); if (pl) { const x = DB.get('plans', pl); if (x) { x.status = 'Ordered'; x.order = id; } } log(o, 'Order created', `${qty} pairs planned`, d); DB.audit('Production order created', id); DB.save(); return id;
  }
  const log = (o, t, n, d, by) => o.log.push({ d: d || U.now(), t, n, by: by || (S.ui ? me().name : 'System') });
  function requisition(oid, d) {
    const o = DB.get('orders', oid), id = DB.next('MR', d); S.mrs.push({ id, d: d || U.now(), order: oid, items: requirement(o.product, o.qty).map(x => ({ m: x.m, q: x.need, iss: 0 })), status: 'Pending' });
    o.mr = id; o.status = 'Material Requested'; log(o, 'Material requisition', id, d); DB.audit('Material requisition raised', id); DB.save(); return id;
  }
  /* Issue reduces raw-material stock and moves its value into Work-in-Progress. */
  function issue({ d, mr, lines, by, note }) {
    const r = DB.get('mrs', mr), o = DB.get('orders', r.order), id = DB.next('MI', d); let val = 0; const items = [];
    for (const l of lines) if (l.q > avail(l.m) + 0.001) throw new Error(`Only ${U.qty(avail(l.m))} ${M(l.m).unit} of ${M(l.m).name} available`);
    for (const l of lines) {
      if (!(l.q > 0)) continue; let left = l.q; for (const w of RMW()) { const x = Math.min(left, Inv.qty(w.id, l.m)); if (x > 0) { Inv.move({ d, w: w.id, i: l.m, q: -x, t: 'Production Issue', r: id, n: o.id }); left = U.r4(left - x); } if (left <= 0) break; }
      const c = Inv.cost(l.m); val += l.q * c; items.push({ m: l.m, q: l.q, c }); let ri = r.items.find(x => x.m === l.m); if (!ri) r.items.push(ri = { m: l.m, q: 0, iss: 0 }); ri.iss = U.r4(ri.iss + l.q);
    }
    S.issues.push({ id, d: d || U.now(), mr, order: o.id, items, value: val, by: by || '', note: note || '' }); r.status = r.items.every(x => x.iss >= x.q - 0.01) ? 'Issued' : 'Partially Issued'; o.act.mat += val;
    Fin.post({ d, t: 'Material Issue', r: id, n: 'Issued to ' + o.id, l: [[A.WIP, val, 0], [A.RM, 0, val]] });
    if (r.status === 'Issued' && !o.started) { o.started = d || U.now(); o.status = 'In Production'; o.stages[0].in = o.qty; }
    log(o, 'Materials issued', `${id} · ${U.money(val)}`, d); DB.audit('Materials issued', id); DB.save(); return id;
  }
  const wip = s => s.in - s.done - s.rej;
  const rejected = o => U.sum(o.stages, s => s.rej);
  function progress(o, i, done, rej, d, note) {
    const s = o.stages[i], q = done + rej, share = s.wt / U.sum(o.stages, x => x.wt), b = DB.get('boms', o.bom); s.done += done; s.rej += rej; s.last = d || U.now(); if (o.stages[i + 1]) o.stages[i + 1].in += done;
    const lab = q * b.labor * share, oh = q * b.overhead * share; o.act.lab += lab; o.act.oh += oh;
    Fin.post({ d, t: 'Production Cost', r: o.id, n: `${s.name}: ${q} pairs`, l: [[A.WIP, lab + oh, 0], [A.LABS, 0, lab], [A.OHABS, 0, oh]] });
    log(o, s.name, `${done} completed${rej ? ', ' + rej + ' rejected' : ''}${note ? ' · ' + note : ''}`, d);
  }
  /* Rejections before QC are pinned to a variant so size-wise balances stay right. */
  function stage({ d, order, idx, done = 0, rej = 0, rejVariant, rework = 0, note }) {
    const o = DB.get('orders', order), s = o.stages[idx]; if (done + rej > wip(s)) throw new Error(`Only ${wip(s)} pairs are in ${s.name}`);
    if (rej) o.rejV[rejVariant] = (o.rejV[rejVariant] || 0) + rej; s.rw += rework; progress(o, idx, done, rej, d, [rework ? rework + ' reworked' : '', note].filter(Boolean).join(' · ')); finish(o, d); DB.audit('Stage updated: ' + s.name, order); DB.save();
  }
  const qcLeft = (o, v) => (o.lines[v] || 0) - (o.rejV[v] || 0) - (o.qcV[v] || 0);
  function qc({ d, order, lines, inspector, remarks }) { // lines: [{v, pass, fail, rework, defect}]
    const o = DB.get('orders', order), i = o.stages.findIndex(s => s.kind === 'qc'), pass = U.sum(lines, l => l.pass), fail = U.sum(lines, l => l.fail), rw = U.sum(lines, l => l.rework || 0);
    if (pass + fail > wip(o.stages[i])) throw new Error(`Only ${wip(o.stages[i])} pairs are waiting for inspection`);
    const id = DB.next('QC', d); for (const l of lines) { if (l.pass + l.fail > qcLeft(o, l.v)) throw new Error('Inspected quantity exceeds the balance for ' + Inv.label(l.v)); o.qcV[l.v] = (o.qcV[l.v] || 0) + l.pass; if (l.fail) o.rejV[l.v] = (o.rejV[l.v] || 0) + l.fail; }
    S.qcs.push({ id, d: d || U.now(), order, lines: lines.filter(l => l.pass + l.fail + (l.rework || 0) > 0), pass, fail, rework: rw, inspector: inspector || '', remarks: remarks || '' }); o.stages[i].rw += rw; progress(o, i, pass, fail, d, id); finish(o, d); DB.audit('Finished goods QC', id); DB.save(); return id;
  }
  const lastDone = o => o.stages[o.stages.length - 1].done;
  const fgReady = o => lastDone(o) - o.rec;
  /* QC-approved, packed pairs enter saleable stock at actual cost per pair. */
  function receiveFG({ d, order, lines, wh }) {
    const o = DB.get('orders', order), q = U.sum(Object.values(lines)); if (q > fgReady(o)) throw new Error(`Only ${fgReady(o)} packed pairs are ready to receive`);
    for (const [v, n] of Object.entries(lines)) if (n > (o.qcV[v] || 0) - (o.recV[v] || 0)) throw new Error('Quantity exceeds QC-approved pairs for ' + Inv.label(v));
    const id = DB.next('FGR', d), wipVal = o.act.mat + o.act.lab + o.act.oh - o.recCost, unit = wipVal / (o.qty - rejected(o) - o.rec), val = unit * q; const first = Object.keys(lines).find(v => lines[v] > 0);
    Inv.receiveCost(first, q, val); const items = []; for (const [v, n] of Object.entries(lines)) if (n > 0) { Inv.move({ d, w: wh || 'WH-FG', i: v, q: n, t: 'Production Receipt', r: id, n: o.id }); o.recV[v] = (o.recV[v] || 0) + n; items.push({ v, q: n }); }
    o.rec += q; o.recCost += val; S.fgrs.push({ id, d: d || U.now(), order, wh: wh || 'WH-FG', items, qty: q, unit, value: val }); Fin.post({ d, t: 'Finished Goods', r: id, n: `${q} pairs from ${o.id}`, l: [[A.FG, val, 0], [A.WIP, 0, val]] });
    log(o, 'Finished goods received', `${q} pairs · ${id}`, d); finish(o, d); DB.audit('Finished goods received', id); DB.save(); return id;
  }
  function finish(o, d) {
    const inQC = o.stages.findIndex(s => s.kind === 'qc'); if (o.started && o.status !== 'Completed') o.status = inQC > -1 && wip(o.stages[inQC]) > 0 ? 'Quality Check' : 'In Production';
    if (o.rec + rejected(o) >= o.qty) { o.status = 'Completed'; o.closed = d || U.now(); const left = o.act.mat + o.act.lab + o.act.oh - o.recCost; if (Math.abs(left) > 0.01) Fin.post({ d, t: 'Production Variance', r: o.id, n: 'WIP written off on closing', l: [[A.VAR, Math.max(left, 0), Math.max(-left, 0)], [A.WIP, Math.max(-left, 0), Math.max(left, 0)]] }); log(o, 'Order completed', `${o.rec} good, ${rejected(o)} rejected`, d); }
  }
  function wastage({ d, order, m, q, stage: st, reason }) { const o = DB.get('orders', order), id = DB.next('WST', d); S.wastes.push({ id, d: d || U.now(), order, m, q: +q, stage: st || '', reason: reason || '', value: q * Inv.cost(m) }); log(o, 'Wastage recorded', `${U.qty(q)} ${M(m).unit} ${M(m).name}`, d); DB.save(); return id; }
  const actual = o => o.act.mat + o.act.lab + o.act.oh, estimate = o => o.est.mat + o.est.lab + o.est.oh;
  const unitCost = o => { const g = o.qty - rejected(o); return g > 0 ? actual(o) / g : 0; };
  const inProgress = o => o.started && o.status !== 'Completed' ? o.qty - rejected(o) - o.rec : 0;
  const pct = o => { const w = U.sum(o.stages, s => s.wt); return o.status === 'Completed' ? 100 : Math.floor(U.sum(o.stages, s => s.wt * Math.min(1, (s.done + rejected(o)) / o.qty)) / w * 99 * (o.started ? 1 : 0)); };
  return { bom, bomCost, avail, requirement, stageDefs, plan, create, requisition, issue, wip, rejected, stage, qc, qcLeft, fgReady, receiveFG, wastage, actual, estimate, unitCost, inProgress, pct, lastDone };
})();
