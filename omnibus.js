/* BookTempo — intégrales : tomes, progression globale, relectures et sessions à cheval sur deux tomes.
   Fonctions pures : elles renvoient des opérations à enregistrer, comme le reste du moteur. */
(function (root) {
  'use strict';
  const E = typeof module !== 'undefined' && module.exports ? require('./engine.js') : root.BT.E;
  const { put, putMeta, del, applyOps, uid, formatOf, isOmni, isVolume } = E;
  const blank = (v) => v === null || v === undefined;
  const sum = (a) => a.reduce((x, y) => x + y, 0);
  const fail = (...errors) => ({ errors, ops: [], warnings: [] });

  const omnibuses = (st) => Object.values(st.books).filter(isOmni);
  const volumesOf = (st, id) => Object.values(st.books).filter((b) => b.omnibusId === id)
    .sort((a, b) => a.order - b.order || a.addedAt - b.addedAt || a.title.localeCompare(b.title, 'fr'));
  const hostOf = (o) => ({ pages: o.pages || null, digitalPages: o.digitalPages || null });
  /* Un tome suit le format de l'intégrale ; son unité découle du mode de saisie choisi pour elle. */
  const volumeMode = (o) => ({ format: formatOf(o), tracking: formatOf(o) === 'digital' ? (o.entry === 'percent' ? 'percent' : 'pages') : null });
  const nextOrder = (st, id) => Math.max(0, ...volumesOf(st, id).map((v) => v.order || 0)) + 1;
  const busy = (st, ids) => { const a = E.activeOf(st); return !!a && ids.includes(a.bookId); };
  const family = (st, id) => [id, ...volumesOf(st, id).map((v) => v.id)];

  /* ---------- Lecture en cours de l'intégrale (« tour ») ---------- */
  const inRound = (o, c) => (c.round || null) === (o.roundId || null);
  const roundCycles = (st, o, v) => E.cyclesOf(st, v.id).filter((c) => inRound(o, c));
  const doneInRound = (st, o, v) => roundCycles(st, o, v).some((c) => c.status === 'finished');
  /* Relecture d'un seul tome, déjà terminé pendant ce tour : sa position ne déplace pas l'intégrale. */
  const isRereadOfVolume = (st, o, v, c) => roundCycles(st, o, v).some((x) => x.id !== c.id && x.status === 'finished' && x.createdAt < c.createdAt);
  const doneCount = (st, o) => volumesOf(st, o.id).filter((v) => doneInRound(st, o, v)).length;
  const allDone = (st, o) => { const n = volumesOf(st, o.id).length; return n > 0 && doneCount(st, o) === n; };

  function currentVolume(st, o) {
    const list = volumesOf(st, o.id), a = E.activeOf(st);
    const active = a && list.find((v) => v.id === a.bookId);
    if (active) return active;
    const latest = (status) => list.filter((v) => v.status === status).sort((x, y) => y.updatedAt - x.updatedAt)[0];
    return latest('reading') || latest('paused') || list.find((v) => !doneInRound(st, o, v)) || null;
  }
  function nextVolume(st, volume) {
    const o = st.books[volume.omnibusId];
    if (!o) return null;
    const list = volumesOf(st, o.id), i = list.findIndex((v) => v.id === volume.id);
    const open = (v) => v.id !== volume.id && !doneInRound(st, o, v);
    return list.slice(i + 1).find(open) || list.find(open) || null;
  }
  function omniStatus(st, o) {
    if (allDone(st, o)) return 'finished';
    if (o.status === 'paused' || o.status === 'abandoned') return o.status;
    const list = volumesOf(st, o.id);
    if (!list.length) return o.status;
    const own = o.currentCycleId && E.sessionsOfCycle(st, o.currentCycleId).length;
    if (own || o.status === 'reading' || list.some((v) => v.status === 'reading' || doneInRound(st, o, v))) return 'reading';
    return list.some((v) => v.status === 'paused') ? 'paused' : 'to_read';
  }

  /* ---------- Progression ---------- */
  /* Progression d'un tome pour la lecture en cours de l'intégrale */
  function volumeProgress(st, o, v) {
    const p = E.progressOf(st, v), done = doneInRound(st, o, v), c = E.currentCycle(st, v);
    if (c && inRound(o, c) && c.status !== 'finished') return { ...p, done, status: v.status };
    if (done) return { ...p, percent: 100, page: p.total, done, status: v.status };
    return { ...p, percent: 0, page: null, done, status: v.status };
  }
  /* Ordre des saisies : moment de lecture, puis moment d'enregistrement */
  const at = (s) => [E.sessionKey(s), s.createdAt];
  /* position : dernière valeur connue dans l'intégrale (saisie, ou déduite des limites).
     readPct : part réellement lue, seulement si les limites de tous les tomes sont connues. */
  function omniProgress(st, o) {
    const format = formatOf(o), total = format === 'digital' ? o.digitalPages || null : o.pages || null;
    const list = volumesOf(st, o.id), status = omniStatus(st, o);
    let best = null, touched = false;
    const consider = ([k, made], unit, value, fmt, stamp) => {
      if (blank(value)) return;
      if (best && (k < best.k || (k === best.k && made < best.made))) return;
      const own = stamp || (fmt === 'digital' ? o.digitalPages : o.pages) || null;
      const pct = unit === 'percent' ? value : own ? Math.min(100, (value / own) * 100) : null;
      const page = unit === 'pages' && fmt === format && !stamp ? value : pct !== null && total ? (pct * total) / 100 : null;
      best = { k, made, pct, page };
    };
    const cycle = E.currentCycle(st, o);
    if (cycle) {
      for (const s of E.sessionsOfCycle(st, cycle.id)) {
        touched = true;
        const percent = E.unitOf(s) === 'percent';
        consider(at(s), percent ? 'percent' : 'pages', percent ? s.pctEnd : s.pageEnd, s.format || format, s.total);
      }
      const m = cycle.manualPage;
      if (m) { touched = true; consider([m.at, m.at], blank(m.pct) ? 'pages' : 'percent', blank(m.pct) ? m.page : m.pct, m.format || format, m.total); }
    }
    /* Valeur propre à un tome → position dans l'intégrale, si ses limites sont connues. */
    const fromVolume = (k, v, end, fmt, own) => {
      const bd = E.boundsOf(v, { unit: 'percent' }, fmt);
      if (!bd || !end) return;
      const share = end.pct ?? E.pageShare(v, fmt, end.page, E.totalFor(v, fmt, own), own);
      if (share !== null) consider(k, 'percent', bd.from + (share / 100) * (bd.to - bd.from), fmt);
    };
    for (const v of list) {
      for (const c of roundCycles(st, o, v)) {
        if (isRereadOfVolume(st, o, v, c)) continue;
        for (const s of E.sessionsOfCycle(st, c.id)) {
          touched = true;
          const fmt = s.format || format;
          if (s.g && !blank(s.g.end)) consider(at(s), s.g.unit, s.g.end, fmt, s.g.total);
          else fromVolume(at(s), v, E.endOfSession(s, v), fmt, s);
        }
        const m = c.manualPage;
        if (m && !m.init) { touched = true; if (!m.g) fromVolume([m.at, m.at], v, m, m.format || format, m); }
        if (c.status === 'finished') touched = true;
      }
    }
    let pct = best ? best.pct : null, page = best ? best.page : null;
    if (status === 'finished') { pct = 100; page = total; }
    else if (!best && !touched && !list.length) { const p = E.progressOf(st, o); pct = p.percent; page = p.page; }
    else if (!best && !touched) { pct = 0; page = 0; }
    /* Part lue d'après les tomes */
    let readPct = null;
    if (list.length) {
      const parts = list.map((v) => {
        const bd = E.boundsOf(v, { unit: 'percent' }, format), p = volumeProgress(st, o, v);
        return bd && p.percent !== null ? { width: bd.to - bd.from, p: p.percent } : null;
      });
      if (parts.every(Boolean)) readPct = sum(parts.map((x) => x.width * x.p)) / sum(parts.map((x) => x.width));
    }
    const eq = format === 'digital' && o.pages && pct !== null ? { total: o.pages, page: (o.pages * pct) / 100 } : null;
    return { format, unit: o.entry === 'percent' ? 'percent' : 'pages', total, pct, page, eq, readPct, status, done: doneCount(st, o), count: list.length, current: currentVolume(st, o), at: best ? best.k : null };
  }

  /* ---------- Fiches ---------- */
  /* Nouveau nombre de pages numériques de l'intégrale : des saisies utilisent-elles l'ancien ? */
  function globalPageData(st, o) {
    const ids = volumesOf(st, o.id).map((v) => v.id);
    return {
      sessions: Object.values(st.sessions).filter((s) => ids.includes(s.bookId) && s.g && s.g.unit === 'pages' && !s.g.total && (s.format || formatOf(o)) === 'digital'),
      volumes: volumesOf(st, o.id).filter((v) => v.bounds && (!blank(v.bounds.digitalStart) || !blank(v.bounds.digitalEnd))),
    };
  }
  function paginationQuestion(st, prev, next) {
    if (!prev.digitalPages || prev.digitalPages === next.digitalPages) return null;
    const own = E.paginationData(st, prev), g = globalPageData(st, prev);
    const count = own.sessions.length + own.cycles.length + g.sessions.length + g.volumes.length;
    return count ? { from: prev.digitalPages, to: next.digitalPages || null, count } : null;
  }
  /* Création ou modification d'une intégrale (ou transformation d'un livre existant). */
  function saveOmnibus(st, input, now = Date.now(), opts = {}) {
    const prev = input.id ? st.books[input.id] : null;
    if (prev && isVolume(prev)) return fail('Ce livre est déjà un tome d’une intégrale : retirez-le d’abord.');
    const r = E.normalizeBook({ ...input, kind: 'omnibus' }, prev, now);
    if (r.errors.length) return fail(...r.errors);
    const book = { ...r.book, status: prev ? prev.status : 'to_read' };
    const ops = [];
    if (prev) {
      const changed = formatOf(prev) !== formatOf(book) || (isOmni(prev) && prev.entry !== book.entry) || (opts.repaginate && prev.digitalPages !== book.digitalPages);
      if (changed && busy(st, family(st, prev.id))) return fail('Une session est en cours sur cette intégrale : terminez-la avant de changer de format, de suivi ou de pagination.');
      const support = E.changeSupport(st, prev, book, undefined, now, opts);
      if (support.errors.length) return fail(...support.errors);
      ops.push(...support.ops);
      const sessions = new Map(), old = prev.digitalPages;
      if (opts.repaginate && old && old !== book.digitalPages) {
        for (const s of globalPageData(st, prev).sessions) sessions.set(s.id, { ...s, g: { ...s.g, total: old }, updatedAt: now });
      }
      for (const v of volumesOf(st, prev.id)) {
        let next = { ...v, ...volumeMode(book), host: hostOf(book), updatedAt: now };
        if (opts.repaginate && old && old !== book.digitalPages && v.bounds) {
          /* Les limites en pages de l'ancienne pagination deviennent des pourcentages, qui restent justes. */
          const { digitalStart, digitalEnd, ...kept } = v.bounds;
          if (blank(kept.pctStart) && !blank(digitalStart)) kept.pctStart = (digitalStart / old) * 100;
          if (blank(kept.pctEnd) && !blank(digitalEnd)) kept.pctEnd = Math.min(100, (digitalEnd / old) * 100);
          next = { ...next, bounds: kept };
        }
        if (formatOf(prev) !== formatOf(book)) {
          const stamps = E.stampFormats(st, v, now);
          for (const s of stamps.sessions) sessions.set(s.id, { ...s, ...(sessions.get(s.id) || {}), format: s.format });
          ops.push(...[...stamps.cycles.values()].map((c) => put('cycles', c)));
          /* La numérotation locale appartient à l'ancien format. */
          if (next.firstPage !== undefined || next.lastPage !== undefined) {
            for (const s of E.sessionsOfBook(st, v.id)) {
              if (E.unitOf(s) !== 'pages' || s.lb || blank(s.pageEnd)) continue;
              const x = E.spanOf(v, s.format || formatOf(v));
              sessions.set(s.id, { ...(sessions.get(s.id) || s), format: s.format || formatOf(v), lb: [x.first, x.last], updatedAt: now });
            }
            delete next.firstPage; delete next.lastPage;
          }
        }
        ops.push(put('books', next));
      }
      ops.push(...[...sessions.values()].map((s) => put('sessions', s)));
    }
    ops.push(put('books', book));
    return { errors: [], warnings: [], ops, book };
  }
  /* Création ou modification d'un tome. */
  function saveVolume(st, omniId, input, now = Date.now(), opts = {}) {
    const o = st.books[omniId];
    if (!o || !isOmni(o)) return fail('Intégrale introuvable.');
    const prev = input.id ? st.books[input.id] : null;
    const r = E.normalizeBook({ ...input, ...volumeMode(o), omnibusId: o.id, host: hostOf(o), order: prev ? prev.order : input.order ?? nextOrder(st, o.id) }, prev, now);
    if (r.errors.length) return fail(...r.errors);
    const book = { ...r.book, status: prev ? prev.status : 'to_read' };
    if (!book.authors.length) book.authors = o.authors.slice();
    if (!book.genres.length) book.genres = o.genres.slice();
    const ops = [];
    if (prev) {
      const support = E.changeSupport(st, prev, book, undefined, now, opts);
      if (support.errors.length) return fail(...support.errors);
      ops.push(...support.ops);
    }
    ops.push(put('books', book));
    return { errors: [], warnings: overlapWarnings(applyOps(st, ops), o, book), ops, book };
  }
  /* Limites incohérentes entre tomes : signalées, jamais corrigées d'office. */
  function overlapWarnings(st, o, book) {
    const format = formatOf(o), mine = E.boundsOf(book, { unit: 'percent' }, format), out = [];
    const total = format === 'digital' ? o.digitalPages : o.pages;
    const pages = book.bounds && (format === 'digital' ? [book.bounds.digitalStart, book.bounds.digitalEnd] : [book.bounds.pageStart, book.bounds.pageEnd]);
    if (pages && total && pages.some((v) => !blank(v) && v > total)) out.push(`Une limite dépasse les ${total} pages de l’intégrale.`);
    if (mine) {
      const clash = volumesOf(st, o.id).find((v) => {
        if (v.id === book.id) return false;
        const b = E.boundsOf(v, { unit: 'percent' }, format);
        return b && b.from < mine.to - 0.5 && mine.from < b.to - 0.5;
      });
      if (clash) out.push(`Les limites de ce tome chevauchent celles de « ${clash.title} ».`);
    }
    return out;
  }
  /* Rattache un livre déjà présent : même fiche, même historique. */
  function attach(st, omniId, bookId, now = Date.now()) {
    const o = st.books[omniId], book = st.books[bookId];
    if (!o || !isOmni(o) || !book) return fail('Livre introuvable.');
    if (isOmni(book)) return fail('Une intégrale ne peut pas être un tome.');
    if (book.omnibusId) return fail(book.omnibusId === omniId ? 'Ce livre fait déjà partie de cette intégrale.' : 'Ce livre fait déjà partie d’une autre intégrale.');
    if (busy(st, [bookId])) return fail('Une session est en cours sur ce livre : terminez-la d’abord.');
    const ops = [];
    if (formatOf(book) !== formatOf(o)) {
      const stamps = E.stampFormats(st, book, now);
      ops.push(...stamps.sessions.map((s) => put('sessions', s)), ...[...stamps.cycles.values()].map((c) => put('cycles', c)));
    }
    const next = { ...book, ...volumeMode(o), omnibusId: o.id, host: hostOf(o), order: nextOrder(st, omniId), updatedAt: now };
    if (formatOf(book) !== formatOf(o)) { delete next.firstPage; delete next.lastPage; }
    ops.push(put('books', next));
    return { errors: [], warnings: [], ops, book: next };
  }
  /* Le livre redevient indépendant ; ses données et leurs calculs sont conservés. */
  function detach(st, bookId, now = Date.now()) {
    const book = st.books[bookId];
    if (!book || !book.omnibusId) return fail('Ce livre n’est pas un tome.');
    if (busy(st, [bookId])) return fail('Une session est en cours sur ce tome : terminez-la d’abord.');
    const { omnibusId, ...rest } = book;
    return { errors: [], ops: [put('books', { ...rest, updatedAt: now })] };
  }
  function move(st, bookId, step, now = Date.now()) {
    const book = st.books[bookId];
    if (!book || !book.omnibusId) return fail('Ce livre n’est pas un tome.');
    const list = volumesOf(st, book.omnibusId), i = list.findIndex((v) => v.id === bookId), j = i + step;
    if (j < 0 || j >= list.length) return { errors: [], ops: [] };
    [list[i], list[j]] = [list[j], list[i]];
    return { errors: [], ops: list.map((v, k) => (v.order === k + 1 ? null : put('books', { ...v, order: k + 1, updatedAt: now }))).filter(Boolean) };
  }
  function deleteOmnibus(st, id, withVolumes, now = Date.now()) {
    const ops = [];
    for (const v of volumesOf(st, id)) {
      if (withVolumes) ops.push(...E.deleteBook(st, v.id));
      else { const { omnibusId, ...rest } = v; ops.push(put('books', { ...rest, updatedAt: now })); }
    }
    return [...ops, ...E.deleteBook(st, id)];
  }

  /* ---------- Lectures ---------- */
  /* Lecture ouverte d'un livre ou d'un tome ; créée si nécessaire. */
  function openCycle(st, bookId, date, now) {
    const book = st.books[bookId], cur = E.currentCycle(st, book);
    if (cur && cur.status !== 'finished') return { cycle: cur, ops: [] };
    const cycle = E.newCycle(st, bookId, 'reading', date || E.dateStr(now), now);
    return { cycle, ops: [put('cycles', cycle), put('books', { ...book, status: 'reading', currentCycleId: cycle.id, updatedAt: now })] };
  }
  /* Lecture qui reçoit une session déplacée : une session antérieure à la fin d'une lecture terminée
     en fait partie, elle n'ouvre pas une relecture. */
  function cycleFor(st, bookId, date, now) {
    const book = st.books[bookId], cur = E.currentCycle(st, book), o = st.books[book.omnibusId];
    if (cur && cur.status === 'finished' && (!o || inRound(o, cur))) {
      if (cur.endDate ? date <= cur.endDate : date < E.dateStr(cur.createdAt)) return { cycle: cur, ops: [] };
    }
    return openCycle(st, bookId, date, now);
  }
  /* Position saisie à la main dans l'intégrale, dans son unité de suivi. */
  function setOmniPosition(st, id, value, now = Date.now()) {
    const o = st.books[id];
    if (!o || !isOmni(o)) return fail('Intégrale introuvable.');
    const percent = o.entry === 'percent', total = formatOf(o) === 'digital' ? o.digitalPages : o.pages;
    const v = percent ? E.parsePercent(value) : E.intOrNull(value);
    if (v === null || Number.isNaN(v) || !(v >= 0) || (!percent && total && v > total)) return fail(percent ? 'Indiquez un pourcentage entre 0 et 100.' : `Indiquez un numéro de page entier entre 0 et ${total || '…'}.`);
    const r = openCycle(st, id, null, now);
    const next = applyOps(st, r.ops);
    const cycle = next.cycles[r.cycle.id];
    const ops = [...r.ops, put('cycles', { ...cycle, manualPage: percent ? { page: null, pct: v, at: now } : { page: v, format: formatOf(o), at: now }, updatedAt: now })];
    /* Limites connues : la progression du tome concerné suit. */
    for (const vol of volumesOf(st, id)) {
      const c = E.currentCycle(st, vol);
      if (!c || c.status === 'finished' || vol.status !== 'reading') continue;
      const g = { unit: percent ? 'percent' : 'pages', start: null, end: v };
      const share = E.volumeShareAt(vol, g, formatOf(o), v);
      if (share > 0 && share <= 100) ops.push(put('cycles', { ...c, manualPage: { page: null, g, format: formatOf(o), at: now }, updatedAt: now }));
    }
    return { errors: [], ops };
  }
  /* Progression d'un tome saisie à la main : page affichée et/ou pourcentage du tome. */
  function setVolumePosition(st, bookId, input, now = Date.now()) {
    const book = st.books[bookId], cycle = book && E.currentCycle(st, book);
    if (!book || !cycle) return fail('Commencez d’abord la lecture de ce tome.');
    const format = formatOf(book), total = E.totalFor(book, format);
    const page = E.intOrNull(input.page), pct = E.parsePercent(input.pct);
    if (page === null && pct === null) return fail('Indiquez la page ou le pourcentage du tome.');
    if (page !== null && (!(page >= 0) || (total && page > total))) return fail(`Indiquez un numéro de page entier entre ${E.spanOf(book, format).first} et ${total || '…'}.`);
    if (Number.isNaN(pct)) return fail('Indiquez un pourcentage entre 0 et 100.');
    const manualPage = { page, ...(pct === null ? {} : { pct }), format, at: now };
    return { errors: [], ops: [put('cycles', { ...cycle, manualPage, updatedAt: now })], reachedEnd: pct === 100 || (!!total && page === total) };
  }
  /* Tome terminé : date de fin, note, puis ouverture facultative du tome suivant. */
  function finishVolume(st, bookId, opts = {}, now = Date.now()) {
    const book = st.books[bookId];
    if (!book) return fail('Tome introuvable.');
    const ops = [];
    let next = st;
    const step = (list) => { ops.push(...list); next = applyOps(next, list); };
    const c = E.currentCycle(st, book);
    if (!(book.status === 'finished' && c && c.status === 'finished')) {
      const r = E.setStatus(next, bookId, 'finished', { endDate: opts.endDate === undefined ? E.dateStr(now) : opts.endDate, now });
      if (r.errors.length) return r;
      step(r.ops);
    }
    if (opts.rating !== undefined) step([put('books', { ...next.books[bookId], rating: opts.rating >= 1 && opts.rating <= 5 ? opts.rating : null, updatedAt: now })]);
    if (opts.startId) {
      const target = next.books[opts.startId];
      if (!target) return fail('Tome suivant introuvable.');
      const o = next.books[book.omnibusId];
      const open = E.currentCycle(next, target);
      const fresh = !open || open.status === 'finished' || (o && !inRound(o, open));
      const r = E.setStatus(next, opts.startId, 'reading', { now, newCycle: !!(open && o && !inRound(o, open)) });
      if (r.errors.length) return r;
      step(r.ops);
      /* Nouveau tome : il démarre à sa première page, sans déplacer la position dans l'intégrale. */
      if (fresh) {
        const b = next.books[opts.startId], cy = E.currentCycle(next, b), format = formatOf(b);
        step([put('cycles', { ...cy, manualPage: { page: E.spanOf(b, format).first, pct: 0, format, at: now, init: true }, updatedAt: now })]);
      }
    }
    return { errors: [], ops };
  }
  /* Tomes lus avant l'ajout de l'intégrale : marqués terminés, date facultative. */
  function markRead(st, ids, endDate, now = Date.now()) {
    const ops = [];
    let next = st;
    for (const id of ids) {
      const b = next.books[id], o = b && next.books[b.omnibusId];
      if (!o || doneInRound(next, o, b)) continue;
      const r = E.setStatus(next, id, 'finished', { endDate: endDate || null, now });
      if (r.errors.length) return r;
      ops.push(...r.ops); next = applyOps(next, r.ops);
    }
    return { errors: [], ops };
  }
  /* Relecture complète : nouveau tour. Les lectures précédentes restent dans l'historique. */
  function restart(st, id, now = Date.now()) {
    const o = st.books[id];
    if (!o || !isOmni(o)) return fail('Intégrale introuvable.');
    if (busy(st, family(st, id))) return fail('Une session est en cours sur cette intégrale : terminez-la d’abord.');
    const ops = [], today = E.dateStr(now), prev = E.currentCycle(st, o);
    if (prev && prev.status !== 'finished') {
      const done = allDone(st, o);
      ops.push(put('cycles', { ...prev, status: done ? 'finished' : 'paused', ...(done ? { endDate: today } : {}), updatedAt: now }));
    }
    const cycle = E.newCycle(st, id, 'reading', today, now);
    ops.push(put('cycles', cycle), put('books', { ...o, roundId: cycle.id, currentCycleId: cycle.id, status: 'reading', updatedAt: now }));
    for (const v of volumesOf(st, id)) {
      const c = E.currentCycle(st, v);
      if (c && c.status === 'reading') ops.push(put('cycles', { ...c, status: 'paused', updatedAt: now }));
      ops.push(put('books', { ...v, status: 'to_read', currentCycleId: null, updatedAt: now }));
    }
    return { errors: [], ops };
  }

  /* ---------- Sessions ---------- */
  /* Rattache à un tome une session enregistrée sur l'intégrale. */
  function assignSession(st, sessionId, bookId, now = Date.now()) {
    const s = st.sessions[sessionId], v = st.books[bookId];
    if (!s || !v || v.omnibusId !== s.bookId) return fail('Choisissez un tome de cette intégrale.');
    const percent = E.unitOf(s) === 'percent', format = s.format || formatOf(st.books[s.bookId]);
    const start = percent ? s.pctStart : s.pageStart, end = percent ? s.pctEnd : s.pageEnd;
    const r = cycleFor(st, bookId, s.date, now);
    const g = blank(start) && blank(end) ? null : { unit: percent ? 'percent' : 'pages', start: start ?? null, end: end ?? null, ...(s.total ? { total: s.total } : {}) };
    const { total, g: old, ...rest } = s;
    const next = { ...rest, bookId, cycleId: r.cycle.id, format, pageStart: null, pageEnd: null, ...(percent ? { pctStart: null, pctEnd: null } : {}), ...(g ? { g } : {}), updatedAt: now };
    return { errors: [], ops: [...r.ops, put('sessions', next)] };
  }

  /* Découpe le temps d'une session après « ms » millisecondes de lecture : rien n'est ajouté ni perdu. */
  function sliceTiming(s, ms) {
    const stamp = (segments) => {
      const startMs = segments[0][0], endMs = segments[segments.length - 1][1], parts = E.partsFromSegments(segments);
      return { date: E.dateStr(startMs), endDate: parts[parts.length - 1].d, startTime: E.timeStr(startMs), endTime: E.timeStr(endMs), startMs, endMs, segments, durationMs: sum(segments.map(([a, b]) => b - a)), parts, estimated: false };
    };
    if (s.segments && Math.abs(sum(s.segments.map(([a, b]) => b - a)) - s.durationMs) < 1000) {
      const head = [], tail = [];
      let done = 0;
      for (const [a, b] of s.segments) {
        const room = ms - done;
        if (room >= b - a) head.push([a, b]);
        else if (room <= 0) tail.push([a, b]);
        else { head.push([a, a + room]); tail.push([a + room, b]); }
        done += b - a;
      }
      if (head.length && tail.length) return [stamp(head), stamp(tail)];
    }
    const first = [], second = [];
    let left = ms;
    for (const p of s.parts) {
      const all = p.ms || 0, take = Math.max(0, Math.min(all, left));
      left -= take;
      const piece = (n) => ({ d: p.d, ms: n, ...(p.h ? { h: Object.fromEntries(Object.entries(p.h).map(([h, v]) => [h, (v * n) / all])) } : {}) });
      if (take > 0) first.push(piece(take));
      if (all - take > 0) second.push(piece(all - take));
    }
    const make = (parts, durationMs, edge) => ({ date: parts[0].d, endDate: parts[parts.length - 1].d, parts, durationMs, segments: null, estimated: s.estimated, ...edge });
    return [
      make(first, ms, { startTime: s.startTime, startMs: s.startMs, endTime: null, endMs: null }),
      make(second, s.durationMs - ms, { startTime: null, startMs: null, endTime: s.endTime, endMs: s.endMs }),
    ];
  }
  const untimed = (date) => ({ date, endDate: date, startTime: null, endTime: null, startMs: null, endMs: null, segments: null, durationMs: null, parts: [{ d: date, ms: null }], estimated: false });
  const timingOf = (s) => Object.fromEntries(['date', 'endDate', 'startTime', 'endTime', 'startMs', 'endMs', 'segments', 'durationMs', 'parts', 'estimated'].map((k) => [k, s[k]]));

  /* Répartit une session entre un tome et le suivant.
     spec : { nextId, first, second, time: { mode: 'prorata' | 'manual' | 'unknown', firstMs }, unknownProgress }
     first / second : { unit, pageStart, pageEnd, pctStart, pctEnd, g } pour chaque tome. */
  function splitSession(st, sessionId, spec, now = Date.now()) {
    const s = st.sessions[sessionId], a = s && st.books[s.bookId], b = st.books[spec.nextId];
    if (!s || !a || !a.omnibusId) return fail('Seule une session de tome peut être répartie.');
    if (!b || b.omnibusId !== a.omnibusId || b.id === a.id) return fail('Choisissez un autre tome de la même intégrale.');
    const o = st.books[a.omnibusId], D = s.durationMs;
    const ops = [];
    let next = st;
    const step = (list) => { ops.push(...list); next = applyOps(next, list); };
    const target = cycleFor(next, b.id, s.date, now);
    step(target.ops);
    /* Chaque part passe les mêmes contrôles qu'une session ordinaire. */
    const build = (book, cycleId, values) => {
      const empty = spec.unknownProgress;
      const unit = values.unit || E.unitOf(s);
      const input = { bookId: book.id, cycleId, date: s.date, durationMs: E.MIN, format: s.format || formatOf(book), unit,
        pageStart: empty ? '' : values.pageStart, pageEnd: empty ? '' : values.pageEnd, pctStart: empty ? '' : values.pctStart, pctEnd: empty ? '' : values.pctEnd, g: empty ? null : values.g || null };
      return E.saveSession(next, input, now);
    };
    const first = build(a, s.cycleId, spec.first || {});
    if (first.errors.length) return fail(...first.errors.map((x) => `${a.title} : ${x}`));
    const second = build(b, target.cycle.id, spec.second || {});
    if (second.errors.length) return fail(...second.errors.map((x) => `${b.title} : ${x}`));
    const strip = ({ g, lb, total, pctStart, pctEnd, splitEst, ...rest }) => rest;
    const values = (x) => Object.fromEntries(['unit', 'format', 'pageStart', 'pageEnd', 'pctStart', 'pctEnd', 'g'].filter((k) => x[k] !== undefined).map((k) => [k, x[k]]));
    const partA = { ...strip(s), ...values(first.session), ...(s.lb ? { lb: s.lb } : {}), ...(s.total ? { total: s.total } : {}) };
    const partB = { ...strip(s), ...values(second.session), id: uid('s'), bookId: b.id, cycleId: target.cycle.id, note: '', createdAt: now };

    let mode = D == null ? 'none' : spec.time && spec.time.mode;
    let slices = null;
    if (mode === 'prorata') {
      const weigh = [
        (x, k) => E.anyPagesOf(x, k), (x) => E.rangeOf(x), (x, k) => E.globalDelta(x, k),
      ];
      let w = null;
      for (const f of weigh) { const x = f(partA, a), y = f(partB, b); if (x !== null && y !== null && x + y > 0) { w = [x, y]; break; } }
      if (!w) return fail('Répartition au prorata impossible sans la progression des deux tomes : saisissez la durée de chacun, ou choisissez « Je ne sais pas ».');
      const ms = Math.round((D * w[0]) / (w[0] + w[1]));
      if (!(ms > 0 && ms < D)) return fail('Un des deux tomes n’a aucune progression : saisissez la durée de chacun.');
      slices = sliceTiming(s, ms);
    } else if (mode === 'manual') {
      const ms = spec.time.firstMs;
      if (!(ms > 0 && ms < D)) return fail(`La durée du premier tome doit être comprise entre 1 seconde et la durée totale (moins 1 seconde au moins).`);
      slices = sliceTiming(s, ms);
    } else if (mode !== 'unknown' && mode !== 'none') return fail('Choisissez comment répartir le temps.');

    const group = s.group || s.id;
    const timing = slices || [untimed(s.date), untimed(s.date)];
    const flag = mode === 'prorata' ? { splitEst: true } : {};
    step([put('sessions', { ...partA, ...timing[0], group, ...flag, updatedAt: now }), put('sessions', { ...partB, ...timing[1], group, ...flag, updatedAt: now })]);

    /* Ce qui ne peut être attribué à aucun tome reste porté par l'intégrale, compté une seule fois. */
    /* Position globale couvrant les deux tomes, quand leur frontière est inconnue */
    const errors = [];
    const whole = spec.global ? E.readGlobal(spec.global, a, s.format || formatOf(a), errors) : s.g || null;
    if (errors.length) return fail(...errors);
    const keepProgress = !!spec.unknownProgress && !!whole;
    const keepTime = mode === 'unknown';
    if (keepProgress || keepTime) {
      const holder = cycleFor(next, o.id, s.date, now);
      step(holder.ops);
      const percent = keepProgress ? whole.unit === 'percent' : formatOf(o) === 'digital' && o.entry === 'percent';
      step([put('sessions', {
        id: uid('s'), bookId: o.id, cycleId: holder.cycle.id, source: s.source, format: s.format || formatOf(o), unit: percent ? 'percent' : 'pages',
        pageStart: keepProgress && !percent ? whole.start : null, pageEnd: keepProgress && !percent ? whole.end : null,
        ...(percent ? { pctStart: keepProgress ? whole.start : null, pctEnd: keepProgress ? whole.end : null } : {}),
        ...(keepProgress && whole.total ? { total: whole.total } : {}),
        ...(keepTime ? timingOf(s) : untimed(s.date)), group, note: '', createdAt: now, updatedAt: now,
      })]);
    }
    return { errors: [], warnings: [...first.warnings, ...second.warnings].filter((x) => !/identique|chevauche une autre/.test(x)), ops, group };
  }
  const groupOf = (st, group) => Object.values(st.sessions).filter((s) => s.group === group);

  /* ---------- Statistiques de l'intégrale (toutes lectures confondues) ---------- */
  function omniStats(st, id) {
    const o = st.books[id], books = family(st, id).map((x) => st.books[x]);
    const cycles = books.flatMap((b) => E.cyclesOf(st, b.id));
    const aggs = cycles.map((c) => E.cycleAggregate(st, c));
    const sessions = aggs.flatMap((a) => a.sessions).sort(E.bySessionTime);
    const total = (k) => { const v = aggs.map((a) => a[k]).filter((x) => x !== null); return v.length ? sum(v) : null; };
    const grouped = sessions.filter((s) => s.group);
    const count = sum(aggs.map((a) => a.count)) - (grouped.length - new Set(grouped.map((s) => s.group)).size);
    const days = new Set(sessions.flatMap((s) => s.parts.map((p) => p.d)));
    const timed = sessions.filter((s) => s.durationMs > 0).map((s) => {
      const b = st.books[s.bookId];
      return { ms: s.durationMs, pct: isOmni(b) ? E.sharePctOf(s, b) : E.globalDelta(s, b) };
    }).filter((x) => x.pct !== null);
    const pctPerHour = E.speed(sum(timed.map((x) => x.pct)), sum(timed.map((x) => x.ms)));
    const p = omniProgress(st, o);
    const ms = total('ms');
    return {
      progress: p, sessions, count, ms, days: days.size,
      pages: total('pages'), est: total('est'), digi: total('digi'),
      pph: E.speed(sum(aggs.map((a) => a.speedPages)), sum(aggs.map((a) => a.speedMs))),
      dph: E.speed(sum(aggs.map((a) => a.speedDigi)), sum(aggs.map((a) => a.speedDigiMs))),
      pctPerHour, remainingMs: p.pct !== null && p.pct < 100 && pctPerHour > 0 ? ((100 - p.pct) / pctPerHour) * E.HOUR : null,
      booksRead: cycles.filter((c) => c.status === 'finished' && !isOmni(st.books[c.bookId])).length,
    };
  }
  /* Totaux saisis à la fois sur l'intégrale et sur ses tomes : risque de double compte. */
  function declaredWarning(st, bookId) {
    const b = st.books[bookId];
    if (!b) return null;
    const has = (id) => E.cyclesOf(st, id).some((c) => c.declared);
    const clash = isOmni(b) ? volumesOf(st, bookId).some((v) => has(v.id)) : !!b.omnibusId && has(b.omnibusId);
    return clash ? 'Des totaux sont déjà saisis à la fois pour l’intégrale et pour ses tomes : les mêmes pages ou le même temps pourraient être comptés deux fois.' : null;
  }

  Object.assign(E, {
    omnibuses, volumesOf, currentVolume, nextVolume, omniStatus, omniProgress, volumeProgress, doneInRound,
    omniPaginationQuestion: paginationQuestion, saveOmnibus, saveVolume, attachVolume: attach, detachVolume: detach, moveVolume: move, deleteOmnibus,
    openCycle, setOmniPosition, setVolumePosition, finishVolume, markVolumesRead: markRead, restartOmnibus: restart,
    assignSession, splitSession, sliceTiming, groupOf, omniStats, declaredWarning,
  });
  if (typeof module !== 'undefined' && module.exports) module.exports = E;
})(typeof globalThis !== 'undefined' ? globalThis : this);
