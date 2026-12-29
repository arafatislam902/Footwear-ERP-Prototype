/* Lightweight SVG charts with hover tooltips and a built-in table view. */
const Chart = (() => {
  const C = ['var(--s1)', 'var(--s2)', 'var(--s3)', 'var(--s4)', 'var(--s5)', 'var(--s6)'];
  let tip; const show = (e, html) => { if (!tip) { tip = document.createElement('div'); tip.className = 'tip'; document.body.append(tip); } tip.hidden = false; tip.innerHTML = html; I18N.apply(tip); const r = tip.getBoundingClientRect(); tip.style.left = Math.min(e.clientX + 14, innerWidth - r.width - 8) + 'px'; tip.style.top = Math.max(8, e.clientY - r.height - 12) + 'px'; }, hide = () => { if (tip) tip.hidden = true; };
  const nice = m => { if (m <= 0) return 1; const p = 10 ** Math.floor(Math.log10(m)), f = m / p; return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * p; };
  const legend = s => s.length > 1 ? `<div class="lg">${s.map((x, i) => `<span><i style="background:${x.color || C[i]}"></i>${h(x.name)}</span>`).join('')}</div>` : '';
  const fmtOf = o => o.fmt || U.qty;
  function xy(el, o, W) {
    const s = o.series, n = o.labels.length, F = fmtOf(o), H = o.height || 220, pl = 46, pr = 12, pt = 14, pb = 24, st = o.stacked, bars = o.type !== 'line';
    const tot = i => U.sum(s, x => Math.max(0, x.data[i])), max = nice(Math.max(1, ...(st ? o.labels.map((_, i) => tot(i)) : s.flatMap(x => x.data)))), minD = Math.min(0, ...s.flatMap(x => x.data)), min = minD < 0 ? -nice(-minD) : 0;
    const pw = W - pl - pr, ph = H - pt - pb, y = v => pt + ph - (v - min) / (max - min) * ph, bw = pw / n, x = i => bars ? pl + bw * (i + .5) : pl + (n === 1 ? pw / 2 : pw * i / (n - 1));
    let g = ''; for (let k = 0; k <= 4; k++) { const v = min + (max - min) * k / 4; g += `<line class="${Math.abs(v) < 1e-9 ? 'ax' : 'gl'}" x1="${pl}" x2="${W - pr}" y1="${y(v)}" y2="${y(v)}"/><text x="${pl - 7}" y="${y(v) + 4}" text-anchor="end">${U.axis(v)}</text>`; }
    const every = Math.ceil(n / Math.max(1, Math.floor(pw / 46))); o.labels.forEach((l, i) => { if (i % every === 0) g += `<text x="${x(i)}" y="${H - 6}" text-anchor="${!bars && i === 0 ? 'start' : !bars && i === n - 1 ? 'end' : 'middle'}">${h(l)}</text>`; });
    if (bars) {
      const k = st ? 1 : s.length, w = Math.min(24, (bw * .72 - (k - 1) * 2) / k);
      o.labels.forEach((_, i) => { let acc = 0; s.forEach((q, j) => { const v = q.data[i]; if (!v) return; const x0 = st ? x(i) - w / 2 : x(i) - (k * w + (k - 1) * 2) / 2 + j * (w + 2), a = st ? acc : 0, y1 = y(a + v), y0 = y(a), top = Math.min(y0, y1), hh = Math.max(1, Math.abs(y0 - y1) - (st && acc ? 2 : 0)), r = Math.min(4, w / 2, hh); acc += v; const last = !st || s.slice(j + 1).every(z => !z.data[i]); g += last && v > 0 ? `<path fill="${q.color || C[j]}" d="M${x0} ${top + hh}V${top + r}q0-${r} ${r}-${r}h${w - 2 * r}q${r} 0 ${r} ${r}V${top + hh}z"/>` : `<rect fill="${q.color || C[j]}" x="${x0}" y="${top}" width="${w}" height="${hh}"/>`; }); });
      if (k === 1 && !st && n) { const m = s[0].data.indexOf(Math.max(...s[0].data)); if (s[0].data[m] > 0) g += `<text class="v" x="${x(m)}" y="${y(s[0].data[m]) - 5}" text-anchor="middle">${U.axis(s[0].data[m])}</text>`; }
    } else s.forEach((q, j) => { const pts = q.data.map((v, i) => `${x(i)} ${y(v)}`), col = q.color || C[j]; if (s.length === 1) g += `<path d="M${pts.join('L')}L${x(n - 1)} ${y(0)}L${x(0)} ${y(0)}z" fill="${col}" opacity=".1"/>`; g += `<path d="M${pts.join('L')}" fill="none" stroke="${col}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/><circle cx="${x(n - 1)}" cy="${y(q.data[n - 1])}" r="4.500" fill="${col}" stroke="#fff" stroke-width="2"/>`; });
    el.innerHTML = legend(s) + `<svg height="${H}" viewBox="0 0 ${W} ${H}">${g}<g class="hov"></g><rect class="hit" x="${pl}" y="0" width="${pw}" height="${H}" fill="transparent"/></svg>`;
    const hit = el.querySelector('.hit'), hov = el.querySelector('.hov');
    hit.onpointermove = e => { const b = hit.getBoundingClientRect(), f = (e.clientX - b.left) / b.width, i = U.clamp(bars ? Math.floor(f * n) : Math.round(f * (n - 1)), 0, n - 1); hov.innerHTML = bars ? `<rect x="${pl + bw * i}" y="${pt}" width="${bw}" height="${ph}" fill="#17211e" opacity=".05"/>` : `<line x1="${x(i)}" x2="${x(i)}" y1="${pt}" y2="${pt + ph}" stroke="#8b9994"/>` + s.map((q, j) => `<circle cx="${x(i)}" cy="${y(q.data[i])}" r="4.500" fill="${q.color || C[j]}" stroke="#fff" stroke-width="2"/>`).join(''); show(e, `<b>${h(o.tips?.[i] || o.labels[i])}</b>` + s.map((q, j) => `<div><span><i style="background:${q.color || C[j]}"></i>${h(q.name)}</span><b>${F(q.data[i])}</b></div>`).join('')); };
    hit.onpointerleave = () => { hov.innerHTML = ''; hide(); };
  }
  function hbar(el, o) { const s = o.series[0], m = Math.max(1, ...s.data), F = fmtOf(o), t = U.sum(s.data); el.innerHTML = `<div class="hb">${o.labels.map((l, i) => `<span class="nm" title="${h(l)}">${h(l)}</span><span class="tr" data-i="${i}"><i style="width:${Math.max(0, s.data[i] / m * 100)}%"></i></span><span class="vl">${F(s.data[i])}</span>`).join('')}</div>`; el.querySelectorAll('.tr').forEach(r => { r.onpointermove = e => { const i = +r.dataset.i; show(e, `<b>${h(o.labels[i])}</b><div><span>${h(s.name)}</span><b>${F(s.data[i])}</b></div><div><span>Share</span><b>${U.pct(t ? s.data[i] / t * 100 : 0)}</b></div>`); }; r.onpointerleave = hide; }); }
  const table = o => `<div class="tw"><table class="t cmp"><thead><tr><th>${h(o.dim || 'Item')}</th>${o.series.map(s => `<th class="n">${h(s.name)}</th>`).join('')}</tr></thead><tbody>${o.labels.map((l, i) => `<tr><td>${h(o.tips?.[i] || l)}</td>${o.series.map(s => `<td class="n">${fmtOf(o)(s.data[i])}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
  /* Card with title and chart/table toggle. opts: {title, sub, type:'line'|'bar'|'hbar', labels, series:[{name,data}], fmt, stacked} */
  function card(o) {
    const c = document.createElement('section'); c.className = 'card'; c.innerHTML = `<div class="hd"><div><h3>${h(o.title)}</h3>${o.sub ? `<small>${h(o.sub)}</small>` : ''}</div><div class="r"><button class="ibtn" title="Show as table" aria-label="Show as table">${ic('table')}</button></div></div><div class="bd"><div class="ch"></div></div>`;
    const ch = c.querySelector('.ch'), b = c.querySelector('button'); let tbl = false, w = 0;
    const draw = () => { hide(); if (!o.labels.length || !o.series.some(s => s.data.some(v => v))) { ch.innerHTML = UI.empty('No data for this period', 'Change the date range to see figures.'); return; } if (tbl) ch.innerHTML = table(o); else if (o.type === 'hbar') hbar(ch, o); else xy(ch, o, Math.max(240, ch.clientWidth)); };
    b.onclick = () => { tbl = !tbl; b.innerHTML = ic(tbl ? 'chart' : 'table'); b.title = tbl ? 'Show as chart' : 'Show as table'; draw(); };
    setTimeout(() => { if (ch.isConnected && !w) { w = ch.clientWidth; draw(); } }); new ResizeObserver(() => setTimeout(() => { if (ch.clientWidth && ch.clientWidth !== w) { w = ch.clientWidth; draw(); } })).observe(ch); return c;
  }
  return { card, hide };
})();
