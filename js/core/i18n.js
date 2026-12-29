/* English is the source language. Bangla is applied to rendered text by exact phrase match,
   so business records (names, numbers, codes) are never altered. */
const I18N = (() => {
  const D = Object.create(null); let ob;
  const g = s => D[s.toLowerCase()];
  /* A phrase may carry a trailing required mark, colon or count, which is kept. */
  const look = s => { const x = g(s); if (x) return x; const m = /^(.*?)(\s*\*|:|\s*\(\d+\))$/.exec(s); return m && g(m[1]) ? g(m[1]) + m[2] : null; };
  const lang = () => S.ui?.lang || 'en';
  const tr = s => (lang() === 'bn' && look(String(s))) || s;
  function apply(root) {
    if (lang() !== 'bn' || !root) return;
    const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT); let n;
    while ((n = w.nextNode())) { const s = n.nodeValue, k = s.trim(); const t = k && look(k); if (t && n.parentNode?.nodeName !== 'TEXTAREA') n.nodeValue = s.replace(k, () => t); }
    if (root.querySelectorAll) for (const a of ['placeholder', 'title', 'aria-label']) for (const e of [root, ...root.querySelectorAll(`[${a}]`)]) { const v = e.getAttribute?.(a); const t = v && look(v); if (t) e.setAttribute(a, t); }
  }
  function observe() { ob?.disconnect(); if (lang() !== 'bn') return; ob = new MutationObserver(ms => ms.forEach(m => m.addedNodes.forEach(n => { if (n.nodeType === 1) apply(n); else if (n.nodeType === 3) { const k = n.nodeValue.trim(); const t = k && look(k); if (t) n.nodeValue = n.nodeValue.replace(k, () => t); } }))); ob.observe(document.body, { childList: true, subtree: true }); }
  return { load: t => t.trim().split('\n').forEach(l => { const i = l.indexOf('|'); if (i > 0) D[l.slice(0, i).toLowerCase()] = l.slice(i + 1); }), tr, apply, observe, lang, dict: D };
})();
