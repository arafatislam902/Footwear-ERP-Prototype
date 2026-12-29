/* Client-side data store. All collections live in S and persist to localStorage.
   In production, replace DB.load/DB.save and the service functions with API calls. */
let S = {};
const DB = (() => {
  const KEY = 'footwear-erp-v1';
  const cache = {};
  let timer = null, bulk = false;
  const fresh = () => { for (const k in cache) delete cache[k]; Fin.rebuild(); };
  const flush = () => {
    clearTimeout(timer); timer = null;
    try { localStorage.setItem(KEY, JSON.stringify(S)); return true; }
    catch (e) { console.warn('Demo storage unavailable', e.name); if (window.UI && !DB.warned) { DB.warned = true; UI.toast('Browser storage is full or blocked. Changes will last only until this tab is closed.', 'warn'); } return false; }
  };
  return {
    warned: false,
    get bulk() { return bulk; },
    load() {
      let raw = null; try { raw = localStorage.getItem(KEY); } catch (e) { /* storage blocked: run in memory */ }
      if (raw) { try { S = JSON.parse(raw); } catch (e) { S = {}; } }
      // An untouched demo is regenerated each day so "today" figures are never empty.
      if (!S.meta || (!S.meta.touched && S.meta.seeded !== U.today())) { const keep = S.meta && S.ui; this.reset(); if (keep) { S.ui = keep; flush(); } } else fresh();
    },
    reset() { const ui = S.ui; bulk = true; S = {}; fresh(); Seed.build(); bulk = false; if (ui) S.ui = { ...S.ui, lang: ui.lang }; fresh(); flush(); },
    /* Mark a user-made change and persist. */
    save() { if (bulk) return; S.meta.touched = true; clearTimeout(timer); timer = setTimeout(flush, 120); },
    flush,
    get(coll, id) {
      const a = S[coll]; let c = cache[coll];
      if (!c || c.a !== a || c.n !== a.length) { c = cache[coll] = { a, n: a.length, m: new Map(a.map(x => [x.id, x])) }; }
      return c.m.get(id);
    },
    dirty(coll) { delete cache[coll]; },
    name(coll, id) { return this.get(coll, id)?.name ?? id ?? '—'; },
    /* Document numbers: PREFIX-YYMM-0001 */
    next(prefix, d) { const k = prefix + '-' + (d || U.today()).slice(2, 7).replace('-', ''); S.seq[k] = (S.seq[k] || 0) + 1; return `${k}-${String(S.seq[k]).padStart(4, '0')}`; },
    code(coll, prefix, pad = 2) { let n = S[coll].length + 1, id; do id = prefix + String(n++).padStart(pad, '0'); while (this.get(coll, id)); return id; },
    remove(coll, id) { const i = S[coll].findIndex(x => x.id === id); if (i > -1) S[coll].splice(i, 1); delete cache[coll]; this.save(); },
    audit(action, ref) { if (bulk) return; S.audit.unshift({ d: U.now(), u: S.ui.user, a: action, r: ref || '' }); if (S.audit.length > 200) S.audit.length = 200; },
    size() { try { return (localStorage.getItem(KEY) || '').length; } catch (e) { return 0; } },
  };
})();
const P = id => DB.get('products', id);
const V = id => DB.get('variants', id);
const M = id => DB.get('materials', id);
const me = () => DB.get('users', S.ui.user) || S.users[0];
