/* BookTempo — graphiques SVG/HTML. Toucher une marque affiche sa valeur. */
(function (root) {
  'use strict';
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  function niceMax(v) {
    if (!(v > 0)) return 1;
    const p = Math.pow(10, Math.floor(Math.log10(v)));
    for (const m of [1, 2, 4, 5, 8, 10]) if (v <= m * p) return m * p;
    return 10 * p;
  }
  /* items : [{label, value|null, tip}] ; fmt : valeur → texte */
  function frame(title, svg, items, fmt, unitHead) {
    const rows = items.map((i) => `<tr><th scope="row">${esc(i.tip || i.label)}</th><td>${i.value == null ? '—' : esc(fmt(i.value))}</td></tr>`).join('');
    return `<figure class="chart"><figcaption>${esc(title)}</figcaption>
      <output class="readout" aria-live="polite">Touchez le graphique pour lire une valeur.</output>${svg}
      <details class="tbl"><summary>Voir en tableau</summary><div class="scroll"><table><thead><tr><th>${esc(unitHead || 'Période')}</th><th>Valeur</th></tr></thead><tbody>${rows}</tbody></table></div></details></figure>`;
  }
  const W = 340, H = 170, L = 38, R = 6, T = 8, B = 22;
  function axes(max, fmtAxis) {
    return [0, 0.5, 1].map((f) => {
      const y = H - B - f * (H - B - T);
      return `<line class="grid" x1="${L}" x2="${W - R}" y1="${y}" y2="${y}"/><text class="tick" x="${L - 5}" y="${y + 3}" text-anchor="end">${esc(fmtAxis(max * f))}</text>`;
    }).join('');
  }
  const tipAttr = (i, fmt) => `data-tip="${esc((i.tip || i.label) + ' : ' + (i.value == null ? 'donnée inconnue' : fmt(i.value)))}"`;
  const labelEvery = (n) => Math.max(1, Math.ceil(n / 7));

  function bars(title, items, fmt, fmtAxis = fmt, head) {
    if (!items.some((i) => i.value > 0)) return empty(title);
    const max = niceMax(Math.max(...items.map((i) => i.value || 0)));
    const step = (W - L - R) / items.length, bw = Math.max(2, Math.min(28, step - 2)), every = labelEvery(items.length);
    const marks = items.map((i, k) => {
      const h = ((i.value || 0) / max) * (H - B - T), x = L + k * step + (step - bw) / 2, y = H - B - h, rr = Math.min(4, bw / 2, h);
      const path = h > 0 ? `<path class="bar" d="M${x},${H - B}V${y + rr}Q${x},${y} ${x + rr},${y}H${x + bw - rr}Q${x + bw},${y} ${x + bw},${y + rr}V${H - B}Z"/>` : '';
      const lab = (items.length - 1 - k) % every === 0 ? `<text class="tick" x="${x + bw / 2}" y="${H - 7}" text-anchor="middle">${esc(i.label)}</text>` : '';
      return `<g class="mark" ${tipAttr(i, fmt)}><rect class="hit" x="${L + k * step}" y="${T}" width="${step}" height="${H - T - B}"/>${path}</g>${lab}`;
    }).join('');
    return frame(title, `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(title)}">${axes(max, fmtAxis)}${marks}</svg>`, items, fmt, head);
  }
  function line(title, items, fmt, fmtAxis = fmt, head) {
    const pts = items.filter((i) => i.value != null);
    if (!pts.length) return empty(title);
    const max = niceMax(Math.max(...pts.map((i) => i.value)));
    const step = pts.length > 1 ? (W - L - R - 12) / (pts.length - 1) : 0;
    const xy = pts.map((i, k) => [pts.length > 1 ? L + 6 + k * step : (W + L) / 2, H - B - (i.value / max) * (H - B - T)]);
    const path = xy.map((p, k) => (k ? 'L' : 'M') + p[0].toFixed(1) + ',' + p[1].toFixed(1)).join('');
    const every = labelEvery(pts.length);
    const marks = pts.map((i, k) => {
      const [x, y] = xy[k], hw = Math.max(10, step);
      const lab = (pts.length - 1 - k) % every === 0 ? `<text class="tick" x="${Math.min(W - 16, Math.max(L + 12, x))}" y="${H - 7}" text-anchor="middle">${esc(i.label)}</text>` : '';
      return `<g class="mark" ${tipAttr(i, fmt)}><rect class="hit" x="${x - hw / 2}" y="${T}" width="${hw}" height="${H - T - B}"/><circle class="dot" cx="${x}" cy="${y}" r="${pts.length > 30 ? 2.5 : 4}"/></g>${lab}`;
    }).join('');
    return frame(title, `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(title)}">${axes(max, fmtAxis)}<path class="line" d="${path}"/>${marks}</svg>`, pts, fmt, head);
  }
  /* Anneau : 6 parts au maximum, le reste regroupé dans « Autres ». */
  function donut(title, items, fmt, head) {
    let data = items.filter((i) => i.value > 0).sort((a, b) => b.value - a.value);
    if (!data.length) return empty(title);
    if (data.length > 6) data = [...data.slice(0, 5), { label: 'Autres', value: data.slice(5).reduce((s, i) => s + i.value, 0), other: true }];
    const total = data.reduce((s, i) => s + i.value, 0);
    const r = 56, C = 2 * Math.PI * r, gap = data.length > 1 ? 2 : 0;
    let off = 0;
    const arcs = data.map((i, k) => {
      const len = (i.value / total) * C;
      const seg = `<circle class="mark arc ${i.other ? 'other' : 's' + (k + 1)}" ${tipAttr(i, fmt)} cx="75" cy="75" r="${r}" stroke-dasharray="${Math.max(0.5, len - gap)} ${C}" stroke-dashoffset="${-off}"/>`;
      off += len; return seg;
    }).join('');
    const legend = data.map((i, k) => `<li><span class="sw ${i.other ? 'other' : 's' + (k + 1)}"></span><span class="n">${esc(i.label)}</span><span class="v">${Math.round((i.value / total) * 100)} % · ${esc(fmt(i.value))}</span></li>`).join('');
    return `<figure class="chart"><figcaption>${esc(title)}</figcaption><output class="readout" aria-live="polite">Touchez une part pour lire sa valeur.</output>
      <svg class="donut" viewBox="0 0 150 150" role="img" aria-label="${esc(title)}"><g transform="rotate(-90 75 75)">${arcs}</g></svg><ul class="legend">${legend}</ul></figure>`;
  }
  const empty = (title) => `<figure class="chart"><figcaption>${esc(title)}</figcaption><p class="muted">Données insuffisantes</p></figure>`;

  const api = { bars, line, donut, empty, esc, niceMax };
  root.BT = root.BT || {};
  root.BT.Charts = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
