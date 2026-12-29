/* Shared helpers: formatting, dates (Asia/Dhaka), CSV, collections. */
const U = (() => {
  const TZ = 'Asia/Dhaka';
  const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const nf0 = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 });
  const nf2 = new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const sym = () => S.settings?.symbol || '৳'; // set in Settings
  const nfq = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 });
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const zero = n => (Math.abs(n) < 0.005 ? 0 : n);
  const money = (n, dec) => { n = zero(+n || 0); const a = Math.abs(n); return (n < 0 ? '−' : '') + sym() + (dec ? nf2 : nf0).format(a); };
  const compact = n => {
    n = zero(+n || 0); const a = Math.abs(n), s = n < 0 ? '−' : '';
    if (a >= 1e7) return s + sym() + (a / 1e7).toFixed(2) + ' Cr';
    if (a >= 1e5) return s + sym() + (a / 1e5).toFixed(2) + ' L';
    return s + sym() + nf0.format(a);
  };
  const axis = n => { const a = Math.abs(n), s = n < 0 ? '−' : ''; return a >= 1e7 ? s + +(a / 1e7).toFixed(1) + 'Cr' : a >= 1e5 ? s + +(a / 1e5).toFixed(1) + 'L' : a >= 1e4 ? s + +(a / 1e3).toFixed(1) + 'K' : s + nf0.format(a); };
  const qty = n => nfq.format(zero(+n || 0));
  const pct = (n, d = 1) => (isFinite(n) ? (+n).toFixed(d) : '0.0') + '%';

  /* Business timestamps are stored as Dhaka-local 'YYYY-MM-DDTHH:mm' strings. */
  const now = () => new Intl.DateTimeFormat('sv-SE', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date()).replace(' ', 'T');
  const today = () => now().slice(0, 10);
  const addDays = (iso, n) => { const d = new Date(iso.slice(0, 10) + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
  const diffDays = (a, b) => Math.round((Date.parse(b.slice(0, 10)) - Date.parse(a.slice(0, 10))) / 864e5);
  const date = iso => iso ? `${iso.slice(8, 10)}-${iso.slice(5, 7)}-${iso.slice(0, 4)}` : '—';
  const time = iso => { if (!iso || iso.length < 16) return ''; let h = +iso.slice(11, 13); const m = iso.slice(14, 16); return `${String(h % 12 || 12).padStart(2, '0')}:${m} ${h < 12 ? 'AM' : 'PM'}`; };
  const dt = iso => iso ? `${date(iso)} ${time(iso)}`.trim() : '—';
  const dshort = iso => `${iso.slice(8, 10)} ${MON[+iso.slice(5, 7) - 1]}`;
  const ym = iso => iso.slice(0, 7);
  const ymLabel = k => `${MON[+k.slice(5, 7) - 1]} ${k.slice(2, 4)}`;
  const addMonths = (k, n) => { let y = +k.slice(0, 4), m = +k.slice(5, 7) - 1 + n; y += Math.floor(m / 12); m = ((m % 12) + 12) % 12; return `${y}-${String(m + 1).padStart(2, '0')}`; };
  const monthEnd = k => addDays(addMonths(k, 1) + '-01', -1);
  const dow = iso => new Date(iso.slice(0, 10) + 'T00:00:00Z').getUTCDay();
  const fyStart = iso => { const m = +(S.settings?.fyStartMonth || 7), y = +iso.slice(0, 4); return `${+iso.slice(5, 7) >= m ? y : y - 1}-${String(m).padStart(2, '0')}-01`; };
  const inRange = (d, f, t) => (!f || d.slice(0, 10) >= f) && (!t || d.slice(0, 10) <= t);

  const sum = (a, f) => { let s = 0; for (const x of a) s += f ? +f(x) || 0 : +x || 0; return s; };
  const group = (a, f) => { const m = new Map(); for (const x of a) { const k = f(x); (m.get(k) || m.set(k, []).get(k)).push(x); } return m; };
  const tally = (a, k, v) => { const m = new Map(); for (const x of a) { const key = k(x); m.set(key, (m.get(key) || 0) + (+v(x) || 0)); } return m; };
  const uniq = a => [...new Set(a)];
  const r2 = n => Math.round((n + Number.EPSILON) * 100) / 100;
  const r4 = n => Math.round(n * 1e4) / 1e4;
  const clamp = (n, a, b) => Math.max(a, Math.min(b, n));
  const initials = n => String(n || '?').replace(/^(Md\.|Mst\.|Engr\.)\s*/, '').split(/\s+/).slice(0, 2).map(x => x[0]).join('').toUpperCase();

  const download = (name, text, mime = 'text/csv;charset=utf-8') => {
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type: mime })); a.download = name;
    document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  };
  const csv = (name, head, rows) => {
    // Leading apostrophe guards against spreadsheet formula injection from free-text fields.
    const q = v => { let s = String(v ?? ''); if (typeof v === 'string' && /^[=+@\t]/.test(s)) s = "'" + s; return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
    download(`${name}-${date(today())}.csv`, '\ufeff' + [head, ...rows].map(r => r.map(q).join(',')).join('\r\n'));
  };
  const words = n => { // Bangladeshi numbering (crore / lakh)
    n = Math.round(Math.abs(n)); if (!n) return 'Zero';
    const o = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'], t = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
    const two = x => x < 20 ? o[x] : t[Math.floor(x / 10)] + (x % 10 ? '-' + o[x % 10] : ''); const p = [];
    const cr = Math.floor(n / 1e7); if (cr) p.push(words(cr) + ' Crore'); n %= 1e7;
    const l = Math.floor(n / 1e5); if (l) p.push(two(l) + ' Lakh'); n %= 1e5;
    const k = Math.floor(n / 1e3); if (k) p.push(two(k) + ' Thousand'); n %= 1e3;
    const c = Math.floor(n / 100); if (c) p.push(o[c] + ' Hundred'); n %= 100; if (n) p.push(two(n)); return p.join(' ');
  };
  return { esc, money, compact, axis, qty, pct, now, today, addDays, diffDays, date, time, dt, dshort, ym, ymLabel, addMonths, monthEnd, dow, fyStart, inRange, sum, group, tally, uniq, r2, r4, clamp, initials, csv, download, words, MON };
})();
const h = U.esc;
