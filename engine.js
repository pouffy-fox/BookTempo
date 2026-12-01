/* BookTempo — moteur : dates, règles de calcul, modifications de données, statistiques,
   import/export. Aucune dépendance au navigateur : testable avec Node. */
(function (root) {
  'use strict';

  const MIN = 60000, HOUR = 3600000;
  const STATUS = ['to_read', 'reading', 'finished', 'paused', 'abandoned'];
  const STATUS_LABEL = { to_read: 'À lire', reading: 'En cours', finished: 'Terminé', paused: 'En pause', abandoned: 'Abandonné' };
  /* Une vitesse « record » n'est retenue que sur au moins une minute de lecture. */
  const MIN_SPEED_SAMPLE = MIN;

  /* ---------- Dates (chaînes AAAA-MM-JJ dans le fuseau du téléphone) ---------- */
  const pad = (n) => String(n).padStart(2, '0');
  const dateStr = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
  const timeStr = (ms) => { const d = new Date(ms); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
  const isDate = (s) => {
    if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
    const [y, m, d] = s.split('-').map(Number);
    const t = new Date(Date.UTC(y, m - 1, d));
    return y >= 1900 && t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d;
  };
  const isTime = (s) => typeof s === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(s);
  const dayNum = (s) => { const [y, m, d] = s.split('-').map(Number); return Math.round(Date.UTC(y, m - 1, d) / 86400000); };
  const numDay = (n) => new Date(n * 86400000).toISOString().slice(0, 10);
  const addDays = (s, n) => numDay(dayNum(s) + n);
  const daysInclusive = (a, b) => dayNum(b) - dayNum(a) + 1;
  const weekday = (s) => (new Date(dayNum(s) * 86400000).getUTCDay() + 6) % 7; /* 0 = lundi */
  const localMs = (date, time) => {
    const [y, m, d] = date.split('-').map(Number);
    const [h, mi] = (time || '00:00').split(':').map(Number);
    return new Date(y, m - 1, d, h, mi, 0, 0).getTime();
  };
  const weekStart = (s) => addDays(s, -weekday(s));
  const monthStart = (s) => s.slice(0, 8) + '01';
  const monthEnd = (s) => { const [y, m] = s.split('-').map(Number); return `${y}-${pad(m)}-${pad(new Date(Date.UTC(y, m, 0)).getUTCDate())}`; };
  const addMonths = (s, n) => { const [y, m] = s.split('-').map(Number); const t = new Date(Date.UTC(y, m - 1 + n, 1)); return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-01`; };

  function periodRange(key, today, custom) {
    switch (key) {
      case 'today': return { from: today, to: today };
      case 'week': return { from: weekStart(today), to: addDays(weekStart(today), 6) };
      case 'month': return { from: monthStart(today), to: monthEnd(today) };
      case 'year': return { from: today.slice(0, 4) + '-01-01', to: today.slice(0, 4) + '-12-31' };
      case 'custom': {
        let a = custom && isDate(custom.from) ? custom.from : today;
        let b = custom && isDate(custom.to) ? custom.to : today;
        if (a > b) [a, b] = [b, a];
        return { from: a, to: b };
      }
      default: return { from: null, to: null };
    }
  }

  /* ---------- Identifiants & valeurs ---------- */
  let seq = 0;
  const uid = (p) => p + '-' + Date.now().toString(36) + '-' + (seq++).toString(36) + Math.random().toString(36).slice(2, 8);
  const intOrNull = (v) => {
    if (v === null || v === undefined || (typeof v === 'string' && v.trim() === '')) return null;
    const n = Number(typeof v === 'string' ? v.trim() : v);
    return Number.isInteger(n) ? n : NaN;
  };
  const clean = (s, max = 500) => String(s == null ? '' : s).trim().slice(0, max);
  const list = (v) => (Array.isArray(v) ? v : String(v || '').split(/[;,]/)).map((x) => clean(x, 120)).filter(Boolean).slice(0, 12);
  const sum = (a) => a.reduce((x, y) => x + y, 0);
  const norm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

  /* ---------- ISBN ---------- */
  const cleanIsbn = (s) => String(s || '').toUpperCase().replace(/[^0-9X]/g, '');
  function isbnValid(s) {
    const i = cleanIsbn(s);
    if (/^\d{13}$/.test(i)) return sum([...i].map((c, k) => Number(c) * (k % 2 ? 3 : 1))) % 10 === 0;
    if (/^\d{9}[\dX]$/.test(i)) return sum([...i].map((c, k) => (c === 'X' ? 10 : Number(c)) * (10 - k))) % 11 === 0;
    return false;
  }
  function toIsbn13(s) {
    const i = cleanIsbn(s);
    if (i.length !== 10 || !isbnValid(i)) return i;
    const base = '978' + i.slice(0, 9);
    const check = (10 - (sum([...base].map((c, k) => Number(c) * (k % 2 ? 3 : 1))) % 10)) % 10;
    return base + check;
  }

  /* ---------- État ---------- */
  const DEFAULT_SETTINGS = { theme: 'auto', accent: '#1f6f68', heatMetric: 'time', backupDays: 7, lastBackupAt: null, googleKey: '', changedAt: null, textSize: 'normal', airy: false };
  const TEXT_SIZES = ['normal', 'large', 'xlarge'];
  const emptyState = () => ({ books: {}, cycles: {}, sessions: {}, meta: {} });
  const settingsOf = (st) => Object.assign({}, DEFAULT_SETTINGS, st.meta.settings || {});
  const goalsOf = (st) => st.meta.goals || {};
  const activeOf = (st) => st.meta.active || null;
  const put = (c, v) => ({ c, id: v.id, v });
  const putMeta = (id, v) => ({ c: 'meta', id, v });
  const del = (c, id) => ({ c, id, v: null });

  function applyOps(st, ops) {
    const next = { books: { ...st.books }, cycles: { ...st.cycles }, sessions: { ...st.sessions }, meta: { ...st.meta } };
    for (const o of ops) { if (o.v === null) delete next[o.c][o.id]; else next[o.c][o.id] = o.v; }
    return next;
  }

  const cyclesOf = (st, bookId) => Object.values(st.cycles).filter((c) => c.bookId === bookId)
    .sort((a, b) => (a.startDate || a.endDate || '0').localeCompare(b.startDate || b.endDate || '0') || a.createdAt - b.createdAt);
  const sessionKey = (s) => s.endMs || s.startMs || localMs(s.date, '12:00');
  const bySessionTime = (a, b) => a.date.localeCompare(b.date) || sessionKey(a) - sessionKey(b) || a.createdAt - b.createdAt;
  const sessionsOfCycle = (st, cid) => Object.values(st.sessions).filter((s) => s.cycleId === cid).sort(bySessionTime);
  const sessionsOfBook = (st, bid) => Object.values(st.sessions).filter((s) => s.bookId === bid).sort(bySessionTime);
  const currentCycle = (st, book) => (book && book.currentCycleId && st.cycles[book.currentCycleId]) || null;

  /* ---------- Formats et modes de suivi ----------
     book.pages : pages de l'édition papier ; book.digitalPages : pages de l'édition numérique.
     Un livre numérique se suit en pages numériques ou en pourcentage. Chaque session garde son support
     et son unité d'origine. Les pages numériques ne sont jamais additionnées aux pages papier. Les
     équivalents papier d'une lecture numérique ne sont pas enregistrés : ils sont recalculés, sans
     arrondi intermédiaire, et signalés comme estimés. */
  const FORMATS = { paper: 'Papier', digital: 'Numérique' };
  const formatOf = (x) => (x && x.format === 'digital' ? 'digital' : 'paper');
  /* ---------- Intégrales ----------
     L'intégrale (kind « omnibus ») regroupe des tomes : elle n'est jamais comptée comme un livre.
     Un tome est un livre ordinaire, avec sa numérotation locale (firstPage, lastPage), ses limites dans
     l'intégrale (bounds) et une copie des totaux de celle-ci (host). Une session de tome peut porter, en
     plus ou à la place des valeurs du tome, une position dans l'intégrale (g). Rien n'est réparti au hasard :
     sans limites connues, la part d'un tome reste inconnue. */
  const isOmni = (b) => !!b && b.kind === 'omnibus';
  const isVolume = (b) => !!(b && b.omnibusId);
  const localFormat = (b) => (b && b.format === 'digital' ? 'digital' : 'paper');
  const blank = (v) => v === null || v === undefined;
  /* Numérotation d'un tome : première et dernière page affichées. */
  function spanOf(book, format, own) {
    if (own && own.lb) return { first: own.lb[0] ?? 0, last: own.lb[1] ?? null };
    const mine = format === localFormat(book);
    const first = mine && !blank(book.firstPage) ? book.firstPage : null;
    const count = (format === 'digital' ? book.digitalPages : book.pages) || null;
    const last = mine && !blank(book.lastPage) ? book.lastPage : count ? (first ? first + count - 1 : count) : null;
    return { first: first ?? 0, last };
  }
  const trackingOf = (b) => (b && b.format === 'digital' && b.tracking !== 'pages' ? 'percent' : 'pages');
  const usesPercent = (b) => trackingOf(b) === 'percent';
  const unitOf = (s) => (s && s.unit === 'percent' ? 'percent' : 'pages');
  const sessionFormat = (st, s) => (FORMATS[s.format] ? s.format : formatOf(st.books[s.bookId]));
  function cycleFormat(st, cycle, own) {
    if (FORMATS[cycle.format]) return cycle.format;
    const list = own || sessionsOfCycle(st, cycle.id);
    return list.length ? sessionFormat(st, list[list.length - 1]) : formatOf(st.books[cycle.bookId]);
  }
  /* Efface le bruit des calculs à virgule (26,75 − 24,5) sans arrondir la valeur. */
  const snap = (x) => Math.round(x * 1e9) / 1e9;
  /* null si vide, NaN si invalide ; virgule ou point, entre 0 et 100 */
  function parsePercent(v) {
    if (v === null || v === undefined) return null;
    const text = String(v).replace(/[\s%]/g, '').replace(',', '.');
    if (text === '') return null;
    return /^(\d+(\.\d*)?|\.\d+)$/.test(text) && Number(text) <= 100 ? Number(text) : NaN;
  }

  const fmtOf = (x, book) => (FORMATS[x.format] ? x.format : formatOf(book));
  /* Nombre de pages de l'édition d'un support ; une saisie antérieure à un changement de pagination garde son total. */
  /* total : plus grand numéro de page possible ; count : nombre de pages à lire (identiques hors tomes). */
  const totalFor = (book, format, own) => {
    if (!book) return null;
    if (book.host) return (own && own.total) || spanOf(book, format, own).last;
    return format === 'digital' ? (own && own.total) || book.digitalPages || null : book.pages || null;
  };
  const countFor = (book, format, own) => {
    const total = totalFor(book, format, own);
    if (!book || !book.host || total === null) return total;
    const n = total - spanOf(book, format, own).first;
    return n > 0 ? n : null;
  };
  /* Part (en %) atteinte à une page donnée */
  const pageShare = (book, format, page, total, own) => {
    const first = book && book.host ? spanOf(book, format, own).first : 0;
    return total > first && page != null ? Math.max(0, Math.min(100, ((page - first) / (total - first)) * 100)) : null;
  };
  const pageAt = (book, format, pct, total) => {
    const first = book && book.host ? spanOf(book, format).first : 0;
    return Math.round(first + ((total - first) * pct) / 100);
  };
  /* Valeur dans l'intégrale (globale) convertie en pourcentage */
  const hostTotal = (book, format) => (book && book.host ? (format === 'digital' ? book.host.digitalPages : book.host.pages) || null : null);
  const globalPct = (book, g, format, value) => {
    if (blank(value)) return null;
    if (g.unit === 'percent') return value;
    const total = g.total || hostTotal(book, format);
    return total ? Math.min(100, (value / total) * 100) : null;
  };
  /* Part de l'intégrale parcourue par une session de tome (points de %) */
  function globalDelta(s, book) {
    if (!s.g || blank(s.g.start) || blank(s.g.end) || s.g.end < s.g.start) return null;
    const f = fmtOf(s, book), a = globalPct(book, s.g, f, s.g.start), z = globalPct(book, s.g, f, s.g.end);
    return a === null || z === null ? null : snap(z - a);
  }
  /* Limites du tome dans l'unité demandée : { from, to } ou null si l'une des deux est inconnue. */
  function boundsOf(book, g, format) {
    const b = book && book.bounds;
    if (!b) return null;
    const pair = (from, to) => (!blank(from) && !blank(to) && to > from ? { from, to } : null);
    const pages = format === 'digital' ? pair(b.digitalStart, b.digitalEnd) : pair(b.pageStart, b.pageEnd);
    if (g.unit === 'pages' && !g.total && pages) return { ...pages, unit: 'pages' };
    const pct = pair(b.pctStart, b.pctEnd);
    if (pct) return { ...pct, unit: 'percent' };
    const total = hostTotal(book, format);
    return pages && total ? { from: (pages.from / total) * 100, to: Math.min(100, (pages.to / total) * 100), unit: 'percent' } : null;
  }
  /* Position (% du tome) correspondant à une valeur globale, si les limites sont connues. */
  function volumeShareAt(book, g, format, value) {
    const bd = isVolume(book) || (book && book.host) ? boundsOf(book, g, format) : null;
    if (!bd || blank(value)) return null;
    const v = bd.unit === g.unit && (g.unit === 'percent' || !g.total) ? value : globalPct(book, g, format, value);
    return v === null ? null : snap(Math.max(0, Math.min(100, ((v - bd.from) / (bd.to - bd.from)) * 100)));
  }
  /* Part du tome couverte par la position globale ; « inside » : la session tient dans les limites. */
  function volumeDelta(s, book) {
    if (!s.g || blank(s.g.start) || blank(s.g.end) || s.g.end < s.g.start) return null;
    const f = fmtOf(s, book), bd = boundsOf(book, s.g, f);
    if (!bd) return null;
    const a = volumeShareAt(book, s.g, f, s.g.start), z = volumeShareAt(book, s.g, f, s.g.end);
    if (a === null || z === null || (z === a && s.g.end > s.g.start)) return null;
    const same = bd.unit === s.g.unit && (s.g.unit === 'percent' || !s.g.total);
    const lo = same ? s.g.start : globalPct(book, s.g, f, s.g.start), hi = same ? s.g.end : globalPct(book, s.g, f, s.g.end);
    return { share: snap(z - a), inside: lo >= bd.from - 0.5 && hi <= bd.to + 0.5 };
  }
  const hasLocal = (s) => (unitOf(s) === 'percent' ? !blank(s.pctStart) || !blank(s.pctEnd) : !blank(s.pageStart) || !blank(s.pageEnd));
  function rangeOf(s) {
    if (unitOf(s) !== 'pages') return null;
    if (s.pageStart != null && s.pageEnd != null) return s.pageEnd >= s.pageStart ? s.pageEnd - s.pageStart : null;
    /* Sans pages propres au tome : les pages globales de l'intégrale font foi. */
    const g = s.g;
    return g && g.unit === 'pages' && !blank(g.start) && !blank(g.end) && g.end >= g.start ? g.end - g.start : null;
  }
  /* Pages papier réellement lues, et pages numériques réellement lues */
  const pagesOf = (s, book) => (fmtOf(s, book) === 'paper' ? rangeOf(s) : null);
  const digitalOf = (s, book) => (fmtOf(s, book) === 'digital' ? rangeOf(s) : null);
  /* Points de pourcentage parcourus (sessions suivies en pourcentage) */
  const pctDelta = (s) => (unitOf(s) === 'percent' && s.pctStart != null && s.pctEnd != null && s.pctEnd >= s.pctStart ? snap(s.pctEnd - s.pctStart) : null);
  /* Part du livre parcourue, quel que soit le mode, quand elle est calculable */
  function sharePctOf(s, book) {
    const local = unitOf(s) === 'percent' ? pctDelta(s) : s.pageStart != null && s.pageEnd != null ? rangeOf(s) : null;
    if (unitOf(s) === 'percent' && local !== null) return local;
    if (unitOf(s) === 'pages') {
      const n = local !== null ? local : book && book.host ? null : rangeOf(s), total = countFor(book, fmtOf(s, book), s);
      if (n !== null && total) return Math.min(100, (n / total) * 100);
    }
    const d = s.g ? volumeDelta(s, book) : null;
    if (d) return d.share;
    /* Pages globales sans limites : leur nombre rapporté aux pages du tome */
    if (s.g && !hasLocal(s) && !boundsOf(book, s.g, fmtOf(s, book))) {
      const n = rangeOf(s), total = countFor(book, fmtOf(s, book), s);
      if (n !== null && total) return Math.min(100, (n / total) * 100);
    }
    return null;
  }
  /* Équivalent papier estimé d'une lecture numérique */
  function estPagesOf(s, book) {
    if (pagesOf(s, book) !== null || !book) return null;
    const share = sharePctOf(s, book);
    const d = s.g && !hasLocal(s) ? volumeDelta(s, book) : null;
    if (share !== null && book.pages && !(d && !d.inside)) return (book.pages * share) / 100;
    /* À défaut : part de l'intégrale appliquée à ses pages papier */
    const global = s.g && book.host && book.host.pages ? globalDelta(s, book) : null;
    if (global !== null) return (book.host.pages * global) / 100;
    return share !== null && book.pages ? (book.pages * share) / 100 : null;
  }
  /* Pages au format papier : comptées ou, à défaut, équivalent estimé */
  const anyPagesOf = (s, book) => pagesOf(s, book) ?? estPagesOf(s, book);
  /* Progression enregistrée, sans équivalent papier possible */
  const unconverted = (s, book) => anyPagesOf(s, book) === null && (pctDelta(s) !== null || digitalOf(s, book) !== null || globalDelta(s, book) !== null);
  /* Position atteinte à la fin d'une session, dans le livre ou le tome */
  function endOfSession(s, book) {
    const percent = unitOf(s) === 'percent', end = percent ? s.pctEnd : s.pageEnd;
    const global = () => (s.g && !blank(s.g.end) ? volumeShareAt(book, s.g, fmtOf(s, book), s.g.end) : null);
    if (end != null) {
      if (percent) return { page: null, pct: end };
      /* Page du tome sans longueur connue : les limites dans l'intégrale donnent la part atteinte. */
      return { page: end, pct: book && book.host && countFor(book, fmtOf(s, book), s) === null ? global() : null };
    }
    const pct = global();
    return pct === null ? null : { page: null, pct };
  }

  /* Position dans une lecture : la donnée la plus récente (session, correction manuelle) fait foi.
     percent : pourcentage et équivalent papier ; pages : page dans la pagination actuelle du livre. */
  /* source : fiche d'origine, quand « book » est une vue dans un autre support ou mode. */
  /* Tome : « local » est la dernière page du tome connue, dans sa propre numérotation. */
  function position(st, book, cycle, source = book) {
    const r = rawPosition(st, book, cycle, source);
    if (!source.host || !cycle) return r;
    const format = formatOf(book);
    let local = null;
    for (const s of sessionsOfCycle(st, cycle.id)) {
      if (unitOf(s) === 'pages' && s.pageEnd != null && fmtOf(s, source) === format && (!local || sessionKey(s) >= local.k)) local = { k: sessionKey(s), page: s.pageEnd };
    }
    const m = cycle.manualPage;
    if (m && m.page != null && fmtOf(m, source) === format && (!local || m.at >= local.k)) local = { k: m.at, page: m.page };
    return { ...r, local: local ? local.page : null };
  }
  function rawPosition(st, book, cycle, source) {
    const none = { page: null, pct: null };
    if (!cycle) return none;
    const target = formatOf(book);
    const record = (own, format, page, pct) => ({ page: page ?? null, pct: pct ?? null, format, total: totalFor(book, format, own), own });
    let best = null;
    const list = sessionsOfCycle(st, cycle.id);
    for (const s of list) {
      const end = endOfSession(s, source);
      if (!end) continue;
      const k = sessionKey(s);
      if (!best || k >= best.k) best = { k, ...record(s, fmtOf(s, source), end.page, end.pct) };
    }
    const m = cycle.manualPage;
    if (m && (!best || m.at >= best.k)) {
      const share = m.g ? volumeShareAt(source, m.g, fmtOf(m, source), m.g.end) : null;
      if (!m.g) best = { k: m.at, ...record(m, fmtOf(m, source), m.page, m.pct) };
      else if (share !== null) best = { k: m.at, ...record(m, fmtOf(m, source), null, share) };
    }
    const d = cycle.declared;
    if (!best && d && d.pct != null) best = record(d, target, null, d.pct);
    if (!best && d && d.pages != null) best = record(d, d.unit === 'digital' ? 'digital' : 'paper', d.pages, null);
    if (!best) {
      /* Tome lu sans position exploitable : inconnue plutôt que « au début ». */
      if (cycle.status === 'finished' || (book.host && list.length)) return none;
      best = { page: book.host ? spanOf(book, target).first : 0, pct: 0, format: target, total: totalFor(book, target) };
    }
    const native = best.page != null && best.total ? pageShare(book, best.format, best.page, best.total, best.own) : null;
    if (usesPercent(book)) {
      const pct = best.pct ?? native;
      return { page: pct != null && book.pages ? (book.pages * pct) / 100 : null, pct };
    }
    const total = totalFor(book, target);
    if (best.page != null && best.format === target && best.total === total) {
      const page = total ? Math.min(best.page, total) : best.page;
      return { page, pct: total ? pageShare(book, target, page, total) : null };
    }
    if (best.pct === 0 || best.page === 0) return { page: book.host ? spanOf(book, target).first : 0, pct: 0 };
    /* Autre pagination ou saisie en % : la part lue reste exacte, la page est convertie. */
    const pct = best.pct ?? native;
    return { page: pct != null && total ? pageAt(book, target, pct, total) : null, pct };
  }

  function currentPage(st, book, cycle) {
    if (!cycle) return null;
    const total = totalFor(book, formatOf(book));
    if (cycle.status === 'finished' && total && !usesPercent(book)) return total;
    return position(st, book, cycle).page;
  }

  /* total et page : dans l'unité de suivi (pages papier, pages numériques, ou équivalent papier en %).
     eq : équivalents papier estimés d'un livre numérique. */
  function progressOf(st, book) {
    const unit = trackingOf(book), format = formatOf(book), cycle = currentCycle(st, book);
    const total = unit === 'percent' ? book.pages || null : totalFor(book, format);
    const first = book.host ? spanOf(book, format).first : 0;
    const pos = book.status === 'to_read' ? { page: unit === 'percent' ? (total ? 0 : null) : first, pct: 0 } : position(st, book, cycle);
    let page = book.status === 'to_read' ? pos.page : currentPage(st, book, cycle);
    let percent;
    if (unit === 'percent') {
      percent = pos.pct;
      if (book.status === 'finished' && percent === null) { percent = 100; page = total; }
    } else if (book.status === 'finished') percent = 100;
    else if (total && page != null) percent = pageShare(book, format, page, total);
    /* Édition numérique sans nombre de pages : une part saisie en % reste connue. */
    else percent = book.host ? pos.pct : format === 'digital' && book.status !== 'to_read' && pos.pct > 0 ? pos.pct : null;
    const done = book.status === 'finished';
    const remainingPct = done ? 0 : percent === null ? null : snap(100 - percent);
    const remaining = !total ? null : done ? 0 : unit === 'percent' ? (percent === null ? null : (total * remainingPct) / 100) : page == null ? null : Math.max(0, total - page);
    const paper = format === 'digital' ? book.pages || null : null;
    const eq = paper === null ? null : { total: paper, page: percent === null ? null : (paper * percent) / 100, remaining: remainingPct === null ? null : (paper * remainingPct) / 100 };
    /* Ancien tome redevenu indépendant : il se présente comme un livre ordinaire. */
    const local = !isVolume(book) ? undefined : book.status === 'to_read' ? null : pos.local ?? null;
    return { unit, format, page, total, percent, remaining, remainingPct, eq, ...(isVolume(book) ? { local, localLast: spanOf(book, format).last, localFirst: first } : {}) };
  }

  /* ---------- Fiches ---------- */
  function normalizeBook(input, prev, now = Date.now()) {
    const errors = [];
    const title = clean(input.title, 300);
    if (!title) errors.push('Le titre est obligatoire.');
    const pages = intOrNull(input.pages);
    if (pages !== null && !(pages >= 1 && pages <= 100000)) errors.push('Le nombre de pages doit être un entier entre 1 et 100 000, ou vide.');
    const digitalPages = intOrNull(input.digitalPages !== undefined ? input.digitalPages : prev && prev.digitalPages);
    if (digitalPages !== null && !(digitalPages >= 1 && digitalPages <= 100000)) errors.push('Le nombre de pages numériques doit être un entier entre 1 et 100 000, ou vide.');
    const isbn = cleanIsbn(input.isbn);
    const cover = clean(input.cover, 200000);
    const rating = intOrNull(input.rating !== undefined ? input.rating : prev && prev.rating);
    const format = (input.format !== undefined ? input.format : prev && prev.format) === 'digital' ? 'digital' : 'paper';
    const tracking = input.tracking !== undefined ? input.tracking : prev && prev.format === 'digital' ? prev.tracking : undefined;
    const book = {
      id: (prev && prev.id) || input.id || uid('b'),
      title,
      authors: list(input.authors),
      cover: /^(https:\/\/|data:image\/)/i.test(cover) ? cover : '',
      pages: Number.isInteger(pages) ? pages : null,
      digitalPages: Number.isInteger(digitalPages) ? digitalPages : null,
      isbn,
      genres: list(input.genres),
      summary: clean(input.summary, 8000),
      publisher: clean(input.publisher, 200),
      publishedDate: clean(input.publishedDate, 40),
      series: clean(input.series, 200),
      volume: clean(input.volume, 20),
      format,
      tracking: format !== 'digital' ? null : tracking === 'pages' ? 'pages' : 'percent',
      status: (prev && prev.status) || (STATUS.includes(input.status) ? input.status : 'to_read'),
      currentCycleId: (prev && prev.currentCycleId) || null,
      rating: rating >= 1 && rating <= 5 ? rating : null,
      review: clean(input.review !== undefined ? input.review : prev && prev.review, 20000),
      addedAt: (prev && prev.addedAt) || input.addedAt || now,
      updatedAt: now,
    };
    omnibusFields(book, input, prev, errors);
    return { errors, book, isbnWarning: isbn && !isbnValid(isbn) ? 'Cet ISBN semble incorrect (clé de contrôle invalide).' : '' };
  }

  const BOUNDS = ['pctStart', 'pctEnd', 'pageStart', 'pageEnd', 'digitalStart', 'digitalEnd'];
  function readBounds(raw, errors = []) {
    const out = {};
    for (const k of BOUNDS) {
      const pct = k.startsWith('pct'), v = pct ? parsePercent(raw && raw[k]) : intOrNull(raw && raw[k]);
      if (v === null) continue;
      if (Number.isNaN(v) || !(v >= 0 && v <= (pct ? 100 : 100000))) errors.push(pct ? 'Les limites en pourcentage doivent être comprises entre 0 et 100.' : 'Les limites en pages doivent être des nombres entiers positifs.');
      else out[k] = v;
    }
    for (const k of ['pct', 'page', 'digital']) if (out[k + 'Start'] !== undefined && out[k + 'End'] !== undefined && out[k + 'End'] <= out[k + 'Start']) errors.push('La fin d’un tome dans l’intégrale doit être après son début.');
    return Object.keys(out).length ? out : null;
  }
  /* Champs propres aux intégrales et aux tomes, conservés lors d'une modification. */
  function omnibusFields(book, input, prev, errors) {
    const get = (k) => (input[k] !== undefined ? input[k] : prev ? prev[k] : undefined);
    if (get('kind') === 'omnibus') {
      const entry = get('entry');
      book.kind = 'omnibus';
      book.entry = entry === 'local' ? 'local' : entry === 'pages' || book.format !== 'digital' ? 'pages' : 'percent';
      book.tracking = book.format !== 'digital' ? null : book.entry === 'percent' ? 'percent' : 'pages';
      const round = get('roundId');
      if (safeId(round)) book.roundId = round;
      return;
    }
    const host = get('host'), omnibusId = get('omnibusId');
    if (!host || typeof host !== 'object') return;
    if (safeId(omnibusId)) book.omnibusId = omnibusId;
    book.host = { pages: posInt(host.pages) || null, digitalPages: posInt(host.digitalPages) || null };
    book.order = posInt(get('order')) ?? 0;
    for (const [k, l] of [['firstPage', 'La première page'], ['lastPage', 'La dernière page']]) {
      const v = intOrNull(get(k));
      if (v !== null && !(v >= 0 && v <= 100000)) errors.push(`${l} du tome doit être un nombre entier positif, ou vide.`);
      else if (v !== null) book[k] = v;
    }
    if (book.firstPage !== undefined && book.lastPage !== undefined && book.lastPage <= book.firstPage) errors.push('La dernière page du tome doit être après sa première page.');
    const bounds = readBounds(get('bounds'), errors);
    if (bounds) book.bounds = bounds;
  }

  function findDuplicateBook(st, b) {
    const isbn = b.isbn ? toIsbn13(b.isbn) : '';
    const key = norm(b.title) + '|' + norm((b.authors || [])[0]);
    return Object.values(st.books).find((x) => x.id !== b.id && isOmni(x) === isOmni(b) && (
      (isbn && x.isbn && toIsbn13(x.isbn) === isbn) ||
      (norm(x.title) + '|' + norm(x.authors[0]) === key && !(isbn && x.isbn)))) || null;
  }

  const roundOf = (st, book) => (isVolume(book) && st.books[book.omnibusId] && st.books[book.omnibusId].roundId) || null;
  function newCycle(st, bookId, status, startDate, now) {
    const round = roundOf(st, st.books[bookId]);
    return { id: uid('c'), bookId, status, startDate, endDate: null, startAuto: !!startDate, manualPage: null, declared: null, ...(round ? { round } : {}), createdAt: now, updatedAt: now };
  }

  /* Changement de statut. Relire un livre terminé crée un nouveau cycle ; rien n'est effacé. */
  function setStatus(st, bookId, status, opts = {}) {
    const now = opts.now || Date.now(), today = dateStr(now);
    const book = st.books[bookId];
    if (!book || !STATUS.includes(status)) return { errors: ['Livre introuvable.'], ops: [] };
    const act = activeOf(st);
    if (act && act.bookId === bookId && status !== 'reading') return { errors: ['Une session est en cours sur ce livre : terminez-la ou annulez-la d’abord.'], ops: [] };
    const cur = currentCycle(st, book);
    const ops = [];
    let cycle = cur ? { ...cur, updatedAt: now } : null;
    let currentId = cur ? cur.id : null;
    const endDate = opts.endDate !== undefined ? opts.endDate : today;
    if (endDate && (!isDate(endDate) || endDate > today)) return { errors: ['La date de fin est invalide ou dans le futur.'], ops: [] };
    if (status === 'reading') {
      if (!cycle || cycle.status === 'finished' || opts.newCycle) cycle = newCycle(st, bookId, 'reading', today, now);
      else { cycle.status = 'reading'; cycle.endDate = null; if (!cycle.startDate && !cycle.declared) { cycle.startDate = today; cycle.startAuto = true; } }
      currentId = cycle.id;
    } else if (status === 'paused') {
      if (!cycle || cycle.status === 'finished') cycle = newCycle(st, bookId, 'paused', today, now);
      cycle.status = 'paused'; cycle.endDate = null; currentId = cycle.id;
    } else if (status === 'finished' || status === 'abandoned') {
      if (!cycle) cycle = newCycle(st, bookId, status, null, now);
      if (endDate && cycle.startDate && endDate < cycle.startDate) return { errors: ['La date de fin précède la date de début.'], ops: [] };
      const alreadySame = cycle.status === status;
      cycle.status = status;
      if (!alreadySame || !cycle.format) cycle.format = formatOf(book);
      if (opts.endDate !== undefined || !alreadySame) cycle.endDate = endDate || null;
      currentId = cycle.id;
    } else if (status === 'to_read') {
      if (cycle && cycle.status !== 'finished') {
        const hasData = sessionsOfCycle(st, cycle.id).length || cycle.declared || cycle.manualPage;
        if (!hasData) { ops.push(del('cycles', cycle.id)); cycle = null; currentId = null; }
        else if (cycle.status === 'reading') cycle.status = 'paused';
      }
    }
    if (cycle && !(status === 'to_read' && cycle.status === 'finished')) ops.push(put('cycles', cycle));
    ops.push(put('books', { ...book, status, currentCycleId: currentId, updatedAt: now }));
    return { errors: [], ops, cycle };
  }

  /* Corrige la position actuelle sans créer de session. La valeur est dans l'unité de suivi du livre. */
  function setManualPage(st, bookId, value, now = Date.now()) {
    const book = st.books[bookId], cycle = currentCycle(st, book);
    if (!book || !cycle) return { errors: ['Commencez d’abord la lecture de ce livre.'], ops: [] };
    const format = formatOf(book), total = totalFor(book, format);
    let manualPage;
    if (usesPercent(book)) {
      const pct = parsePercent(value);
      if (pct === null || Number.isNaN(pct)) return { errors: ['Indiquez un pourcentage entre 0 et 100.'], ops: [] };
      manualPage = { page: null, pct, at: now };
    } else {
      const page = intOrNull(value);
      if (page === null || !(page >= 0) || (total && page > total)) return { errors: [`Indiquez un numéro de page entier entre 0 et ${total || '…'}.`], ops: [] };
      manualPage = { page, format, at: now };
    }
    return { errors: [], ops: [put('cycles', { ...cycle, manualPage, updatedAt: now })], reachedEnd: manualPage.pct === 100 || (!!total && manualPage.page === total) };
  }

  /* ---------- Changement de support ou de mode de suivi ---------- */
  /* Note le support d'origine des anciennes données avant un changement de format. */
  function stampFormats(st, prev, now) {
    const sessions = [], cycles = new Map(), old = formatOf(prev);
    for (const s of sessionsOfBook(st, prev.id)) if (!s.format) sessions.push({ ...s, format: old, unit: unitOf(s), updatedAt: now });
    for (const c of cyclesOf(st, prev.id)) {
      const done = !c.format && (c.status === 'finished' || c.status === 'abandoned' || c.declared);
      const manual = c.manualPage && c.manualPage.page != null && !c.manualPage.format;
      if (done || manual) cycles.set(c.id, { ...c, ...(done ? { format: old } : {}), ...(manual ? { manualPage: { ...c.manualPage, format: old } } : {}), updatedAt: now });
    }
    return { sessions, cycles };
  }
  const withStamps = (st, x) => applyOps(st, [...x.sessions.map((v) => put('sessions', v)), ...[...x.cycles.values()].map((v) => put('cycles', v))]);
  /* Position à faire confirmer avant le changement, ou null si rien n'est à convertir. */
  function supportChange(st, prev, next, repaginate) {
    if (formatOf(prev) === formatOf(next) && trackingOf(prev) === trackingOf(next)) return null;
    const cycle = currentCycle(st, prev);
    if (!cycle || cycle.status === 'finished' || prev.status === 'to_read') return null;
    const before = position(st, prev, cycle);
    if (!(before.page > 0 || before.pct > 0)) return null;
    let base = formatOf(prev) !== formatOf(next) ? withStamps(st, stampFormats(st, prev, 0)) : st;
    if (repaginate) base = withStamps(base, paginationStamps(base, prev, next, 0));
    const after = position(base, next, base.cycles[cycle.id]), unit = trackingOf(next);
    const proposed = unit === 'percent' ? (after.pct === null ? null : Math.round(after.pct * 100) / 100) : after.page === null ? null : Math.round(after.page);
    return { unit, proposed, from: trackingOf(prev), fromFormat: formatOf(prev), before, after, cycleId: cycle.id };
  }
  /* Données saisies dans la pagination numérique actuelle (sans total propre) */
  function paginationData(st, book) {
    const sessions = sessionsOfBook(st, book.id).filter((s) => unitOf(s) === 'pages' && fmtOf(s, book) === 'digital' && !s.total && !s.lb && (s.pageStart != null || s.pageEnd != null));
    const cycles = cyclesOf(st, book.id).filter((c) => (c.manualPage && c.manualPage.page != null && fmtOf(c.manualPage, book) === 'digital' && !c.manualPage.total) ||
      (c.declared && c.declared.unit === 'digital' && !c.declared.total));
    return { sessions, cycles };
  }
  function paginationStamps(st, prev, next, now) {
    const sessions = [], cycles = new Map(), total = numbering(prev).total;
    if (!total || numbering(prev).key === numbering(next).key) return { sessions, cycles };
    const data = paginationData(st, prev);
    const span = prev.host ? { lb: [spanOf(prev, 'digital').first, total] } : {};
    for (const x of data.sessions) sessions.push({ ...x, total, ...span, updatedAt: now });
    for (const c of data.cycles) {
      const m = c.manualPage, d = c.declared;
      cycles.set(c.id, { ...c, updatedAt: now,
        ...(m && m.page != null && fmtOf(m, prev) === 'digital' && !m.total ? { manualPage: { ...m, format: 'digital', total } } : {}),
        ...(d && d.unit === 'digital' && !d.total ? { declared: { ...d, total } } : {}) });
    }
    return { sessions, cycles };
  }
  /* Numérotation numérique d'une fiche : son dernier numéro, et une clé qui change avec elle. */
  function numbering(b) {
    if (!b.host) return { total: b.digitalPages || null, key: String(b.digitalPages || '') };
    const x = spanOf(b, 'digital');
    return { total: x.last, key: x.first + '-' + x.last };
  }
  /* Faut-il demander si le nouveau nombre de pages numériques corrige une erreur ou change de pagination ? */
  function paginationQuestion(st, prev, next) {
    const a = numbering(prev), b = numbering(next);
    /* Même dernier numéro lorsqu'un ancien tome change de nature : la pagination n'a pas changé. */
    if (!a.total || a.key === b.key || (!!prev.host !== !!next.host && a.total === b.total)) return null;
    const d = paginationData(st, prev), count = d.sessions.length + d.cycles.length;
    return count ? { from: a.total, to: b.total, count } : null;
  }
  /* L'historique reste intact : on note le support d'origine, puis la position confirmée.
     answer : valeur confirmée dans la nouvelle unité ('' si inconnue).
     opts.repaginate : les saisies passées gardent l'ancien nombre de pages numériques. */
  function changeSupport(st, prev, next, answer, now = Date.now(), opts = {}) {
    const change = supportChange(st, prev, next, opts.repaginate), errors = [];
    const act = activeOf(st);
    if (act && act.bookId === prev.id && (formatOf(prev) !== formatOf(next) || trackingOf(prev) !== trackingOf(next) || (opts.repaginate && prev.digitalPages !== next.digitalPages))) {
      return { errors: ['Une session est en cours sur ce livre : terminez-la avant de changer de format, de suivi ou de pagination.'], ops: [] };
    }
    const stamps = formatOf(prev) !== formatOf(next) ? stampFormats(st, prev, now) : { sessions: [], cycles: new Map() };
    const sessions = new Map(stamps.sessions.map((x) => [x.id, x])), cycles = stamps.cycles;
    if (opts.repaginate) {
      const more = paginationStamps(withStamps(st, stamps), prev, next, now);
      for (const x of more.sessions) sessions.set(x.id, x);
      for (const [id, c] of more.cycles) cycles.set(id, c);
    }
    if (change && answer !== undefined && String(answer).trim() !== '') {
      const percent = change.unit === 'percent', total = totalFor(next, formatOf(next));
      const value = percent ? parsePercent(answer) : intOrNull(answer);
      if (value === null || !(value >= 0) || (!percent && total && value > total)) errors.push(percent ? 'Indiquez un pourcentage entre 0 et 100.' : `Indiquez un numéro de page entier entre 0 et ${total || '…'}.`);
      else {
        /* Proposition acceptée telle quelle : la part lue d'origine est conservée sans arrondi. */
        const same = value === change.proposed;
        const manualPage = percent ? { page: null, pct: same && change.after.pct != null ? change.after.pct : value, at: now }
          : { page: value, pct: same ? change.before.pct : null, format: formatOf(next), at: now };
        const c = cycles.get(change.cycleId) || st.cycles[change.cycleId];
        cycles.set(c.id, { ...c, manualPage, updatedAt: now });
      }
    }
    if (errors.length) return { errors, ops: [] };
    return { errors, ops: [...[...sessions.values()].map((x) => put('sessions', x)), ...[...cycles.values()].map((x) => put('cycles', x))] };
  }

  /* ---------- Données d'une version antérieure : un seul nombre de pages par livre ---------- */
  /* Renvoie la fiche et les lectures à compléter pour un livre qui a des données numériques. */
  function migrateBook(book, sessions, cycles) {
    if (book.digitalPages !== undefined) return null;
    const digital = (x) => fmtOf(x, book) === 'digital';
    if (formatOf(book) !== 'digital' && !sessions.some(digital) && !cycles.some((c) => c.format === 'digital')) return null;
    const pagesTracked = formatOf(book) === 'digital' && book.tracking === 'pages';
    const numbered = sessions.some((s) => digital(s) && unitOf(s) === 'pages');
    /* Le nombre de pages servait-il aussi de référence papier ? */
    const reference = !pagesTracked || sessions.some((s) => unitOf(s) === 'percent' || !digital(s)) || cycles.some((c) => c.declared && c.declared.pct != null);
    const next = { ...book, pages: reference ? book.pages ?? null : null, digitalPages: pagesTracked || numbered ? book.pages ?? null : null };
    const changed = pagesTracked ? cycles.filter((c) => c.declared && c.declared.pages != null && !c.declared.unit && digital(c))
      .map((c) => ({ ...c, declared: { ...c.declared, unit: 'digital' } })) : [];
    return { book: next, cycles: changed };
  }
  function migrate(st) {
    const ops = [], byBook = (col) => { const m = {}; for (const x of Object.values(col)) (m[x.bookId] = m[x.bookId] || []).push(x); return m; };
    const sessions = byBook(st.sessions), cycles = byBook(st.cycles);
    for (const b of Object.values(st.books)) {
      const r = migrateBook(b, sessions[b.id] || [], cycles[b.id] || []);
      if (r) ops.push(put('books', r.book), ...r.cycles.map((c) => put('cycles', c)));
    }
    return { st: ops.length ? applyOps(st, ops) : st, ops };
  }

  function deleteBook(st, bookId) {
    const ops = [del('books', bookId)];
    Object.values(st.cycles).filter((c) => c.bookId === bookId).forEach((c) => ops.push(del('cycles', c.id)));
    Object.values(st.sessions).filter((s) => s.bookId === bookId).forEach((s) => ops.push(del('sessions', s.id)));
    if (activeOf(st) && activeOf(st).bookId === bookId) ops.push(del('meta', 'active'));
    return ops;
  }

  function deleteCycle(st, cycleId, now = Date.now()) {
    const cycle = st.cycles[cycleId];
    if (!cycle) return { errors: ['Lecture introuvable.'], ops: [] };
    if (activeOf(st) && activeOf(st).cycleId === cycleId) return { errors: ['Une session est en cours sur cette lecture.'], ops: [] };
    const ops = [del('cycles', cycleId), ...sessionsOfCycle(st, cycleId).map((s) => del('sessions', s.id))];
    const book = st.books[cycle.bookId];
    if (book && book.currentCycleId === cycleId) {
      const others = cyclesOf(st, book.id).filter((c) => c.id !== cycleId);
      const last = others[others.length - 1] || null;
      ops.push(put('books', { ...book, currentCycleId: last ? last.id : null, status: last ? last.status : 'to_read', updatedAt: now }));
    }
    return { errors: [], ops };
  }

  /* Ancienne lecture (ou correction d'un cycle) : chaque information est facultative
     et reste null si inconnue. Les totaux couvrent toute la lecture, sessions comprises. */
  function saveCycle(st, input, now = Date.now()) {
    const errors = [], warnings = [], today = dateStr(now);
    const book = st.books[input.bookId];
    if (!book) return { errors: ['Choisissez un livre.'], warnings, ops: [] };
    const prev = input.id ? st.cycles[input.id] : null;
    const status = ['reading', 'finished', 'paused', 'abandoned'].includes(input.status) ? input.status : 'finished';
    const startDate = input.startDate || null, endDate = input.endDate || null;
    for (const [d, l] of [[startDate, 'début'], [endDate, 'fin']]) {
      if (d && !isDate(d)) errors.push(`La date de ${l} est invalide.`);
      else if (d && d > today) errors.push(`La date de ${l} est dans le futur.`);
    }
    if (startDate && endDate && endDate < startDate) errors.push('La date de fin précède la date de début.');
    const pages = intOrNull(input.pages), count = intOrNull(input.sessions);
    const durationMs = input.durationMs == null ? null : input.durationMs;
    const pct = parsePercent(input.pct);
    if (Number.isNaN(pct)) errors.push('La part lue doit être un pourcentage entre 0 et 100, ou vide.');
    if (pages !== null && !(pages >= 0 && pages <= 100000)) errors.push('Le nombre de pages lues doit être un entier positif.');
    if (count !== null && !(count >= 1 && count <= 100000)) errors.push('Le nombre de sessions doit être un entier d’au moins 1.');
    if (durationMs !== null && !(durationMs > 0)) errors.push('Le temps total doit être positif, ou laissé vide.');
    if (errors.length) return { errors, warnings, ops: [] };
    const format = FORMATS[input.format] ? input.format : prev ? cycleFormat(st, prev) : formatOf(book);
    const old = prev && prev.declared;
    /* pagesUnit « paper » : total déjà exprimé en équivalent papier d'une lecture numérique */
    const digital = format === 'digital' && input.pagesUnit !== 'paper';
    /* La pagination d'origine reste attachée au total tant que celui-ci ne change pas. */
    const ownTotal = old && old.total && old.pages === pages && (old.unit === 'digital') === digital ? old.total : null;
    const total = totalFor(book, format, { total: ownTotal });
    const kind = digital ? 'pages numériques' : 'pages papier';
    if (total && pages > total) warnings.push(`${pages} ${kind} lues dépasse les ${total} ${kind} de la fiche.`);
    if (prev) {
      const own = sessionsOfCycle(st, prev.id);
      const counted = own.filter((s) => withinDeclared(prev.declared, s));
      const sp = Math.round(sum(counted.map((s) => (digital ? digitalOf(s, book) : anyPagesOf(s, book)) || 0))), sd = sum(counted.map((s) => s.durationMs || 0));
      if (pages !== null && pages < sp) warnings.push(`Les sessions détaillées totalisent déjà ${sp} ${kind} : ce total détaillé sera retenu.`);
      if (durationMs !== null && durationMs < sd) warnings.push('Les sessions détaillées dépassent le temps total saisi : leur total sera retenu.');
    } else if ((startDate || endDate) && cyclesOf(st, book.id).some((c) => c.startDate === startDate && c.endDate === endDate)) {
      warnings.push('Une lecture de ce livre existe déjà avec les mêmes dates.');
    }
    let declared = pages === null && durationMs === null && count === null && pct === null ? null : { pages, durationMs, sessions: count, ...(pct === null ? {} : { pct }) };
    if (declared && pages !== null && digital) declared = { ...declared, unit: 'digital', ...(ownTotal ? { total: ownTotal } : {}) };
    if (declared) {
      /* La date de saisie ne change que si les totaux changent. */
      const same = old && ['pages', 'durationMs', 'sessions', 'pct', 'unit'].every((k) => (old[k] ?? null) === (declared[k] ?? null));
      const when = same ? old.at : now;
      if (when) declared = { ...declared, at: when };
    }
    const cycle = prev
      ? { ...prev, status, format, startDate, endDate, startAuto: prev.startAuto && prev.startDate === startDate, declared, updatedAt: now }
      : { ...newCycle(st, book.id, status, startDate, now), format, startAuto: false, endDate, declared };
    if (!prev && cycle.round) {
      const round = st.cycles[cycle.round], last = endDate || startDate;
      if (round && round.startDate && last && last < round.startDate) delete cycle.round;
    }
    const ops = [put('cycles', cycle)];
    const cur = currentCycle(st, book);
    if (prev ? book.currentCycleId === prev.id : !cur) ops.push(put('books', { ...book, currentCycleId: cycle.id, status, updatedAt: now }));
    return { errors, warnings, ops, cycle };
  }

  /* ---------- Répartition du temps par jour et par heure ---------- */
  function sliceSpan(a, b, out) {
    let t = a;
    while (t < b) {
      const d = new Date(t);
      let next = new Date(d.getFullYear(), d.getMonth(), d.getDate(), d.getHours() + 1).getTime();
      if (!(next > t)) next = t + HOUR - (t % HOUR);
      const e = Math.min(next, b);
      const day = dateStr(t), h = d.getHours();
      let p = out.get(day);
      if (!p) out.set(day, (p = { d: day, ms: 0, h: {} }));
      p.ms += e - t; p.h[h] = (p.h[h] || 0) + (e - t);
      t = e;
    }
    return out;
  }
  function partsFromSegments(segments) {
    const out = new Map();
    for (const [a, b] of segments) if (b > a) sliceSpan(a, b, out);
    let parts = [...out.values()].sort((x, y) => x.d.localeCompare(y.d));
    if (parts.length > 1) { /* moins d'une seconde de l'autre côté de minuit : négligé */
      const big = parts.filter((p) => p.ms >= 1000);
      const small = sum(parts.filter((p) => p.ms < 1000).map((p) => p.ms));
      if (big.length && small) { big[0] = { ...big[0], ms: big[0].ms + small }; parts = big; }
    }
    return parts;
  }

  /* Calcule date, heures et répartition d'une session saisie à la main. */
  function manualTiming(date, startTime, endTime, durationMs) {
    const t = { date, startTime: startTime || null, endTime: endTime || null, startMs: null, endMs: null, segments: null, durationMs: durationMs, estimated: false };
    if (startTime) t.startMs = localMs(date, startTime);
    if (endTime) {
      t.endMs = localMs(date, endTime);
      if (startTime && t.endMs <= t.startMs) t.endMs = localMs(addDays(date, 1), endTime);
    }
    if (startTime && endTime) {
      const span = t.endMs - t.startMs;
      if (t.durationMs == null) t.durationMs = span;
      const ratio = t.durationMs / span;
      const parts = partsFromSegments([[t.startMs, t.endMs]]);
      for (const p of parts) { p.ms *= ratio; for (const h in p.h) p.h[h] *= ratio; }
      t.parts = parts;
      t.estimated = parts.length > 1 && span - t.durationMs >= MIN;
    } else if (startTime && t.durationMs != null) {
      /* Fin inconnue : seule la répartition autour de minuit est déduite, sans horaires. */
      const parts = partsFromSegments([[t.startMs, t.startMs + t.durationMs]]).map((p) => ({ d: p.d, ms: p.ms }));
      t.parts = parts.length ? parts : [{ d: date, ms: t.durationMs }];
      t.estimated = parts.length > 1;
    } else {
      t.parts = [{ d: date, ms: t.durationMs }];
    }
    t.endDate = t.parts[t.parts.length - 1].d;
    return t;
  }

  /* Position dans l'intégrale saisie avec une session de tome : { unit, start, end } ou null. */
  function readGlobal(raw, book, format, errors) {
    if (!raw) return null;
    const percent = raw.unit !== 'pages', read = percent ? parsePercent : intOrNull;
    const start = read(raw.start), end = read(raw.end);
    if (start === null && end === null) return null;
    const own = posInt(raw.total) > 0 ? raw.total : null, total = percent ? 100 : own || hostTotal(book, format);
    const bad = [start, end].some((v) => v !== null && !(v >= 0 && v <= (total || 100000)));
    if (bad) errors.push(percent ? 'Les pourcentages de l’intégrale doivent être compris entre 0 et 100.' : `Les pages de l’intégrale doivent être des nombres entiers${total ? ` entre 0 et ${total}` : ' positifs'}.`);
    else if (start !== null && end !== null && end < start) errors.push('La position atteinte dans l’intégrale ne peut pas précéder la position de départ.');
    return { unit: percent ? 'percent' : 'pages', start, end, ...(own && !percent ? { total: own } : {}) };
  }
  function boundsWarnings(book, g, format) {
    const bd = boundsOf(book, g, format);
    if (!bd) return [];
    const conv = (v) => (bd.unit === g.unit && (g.unit === 'percent' || !g.total) ? v : globalPct(book, g, format, v));
    const out = [g.start !== null && conv(g.start) < bd.from - 0.5, g.end !== null && conv(g.end) > bd.to + 0.5];
    return out[0] || out[1] ? [`La position saisie dans l’intégrale sort des limites connues de « ${book.title} ». Vérifiez le tome choisi, ou répartissez la session sur deux tomes.`] : [];
  }
  /* La session atteint-elle la fin du livre ou du tome ? */
  function reachesEnd(book, s) {
    const total = totalFor(book, fmtOf(s, book), s);
    if (unitOf(s) === 'percent' && s.pctEnd === 100) return true;
    if (unitOf(s) === 'pages' && total && s.pageEnd === total) return true;
    if (!s.g || s.g.end === null || s.g.end === undefined) return false;
    return volumeShareAt(book, s.g, fmtOf(s, book), s.g.end) >= 100;
  }

  /* Création ou modification d'une session (saisie rétroactive comprise). */
  function saveSession(st, input, now = Date.now()) {
    const errors = [], warnings = [], today = dateStr(now);
    const prev = input.id ? st.sessions[input.id] : null;
    const book = st.books[input.bookId];
    if (!book) return { errors: ['Choisissez un livre.'], warnings, ops: [] };
    const date = input.date;
    if (!isDate(date)) errors.push('Indiquez la date de la session.');
    else if (date > today) errors.push('La date est dans le futur.');
    const startTime = input.startTime || null, endTime = input.endTime || null;
    if ((startTime && !isTime(startTime)) || (endTime && !isTime(endTime))) errors.push('Les heures doivent être au format 24 h (HH:MM).');
    const durationMs = input.durationMs == null ? null : input.durationMs;
    if (durationMs !== null && !(durationMs > 0 && durationMs <= 48 * HOUR)) errors.push('La durée doit être comprise entre 1 seconde et 48 heures, ou laissée vide.');
    const unit = input.unit === 'percent' || input.unit === 'pages' ? input.unit : prev ? unitOf(prev) : trackingOf(book);
    const format = unit === 'percent' ? 'digital' : FORMATS[input.format] ? input.format : prev ? sessionFormat(st, prev) : formatOf(book);
    const pageStart = unit === 'pages' ? intOrNull(input.pageStart) : null, pageEnd = unit === 'pages' ? intOrNull(input.pageEnd) : null;
    const pctStart = unit === 'percent' ? parsePercent(input.pctStart) : null, pctEnd = unit === 'percent' ? parsePercent(input.pctEnd) : null;
    const g = book.host ? readGlobal(input.g !== undefined ? input.g : prev && prev.bookId === book.id ? prev.g : null, book, format, errors) : null;
    if (Number.isNaN(pctStart) || Number.isNaN(pctEnd)) errors.push('Les pourcentages doivent être compris entre 0 et 100.');
    else if (pctStart !== null && pctEnd !== null && pctEnd < pctStart) errors.push('Le pourcentage de fin ne peut pas être inférieur au pourcentage de départ.');
    /* Une session modifiée reste dans la pagination où elle a été saisie. */
    const same = !!prev && prev.bookId === book.id && unitOf(prev) === unit && sessionFormat(st, prev) === format;
    const keptTotal = unit === 'pages' && format === 'digital' && same ? prev.total || null : null;
    const keptSpan = same && prev.lb ? prev.lb : null;
    const total = totalFor(book, format, { total: keptTotal }), kind = format === 'digital' ? 'pages numériques' : 'pages papier';
    for (const [v, l] of [[pageStart, 'départ'], [pageEnd, 'fin']]) {
      if (v === null) continue;
      if (!(v >= 0 && v <= 100000)) errors.push(`La page de ${l} doit être un nombre entier positif.`);
      else if (total && v > total) errors.push(isVolume(book) ? `La page de ${l} (${v}) dépasse la dernière page du tome (${total}). Corrigez la fiche du tome, ou répartissez la session sur le tome suivant.` : `La page de ${l} (${v}) dépasse les ${total} ${kind} du livre. Corrigez la fiche si votre édition en compte davantage.`);
      else if (book.host && v < spanOf(book, format).first) warnings.push(`La page de ${l} (${v}) précède la première page ${isVolume(book) ? 'du tome' : 'du livre'} (${spanOf(book, format).first}).`);
    }
    if (g) warnings.push(...boundsWarnings(book, g, format));
    if (pageStart !== null && pageEnd !== null && pageEnd < pageStart) errors.push('La page de fin ne peut pas précéder la page de départ.');
    if (errors.length) return { errors, warnings, ops: [] };

    let timing;
    const unchanged = prev && prev.date === date && prev.startTime === startTime && prev.endTime === endTime && input.timingUnchanged;
    if (unchanged) {
      timing = {}; for (const k of ['date', 'endDate', 'startTime', 'endTime', 'startMs', 'endMs', 'segments', 'durationMs', 'parts', 'estimated']) timing[k] = prev[k];
    } else {
      if (startTime && endTime) {
        const t = manualTiming(date, startTime, endTime, null);
        if (durationMs !== null && durationMs > t.durationMs + MIN) errors.push('La durée de lecture dépasse l’intervalle entre le début et la fin.');
      }
      timing = manualTiming(date, startTime, endTime, durationMs);
      const latest = timing.endMs || (timing.startMs ? timing.startMs + (timing.durationMs || 0) : null);
      if (latest && latest > now + MIN) errors.push('Cette session se terminerait dans le futur.');
      const ranged = (unit === 'percent' ? pctStart !== null && pctEnd !== null : pageStart !== null && pageEnd !== null) || !!(g && g.start !== null && g.end !== null);
      if (timing.durationMs === null && !ranged && !(prev && prev.group)) errors.push(`Indiquez au moins une durée ou les ${unit === 'percent' ? 'pourcentages' : 'pages'} de départ et de fin.`);
    }
    if (errors.length) return { errors, warnings, ops: [] };

    /* Rattachement à une lecture */
    let cycle = input.cycleId && input.cycleId !== 'new' ? st.cycles[input.cycleId] : null;
    if (cycle && cycle.bookId !== book.id) cycle = null;
    if (!cycle && input.cycleId !== 'new') cycle = currentCycle(st, book);
    const ops = [];
    if (!cycle) {
      cycle = newCycle(st, book.id, 'reading', timing.date, now);
      if (!currentCycle(st, book)) ops.push(put('books', { ...book, status: 'reading', currentCycleId: cycle.id, updatedAt: now }));
      else cycle = { ...cycle, status: 'paused' };
      ops.push(put('cycles', cycle));
    } else {
      const starting = book.status === 'to_read' && book.currentCycleId === cycle.id && cycle.status !== 'finished';
      const earlier = cycle.startAuto && cycle.startDate && timing.date < cycle.startDate;
      if (starting || earlier) {
        cycle = { ...cycle, updatedAt: now, ...(earlier ? { startDate: timing.date } : {}), ...(starting ? { status: 'reading', endDate: null } : {}) };
        ops.push(put('cycles', cycle));
        if (starting) ops.push(put('books', { ...book, status: 'reading', updatedAt: now }));
      }
    }
    if (cycle.endDate && timing.date > cycle.endDate) warnings.push('Cette session est postérieure à la date de fin de la lecture choisie.');
    if (!cycle.startAuto && cycle.startDate && timing.date < cycle.startDate) warnings.push('Cette session est antérieure à la date de début de la lecture choisie.');

    const session = {
      id: prev ? prev.id : uid('s'), bookId: book.id, cycleId: cycle.id, source: unchanged ? prev.source : 'manual',
      ...timing, unit, format, pageStart, pageEnd, ...(unit === 'percent' ? { pctStart, pctEnd } : {}), ...(keptTotal ? { total: keptTotal } : {}), note: clean(input.note, 2000), createdAt: prev ? prev.createdAt : now, updatedAt: now,
      ...(g ? { g } : {}), ...(keptSpan ? { lb: keptSpan } : {}),
      ...(prev && prev.group ? { group: prev.group, ...(prev.splitEst && unchanged ? { splitEst: true } : {}) } : {}),
    };
    if (!unchanged) {
      for (const o of Object.values(st.sessions)) {
        if (o.id === session.id || o.bookId !== book.id) continue;
        const overlap = o.startMs && o.endMs && session.startMs && session.endMs && o.startMs < session.endMs && session.startMs < o.endMs;
        if (session.group && o.group === session.group) continue;
        const twin = o.date === session.date && unitOf(o) === unit && sessionFormat(st, o) === format && o.pageStart === session.pageStart && o.pageEnd === session.pageEnd && o.pctStart === session.pctStart && o.pctEnd === session.pctEnd && JSON.stringify(o.g) === JSON.stringify(session.g) &&
          Math.round((o.durationMs || 0) / MIN) === Math.round((session.durationMs || 0) / MIN) && o.startTime === session.startTime;
        if (twin) { warnings.push('Une session identique existe déjà (même date, même progression, même durée).'); break; }
        if (overlap) { warnings.push('Cette session chevauche une autre session déjà enregistrée sur ce livre.'); break; }
      }
    }
    ops.push(put('sessions', session));
    return { errors, warnings, ops, session, reachedEnd: cycle.status !== 'finished' && reachesEnd(book, session) };
  }

  /* ---------- Chronomètre : uniquement des horodatages persistés ---------- */
  function elapsed(active, now = Date.now()) {
    if (!active) return 0;
    const stop = active.endRequestedMs || now;
    return sum(active.segments.map(([a, b]) => Math.max(0, (b == null ? stop : b) - a)));
  }
  const isPaused = (a) => !!a && a.segments[a.segments.length - 1][1] != null;

  function startTimer(st, bookId, start, now = Date.now(), globalStart = null) {
    if (activeOf(st)) return { errors: ['Une session est déjà en cours. Terminez-la avant d’en démarrer une autre.'], ops: [] };
    const book = st.books[bookId];
    if (!book) return { errors: ['Choisissez un livre.'], ops: [] };
    /* Tome : le départ peut être donné dans le tome, dans l'intégrale, les deux ou aucun. */
    const volume = isVolume(book), errors = [];
    /* { pct } : départ exprimé en pourcentage du tome */
    const ownPct = volume && !!start && typeof start === 'object';
    if (ownPct) start = start.pct;
    const g = volume && globalStart ? readGlobal({ ...globalStart, end: null }, book, formatOf(book), errors) : null;
    if (errors.length) return { errors, ops: [] };
    const empty = start === null || start === undefined || String(start).trim() === '';
    /* Pour un tome, une valeur de départ est toujours une page du tome. */
    const unit = !volume ? trackingOf(book) : ownPct ? 'percent' : !empty ? 'pages' : g ? g.unit : trackingOf(book), percent = unit === 'percent';
    const p = percent ? null : intOrNull(start), pct = percent ? parsePercent(start) : null, total = totalFor(book, formatOf(book));
    if (percent && Number.isNaN(pct)) return { errors: ['La position de départ doit être un pourcentage entre 0 et 100.'], ops: [] };
    if (!percent && !(volume && empty) && (p === null || !(p >= 0) || (total && p > total))) return { errors: [total ? `La page de départ doit être un nombre entier entre 0 et ${total}.` : 'Indiquez la page de départ, en nombre entier (0 au début du livre).'], ops: [] };
    const before = { status: book.status, currentCycleId: book.currentCycleId };
    const cur = currentCycle(st, book);
    const r = setStatus(st, bookId, 'reading', { now });
    if (r.errors.length) return r;
    const active = {
      id: uid('s'), bookId, cycleId: r.cycle.id, unit, format: formatOf(book), pageStart: p, ...(percent ? { pctStart: pct } : {}), ...(g ? { g } : {}), segments: [[now, null]], endRequestedMs: null, updatedAt: now,
      restore: { book: before, cycle: cur && cur.id === r.cycle.id ? cur : null, created: !cur || cur.id !== r.cycle.id },
    };
    return { errors: [], ops: [...r.ops, putMeta('active', active)], active };
  }
  function pauseTimer(st, now = Date.now()) {
    const a = activeOf(st);
    if (!a || isPaused(a)) return [];
    const segments = a.segments.map((s, i) => (i === a.segments.length - 1 ? [s[0], Math.max(s[0], now)] : s));
    return [putMeta('active', { ...a, segments, updatedAt: now })];
  }
  function resumeTimer(st, now = Date.now()) {
    const a = activeOf(st);
    if (!a || !isPaused(a)) return [];
    return [putMeta('active', { ...a, segments: [...a.segments, [now, null]], endRequestedMs: null, updatedAt: now })];
  }
  /* L'instant où l'on touche « Terminer » est mémorisé : le temps passé à saisir la page ne compte pas. */
  function requestEnd(st, value, now = Date.now()) {
    const a = activeOf(st);
    return a ? [putMeta('active', { ...a, endRequestedMs: value ? now : null, updatedAt: now })] : [];
  }
  function cancelTimer(st, now = Date.now()) {
    const a = activeOf(st);
    if (!a) return [];
    const ops = [del('meta', 'active')];
    const book = st.books[a.bookId], r = a.restore;
    if (book && r && !sessionsOfCycle(st, a.cycleId).length) {
      if (r.created) ops.push(del('cycles', a.cycleId)); else if (r.cycle) ops.push(put('cycles', r.cycle));
      ops.push(put('books', { ...book, status: r.book.status, currentCycleId: r.book.currentCycleId, updatedAt: now }));
    }
    return ops;
  }
  /* Segments réellement actifs, éventuellement coupés à une heure de fin corrigée. */
  function closedSegments(a, endMs) {
    return a.segments.map(([s, e]) => [s, Math.min(e == null ? endMs : e, endMs)]).filter(([s, e]) => e > s);
  }
  function finishTimer(st, input, now = Date.now()) {
    const a = activeOf(st);
    if (!a) return { errors: ['Aucune session en cours.'], ops: [] };
    const book = st.books[a.bookId];
    const requested = a.endRequestedMs || now;
    const endMs = input.endMs != null ? input.endMs : requested;
    const errors = [];
    const unit = book.host && ['pages', 'percent'].includes(input.unit) ? input.unit : unitOf(a), percent = unit === 'percent';
    const format = a.format || formatOf(book), total = totalFor(book, format);
    const pageStart = percent ? null : intOrNull(input.pageStart !== undefined ? input.pageStart : a.pageStart);
    const pageEnd = percent ? null : intOrNull(input.pageEnd);
    const pctStart = percent ? parsePercent(input.pctStart !== undefined ? input.pctStart : a.pctStart) : null;
    const pctEnd = percent ? parsePercent(input.pctEnd) : null;
    const g = book.host ? readGlobal(input.g !== undefined ? input.g : a.g, book, format, errors) : null;
    if (percent) {
      if (Number.isNaN(pctStart) || Number.isNaN(pctEnd)) errors.push('Les pourcentages doivent être compris entre 0 et 100.');
      else if (pctStart !== null && pctEnd !== null && pctEnd < pctStart) errors.push('Le pourcentage atteint ne peut pas être inférieur au pourcentage de départ.');
    } else {
      if (pageStart === null ? !book.host : !(pageStart >= 0)) errors.push('Indiquez la page de départ, en nombre entier.');
      if (pageEnd !== null && !(pageEnd >= 0)) errors.push('La page atteinte doit être un nombre entier positif.');
      if (isVolume(book) && total && (pageStart > total || pageEnd > total)) errors.push(`La dernière page de ce tome est ${total}. Corrigez sa fiche, ou répartissez la session sur le tome suivant.`);
      else if (total && (pageStart > total || pageEnd > total)) errors.push(`Ce livre compte ${total} ${format === 'digital' ? 'pages numériques' : 'pages papier'}. Corrigez la fiche si votre édition en compte davantage.`);
      if (pageEnd !== null && pageEnd < pageStart) errors.push('La page atteinte ne peut pas précéder la page de départ.');
    }
    if (endMs > requested + 999) errors.push('L’heure de fin ne peut pas être dans le futur.');
    const segments = closedSegments(a, endMs);
    const durationMs = sum(segments.map(([s, e]) => e - s));
    if (durationMs < 1000) errors.push('La session dure moins d’une seconde : annulez-la plutôt.');
    if (errors.length) return { errors, ops: [] };
    const startMs = segments[0][0], realEnd = segments[segments.length - 1][1];
    const parts = partsFromSegments(segments);
    const session = {
      id: a.id, bookId: a.bookId, cycleId: a.cycleId, source: 'timer', date: dateStr(startMs), endDate: parts[parts.length - 1].d,
      startTime: timeStr(startMs), endTime: timeStr(realEnd), startMs, endMs: realEnd, segments, durationMs, parts, estimated: false,
      unit, format, pageStart, pageEnd, ...(percent ? { pctStart, pctEnd } : {}), ...(g ? { g } : {}), note: clean(input.note, 2000), createdAt: now, updatedAt: now,
    };
    const ops = [put('sessions', session), del('meta', 'active')];
    return { errors, ops, session, warnings: g ? boundsWarnings(book, g, format) : [], reachedEnd: reachesEnd(book, session) };
  }

  /* ---------- Totaux d'une lecture (sessions + totaux déclarés, sans double compte) ---------- */
  /* Un total déclaré couvre la lecture jusqu'au moment où il a été saisi : une session
     postérieure à cette saisie s'y ajoute, elle ne peut pas y être déjà comprise. */
  function withinDeclared(d, s) {
    if (!d || !d.at) return true;
    const day = dateStr(d.at);
    if (s.date !== day) return s.date < day;
    /* Le jour même : l'heure tranche ; sans heure, une saisie ultérieure est une lecture en plus. */
    return s.startMs ? s.startMs <= d.at : !(s.createdAt > d.at);
  }
  function cycleAggregate(st, cycle, own) {
    own = own || sessionsOfCycle(st, cycle.id);
    const book = st.books[cycle.bookId] || {};
    const format = cycleFormat(st, cycle, own);
    const pg = (s) => anyPagesOf(s, book), share = (s) => sharePctOf(s, book), digi = (s) => digitalOf(s, book);
    const known = (f) => own.filter((s) => f(s) !== null);
    const withPages = known(pg), withShare = known(share), withDigi = known(digi), withDur = own.filter((s) => s.durationMs != null);
    const sPages = sum(withPages.map(pg)), sEst = sum(known((s) => estPagesOf(s, book)).map((s) => estPagesOf(s, book)));
    const sPct = sum(withShare.map(share)), sDigi = sum(withDigi.map(digi)), sMs = sum(withDur.map((s) => s.durationMs));
    const d = cycle.declared || {};
    const inside = own.filter((s) => withinDeclared(cycle.declared, s));
    const within = (f) => sum(inside.map((s) => f(s) || 0));
    const inPages = within(pg), inPct = within(share), inMs = within((s) => s.durationMs);
    const rem = (declared, detailed) => (declared == null ? null : Math.max(0, snap(declared - detailed)));
    /* Total déclaré en pages numériques : les sessions en % y comptent à proportion de leur part. */
    const asDigital = d.pages != null && d.unit === 'digital';
    const dTotal = asDigital ? countFor(book, 'digital', d) : null;
    const remDigi = asDigital ? rem(d.pages, within((s) => digi(s) ?? (dTotal && share(s) !== null ? (dTotal * share(s)) / 100 : 0))) : null;
    /* Part lue déclarée en pourcentage ou en pages numériques : ses pages papier sont des estimations */
    const fromPct = d.pages == null && d.pct != null;
    const paperDeclared = d.pages != null && !asDigital;
    const refTotal = format === 'digital' ? countFor(book, 'paper') : book.pages || null;
    let remPct = null, remPages = null;
    if (asDigital) { remPct = dTotal ? Math.min(100, (remDigi / dTotal) * 100) : null; remPages = remPct !== null && book.pages ? (book.pages * remPct) / 100 : null; }
    else if (fromPct) { remPct = rem(d.pct, inPct); remPages = book.pages ? (book.pages * remPct) / 100 : null; }
    else if (paperDeclared) { remPages = rem(d.pages, inPages); remPct = refTotal ? Math.min(100, (remPages / refTotal) * 100) : null; }
    const estimated = asDigital || fromPct || (paperDeclared && format === 'digital');
    const r = { pages: remPages, est: estimated && remPages ? remPages : 0, digi: remDigi, pct: remPct, ms: rem(d.durationMs, inMs), count: rem(d.sessions, inside.length), from: cycle.startDate, to: cycle.endDate, pair: null, pctPair: null, digiPair: null, cycle };
    /* Couple quantité/temps exploitable pour la vitesse dans la partie non détaillée */
    const complete = (f) => d.durationMs != null && r.ms > 0 && inside.every((s) => f(s) !== null && s.durationMs != null);
    if (r.pages > 0 && complete(pg)) r.pair = { pages: r.pages, ms: r.ms };
    if (r.pct > 0 && complete(share)) r.pctPair = { pct: r.pct, ms: r.ms };
    if (r.digi > 0 && complete(digi)) r.digiPair = { pages: r.digi, ms: r.ms };
    const hasRem = r.pages > 0 || r.digi > 0 || r.pct > 0 || r.ms > 0 || r.count > 0;
    const timed = (f) => own.filter((s) => f(s) !== null && s.durationMs > 0);
    const pairs = timed(pg), shares = timed(share), digis = timed(digi);
    const hasPages = withPages.length > 0 || remPages !== null;
    return {
      pages: hasPages ? snap(sPages + (remPages || 0)) : null,
      est: hasPages ? snap(sEst + r.est) : null,
      digi: withDigi.length || remDigi !== null ? sDigi + (remDigi || 0) : null,
      pct: withShare.length || remPct !== null ? snap(sPct + (remPct || 0)) : null,
      ms: withDur.length || d.durationMs != null ? sMs + (r.ms || 0) : null,
      count: own.length + (r.count || 0),
      countComplete: !cycle.declared || d.sessions != null || (!r.pages && !r.digi && !r.pct && !r.ms && own.length > 0),
      speedPages: sum(pairs.map(pg)) + (r.pair ? r.pair.pages : 0),
      speedMs: sum(pairs.map((s) => s.durationMs)) + (r.pair ? r.pair.ms : 0),
      speedPct: sum(shares.map(share)) + (r.pctPair ? r.pctPair.pct : 0),
      speedPctMs: sum(shares.map((s) => s.durationMs)) + (r.pctPair ? r.pctPair.ms : 0),
      speedDigi: sum(digis.map(digi)) + (r.digiPair ? r.digiPair.pages : 0),
      speedDigiMs: sum(digis.map((s) => s.durationMs)) + (r.digiPair ? r.digiPair.ms : 0),
      remainder: hasRem ? r : null, sessions: own,
    };
  }
  const speed = (pages, ms) => (ms > 0 ? pages / (ms / HOUR) : null);

  /* ---------- Statistiques d'un livre ---------- */
  function bookStats(st, bookId, scope, today) {
    const book = st.books[bookId];
    const cycles = cyclesOf(st, bookId);
    const chosen = scope === 'all' ? cycles : cycles.filter((c) => c.id === (scope || book.currentCycleId));
    const aggs = chosen.map((c) => ({ c, a: cycleAggregate(st, c) }));
    const sessions = aggs.flatMap((x) => x.a.sessions).sort(bySessionTime);
    const known = (f) => aggs.map((x) => x.a[f]).filter((v) => v !== null);
    const pagesRead = known('pages').length ? snap(sum(known('pages'))) : null;
    const pagesEst = pagesRead === null ? null : snap(sum(known('est')));
    const pctRead = known('pct').length ? snap(sum(known('pct'))) : null;
    const percentMode = usesPercent(book), digitalMode = !percentMode && formatOf(book) === 'digital';
    const digiRead = known('digi').length ? sum(known('digi')) : null;
    const dph = speed(sum(aggs.map((x) => x.a.speedDigi)), sum(aggs.map((x) => x.a.speedDigiMs)));
    const rate = (list) => speed(sum(list.map((a) => a.speedPct)), sum(list.map((a) => a.speedPctMs)));
    const pctPerHour = rate(aggs.map((x) => x.a));
    const totalMs = known('ms').length ? sum(known('ms')) : null;
    const count = sum(aggs.map((x) => x.a.count));
    const countComplete = aggs.every((x) => x.a.countComplete);
    const speedPages = sum(aggs.map((x) => x.a.speedPages)), speedMs = sum(aggs.map((x) => x.a.speedMs));
    const pph = speed(speedPages, speedMs);

    /* Moyennes par session : sessions détaillées + restes dont le nombre de sessions est connu */
    let durSum = 0, durN = 0, pgSum = 0, pgN = 0, pcSum = 0, pcN = 0, dgSum = 0, dgN = 0;
    const pg = (s) => anyPagesOf(s, book), share = (s) => sharePctOf(s, book), digi = (s) => digitalOf(s, book);
    for (const s of sessions) {
      if (s.durationMs != null) { durSum += s.durationMs; durN++; }
      if (pg(s) !== null) { pgSum += pg(s); pgN++; }
      if (share(s) !== null) { pcSum += share(s); pcN++; }
      if (digi(s) !== null) { dgSum += digi(s); dgN++; }
    }
    for (const { a } of aggs) {
      const r = a.remainder;
      if (r && r.count > 0) {
        if (r.ms > 0) { durSum += r.ms; durN += r.count; }
        if (r.pages > 0) { pgSum += r.pages; pgN += r.count; }
        if (r.pct > 0) { pcSum += r.pct; pcN += r.count; }
        if (r.digi > 0) { dgSum += r.digi; dgN += r.count; }
      }
    }
    const durations = sessions.filter((s) => s.durationMs != null).map((s) => s.durationMs);
    const speeds = sessions.filter((s) => pg(s) > 0 && s.durationMs >= MIN_SPEED_SAMPLE)
      .map((s) => ({ session: s, pph: speed(pg(s), s.durationMs) }));
    /* En pourcentage, une session sans changement affiché reste une mesure (vitesse nulle). */
    const pctSpeeds = sessions.filter((s) => share(s) !== null && s.durationMs >= MIN_SPEED_SAMPLE)
      .map((s) => ({ session: s, value: speed(share(s), s.durationMs) }));
    const digiSpeeds = sessions.filter((s) => digi(s) > 0 && s.durationMs >= MIN_SPEED_SAMPLE)
      .map((s) => ({ session: s, pph: speed(digi(s), s.durationMs) }));
    const reached = (s) => { const end = endOfSession(s, book); if (!end) return null; return end.pct ?? pageShare(book, fmtOf(s, book), end.page, totalFor(book, fmtOf(s, book), s), s); };
    const positions = sessions.map((s) => ({ session: s, pct: reached(s) })).filter((x) => x.pct !== null);

    const days = new Set();
    sessions.forEach((s) => s.parts.forEach((p) => days.add(p.d)));
    let datedUnknown = false;
    for (const { a } of aggs) {
      const r = a.remainder;
      if (r) { if (r.from && r.from === r.to) days.add(r.from); else datedUnknown = true; }
    }
    const starts = chosen.map((c) => c.startDate).filter(Boolean).sort();
    const ends = chosen.map((c) => c.endDate).filter(Boolean).sort();
    const startDate = starts[0] || null;
    const last = chosen[chosen.length - 1];
    const endDate = scope === 'all' ? (last && last.endDate ? ends[ends.length - 1] : null) : (ends[0] || null);

    const prog = progressOf(st, book);
    /* Estimations : vitesse du livre (toutes lectures confondues) */
    const allAggs = cycles.map((c) => cycleAggregate(st, c));
    const bookPph = speed(sum(allAggs.map((a) => a.speedPages)), sum(allAggs.map((a) => a.speedMs)));
    const cur = currentCycle(st, book);
    const bookPctPerHour = rate(allAggs);
    /* En pourcentage, l'estimation ne dépend pas du nombre de pages. En pages numériques, elle porte sur
       la part du livre quand l'édition est connue (les sessions en % comptent aussi), sinon sur les pages. */
    const byShare = percentMode || (digitalMode && prog.remainingPct !== null && bookPctPerHour > 0);
    const bookDph = speed(sum(allAggs.map((a) => a.speedDigi)), sum(allAggs.map((a) => a.speedDigiMs)));
    const left = byShare ? prog.remainingPct : prog.remaining, leftRate = byShare ? bookPctPerHour : digitalMode ? bookDph : bookPph;
    const size = countFor(book, formatOf(book));
    const amount = percentMode ? share : digitalMode ? (s) => (size && share(s) !== null ? (size * share(s)) / 100 : digi(s)) : pg;
    let remainingMs = null, eta = null;
    if (book.status !== 'finished' && left !== null && leftRate > 0) remainingMs = (left / leftRate) * HOUR;
    const target = percentMode ? prog.remainingPct : prog.remaining;
    if (today && cur && book.status === 'reading' && target > 0) {
      const from = addDays(today, -29);
      const recent = sessionsOfCycle(st, cur.id).filter((s) => s.date >= from && s.date <= today && amount(s) !== null);
      const rdays = new Set(recent.map((s) => s.date));
      const done = sum(recent.map(amount));
      if (rdays.size >= 2 && done > 0) {
        const first = [...rdays].sort()[0];
        const window = daysInclusive(first, today);
        const perDay = done / window;
        eta = { date: addDays(today, Math.ceil(snap(target / perDay))), perDay, window, unit: percentMode ? 'percent' : digitalMode ? 'digital' : 'pages' };
      }
    }
    return {
      ...prog, cycles: chosen, sessions, pagesRead, pagesEst, pctRead, totalMs, count, countComplete,
      avgPct: pcN ? pcSum / pcN : null, pctPerHour, msPerPct: pctPerHour > 0 ? HOUR / pctPerHour : null, pctSpeeds, positions, bookPctPerHour,
      startDate, endDate, spanDays: startDate && endDate ? daysInclusive(startDate, endDate) : null,
      readingDays: days.size ? days.size : null, readingDaysPartial: datedUnknown && days.size > 0,
      avgMs: durN ? durSum / durN : null,
      maxMs: durations.length ? Math.max(...durations) : null,
      minMs: durations.length ? Math.min(...durations) : null,
      avgPages: pgN ? pgSum / pgN : null,
      pph, ppm: pph === null ? null : pph / 60, secPerPage: pph > 0 ? 3600 / pph : null,
      maxSpeed: speeds.length ? Math.max(...speeds.map((x) => x.pph)) : null,
      minSpeed: speeds.length ? Math.min(...speeds.map((x) => x.pph)) : null,
      speeds, remainingMs, eta, bookPph,
      digiRead, dph, avgDigi: dgN ? dgSum / dgN : null, digiSpeeds,
      maxDph: digiSpeeds.length ? Math.max(...digiSpeeds.map((x) => x.pph)) : null,
      minDph: digiSpeeds.length ? Math.min(...digiSpeeds.map((x) => x.pph)) : null,
    };
  }

  /* ---------- Journal par jour ---------- */
  function dayIndex(st, format) {
    const days = new Map();
    const get = (d) => {
      let x = days.get(d);
      if (!x) days.set(d, (x = { groups: new Set(), d, ms: 0, pages: 0, est: 0, noRef: 0, digi: 0, digiKnown: false, crossDigi: 0, digiPages: 0, digiMs: 0, pagesKnown: false, crossPages: 0, speedPages: 0, speedMs: 0, count: 0, sessions: [], books: new Set(), hist: [] }));
      return x;
    };
    for (const s of Object.values(st.sessions)) {
      if (format && sessionFormat(st, s) !== format) continue;
      const book = st.books[s.bookId], pages = anyPagesOf(s, book), digi = digitalOf(s, book), multi = s.parts.length > 1;
      for (const p of s.parts) {
        const x = get(p.d);
        x.ms += p.ms || 0; x.sessions.push(s); x.books.add(s.bookId);
        if (!s.group || !x.groups.has(s.group)) x.count++;
        if (s.group) x.groups.add(s.group);
        if (unconverted(s, book)) x.noRef++;
        if (digi !== null) {
          if (multi) x.crossDigi += digi;
          else { x.digi += digi; x.digiKnown = true; if (s.durationMs > 0) { x.digiPages += digi; x.digiMs += s.durationMs; } }
        }
        if (pages !== null) {
          if (multi) x.crossPages += pages;
          else { x.pages += pages; x.est += estPagesOf(s, book) || 0; x.pagesKnown = true; if (s.durationMs > 0) { x.speedPages += pages; x.speedMs += s.durationMs; } }
        }
      }
    }
    for (const c of Object.values(st.cycles)) {
      if (!c.declared || !c.startDate || c.startDate !== c.endDate) continue;
      if (format && cycleFormat(st, c) !== format) continue;
      const r = cycleAggregate(st, c).remainder;
      if (!r) continue;
      const x = get(c.startDate);
      x.ms += r.ms || 0; x.count += r.count || 0; x.books.add(c.bookId); x.hist.push({ cycle: c, ...r });
      if (r.pages !== null) { x.pages += r.pages; x.est += r.est; x.pagesKnown = true; }
      if (r.digi !== null) { x.digi += r.digi; x.digiKnown = true; if (r.pages === null) x.noRef++; }
      if (r.digiPair) { x.digiPages += r.digiPair.pages; x.digiMs += r.digiPair.ms; }
      if (r.pair) { x.speedPages += r.pair.pages; x.speedMs += r.pair.ms; }
    }
    for (const x of days.values()) x.sessions.sort(bySessionTime);
    return days;
  }

  function streaks(daySet, today) {
    const sorted = [...daySet].filter((d) => !today || d <= today).sort();
    let record = 0, run = 0, prev = null;
    for (const d of sorted) {
      run = prev !== null && dayNum(d) === prev + 1 ? run + 1 : 1;
      prev = dayNum(d); record = Math.max(record, run);
    }
    let current = 0;
    if (today) {
      let d = daySet.has(today) ? today : addDays(today, -1);
      while (daySet.has(d)) { current++; d = addDays(d, -1); }
    }
    return { current, record };
  }

  const DAY_PARTS = [['morning', 'Matin (5 h – 12 h)', [5, 6, 7, 8, 9, 10, 11]], ['afternoon', 'Après-midi (12 h – 18 h)', [12, 13, 14, 15, 16, 17]],
    ['evening', 'Soirée (18 h – 23 h)', [18, 19, 20, 21, 22]], ['night', 'Nuit (23 h – 5 h)', [23, 0, 1, 2, 3, 4]]];

  /* ---------- Statistiques globales sur une période ---------- */
  /* format : 'paper' ou 'digital' pour restreindre les statistiques à un support */
  function precompute(st, format) {
    const only = FORMATS[format] ? format : null;
    const bySession = Object.values(st.sessions);
    const grouped = {};
    for (const s of bySession) (grouped[s.cycleId] = grouped[s.cycleId] || []).push(s);
    const aggs = Object.values(st.cycles).map((c) => ({ c, a: cycleAggregate(st, c, (grouped[c.id] || []).sort(bySessionTime)) }));
    for (const x of aggs) {
      x.format = cycleFormat(st, x.c, x.a.sessions);
      if (only && x.format !== only) { x.off = true; x.a = { ...x.a, remainder: null }; }
    }
    return { st, format: only, sessions: only ? bySession.filter((s) => sessionFormat(st, s) === only) : bySession, aggs, days: dayIndex(st, only) };
  }

  function periodStats(pre, range, today) {
    const { st, sessions, aggs, days } = pre;
    const all = !range.from;
    const inP = (d) => all || (d >= range.from && d <= range.to);
    let pages = 0, pagesKnown = false, ms = 0, msKnown = false, count = 0, speedPages = 0, speedMs = 0;
    let durSum = 0, durN = 0, pgSum = 0, pgN = 0, datedMs = 0, datedPages = 0, pagesEst = 0, noRef = 0;
    let digi = 0, digiKnown = false, digiSpeed = 0, digiMs = 0, datedDigi = 0, digiNoPaper = 0, excludedDigi = 0;
    const emptyFormat = () => ({ ms: 0, pages: 0, est: 0, digi: 0, count: 0, finished: 0 });
    const byFormat = { paper: emptyFormat(), digital: emptyFormat() };
    let excludedCross = 0, excludedHist = 0, undatedHist = 0, estimated = 0;
    const perBook = {};
    const book = (id) => perBook[id] || (perBook[id] = { id, ms: 0, pages: 0, digi: 0, finished: 0, touched: false });
    const hours = new Array(24).fill(0);
    let longestSession = null, bigSession = null;
    const split = new Map();
    /* Une session (ou l'ensemble des parts d'une session répartie) dans les moyennes et records */
    const tally = (u) => {
      count++; byFormat[u.format].count++;
      if (u.ms !== null) { durSum += u.ms; durN++; }
      if (u.pages !== null) { pgSum += u.pages; pgN++; }
      if (u.ms > 0 && (!longestSession || u.ms > longestSession.value)) longestSession = { value: u.ms, d: u.d, bookId: u.timeBook };
      if (u.pages > 0 && (!bigSession || u.pages > bigSession.value)) bigSession = { value: u.pages, est: u.est > 0, d: u.d, bookId: u.pageBook };
    };

    for (const s of sessions) {
      const inside = s.parts.filter((p) => inP(p.d));
      if (!inside.length) continue;
      const full = inside.length === s.parts.length;
      const b = book(s.bookId); b.touched = true;
      const f = byFormat[sessionFormat(st, s)];
      for (const p of inside) {
        if (p.ms != null) { ms += p.ms; datedMs += p.ms; msKnown = true; b.ms += p.ms; f.ms += p.ms; }
        if (p.h) for (const h in p.h) hours[h] += p.h[h];
      }
      if (s.estimated) estimated++;
      const pg = anyPagesOf(s, st.books[s.bookId]), es = estPagesOf(s, st.books[s.bookId]) || 0;
      if (unconverted(s, st.books[s.bookId])) noRef++;
      const dg = digitalOf(s, st.books[s.bookId]);
      if (dg !== null) {
        if (full) {
          digi += dg; datedDigi += dg; digiKnown = true; b.digi += dg; f.digi += dg;
          if (pg === null) digiNoPaper += dg;
          if (s.durationMs > 0) { digiSpeed += dg; digiMs += s.durationMs; }
        } else excludedDigi += dg;
      }
      if (pg !== null) {
        if (full) {
          pages += pg; datedPages += pg; pagesKnown = true; b.pages += pg; pagesEst += es; f.pages += pg; f.est += es;
          if (s.durationMs > 0) { speedPages += pg; speedMs += s.durationMs; }
        } else excludedCross += pg;
      }
      if (inP(s.date)) {
        const u = { format: sessionFormat(st, s), d: s.date, ms: s.durationMs ?? null, pages: pg, est: es, timeBook: s.bookId, pageBook: s.bookId };
        if (!s.group) tally(u);
        else {
          const g = split.get(s.group);
          if (!g) split.set(s.group, u);
          else {
            if (u.ms !== null) { g.ms = (g.ms || 0) + u.ms; g.timeBook = u.timeBook; }
            if (u.pages !== null) { g.pages = (g.pages || 0) + u.pages; g.est += u.est; g.pageBook = u.pageBook; }
            if (u.d < g.d) g.d = u.d;
          }
        }
      }
    }
    split.forEach(tally);
    for (const { c, a, format } of aggs) {
      const r = a.remainder;
      if (!r) continue;
      const ranged = r.from && r.to;
      const eligible = all || (ranged && r.from >= range.from && r.to <= range.to);
      if (!eligible) {
        const mayOverlap = (!r.from || r.from <= range.to) && (!r.to || r.to >= range.from);
        if (mayOverlap) excludedHist++;
        continue;
      }
      if (!ranged) undatedHist++;
      const b = book(c.bookId); b.touched = true;
      const f = byFormat[format];
      if (r.ms !== null) { ms += r.ms; msKnown = true; b.ms += r.ms; f.ms += r.ms; if (ranged) datedMs += r.ms; }
      if (r.pages !== null) { pages += r.pages; pagesKnown = true; b.pages += r.pages; pagesEst += r.est; f.pages += r.pages; f.est += r.est; if (ranged) datedPages += r.pages; }
      if (r.digi !== null) { digi += r.digi; digiKnown = true; b.digi += r.digi; f.digi += r.digi; if (ranged) datedDigi += r.digi; if (r.pages === null) { digiNoPaper += r.digi; noRef++; } }
      if (r.digiPair) { digiSpeed += r.digiPair.pages; digiMs += r.digiPair.ms; }
      if (r.count) {
        count += r.count; f.count += r.count;
        if (r.ms > 0) { durSum += r.ms; durN += r.count; }
        if (r.pages > 0) { pgSum += r.pages; pgN += r.count; }
      }
      if (r.pair) { speedPages += r.pair.pages; speedMs += r.pair.ms; }
    }

    /* Une intégrale n'est pas un livre de plus : seuls ses tomes comptent. */
    const counts = (x) => !x.off && x.c.status === 'finished' && st.books[x.c.bookId] && !isOmni(st.books[x.c.bookId]);
    const finished = aggs.filter((x) => counts(x) && (all || (x.c.endDate && inP(x.c.endDate))));
    finished.forEach((x) => { const b = book(x.c.bookId); b.finished++; byFormat[x.format].finished++; });
    const finishedUnknownDate = all ? finished.filter((x) => !x.c.endDate).length : aggs.filter((x) => counts(x) && !x.c.endDate).length;
    const spans = finished.filter((x) => x.c.startDate && x.c.endDate).map((x) => daysInclusive(x.c.startDate, x.c.endDate));
    const finTimes = finished.filter((x) => x.a.ms !== null && x.a.ms > 0).map((x) => x.a.ms);

    /* Jours calendaires de la période, jusqu'à aujourd'hui au plus tard */
    const lastDay = all || range.to > today ? today : range.to;
    const since = (candidates) => candidates.filter((d) => d <= today).sort()[0] || null;
    const spanFrom = (d) => (d && d <= lastDay ? daysInclusive(d, lastDay) : 0);
    /* Sur « Tout », les moyennes par jour partent de la première lecture dont les pages ou le temps sont datables.
       Une simple date de fin ne les étire pas ; elle compte seulement pour la moyenne de livres par mois. */
    const readingDates = all ? [...days.keys(), ...aggs.filter(({ c, a }) => a.remainder && c.startDate && c.endDate).map(({ c }) => c.startDate)] : [];
    const calendarDays = spanFrom(all ? since(readingDates) : range.from);
    const monthDays = all ? spanFrom(since([...readingDates, ...finished.map((x) => x.c.endDate).filter(Boolean)])) : calendarDays;
    const activeDates = [...days.keys()].filter((d) => inP(d) && d <= today);
    const activeDays = activeDates.length;
    let recPages = null, recMs = null;
    const weekdays = Array.from({ length: 7 }, () => ({ ms: 0, pages: 0, digi: 0 }));
    for (const d of activeDates) {
      const x = days.get(d);
      if (x.pagesKnown && x.pages > 0 && (!recPages || x.pages > recPages.value)) recPages = { d, value: x.pages, ...(x.est > 0 ? { est: true } : {}) };
      if (x.ms > 0 && (!recMs || x.ms > recMs.value)) recMs = { d, value: x.ms };
      weekdays[weekday(d)].ms += x.ms; weekdays[weekday(d)].pages += x.pages; weekdays[weekday(d)].digi += x.digi;
    }

    const ranked = (items) => items.sort((a, b) => b.value - a.value);
    const bySpeed = ranked(finished.filter((x) => x.a.speedMs >= MIN_SPEED_SAMPLE && x.a.speedPages > 0)
      .map((x) => ({ book: st.books[x.c.bookId], cycle: x.c, value: speed(x.a.speedPages, x.a.speedMs) })));
    const byLength = ranked([...new Map(finished.filter((x) => st.books[x.c.bookId].pages)
      .map((x) => [x.c.bookId, { book: st.books[x.c.bookId], value: st.books[x.c.bookId].pages }])).values()]);

    const group = (keysOf) => {
      const m = new Map();
      for (const b of Object.values(perBook)) {
        const bk = st.books[b.id];
        if (!bk || !(b.ms > 0 || b.pages > 0 || b.digi > 0 || b.finished)) continue;
        for (const name of keysOf(bk)) {
          const k = norm(name) || name;
          const g = m.get(k) || { name, ms: 0, pages: 0, digi: 0, finished: 0, books: 0 };
          g.ms += b.ms; g.pages += b.pages; g.digi += b.digi; g.finished += b.finished; if (!isOmni(bk)) g.books++; m.set(k, g);
        }
      }
      return [...m.values()].sort((a, b) => b.ms - a.ms || b.pages - a.pages || b.finished - a.finished || a.name.localeCompare(b.name, 'fr'));
    };
    /* Livres distincts terminés sur la période : note et longueur moyennes */
    const finishedBooks = [...new Set(finished.map((x) => x.c.bookId))].map((id) => st.books[id]);
    const mean = (list) => (list.length ? sum(list) / list.length : null);
    const ratings = finishedBooks.map((b) => b.rating).filter(Boolean);
    /* Relecture : ce livre avait déjà été terminé lors d'une lecture antérieure */
    const order = (c) => c.endDate || c.startDate || '';
    const rereads = finished.filter((x) => aggs.some((y) => y.c.id !== x.c.id && y.c.bookId === x.c.bookId && y.c.status === 'finished' &&
      (order(y.c) < order(x.c) || (order(y.c) === order(x.c) && y.c.createdAt < x.c.createdAt)))).length;
    const timedHours = sum(hours);
    const dayParts = DAY_PARTS.map(([key, label, list]) => ({ key, label, ms: sum(list.map((h) => hours[h])) }))
      .map((x) => ({ ...x, share: timedHours ? x.ms / timedHours : null }));
    const s = streaks(new Set(days.keys()), today);
    const periodStreak = streaks(new Set(activeDates), null).record;
    const datedFinished = finished.filter((x) => x.c.endDate && x.c.endDate <= today).length;

    return {
      range, finished: finished.length, finishedUnknownDate, byFormat, noRef,
      digi: digiKnown ? digi : null, dph: speed(digiSpeed, digiMs), digiNoPaper, excludedDigi,
      digiPerDay: calendarDays && digiKnown ? datedDigi / calendarDays : null,
      pagesEst: pagesKnown ? snap(pagesEst) : null, pagesReal: pagesKnown ? Math.max(0, snap(pages - pagesEst)) : null,
      pages: pagesKnown ? snap(pages) : null, ms: msKnown ? ms : null, count,
      pph: speed(speedPages, speedMs),
      msPerDay: calendarDays && (datedMs > 0 || activeDays) ? datedMs / calendarDays : null,
      pagesPerDay: calendarDays && pagesKnown ? datedPages / calendarDays : null,
      pagesPerSession: pgN ? pgSum / pgN : null,
      avgMs: durN ? durSum / durN : null,
      daysToFinish: spans.length ? sum(spans) / spans.length : null, daysToFinishN: spans.length,
      msToFinish: finTimes.length ? sum(finTimes) / finTimes.length : null,
      booksPerMonth: monthDays >= 28 ? datedFinished / (monthDays / 30.4375) : null,
      calendarDays, activeDays, idleDays: Math.max(0, calendarDays - activeDays),
      streak: s.current, streakRecord: s.record, periodStreak,
      recPages, recMs,
      fastest: bySpeed[0] || null, slowest: bySpeed.length > 1 ? bySpeed[bySpeed.length - 1] : null,
      longest: byLength[0] || null, shortest: byLength.length > 1 ? byLength[byLength.length - 1] : null,
      weekdays, hours, dayParts, longestSession, bigSession, rereads,
      regularity: calendarDays ? Math.min(1, activeDays / calendarDays) : null,
      avgRating: mean(ratings), ratedBooks: ratings.length,
      avgBookPages: mean(finishedBooks.map((b) => b.pages).filter(Boolean)),
      authors: group((b) => (b.authors.length ? b.authors : ['Auteur non renseigné'])),
      genres: group((b) => [b.genres[0] || 'Genre non renseigné']),
      excludedCross, excludedHist, undatedHist, estimated,
    };
  }

  /* ---------- Bilan d'une année ---------- */
  function reviewYears(pre, today) {
    const years = new Set([today.slice(0, 4)]);
    for (const d of pre.days.keys()) years.add(d.slice(0, 4));
    for (const { c, a } of pre.aggs) {
      if (c.status === 'finished' && c.endDate && !isOmni(pre.st.books[c.bookId])) years.add(c.endDate.slice(0, 4));
      if (a.remainder && c.startDate && c.endDate && c.startDate.slice(0, 4) === c.endDate.slice(0, 4)) years.add(c.endDate.slice(0, 4));
    }
    return [...years].filter((y) => y <= today.slice(0, 4)).sort();
  }

  function yearReview(pre, year, today) {
    const range = { from: `${year}-01-01`, to: `${year}-12-31` };
    const stats = periodStats(pre, range, today);
    const partial = today >= range.from && today < range.to;
    const months = [];
    for (let m = 1; m <= 12; m++) {
      const from = `${year}-${pad(m)}-01`;
      if (from > today) break;
      const s = periodStats(pre, { from, to: monthEnd(from) }, today);
      months.push({ from, pages: s.pages, pagesEst: s.pagesEst, digi: s.digi, ms: s.ms, finished: s.finished, byFormat: s.byFormat });
    }
    const byTime = months.filter((m) => m.ms > 0), byPages = months.filter((m) => m.pages > 0);
    const top = (list, k) => list.reduce((best, m) => (!best || m[k] > best[k] ? m : best), null);
    const byDigi = months.filter((m) => m.digi > 0);
    const bestMonth = byTime.length ? { ...top(byTime, 'ms'), by: 'ms' } : byPages.length ? { ...top(byPages, 'pages'), by: 'pages' } : byDigi.length ? { ...top(byDigi, 'digi'), by: 'digi' } : null;
    const books = pre.aggs.filter(({ c, off }) => !off && c.status === 'finished' && c.endDate && c.endDate >= range.from && c.endDate <= range.to && c.endDate <= today && pre.st.books[c.bookId] && !isOmni(pre.st.books[c.bookId]))
      .sort((a, b) => a.c.endDate.localeCompare(b.c.endDate) || a.c.createdAt - b.c.createdAt)
      .map(({ c, format }) => ({ book: pre.st.books[c.bookId], cycle: c, format }));
    const rated = [...new Map(books.filter((x) => x.book.rating >= 4).map((x) => [x.book.id, x.book])).values()];
    const favorites = rated.sort((a, b) => b.rating - a.rating || a.title.localeCompare(b.title, 'fr')).slice(0, 3);
    /* Année précédente, arrêtée à la même date pour une comparaison équitable */
    const prevYear = String(Number(year) - 1);
    let to = prevYear + (partial ? today.slice(4) : '-12-31');
    if (!isDate(to)) to = prevYear + '-02-28';
    const p = periodStats(pre, { from: prevYear + '-01-01', to }, today);
    const previous = p.pages > 0 || p.digi > 0 || p.ms > 0 || p.finished > 0 ? { year: prevYear, to, pages: p.pages, pagesEst: p.pagesEst, digi: p.digi, ms: p.ms, finished: p.finished, byFormat: p.byFormat } : null;
    /* Ce qui figure dans le total annuel sans pouvoir être rattaché à un mois */
    const gap = (k) => stats[k] !== null && stats[k] > sum(months.map((m) => m[k] || 0));
    return {
      year, range, partial, stats, months, bestMonth, books, favorites, previous,
      unassigned: gap('pages') || gap('digi') || gap('ms'),
      empty: !(stats.finished || stats.count || stats.pages > 0 || stats.digi > 0 || stats.ms > 0),
    };
  }

  /* Comparaison entre semaines, mois ou années (les plus récentes en dernier) */
  function comparison(pre, unit, today) {
    const buckets = [];
    if (unit === 'week') {
      for (let i = 11; i >= 0; i--) { const f = addDays(weekStart(today), -7 * i); buckets.push({ from: f, to: addDays(f, 6) }); }
    } else if (unit === 'month') {
      for (let i = 11; i >= 0; i--) { const f = addMonths(today, -i); buckets.push({ from: f, to: monthEnd(f) }); }
    } else {
      const years = [...pre.days.keys(), ...pre.aggs.flatMap((x) => [x.c.startDate, x.c.endDate]).filter(Boolean)].map((d) => Number(d.slice(0, 4)));
      const now = Number(today.slice(0, 4));
      const first = Math.max(Math.min(now - 1, ...years), now - 9);
      for (let y = first; y <= now; y++) buckets.push({ from: `${y}-01-01`, to: `${y}-12-31` });
    }
    return buckets.map((r) => { const p = periodStats(pre, r, today); return { ...r, pages: p.pages || 0, pagesEst: p.pagesEst || 0, digi: p.digi || 0, ms: p.ms || 0, finished: p.finished, pph: p.pph }; });
  }

  /* Évolution de la vitesse : par jour, semaine ou mois selon la longueur de la période */
  function speedSeries(pre, range, today) {
    const keys = [...pre.days.keys()].filter((d) => d <= today && (!range.from || (d >= range.from && d <= range.to))).sort();
    if (!keys.length) return { unit: 'day', points: [] };
    const span = daysInclusive(range.from || keys[0], range.to && range.to < today ? range.to : today);
    const unit = span <= 31 ? 'day' : span <= 182 ? 'week' : 'month';
    const m = new Map();
    for (const d of keys) {
      const x = pre.days.get(d);
      if (!x.speedMs) continue;
      const k = unit === 'day' ? d : unit === 'week' ? weekStart(d) : monthStart(d);
      const g = m.get(k) || { k, pages: 0, ms: 0 };
      g.pages += x.speedPages; g.ms += x.speedMs; m.set(k, g);
    }
    return { unit, points: [...m.values()].map((g) => ({ k: g.k, value: speed(g.pages, g.ms) })) };
  }

  /* ---------- Objectifs ---------- */
  const GOALS = [
    { key: 'booksYear', label: 'Livres cette année', period: 'year', metric: 'finished' },
    { key: 'pagesDay', label: 'Pages aujourd’hui', period: 'today', metric: 'pages' },
    { key: 'pagesWeek', label: 'Pages cette semaine', period: 'week', metric: 'pages' },
    { key: 'pagesMonth', label: 'Pages ce mois-ci', period: 'month', metric: 'pages' },
    { key: 'minutesDay', label: 'Lecture aujourd’hui', period: 'today', metric: 'minutes' },
    { key: 'minutesWeek', label: 'Lecture cette semaine', period: 'week', metric: 'minutes' },
    { key: 'minutesMonth', label: 'Lecture ce mois-ci', period: 'month', metric: 'minutes' },
  ];
  function goalProgress(pre, goals, today) {
    return GOALS.filter((g) => goals[g.key] && goals[g.key].on && goals[g.key].value > 0).map((g) => {
      const p = periodStats(pre, periodRange(g.period, today), today);
      const done = g.metric === 'finished' ? p.finished : g.metric === 'pages' ? p.pages || 0 : Math.floor((p.ms || 0) / MIN);
      const target = goals[g.key].value;
      return { ...g, done, target, estimated: g.metric === 'pages' ? p.pagesEst || 0 : 0, uncounted: g.metric === 'pages' ? p.digiNoPaper : 0, percent: Math.min(100, (done / target) * 100) };
    });
  }

  /* ---------- Export ---------- */
  /* Marque la date du dernier changement à sauvegarder sur Google Drive. */
  function trackChanges(st, ops, now = Date.now()) {
    const drive = st.meta.drive;
    if (!drive || !drive.clientId || ops.some((o) => o.c === 'meta' && o.id === 'drive')) return ops;
    if (!ops.some((o) => o.c !== 'meta' || o.id === 'goals')) return ops;
    return [...ops, putMeta('drive', { ...drive, changedAt: now })];
  }
  const drivePending = (st) => {
    const d = st.meta.drive;
    return !!d && !!d.clientId && Object.keys(st.books).length > 0 && (!d.lastAt || (d.changedAt || 0) > d.lastAt);
  };

  function exportData(st, now = Date.now()) {
    const { googleKey, ...settings } = settingsOf(st); /* la clé API reste sur l'appareil */
    return {
      app: 'BookTempo', formatVersion: 4, exportedAt: new Date(now).toISOString(),
      books: Object.values(st.books), cycles: Object.values(st.cycles), sessions: Object.values(st.sessions),
      goals: goalsOf(st), settings, active: activeOf(st),
    };
  }

  const csvCell = (v) => {
    if (v === null || v === undefined) return '';
    if (typeof v === 'number') return String(Math.round(v * 100) / 100).replace('.', ',');
    let s = String(v);
    if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; /* évite l'exécution de formules dans Excel */
    return /[;"\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  };
  const csv = (rows) => '﻿' + rows.map((r) => r.map(csvCell).join(';')).join('\r\n') + '\r\n';
  /* Pourcentages exportés sans arrondi */
  const exact = (v) => (v === null || v === undefined ? null : String(v).replace('.', ','));
  const trackingLabel = (u) => (u === 'percent' ? 'Pourcentage' : 'Pages');
  const frDate = (s) => (s ? s.split('-').reverse().join('/') : null);
  const hms = (ms) => { if (ms == null) return null; const t = Math.round(ms / 1000); return `${Math.floor(t / 3600)}:${pad(Math.floor((t % 3600) / 60))}:${pad(t % 60)}`; };

  const omnibusCells = (st, b) => (isOmni(b) ? [b.title, null] : isVolume(b) && st.books[b.omnibusId] ? [st.books[b.omnibusId].title, b.order] : [null, null]);
  function sessionsCSV(st) {
    const rows = [['Date', 'Date de fin', 'Livre', 'Auteur', 'Lecture n°', 'Heure de début', 'Heure de fin', 'Durée (h:mm:ss)', 'Durée (minutes)', 'Page de départ', 'Page de fin', 'Pages papier lues', 'Pages papier par heure', 'Saisie', 'Répartition à minuit estimée', 'Note', 'Support', 'Mode de suivi', 'Départ (%)', 'Fin (%)', 'Progression (points de %)', 'Pages papier estimées', 'Pages édition papier', 'Pages numériques lues', 'Pages édition numérique', 'Intégrale', 'Tome n°', 'Intégrale : unité', 'Intégrale : départ', 'Intégrale : fin', 'Session répartie', 'Durée répartie au prorata']];
    for (const s of Object.values(st.sessions).sort(bySessionTime)) {
      const b = st.books[s.bookId] || { title: '?', authors: [] };
      const n = cyclesOf(st, s.bookId).findIndex((c) => c.id === s.cycleId) + 1;
      const p = pagesOf(s, b);
      rows.push([frDate(s.date), frDate(s.endDate), b.title, b.authors.join(', '), n || null, s.startTime, s.endTime, hms(s.durationMs),
        s.durationMs == null ? null : s.durationMs / MIN, s.pageStart, s.pageEnd, p, p !== null && s.durationMs > 0 ? speed(p, s.durationMs) : null,
        s.source === 'timer' ? 'Chronomètre' : 'Manuelle', s.estimated ? 'oui' : 'non', s.note,
        FORMATS[sessionFormat(st, s)], trackingLabel(unitOf(s)), exact(s.pctStart), exact(s.pctEnd), exact(pctDelta(s)), estPagesOf(s, b), b.pages ?? null, digitalOf(s, b), fmtOf(s, b) === 'digital' ? totalFor(b, 'digital', s) : null,
        ...omnibusCells(st, b), ...(s.g ? [s.g.unit === 'percent' ? '%' : 'pages', exact(s.g.start), exact(s.g.end)] : [null, null, null]), s.group || null, s.splitEst ? 'oui' : null]);
    }
    return csv(rows);
  }
  function booksCSV(st, today) {
    const rows = [['Titre', 'Auteur', 'ISBN', 'Genre', 'Saga', 'Tome', 'Statut', 'Lecture n°', 'État de la lecture', 'Début', 'Fin', 'Pages édition papier', 'Page actuelle (unité suivie)', 'Progression (%)', 'Pages au format papier (dont estimées)', 'Temps total (h:mm:ss)', 'Temps total (minutes)', 'Sessions', 'Jours de lecture', 'Durée moyenne (minutes)', 'Pages papier par heure (dont estimées)', 'Note /5', 'Avis', 'Format', 'Mode de suivi', 'Support de la lecture', 'dont pages estimées', 'Position (%)', '% par heure', 'Pages édition numérique', 'Pages numériques lues', 'Pages numériques par heure', 'Type', 'Intégrale', 'Ordre dans l’intégrale', 'Première page du tome', 'Dernière page du tome', 'Début dans l’intégrale (%)', 'Fin dans l’intégrale (%)', 'Début (page papier de l’intégrale)', 'Fin (page papier de l’intégrale)', 'Début (page numérique de l’intégrale)', 'Fin (page numérique de l’intégrale)']];
    const format = (b) => FORMATS[formatOf(b)];
    for (const b of Object.values(st.books).sort((x, y) => x.title.localeCompare(y.title, 'fr'))) {
      const cycles = cyclesOf(st, b.id);
      const base = [b.title, b.authors.join(', '), b.isbn, b.genres.join(', '), b.series, b.volume, STATUS_LABEL[b.status]];
      const bd = b.bounds || {};
      const tail = [isOmni(b) ? 'Intégrale' : isVolume(b) ? 'Tome' : 'Livre', ...omnibusCells(st, b), b.firstPage ?? null, b.lastPage ?? null, ...BOUNDS.map((k) => (k.startsWith('pct') ? exact(bd[k]) : bd[k] ?? null))];
      if (!cycles.length) { rows.push([...base, null, null, null, null, b.pages, null, null, null, null, null, null, null, null, null, b.rating, b.review, format(b), trackingLabel(trackingOf(b)), null, null, null, null, b.digitalPages ?? null, null, null, ...tail]); continue; }
      cycles.forEach((c, i) => {
        const s = bookStats(st, b.id, c.id, today);
        const raw = currentPage(st, b, c), page = raw === null ? null : Math.round(raw);
        const total = totalFor(b, formatOf(b));
        const pct = usesPercent(b) ? position(st, b, c).pct : total && page != null ? Math.min(100, (page / total) * 100) : null;
        rows.push([...base, i + 1, STATUS_LABEL[c.status], frDate(c.startDate), frDate(c.endDate), b.pages, page, pct,
          s.pagesRead, hms(s.totalMs), s.totalMs == null ? null : s.totalMs / MIN, s.count || (s.countComplete ? 0 : null), s.readingDays, s.avgMs == null ? null : s.avgMs / MIN, s.pph, b.rating, b.review, format(b), trackingLabel(trackingOf(b)), FORMATS[cycleFormat(st, c)], s.pagesEst, exact(usesPercent(b) ? pct : null), s.pctPerHour, b.digitalPages ?? null, s.digiRead, s.dph, ...tail]);
      });
    }
    return csv(rows);
  }
  function dailyCSV(st) {
    const rows = [['Date', 'Temps de lecture (h:mm:ss)', 'Temps (minutes)', 'Pages au format papier', 'Pages à cheval sur minuit (non réparties)', 'Sessions', 'Pages papier par heure', 'Livres', 'dont pages estimées', 'Pages numériques lues', 'Pages numériques à cheval sur minuit']];
    const days = dayIndex(st);
    for (const d of [...days.keys()].sort()) {
      const x = days.get(d);
      rows.push([frDate(d), hms(x.ms), x.ms / MIN, x.pagesKnown ? x.pages : null, x.crossPages || null, x.count, speed(x.speedPages, x.speedMs),
        [...x.books].map((id) => (st.books[id] || {}).title).join(', '), x.pagesKnown ? x.est : null, x.digiKnown ? x.digi : null, x.crossDigi || null]);
    }
    return csv(rows);
  }

  /* ---------- Import avec validation et détection des doublons ---------- */
  const safeId = (v) => typeof v === 'string' && /^[A-Za-z0-9_\-]{1,80}$/.test(v);
  const num = (v) => (typeof v === 'number' && isFinite(v) ? v : null);
  const posInt = (v) => (Number.isInteger(v) && v >= 0 ? v : null);

  const pctValue = (v) => (num(v) !== null && v >= 0 && v <= 100 ? v : null);
  const readG = (g) => {
    if (!g || !['percent', 'pages'].includes(g.unit)) return null;
    const v = g.unit === 'percent' ? pctValue : posInt;
    const start = v(g.start), z = v(g.end), end = start !== null && z !== null && z < start ? null : z;
    return start === null && end === null ? null : { unit: g.unit, start, end, ...(g.unit === 'pages' && posInt(g.total) > 0 ? { total: g.total } : {}) };
  };
  const readSpan = (v) => (Array.isArray(v) && v.length === 2 && posInt(v[0]) !== null && (v[1] === null || posInt(v[1]) !== null) ? { lb: [v[0], v[1]] } : {});
  function readSession(x) {
    if (!x || !safeId(x.id) || !safeId(x.bookId) || !safeId(x.cycleId) || !isDate(x.date)) return null;
    const durationMs = num(x.durationMs) !== null && x.durationMs >= 0 ? x.durationMs : null;
    let segments = Array.isArray(x.segments) && x.segments.length && x.segments.every((g) => Array.isArray(g) && num(g[0]) !== null && num(g[1]) !== null && g[1] >= g[0]) ? x.segments.map((g) => [g[0], g[1]]) : null;
    let parts = Array.isArray(x.parts) && x.parts.length && x.parts.every((p) => p && isDate(p.d) && (p.ms === null || num(p.ms) !== null))
      ? x.parts.map((p) => {
        const o = { d: p.d, ms: p.ms };
        if (p.h && typeof p.h === 'object') { o.h = {}; for (let h = 0; h < 24; h++) if (num(p.h[h]) !== null) o.h[h] = p.h[h]; }
        return o;
      }) : null;
    if (!parts) parts = segments ? partsFromSegments(segments) : manualTiming(x.date, isTime(x.startTime) ? x.startTime : null, isTime(x.endTime) ? x.endTime : null, durationMs).parts;
    const unit = x.unit === 'percent' ? 'percent' : 'pages';
    const ps = unit === 'pages' ? posInt(x.pageStart) : null, pe = unit === 'pages' ? posInt(x.pageEnd) : null;
    const a = pctValue(x.pctStart), z = pctValue(x.pctEnd);
    const g = readG(x.g);
    return {
      ...(g ? { g } : {}), ...(safeId(x.group) ? { group: x.group } : {}), ...(x.splitEst ? { splitEst: true } : {}), ...readSpan(x.lb),
      unit, ...(FORMATS[x.format] ? { format: x.format } : {}), ...(unit === 'percent' ? { pctStart: a, pctEnd: a !== null && z !== null && z < a ? null : z } : {}),
      ...(unit === 'pages' && posInt(x.total) > 0 ? { total: x.total } : {}),
      id: x.id, bookId: x.bookId, cycleId: x.cycleId, source: x.source === 'timer' ? 'timer' : 'manual', date: x.date, endDate: parts[parts.length - 1].d,
      startTime: isTime(x.startTime) ? x.startTime : null, endTime: isTime(x.endTime) ? x.endTime : null, startMs: num(x.startMs), endMs: num(x.endMs),
      segments, durationMs, parts, estimated: !!x.estimated, pageStart: ps, pageEnd: ps !== null && pe !== null && pe < ps ? null : pe,
      note: clean(x.note, 2000), createdAt: num(x.createdAt) || 0, updatedAt: num(x.updatedAt) || 0,
    };
  }
  function readCycle(x) {
    if (!x || !safeId(x.id) || !safeId(x.bookId) || !['reading', 'finished', 'paused', 'abandoned'].includes(x.status)) return null;
    const d = x.declared;
    const declared = d && typeof d === 'object' ? { pages: posInt(d.pages), durationMs: num(d.durationMs), sessions: posInt(d.sessions), ...(pctValue(d.pct) === null ? {} : { pct: d.pct }), ...(num(d.at) === null ? {} : { at: d.at }), ...(d.unit === 'digital' ? { unit: 'digital' } : {}), ...(posInt(d.total) > 0 ? { total: d.total } : {}) } : null;
    const m = x.manualPage, page = m ? posInt(m.page) : null, pct = m ? pctValue(m.pct) : null;
    const mg = m ? readG(m.g) : null;
    const manualPage = m && num(m.at) !== null && (page !== null || pct !== null || mg) ? { page, ...(pct === null ? {} : { pct }), ...(FORMATS[m.format] ? { format: m.format } : {}), ...(posInt(m.total) > 0 ? { total: m.total } : {}), ...(m.init ? { init: true } : {}), ...(mg ? { g: mg } : {}), at: m.at } : null;
    return {
      ...(FORMATS[x.format] ? { format: x.format } : {}), ...(safeId(x.round) ? { round: x.round } : {}),
      id: x.id, bookId: x.bookId, status: x.status, startDate: isDate(x.startDate) ? x.startDate : null, endDate: isDate(x.endDate) ? x.endDate : null,
      startAuto: !!x.startAuto, manualPage,
      declared: declared && (declared.pages !== null || declared.durationMs !== null || declared.sessions !== null || declared.pct !== undefined) ? declared : null,
      createdAt: num(x.createdAt) || 0, updatedAt: num(x.updatedAt) || 0,
    };
  }
  function readActive(x) {
    if (!x || !safeId(x.id) || !safeId(x.bookId) || !safeId(x.cycleId) || !Array.isArray(x.segments) || !x.segments.length) return null;
    if (!x.segments.every((g, i) => Array.isArray(g) && num(g[0]) !== null && (num(g[1]) !== null || (g[1] === null && i === x.segments.length - 1)))) return null;
    const g = readG(x.g);
    const kind = { ...(x.unit === 'percent' ? { unit: 'percent', pageStart: null, pctStart: pctValue(x.pctStart) } : { unit: 'pages', pageStart: g || x.pageStart === null ? posInt(x.pageStart) : posInt(x.pageStart) || 0 }), ...(g ? { g } : {}) };
    return { id: x.id, bookId: x.bookId, cycleId: x.cycleId, ...kind, ...(FORMATS[x.format] ? { format: x.format } : {}), segments: x.segments.map((g) => [g[0], g[1]]), endRequestedMs: num(x.endRequestedMs), updatedAt: num(x.updatedAt) || 0, restore: null };
  }

  /* mode « merge » : ajoute ce qui manque ; « replace » : remplace tout. */
  function importData(st, raw, mode, now = Date.now()) {
    if (!raw || raw.app !== 'BookTempo' || !Array.isArray(raw.books) || !Array.isArray(raw.cycles) || !Array.isArray(raw.sessions)) {
      return { errors: ['Ce fichier n’est pas une sauvegarde BookTempo.'] };
    }
    if (raw.formatVersion > 4) return { errors: ['Sauvegarde créée par une version plus récente de BookTempo.'] };
    const report = { books: 0, cycles: 0, sessions: 0, duplicates: 0, updated: 0, invalid: 0 };
    let next = mode === 'replace' ? emptyState() : applyOps(st, []);
    if (mode === 'replace') for (const id of ['settings', 'drive']) if (st.meta[id]) next.meta[id] = st.meta[id]; /* propres à l'appareil */
    const bookMap = {}, cycleMap = {}, added = [];
    /* Sauvegardes antérieures : répartir le nombre de pages unique entre les deux éditions. */
    const migrated = new Map();
    for (const x of raw.books) {
      if (!x || !safeId(x.id)) { report.invalid++; continue; }
      const old = raw.formatVersion > 2 ? null : migrateBook(x, raw.sessions.filter((v) => v && v.bookId === x.id), raw.cycles.filter((c) => c && c.bookId === x.id));
      if (old) old.cycles.forEach((c) => migrated.set(c.id, c));
      const r = normalizeBook(old ? old.book : x, null, num(x.updatedAt) || now);
      if (r.errors.length) { report.invalid++; continue; }
      const b = { ...r.book, id: x.id, status: STATUS.includes(x.status) ? x.status : 'to_read', currentCycleId: safeId(x.currentCycleId) ? x.currentCycleId : null, addedAt: num(x.addedAt) || now };
      const existing = next.books[b.id] || (mode === 'merge' ? findDuplicateBook(next, b) : null);
      if (!existing) { next.books[b.id] = b; bookMap[x.id] = b.id; report.books++; added.push(b.id); continue; }
      bookMap[x.id] = existing.id;
      if (existing.id === b.id && b.updatedAt > existing.updatedAt) { next.books[b.id] = b; added.push(b.id); report.updated++; continue; }
      report.duplicates++;
      /* Livre déjà présent seul, rangé dans une intégrale dans le fichier : le rattachement est repris. */
      if (b.omnibusId && !existing.host) {
        next.books[existing.id] = { ...existing, omnibusId: b.omnibusId, host: b.host, order: b.order, ...(b.firstPage !== undefined ? { firstPage: b.firstPage } : {}), ...(b.lastPage !== undefined ? { lastPage: b.lastPage } : {}), ...(b.bounds ? { bounds: b.bounds } : {}) };
        added.push(existing.id);
      }
    }
    /* Les liens vers l'intégrale suivent les correspondances de l'import. */
    for (const id of added) {
      const b = next.books[id];
      if (b.omnibusId && bookMap[b.omnibusId] && bookMap[b.omnibusId] !== b.omnibusId) next.books[id] = { ...b, omnibusId: bookMap[b.omnibusId] };
    }
    const sameDeclared = (a, b) => JSON.stringify(a) === JSON.stringify(b);
    for (const x of raw.cycles) {
      const c = readCycle((x && migrated.get(x.id)) || x);
      if (!c || !bookMap[c.bookId]) { report.invalid++; continue; }
      c.bookId = bookMap[c.bookId];
      const originalId = c.id;
      const existing = next.cycles[c.id] || (mode === 'merge' ? Object.values(next.cycles).find((o) => o.bookId === c.bookId && o.startDate === c.startDate && o.endDate === c.endDate && (c.startDate || c.endDate || c.declared) && sameDeclared(o.declared, c.declared)) : null);
      if (!existing) { next.cycles[c.id] = c; cycleMap[originalId] = c.id; report.cycles++; continue; }
      cycleMap[originalId] = existing.id;
      if (existing.id === c.id && c.updatedAt > existing.updatedAt) { next.cycles[c.id] = c; report.updated++; } else report.duplicates++;
    }
    for (const c of Object.values(next.cycles)) if (c.round && cycleMap[c.round] && cycleMap[c.round] !== c.round) next.cycles[c.id] = { ...c, round: cycleMap[c.round] };
    for (const b of Object.values(next.books)) if (b.roundId && cycleMap[b.roundId] && cycleMap[b.roundId] !== b.roundId) next.books[b.id] = { ...b, roundId: cycleMap[b.roundId] };
    const fileFormats = new Map(raw.books.filter(Boolean).map((b) => [b.id, formatOf(b)]));
    const fingerprint = (s) => [s.bookId, s.format || '', s.date, s.startMs || s.startTime, s.pageStart, s.pageEnd, s.pctStart ?? '', s.pctEnd ?? '', s.g ? [s.g.unit, s.g.start, s.g.end].join('~') : '', s.group || '', s.durationMs == null ? '' : Math.round(s.durationMs / 1000)].join('|');
    const prints = new Set(Object.values(next.sessions).map(fingerprint));
    for (const x of raw.sessions) {
      const s = readSession(x);
      if (!s || !bookMap[s.bookId] || !cycleMap[s.cycleId]) { report.invalid++; continue; }
      if (!s.format) s.format = s.unit === 'percent' ? 'digital' : fileFormats.get(s.bookId) || 'paper'; /* anciennes sauvegardes */
      s.bookId = bookMap[s.bookId]; s.cycleId = cycleMap[s.cycleId];
      const existing = next.sessions[s.id];
      if (existing) { if (s.updatedAt > existing.updatedAt) { next.sessions[s.id] = s; report.updated++; } else report.duplicates++; continue; }
      if (mode === 'merge' && prints.has(fingerprint(s))) { report.duplicates++; continue; }
      next.sessions[s.id] = s; report.sessions++;
    }
    /* Cohérence : la lecture courante doit exister */
    for (const b of Object.values(next.books)) {
      if (b.currentCycleId && cycleMap[b.currentCycleId]) b.currentCycleId = cycleMap[b.currentCycleId];
      const c = next.cycles[b.currentCycleId];
      /* Un livre « à lire » peut n'avoir aucune lecture en cours (relecture d'une intégrale). */
      if ((!c || c.bookId !== b.id) && !(b.omnibusId && b.status === 'to_read' && !b.currentCycleId)) {
        const own = cyclesOf(next, b.id), last = own[own.length - 1];
        next.books[b.id] = { ...b, currentCycleId: last ? last.id : null };
      }
    }
    const a = readActive(raw.active);
    if (a && !next.meta.active && !next.sessions[a.id] && bookMap[a.bookId] && cycleMap[a.cycleId]) next.meta.active = { ...a, bookId: bookMap[a.bookId], cycleId: cycleMap[a.cycleId] };
    if (raw.goals && typeof raw.goals === 'object' && (mode === 'replace' || !next.meta.goals)) {
      const g = {};
      for (const d of GOALS) { const v = raw.goals[d.key]; if (v && Number.isInteger(v.value) && v.value > 0) g[d.key] = { on: !!v.on, value: v.value }; }
      next.meta.goals = g;
    }
    if (mode === 'replace' && raw.settings && typeof raw.settings === 'object') {
      const s = settingsOf(st), r = raw.settings;
      next.meta.settings = {
        ...s,
        theme: ['auto', 'light', 'dark'].includes(r.theme) ? r.theme : s.theme,
        accent: /^#[0-9a-f]{6}$/i.test(r.accent) ? r.accent : s.accent,
        heatMetric: r.heatMetric === 'pages' ? 'pages' : 'time',
        backupDays: posInt(r.backupDays) !== null ? r.backupDays : s.backupDays,
        textSize: TEXT_SIZES.includes(r.textSize) ? r.textSize : s.textSize,
        airy: typeof r.airy === 'boolean' ? r.airy : s.airy,
      };
    }
    /* Différences à écrire */
    const ops = [];
    for (const col of ['books', 'cycles', 'sessions', 'meta']) {
      for (const id in next[col]) if (next[col][id] !== st[col][id]) ops.push({ c: col, id, v: next[col][id] });
      for (const id in st[col]) if (!(id in next[col])) ops.push(del(col, id));
    }
    return { errors: [], ops, report };
  }

  const api = {
    MIN, HOUR, STATUS, STATUS_LABEL, GOALS, DEFAULT_SETTINGS,
    pad, dateStr, timeStr, isDate, isTime, dayNum, numDay, addDays, daysInclusive, weekday, localMs, weekStart, monthStart, monthEnd, addMonths, periodRange,
    uid, intOrNull, norm, cleanIsbn, isbnValid, toIsbn13,
    emptyState, settingsOf, goalsOf, activeOf, applyOps, put, putMeta, del,
    cyclesOf, sessionsOfCycle, sessionsOfBook, currentCycle, currentPage, progressOf, pagesOf, bySessionTime, speed,
    FORMATS, formatOf, trackingOf, usesPercent, unitOf, sessionFormat, cycleFormat, parsePercent, pctDelta, estPagesOf, anyPagesOf, sharePctOf, position,
    totalFor, digitalOf, paginationQuestion, migrate,
    isOmni, isVolume, spanOf, countFor, pageShare, boundsOf, volumeShareAt, globalDelta, endOfSession, rangeOf, readGlobal, readBounds, reachesEnd, boundsWarnings, newCycle, sessionKey, stampFormats, paginationData, paginationStamps, manualTiming,
    normalizeBook, findDuplicateBook, setStatus, setManualPage, supportChange, changeSupport, deleteBook, deleteCycle, saveCycle,
    partsFromSegments, manualTiming, saveSession,
    elapsed, isPaused, startTimer, pauseTimer, resumeTimer, requestEnd, cancelTimer, closedSegments, finishTimer,
    cycleAggregate, bookStats, dayIndex, streaks, precompute, periodStats, reviewYears, yearReview, comparison, speedSeries, goalProgress,
    trackChanges, drivePending, TEXT_SIZES,
    exportData, sessionsCSV, booksCSV, dailyCSV, importData,
  };
  root.BT = root.BT || {};
  root.BT.E = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
