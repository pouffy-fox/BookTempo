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

  const pagesOf = (s) => (s.pageStart != null && s.pageEnd != null && s.pageEnd >= s.pageStart ? s.pageEnd - s.pageStart : null);

  function currentPage(st, book, cycle) {
    if (!cycle) return null;
    if (cycle.status === 'finished' && book.pages) return book.pages;
    let best = null;
    for (const s of sessionsOfCycle(st, cycle.id)) {
      if (s.pageEnd == null) continue;
      const k = sessionKey(s);
      if (!best || k >= best.k) best = { k, page: s.pageEnd };
    }
    if (cycle.manualPage && (!best || cycle.manualPage.at >= best.k)) best = { k: cycle.manualPage.at, page: cycle.manualPage.page };
    let p = best ? best.page : null;
    if (p == null && cycle.declared && cycle.declared.pages != null) p = cycle.declared.pages;
    if (p == null) p = cycle.status === 'finished' ? null : 0;
    if (p != null && book.pages) p = Math.min(p, book.pages);
    return p;
  }

  function progressOf(st, book) {
    const c = currentCycle(st, book);
    const page = book.status === 'to_read' ? 0 : currentPage(st, book, c);
    const total = book.pages || null;
    let percent = null;
    if (book.status === 'finished') percent = 100;
    else if (total && page != null) percent = Math.min(100, (page / total) * 100);
    return { page, total, percent, remaining: total && page != null ? Math.max(0, total - page) : null };
  }

  /* ---------- Fiches ---------- */
  function normalizeBook(input, prev, now = Date.now()) {
    const errors = [];
    const title = clean(input.title, 300);
    if (!title) errors.push('Le titre est obligatoire.');
    const pages = intOrNull(input.pages);
    if (pages !== null && !(pages >= 1 && pages <= 100000)) errors.push('Le nombre de pages doit être un entier entre 1 et 100 000, ou vide.');
    const isbn = cleanIsbn(input.isbn);
    const cover = clean(input.cover, 200000);
    const rating = intOrNull(input.rating !== undefined ? input.rating : prev && prev.rating);
    const book = {
      id: (prev && prev.id) || input.id || uid('b'),
      title,
      authors: list(input.authors),
      cover: /^(https:\/\/|data:image\/)/i.test(cover) ? cover : '',
      pages: Number.isInteger(pages) ? pages : null,
      isbn,
      genres: list(input.genres),
      summary: clean(input.summary, 8000),
      publisher: clean(input.publisher, 200),
      publishedDate: clean(input.publishedDate, 40),
      series: clean(input.series, 200),
      volume: clean(input.volume, 20),
      status: (prev && prev.status) || (STATUS.includes(input.status) ? input.status : 'to_read'),
      currentCycleId: (prev && prev.currentCycleId) || null,
      rating: rating >= 1 && rating <= 5 ? rating : null,
      review: clean(input.review !== undefined ? input.review : prev && prev.review, 20000),
      addedAt: (prev && prev.addedAt) || input.addedAt || now,
      updatedAt: now,
    };
    return { errors, book, isbnWarning: isbn && !isbnValid(isbn) ? 'Cet ISBN semble incorrect (clé de contrôle invalide).' : '' };
  }

  function findDuplicateBook(st, b) {
    const isbn = b.isbn ? toIsbn13(b.isbn) : '';
    const key = norm(b.title) + '|' + norm((b.authors || [])[0]);
    return Object.values(st.books).find((x) => x.id !== b.id && (
      (isbn && x.isbn && toIsbn13(x.isbn) === isbn) ||
      (norm(x.title) + '|' + norm(x.authors[0]) === key && !(isbn && x.isbn)))) || null;
  }

  function newCycle(bookId, status, startDate, now) {
    return { id: uid('c'), bookId, status, startDate, endDate: null, startAuto: !!startDate, manualPage: null, declared: null, createdAt: now, updatedAt: now };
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
      if (!cycle || cycle.status === 'finished' || opts.newCycle) cycle = newCycle(bookId, 'reading', today, now);
      else { cycle.status = 'reading'; cycle.endDate = null; if (!cycle.startDate && !cycle.declared) { cycle.startDate = today; cycle.startAuto = true; } }
      currentId = cycle.id;
    } else if (status === 'paused') {
      if (!cycle || cycle.status === 'finished') cycle = newCycle(bookId, 'paused', today, now);
      cycle.status = 'paused'; cycle.endDate = null; currentId = cycle.id;
    } else if (status === 'finished' || status === 'abandoned') {
      if (!cycle) cycle = newCycle(bookId, status, null, now);
      if (endDate && cycle.startDate && endDate < cycle.startDate) return { errors: ['La date de fin précède la date de début.'], ops: [] };
      const alreadySame = cycle.status === status;
      cycle.status = status;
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

  function setManualPage(st, bookId, page, now = Date.now()) {
    const book = st.books[bookId], cycle = currentCycle(st, book);
    const p = intOrNull(page);
    if (!book || !cycle) return { errors: ['Commencez d’abord la lecture de ce livre.'], ops: [] };
    if (p === null || !(p >= 0) || (book.pages && p > book.pages)) return { errors: [`Indiquez une page entre 0 et ${book.pages || '…'}.`], ops: [] };
    return { errors: [], ops: [put('cycles', { ...cycle, manualPage: { page: p, at: now }, updatedAt: now })] };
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
    if (pages !== null && !(pages >= 0 && pages <= 100000)) errors.push('Le nombre de pages lues doit être un entier positif.');
    if (count !== null && !(count >= 1 && count <= 100000)) errors.push('Le nombre de sessions doit être un entier d’au moins 1.');
    if (durationMs !== null && !(durationMs > 0)) errors.push('Le temps total doit être positif, ou laissé vide.');
    if (errors.length) return { errors, warnings, ops: [] };
    if (book.pages && pages > book.pages) warnings.push(`${pages} pages lues dépasse les ${book.pages} pages de la fiche.`);
    if (prev) {
      const own = sessionsOfCycle(st, prev.id);
      const sp = sum(own.map((s) => pagesOf(s) || 0)), sd = sum(own.map((s) => s.durationMs || 0));
      if (pages !== null && pages < sp) warnings.push(`Les sessions détaillées totalisent déjà ${sp} pages : ce total détaillé sera retenu.`);
      if (durationMs !== null && durationMs < sd) warnings.push('Les sessions détaillées dépassent le temps total saisi : leur total sera retenu.');
    } else if ((startDate || endDate) && cyclesOf(st, book.id).some((c) => c.startDate === startDate && c.endDate === endDate)) {
      warnings.push('Une lecture de ce livre existe déjà avec les mêmes dates.');
    }
    const declared = pages === null && durationMs === null && count === null ? null : { pages, durationMs, sessions: count };
    const cycle = prev
      ? { ...prev, status, startDate, endDate, startAuto: prev.startAuto && prev.startDate === startDate, declared, updatedAt: now }
      : { ...newCycle(book.id, status, startDate, now), startAuto: false, endDate, declared };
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
    const pageStart = intOrNull(input.pageStart), pageEnd = intOrNull(input.pageEnd);
    for (const [v, l] of [[pageStart, 'départ'], [pageEnd, 'fin']]) {
      if (v === null) continue;
      if (!(v >= 0 && v <= 100000)) errors.push(`La page de ${l} doit être un entier positif.`);
      else if (book.pages && v > book.pages) errors.push(`La page de ${l} (${v}) dépasse les ${book.pages} pages du livre. Corrigez la fiche si votre édition en compte davantage.`);
    }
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
      if (timing.durationMs === null && (pageStart === null || pageEnd === null)) errors.push('Indiquez au moins une durée ou les pages de départ et de fin.');
    }
    if (errors.length) return { errors, warnings, ops: [] };

    /* Rattachement à une lecture */
    let cycle = input.cycleId && input.cycleId !== 'new' ? st.cycles[input.cycleId] : null;
    if (cycle && cycle.bookId !== book.id) cycle = null;
    if (!cycle && input.cycleId !== 'new') cycle = currentCycle(st, book);
    const ops = [];
    if (!cycle) {
      cycle = newCycle(book.id, 'reading', timing.date, now);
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
      ...timing, pageStart, pageEnd, note: clean(input.note, 2000), createdAt: prev ? prev.createdAt : now, updatedAt: now,
    };
    if (!unchanged) {
      for (const o of Object.values(st.sessions)) {
        if (o.id === session.id || o.bookId !== book.id) continue;
        const overlap = o.startMs && o.endMs && session.startMs && session.endMs && o.startMs < session.endMs && session.startMs < o.endMs;
        const twin = o.date === session.date && o.pageStart === session.pageStart && o.pageEnd === session.pageEnd &&
          Math.round((o.durationMs || 0) / MIN) === Math.round((session.durationMs || 0) / MIN) && o.startTime === session.startTime;
        if (twin) { warnings.push('Une session identique existe déjà (même date, mêmes pages, même durée).'); break; }
        if (overlap) { warnings.push('Cette session chevauche une autre session déjà enregistrée sur ce livre.'); break; }
      }
    }
    ops.push(put('sessions', session));
    return { errors, warnings, ops, session, reachedEnd: !!(book.pages && pageEnd === book.pages && cycle.status !== 'finished') };
  }

  /* ---------- Chronomètre : uniquement des horodatages persistés ---------- */
  function elapsed(active, now = Date.now()) {
    if (!active) return 0;
    const stop = active.endRequestedMs || now;
    return sum(active.segments.map(([a, b]) => Math.max(0, (b == null ? stop : b) - a)));
  }
  const isPaused = (a) => !!a && a.segments[a.segments.length - 1][1] != null;

  function startTimer(st, bookId, pageStart, now = Date.now()) {
    if (activeOf(st)) return { errors: ['Une session est déjà en cours. Terminez-la avant d’en démarrer une autre.'], ops: [] };
    const book = st.books[bookId];
    if (!book) return { errors: ['Choisissez un livre.'], ops: [] };
    const p = intOrNull(pageStart);
    if (p === null || !(p >= 0) || (book.pages && p > book.pages)) return { errors: [book.pages ? `La page de départ doit être entre 0 et ${book.pages}.` : 'Indiquez la page de départ (0 au début du livre).'], ops: [] };
    const before = { status: book.status, currentCycleId: book.currentCycleId };
    const cur = currentCycle(st, book);
    const r = setStatus(st, bookId, 'reading', { now });
    if (r.errors.length) return r;
    const active = {
      id: uid('s'), bookId, cycleId: r.cycle.id, pageStart: p, segments: [[now, null]], endRequestedMs: null, updatedAt: now,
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
    const pageStart = intOrNull(input.pageStart !== undefined ? input.pageStart : a.pageStart);
    const pageEnd = intOrNull(input.pageEnd);
    if (pageStart === null || !(pageStart >= 0)) errors.push('Indiquez la page de départ.');
    if (pageEnd !== null && !(pageEnd >= 0)) errors.push('La page atteinte doit être un entier positif.');
    if (book.pages && (pageStart > book.pages || pageEnd > book.pages)) errors.push(`Ce livre compte ${book.pages} pages. Corrigez la fiche si votre édition en compte davantage.`);
    if (pageEnd !== null && pageEnd < pageStart) errors.push('La page atteinte ne peut pas précéder la page de départ.');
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
      pageStart, pageEnd, note: clean(input.note, 2000), createdAt: now, updatedAt: now,
    };
    const ops = [put('sessions', session), del('meta', 'active')];
    return { errors, ops, session, reachedEnd: !!(book.pages && pageEnd === book.pages) };
  }

  /* ---------- Totaux d'une lecture (sessions + totaux déclarés, sans double compte) ---------- */
  function cycleAggregate(st, cycle, own) {
    own = own || sessionsOfCycle(st, cycle.id);
    const withPages = own.filter((s) => pagesOf(s) !== null), withDur = own.filter((s) => s.durationMs != null);
    const sPages = sum(withPages.map(pagesOf)), sMs = sum(withDur.map((s) => s.durationMs));
    const d = cycle.declared || {};
    const rem = (declared, detailed) => (declared == null ? null : Math.max(0, declared - detailed));
    const r = { pages: rem(d.pages, sPages), ms: rem(d.durationMs, sMs), count: rem(d.sessions, own.length), from: cycle.startDate, to: cycle.endDate, pair: null, cycle };
    /* Couple pages/temps exploitable pour la vitesse dans la partie non détaillée */
    const complete = own.every((s) => pagesOf(s) !== null && s.durationMs != null);
    if (d.pages != null && d.durationMs != null && complete && r.pages > 0 && r.ms > 0) r.pair = { pages: r.pages, ms: r.ms };
    const hasRem = r.pages > 0 || r.ms > 0 || r.count > 0;
    const pairs = own.filter((s) => pagesOf(s) !== null && s.durationMs > 0);
    const speedPages = sum(pairs.map(pagesOf)) + (r.pair ? r.pair.pages : 0);
    const speedMs = sum(pairs.map((s) => s.durationMs)) + (r.pair ? r.pair.ms : 0);
    return {
      pages: withPages.length || d.pages != null ? sPages + (r.pages || 0) : null,
      ms: withDur.length || d.durationMs != null ? sMs + (r.ms || 0) : null,
      count: own.length + (r.count || 0),
      countComplete: !cycle.declared || d.sessions != null || (!r.pages && !r.ms && own.length > 0),
      speedPages, speedMs, remainder: hasRem ? r : null, sessions: own,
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
    const pagesRead = known('pages').length ? sum(known('pages')) : null;
    const totalMs = known('ms').length ? sum(known('ms')) : null;
    const count = sum(aggs.map((x) => x.a.count));
    const countComplete = aggs.every((x) => x.a.countComplete);
    const speedPages = sum(aggs.map((x) => x.a.speedPages)), speedMs = sum(aggs.map((x) => x.a.speedMs));
    const pph = speed(speedPages, speedMs);

    /* Moyennes par session : sessions détaillées + restes dont le nombre de sessions est connu */
    let durSum = 0, durN = 0, pgSum = 0, pgN = 0;
    for (const s of sessions) {
      if (s.durationMs != null) { durSum += s.durationMs; durN++; }
      if (pagesOf(s) !== null) { pgSum += pagesOf(s); pgN++; }
    }
    for (const { a } of aggs) {
      const r = a.remainder;
      if (r && r.count > 0) { if (r.ms > 0) { durSum += r.ms; durN += r.count; } if (r.pages > 0) { pgSum += r.pages; pgN += r.count; } }
    }
    const durations = sessions.filter((s) => s.durationMs != null).map((s) => s.durationMs);
    const speeds = sessions.filter((s) => pagesOf(s) > 0 && s.durationMs >= MIN_SPEED_SAMPLE)
      .map((s) => ({ session: s, pph: speed(pagesOf(s), s.durationMs) }));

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
    let remainingMs = null, eta = null;
    if (book.status !== 'finished' && prog.remaining !== null && bookPph > 0) remainingMs = (prog.remaining / bookPph) * HOUR;
    if (today && cur && book.status === 'reading' && prog.remaining > 0) {
      const from = addDays(today, -29);
      const recent = sessionsOfCycle(st, cur.id).filter((s) => s.date >= from && s.date <= today && pagesOf(s) !== null);
      const rdays = new Set(recent.map((s) => s.date));
      const pages = sum(recent.map(pagesOf));
      if (rdays.size >= 2 && pages > 0) {
        const first = [...rdays].sort()[0];
        const window = daysInclusive(first, today);
        const perDay = pages / window;
        eta = { date: addDays(today, Math.ceil(prog.remaining / perDay)), perDay, window };
      }
    }
    return {
      ...prog, cycles: chosen, sessions, pagesRead, totalMs, count, countComplete,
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
    };
  }

  /* ---------- Journal par jour ---------- */
  function dayIndex(st) {
    const days = new Map();
    const get = (d) => {
      let x = days.get(d);
      if (!x) days.set(d, (x = { d, ms: 0, pages: 0, pagesKnown: false, crossPages: 0, speedPages: 0, speedMs: 0, count: 0, sessions: [], books: new Set(), hist: [] }));
      return x;
    };
    for (const s of Object.values(st.sessions)) {
      const pages = pagesOf(s), multi = s.parts.length > 1;
      for (const p of s.parts) {
        const x = get(p.d);
        x.ms += p.ms || 0; x.count++; x.sessions.push(s); x.books.add(s.bookId);
        if (pages !== null) {
          if (multi) x.crossPages += pages;
          else { x.pages += pages; x.pagesKnown = true; if (s.durationMs > 0) { x.speedPages += pages; x.speedMs += s.durationMs; } }
        }
      }
    }
    for (const c of Object.values(st.cycles)) {
      if (!c.declared || !c.startDate || c.startDate !== c.endDate) continue;
      const r = cycleAggregate(st, c).remainder;
      if (!r) continue;
      const x = get(c.startDate);
      x.ms += r.ms || 0; x.count += r.count || 0; x.books.add(c.bookId); x.hist.push({ cycle: c, ...r });
      if (r.pages !== null) { x.pages += r.pages; x.pagesKnown = true; }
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
  function precompute(st) {
    const bySession = Object.values(st.sessions);
    const grouped = {};
    for (const s of bySession) (grouped[s.cycleId] = grouped[s.cycleId] || []).push(s);
    const aggs = Object.values(st.cycles).map((c) => ({ c, a: cycleAggregate(st, c, (grouped[c.id] || []).sort(bySessionTime)) }));
    return { st, sessions: bySession, aggs, days: dayIndex(st) };
  }

  function periodStats(pre, range, today) {
    const { st, sessions, aggs, days } = pre;
    const all = !range.from;
    const inP = (d) => all || (d >= range.from && d <= range.to);
    let pages = 0, pagesKnown = false, ms = 0, msKnown = false, count = 0, speedPages = 0, speedMs = 0;
    let durSum = 0, durN = 0, pgSum = 0, pgN = 0, datedMs = 0, datedPages = 0;
    let excludedCross = 0, excludedHist = 0, undatedHist = 0, estimated = 0;
    const perBook = {};
    const book = (id) => perBook[id] || (perBook[id] = { id, ms: 0, pages: 0, finished: 0, touched: false });
    const hours = new Array(24).fill(0);
    let longestSession = null, bigSession = null;

    for (const s of sessions) {
      const inside = s.parts.filter((p) => inP(p.d));
      if (!inside.length) continue;
      const full = inside.length === s.parts.length;
      const b = book(s.bookId); b.touched = true;
      for (const p of inside) {
        if (p.ms != null) { ms += p.ms; datedMs += p.ms; msKnown = true; b.ms += p.ms; }
        if (p.h) for (const h in p.h) hours[h] += p.h[h];
      }
      if (s.estimated) estimated++;
      const pg = pagesOf(s);
      if (pg !== null) {
        if (full) {
          pages += pg; datedPages += pg; pagesKnown = true; b.pages += pg;
          if (s.durationMs > 0) { speedPages += pg; speedMs += s.durationMs; }
        } else excludedCross += pg;
      }
      if (inP(s.date)) {
        count++;
        if (s.durationMs != null) { durSum += s.durationMs; durN++; }
        if (pg !== null) { pgSum += pg; pgN++; }
        if (s.durationMs > 0 && (!longestSession || s.durationMs > longestSession.value)) longestSession = { value: s.durationMs, d: s.date, bookId: s.bookId };
        if (pg > 0 && (!bigSession || pg > bigSession.value)) bigSession = { value: pg, d: s.date, bookId: s.bookId };
      }
    }
    for (const { c, a } of aggs) {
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
      if (r.ms !== null) { ms += r.ms; msKnown = true; b.ms += r.ms; if (ranged) datedMs += r.ms; }
      if (r.pages !== null) { pages += r.pages; pagesKnown = true; b.pages += r.pages; if (ranged) datedPages += r.pages; }
      if (r.count) {
        count += r.count;
        if (r.ms > 0) { durSum += r.ms; durN += r.count; }
        if (r.pages > 0) { pgSum += r.pages; pgN += r.count; }
      }
      if (r.pair) { speedPages += r.pair.pages; speedMs += r.pair.ms; }
    }

    const finished = aggs.filter((x) => x.c.status === 'finished' && st.books[x.c.bookId] && (all || (x.c.endDate && inP(x.c.endDate))));
    finished.forEach((x) => { const b = book(x.c.bookId); b.finished++; });
    const finishedUnknownDate = all ? finished.filter((x) => !x.c.endDate).length : aggs.filter((x) => x.c.status === 'finished' && !x.c.endDate).length;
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
    const weekdays = Array.from({ length: 7 }, () => ({ ms: 0, pages: 0 }));
    for (const d of activeDates) {
      const x = days.get(d);
      if (x.pagesKnown && x.pages > 0 && (!recPages || x.pages > recPages.value)) recPages = { d, value: x.pages };
      if (x.ms > 0 && (!recMs || x.ms > recMs.value)) recMs = { d, value: x.ms };
      weekdays[weekday(d)].ms += x.ms; weekdays[weekday(d)].pages += x.pages;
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
        if (!bk || !(b.ms > 0 || b.pages > 0 || b.finished)) continue;
        for (const name of keysOf(bk)) {
          const k = norm(name) || name;
          const g = m.get(k) || { name, ms: 0, pages: 0, finished: 0, books: 0 };
          g.ms += b.ms; g.pages += b.pages; g.finished += b.finished; g.books++; m.set(k, g);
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
      range, finished: finished.length, finishedUnknownDate,
      pages: pagesKnown ? pages : null, ms: msKnown ? ms : null, count,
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
      if (c.status === 'finished' && c.endDate) years.add(c.endDate.slice(0, 4));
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
      months.push({ from, pages: s.pages, ms: s.ms, finished: s.finished });
    }
    const byTime = months.filter((m) => m.ms > 0), byPages = months.filter((m) => m.pages > 0);
    const top = (list, k) => list.reduce((best, m) => (!best || m[k] > best[k] ? m : best), null);
    const bestMonth = byTime.length ? { ...top(byTime, 'ms'), by: 'ms' } : byPages.length ? { ...top(byPages, 'pages'), by: 'pages' } : null;
    const books = pre.aggs.filter(({ c }) => c.status === 'finished' && c.endDate && c.endDate >= range.from && c.endDate <= range.to && c.endDate <= today && pre.st.books[c.bookId])
      .sort((a, b) => a.c.endDate.localeCompare(b.c.endDate) || a.c.createdAt - b.c.createdAt)
      .map(({ c }) => ({ book: pre.st.books[c.bookId], cycle: c }));
    const rated = [...new Map(books.filter((x) => x.book.rating >= 4).map((x) => [x.book.id, x.book])).values()];
    const favorites = rated.sort((a, b) => b.rating - a.rating || a.title.localeCompare(b.title, 'fr')).slice(0, 3);
    /* Année précédente, arrêtée à la même date pour une comparaison équitable */
    const prevYear = String(Number(year) - 1);
    let to = prevYear + (partial ? today.slice(4) : '-12-31');
    if (!isDate(to)) to = prevYear + '-02-28';
    const p = periodStats(pre, { from: prevYear + '-01-01', to }, today);
    const previous = p.pages > 0 || p.ms > 0 || p.finished > 0 ? { year: prevYear, to, pages: p.pages, ms: p.ms, finished: p.finished } : null;
    /* Ce qui figure dans le total annuel sans pouvoir être rattaché à un mois */
    const gap = (k) => stats[k] !== null && stats[k] > sum(months.map((m) => m[k] || 0));
    return {
      year, range, partial, stats, months, bestMonth, books, favorites, previous,
      unassigned: gap('pages') || gap('ms'),
      empty: !(stats.finished || stats.count || stats.pages > 0 || stats.ms > 0),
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
    return buckets.map((r) => { const p = periodStats(pre, r, today); return { ...r, pages: p.pages || 0, ms: p.ms || 0, finished: p.finished, pph: p.pph }; });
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
      return { ...g, done, target, percent: Math.min(100, (done / target) * 100) };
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
      app: 'BookTempo', formatVersion: 1, exportedAt: new Date(now).toISOString(),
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
  const frDate = (s) => (s ? s.split('-').reverse().join('/') : null);
  const hms = (ms) => { if (ms == null) return null; const t = Math.round(ms / 1000); return `${Math.floor(t / 3600)}:${pad(Math.floor((t % 3600) / 60))}:${pad(t % 60)}`; };

  function sessionsCSV(st) {
    const rows = [['Date', 'Date de fin', 'Livre', 'Auteur', 'Lecture n°', 'Heure de début', 'Heure de fin', 'Durée (h:mm:ss)', 'Durée (minutes)', 'Page de départ', 'Page de fin', 'Pages lues', 'Pages par heure', 'Saisie', 'Répartition à minuit estimée', 'Note']];
    for (const s of Object.values(st.sessions).sort(bySessionTime)) {
      const b = st.books[s.bookId] || { title: '?', authors: [] };
      const n = cyclesOf(st, s.bookId).findIndex((c) => c.id === s.cycleId) + 1;
      const p = pagesOf(s);
      rows.push([frDate(s.date), frDate(s.endDate), b.title, b.authors.join(', '), n || null, s.startTime, s.endTime, hms(s.durationMs),
        s.durationMs == null ? null : s.durationMs / MIN, s.pageStart, s.pageEnd, p, p !== null && s.durationMs > 0 ? speed(p, s.durationMs) : null,
        s.source === 'timer' ? 'Chronomètre' : 'Manuelle', s.estimated ? 'oui' : 'non', s.note]);
    }
    return csv(rows);
  }
  function booksCSV(st, today) {
    const rows = [['Titre', 'Auteur', 'ISBN', 'Genre', 'Saga', 'Tome', 'Statut', 'Lecture n°', 'État de la lecture', 'Début', 'Fin', 'Pages du livre', 'Page actuelle', 'Progression (%)', 'Pages lues', 'Temps total (h:mm:ss)', 'Temps total (minutes)', 'Sessions', 'Jours de lecture', 'Durée moyenne (minutes)', 'Pages par heure', 'Note /5', 'Avis']];
    for (const b of Object.values(st.books).sort((x, y) => x.title.localeCompare(y.title, 'fr'))) {
      const cycles = cyclesOf(st, b.id);
      const base = [b.title, b.authors.join(', '), b.isbn, b.genres.join(', '), b.series, b.volume, STATUS_LABEL[b.status]];
      if (!cycles.length) { rows.push([...base, null, null, null, null, b.pages, null, null, null, null, null, null, null, null, null, b.rating, b.review]); continue; }
      cycles.forEach((c, i) => {
        const s = bookStats(st, b.id, c.id, today);
        const page = currentPage(st, b, c);
        rows.push([...base, i + 1, STATUS_LABEL[c.status], frDate(c.startDate), frDate(c.endDate), b.pages, page, b.pages && page != null ? (page / b.pages) * 100 : null,
          s.pagesRead, hms(s.totalMs), s.totalMs == null ? null : s.totalMs / MIN, s.count || (s.countComplete ? 0 : null), s.readingDays, s.avgMs == null ? null : s.avgMs / MIN, s.pph, b.rating, b.review]);
      });
    }
    return csv(rows);
  }
  function dailyCSV(st) {
    const rows = [['Date', 'Temps de lecture (h:mm:ss)', 'Temps (minutes)', 'Pages lues', 'Pages à cheval sur minuit (non réparties)', 'Sessions', 'Pages par heure', 'Livres']];
    const days = dayIndex(st);
    for (const d of [...days.keys()].sort()) {
      const x = days.get(d);
      rows.push([frDate(d), hms(x.ms), x.ms / MIN, x.pagesKnown ? x.pages : null, x.crossPages || null, x.count, speed(x.speedPages, x.speedMs),
        [...x.books].map((id) => (st.books[id] || {}).title).join(', ')]);
    }
    return csv(rows);
  }

  /* ---------- Import avec validation et détection des doublons ---------- */
  const safeId = (v) => typeof v === 'string' && /^[A-Za-z0-9_\-]{1,80}$/.test(v);
  const num = (v) => (typeof v === 'number' && isFinite(v) ? v : null);
  const posInt = (v) => (Number.isInteger(v) && v >= 0 ? v : null);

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
    const ps = posInt(x.pageStart), pe = posInt(x.pageEnd);
    return {
      id: x.id, bookId: x.bookId, cycleId: x.cycleId, source: x.source === 'timer' ? 'timer' : 'manual', date: x.date, endDate: parts[parts.length - 1].d,
      startTime: isTime(x.startTime) ? x.startTime : null, endTime: isTime(x.endTime) ? x.endTime : null, startMs: num(x.startMs), endMs: num(x.endMs),
      segments, durationMs, parts, estimated: !!x.estimated, pageStart: ps, pageEnd: ps !== null && pe !== null && pe < ps ? null : pe,
      note: clean(x.note, 2000), createdAt: num(x.createdAt) || 0, updatedAt: num(x.updatedAt) || 0,
    };
  }
  function readCycle(x) {
    if (!x || !safeId(x.id) || !safeId(x.bookId) || !['reading', 'finished', 'paused', 'abandoned'].includes(x.status)) return null;
    const d = x.declared;
    const declared = d && typeof d === 'object' ? { pages: posInt(d.pages), durationMs: num(d.durationMs), sessions: posInt(d.sessions) } : null;
    return {
      id: x.id, bookId: x.bookId, status: x.status, startDate: isDate(x.startDate) ? x.startDate : null, endDate: isDate(x.endDate) ? x.endDate : null,
      startAuto: !!x.startAuto, manualPage: x.manualPage && posInt(x.manualPage.page) !== null && num(x.manualPage.at) !== null ? { page: x.manualPage.page, at: x.manualPage.at } : null,
      declared: declared && (declared.pages !== null || declared.durationMs !== null || declared.sessions !== null) ? declared : null,
      createdAt: num(x.createdAt) || 0, updatedAt: num(x.updatedAt) || 0,
    };
  }
  function readActive(x) {
    if (!x || !safeId(x.id) || !safeId(x.bookId) || !safeId(x.cycleId) || !Array.isArray(x.segments) || !x.segments.length) return null;
    if (!x.segments.every((g, i) => Array.isArray(g) && num(g[0]) !== null && (num(g[1]) !== null || (g[1] === null && i === x.segments.length - 1)))) return null;
    return { id: x.id, bookId: x.bookId, cycleId: x.cycleId, pageStart: posInt(x.pageStart) || 0, segments: x.segments.map((g) => [g[0], g[1]]), endRequestedMs: num(x.endRequestedMs), updatedAt: num(x.updatedAt) || 0, restore: null };
  }

  /* mode « merge » : ajoute ce qui manque ; « replace » : remplace tout. */
  function importData(st, raw, mode, now = Date.now()) {
    if (!raw || raw.app !== 'BookTempo' || !Array.isArray(raw.books) || !Array.isArray(raw.cycles) || !Array.isArray(raw.sessions)) {
      return { errors: ['Ce fichier n’est pas une sauvegarde BookTempo.'] };
    }
    if (raw.formatVersion > 1) return { errors: ['Sauvegarde créée par une version plus récente de BookTempo.'] };
    const report = { books: 0, cycles: 0, sessions: 0, duplicates: 0, updated: 0, invalid: 0 };
    let next = mode === 'replace' ? emptyState() : applyOps(st, []);
    if (mode === 'replace') for (const id of ['settings', 'drive']) if (st.meta[id]) next.meta[id] = st.meta[id]; /* propres à l'appareil */
    const bookMap = {}, cycleMap = {};
    for (const x of raw.books) {
      if (!x || !safeId(x.id)) { report.invalid++; continue; }
      const r = normalizeBook(x, null, num(x.updatedAt) || now);
      if (r.errors.length) { report.invalid++; continue; }
      const b = { ...r.book, id: x.id, status: STATUS.includes(x.status) ? x.status : 'to_read', currentCycleId: safeId(x.currentCycleId) ? x.currentCycleId : null, addedAt: num(x.addedAt) || now };
      const existing = next.books[b.id] || (mode === 'merge' ? findDuplicateBook(next, b) : null);
      if (!existing) { next.books[b.id] = b; bookMap[x.id] = b.id; report.books++; continue; }
      bookMap[x.id] = existing.id;
      if (existing.id === b.id && b.updatedAt > existing.updatedAt) { next.books[b.id] = b; report.updated++; } else report.duplicates++;
    }
    const sameDeclared = (a, b) => JSON.stringify(a) === JSON.stringify(b);
    for (const x of raw.cycles) {
      const c = readCycle(x);
      if (!c || !bookMap[c.bookId]) { report.invalid++; continue; }
      c.bookId = bookMap[c.bookId];
      const originalId = c.id;
      const existing = next.cycles[c.id] || (mode === 'merge' ? Object.values(next.cycles).find((o) => o.bookId === c.bookId && o.startDate === c.startDate && o.endDate === c.endDate && (c.startDate || c.endDate || c.declared) && sameDeclared(o.declared, c.declared)) : null);
      if (!existing) { next.cycles[c.id] = c; cycleMap[originalId] = c.id; report.cycles++; continue; }
      cycleMap[originalId] = existing.id;
      if (existing.id === c.id && c.updatedAt > existing.updatedAt) { next.cycles[c.id] = c; report.updated++; } else report.duplicates++;
    }
    const fingerprint = (s) => [s.bookId, s.date, s.startMs || s.startTime, s.pageStart, s.pageEnd, s.durationMs == null ? '' : Math.round(s.durationMs / 1000)].join('|');
    const prints = new Set(Object.values(next.sessions).map(fingerprint));
    for (const x of raw.sessions) {
      const s = readSession(x);
      if (!s || !bookMap[s.bookId] || !cycleMap[s.cycleId]) { report.invalid++; continue; }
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
      if (!c || c.bookId !== b.id) {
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
    normalizeBook, findDuplicateBook, setStatus, setManualPage, deleteBook, deleteCycle, saveCycle,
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
