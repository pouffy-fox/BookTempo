/* BookTempo — formulaires, actions, recherche, scan, réglages et sauvegardes. */
(function (root) {
  'use strict';
  const { E, App, Books } = root.BT;
  const { esc, num, dur, date, today, plural, icon, cover, options, segmented, field, dateInput, timeInput, numInput, durationInput, readDuration, normalizeTime, percentInput, pctText, pctField, positionText, bookLabel } = root.BT.U;
  const ART = App.ENV === 'artifact';
  const books = () => Object.values(App.st.books).sort((a, b) => a.title.localeCompare(b.title, 'fr'));
  const errorBox = '<div class="form-error" role="alert" hidden></div>';
  const submit = (label) => `${errorBox}<div class="actions sticky"><button type="submit" class="btn primary big wide">${esc(label)}</button></div>`;
  /* Champs de départ et d'arrivée, selon l'unité de suivi */
  function rangeFields(unit, book, start, end, labels, format = E.formatOf(book), own) {
    if (unit === 'percent') return `${field(labels[2], percentInput('pctStart', start, { ref: book.pages }))}${field(labels[3], percentInput('pctEnd', end, { ref: book.pages }))}`;
    const total = E.totalFor(book, format, own), name = (l) => (format === 'digital' ? l.replace('Page', 'Page numérique') : l);
    return `${field(name(labels[0]), numInput('pageStart', start))}${field(name(labels[1]), numInput('pageEnd', end, total ? 'sur ' + total : ''))}`;
  }
  /* Les tomes sont regroupés sous le nom de leur intégrale, dans leur ordre. */
  const sortKey = (b) => { const o = App.st.books[b.omnibusId]; return o ? `${o.title} ${String(b.order || 0).padStart(5, '0')}` : b.title; };
  const bookSelect = (selected, keep) => field('Livre', `<select name="bookId" id="f-bookId">${options(books().filter((b) => !keep || keep(b) || b.id === selected).sort((a, b) => sortKey(a).localeCompare(sortKey(b), 'fr', { numeric: true })).map((b) => [b.id, bookLabel(b)]), selected)}</select>`);

  async function confirmWarnings(warnings) {
    return !warnings.length || App.confirm(warnings.join('\n\n'), { title: 'À vérifier', ok: 'Enregistrer quand même', no: 'Corriger' });
  }
  async function proposeFinish(bookId, endDate) {
    const b = App.st.books[bookId];
    if (!b || b.status === 'finished') return;
    if (b.omnibusId) return App.openFinishVolume(bookId, { endDate });
    if (E.isOmni(b) && E.volumesOf(App.st, b.id).length) {
      if (E.omniStatus(App.st, b) !== 'finished' && await App.confirm(`Vous avez atteint la fin de « ${b.title} ». Marquer les tomes restants comme lus ?`, { title: 'Fin de l’intégrale', ok: 'Choisir les tomes', no: 'Pas maintenant' })) App.actions['mark-read']({ dataset: { id: bookId } });
      return;
    }
    const percent = E.usesPercent(b);
    if (await App.confirm(`Vous avez atteint ${percent ? '100 %' : 'la dernière page'} de « ${b.title} ». Marquer ce livre comme terminé ?`, { title: percent ? 'Fin du livre' : 'Dernière page', ok: 'Marquer terminé', no: 'Pas maintenant' })) {
      await App.run(E.setStatus(App.st, bookId, 'finished', { endDate }), 'Livre terminé.');
    }
  }

  /* ---------- Chronomètre ---------- */
  async function start(bookId, pageStart) {
    const b = App.st.books[bookId];
    if (E.isOmni(b) && E.omniStatus(App.st, b) === 'finished') return App.toast('Intégrale terminée : touchez « Relire l’intégrale » sur sa fiche.', true);
    if (b.status === 'finished' && !(await App.confirm(`« ${b.title} » est terminé. Commencer une relecture ? Les lectures précédentes sont conservées.`, { ok: 'Relire' }))) return;
    const r = E.startTimer(App.st, bookId, pageStart);
    if (await App.run(r)) { App.ui.readPage = null; App.go('lecture'); }
    if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
  }
  App.actions.start = (el) => start(el.dataset.id, document.getElementById('read-page-' + el.dataset.id).value);
  App.actions['read-book'] = (el) => {
    const b = App.st.books[el.dataset.id], current = E.isOmni(b) && E.omniProgress(App.st, b).current;
    App.ui.readBook = current ? current.id : b.id; App.go('lecture');
  };
  App.actions.pause = () => App.commit(E.pauseTimer(App.st));
  App.actions.resume = () => App.commit(E.resumeTimer(App.st));
  App.actions.unfinish = () => App.commit(E.requestEnd(App.st, false));
  App.actions['cancel-session'] = async () => {
    const a = E.activeOf(App.st);
    if (a && await App.confirm(`Annuler cette session ? Les ${dur(E.elapsed(a))} chronométrées ne seront pas enregistrées.`, { danger: true, ok: 'Annuler la session', no: 'Continuer à lire' })) {
      await App.commit(E.cancelTimer(App.st)); App.toast('Session annulée.');
    }
  };
  const localDateTime = (ms) => `${E.dateStr(ms)}T${E.timeStr(ms)}`;
  let finishOpening = false;
  App.actions['finish-session'] = async () => {
    let a = E.activeOf(App.st);
    if (!a || finishOpening || document.querySelector('dialog[open] [data-finish-duration]')) return;
    finishOpening = true;
    try { if (!a.endRequestedMs) { await App.commit(E.requestEnd(App.st, true)); a = E.activeOf(App.st); } } finally { finishOpening = false; }
    if (!a) return;
    const b = App.st.books[a.bookId], requested = a.endRequestedMs, shown = localDateTime(requested);
    if (b.omnibusId) return finishVolumeSheet(a, b, requested, shown);
    const unit = E.unitOf(a), percent = unit === 'percent', endName = percent ? 'pctEnd' : 'pageEnd';
    let saved = false;
    App.sheet('Terminer la session', `<form novalidate>
      <p class="finish-time"><span data-finish-duration>${esc(dur(E.elapsed(a)))}</span><small>de lecture réelle, pauses exclues</small></p><p class="sub">${esc(b.title)}</p>
      <div class="pair">${rangeFields(unit, b, percent ? a.pctStart : a.pageStart, null, ['Page de départ', 'Page atteinte', 'Départ (%)', 'Atteint (%)'], a.format || E.formatOf(b))}</div>
      <small class="muted">Laissez ${percent ? 'le pourcentage atteint' : 'la page atteinte'} vide si vous ne ${percent ? 'le' : 'la'} connaissez pas.</small>
      <details><summary>Vous aviez oublié d’arrêter le chronomètre ?</summary>${field('Heure réelle de fin', `<input type="datetime-local" name="end" id="f-end" value="${shown}" min="${localDateTime(a.segments[0][0])}" max="${shown}">`, 'Le temps après cette heure sera retiré.')}</details>
      ${field('Note (facultatif)', '<textarea name="note" rows="2"></textarea>')}${submit('Enregistrer la session')}
      <button type="button" class="btn link" data-back>Revenir à la session</button></form>`, {
      onSubmit: async (d, sheet) => {
        const input = percent ? { pctStart: d.pctStart, pctEnd: d.pctEnd, note: d.note } : { pageStart: d.pageStart, pageEnd: d.pageEnd, note: d.note };
        if (d.end && d.end !== shown) input.endMs = new Date(d.end).getTime();
        const r = E.finishTimer(App.st, input);
        if (r.errors.length) return sheet.error(r.errors);
        if (String(d[endName]).trim() === '' && !(await App.confirm(percent ? 'Enregistrer la session sans le pourcentage atteint ? La progression et la vitesse de cette session resteront inconnues.' : 'Enregistrer la session sans la page atteinte ? Les pages lues et la vitesse resteront inconnues.', { ok: 'Enregistrer ainsi', no: percent ? 'Saisir le pourcentage' : 'Saisir la page' }))) return;
        saved = true;
        const ok = await App.commit(r.ops);
        sheet.close();
        if (ok) App.toast(`Session enregistrée : ${dur(r.session.durationMs)}.`);
        if (r.reachedEnd) await proposeFinish(r.session.bookId, r.session.endDate);
      },
      onClose: () => { if (!saved && E.activeOf(App.st) && E.activeOf(App.st).id === a.id) App.commit(E.requestEnd(App.st, false)); },
    });
    const s = [...document.querySelectorAll('dialog[open]')].pop();
    s.querySelector('[data-back]').onclick = () => s.close();
    s.querySelector('#f-end').onchange = (ev) => {
      const end = ev.target.value && ev.target.value !== shown ? new Date(ev.target.value).getTime() : requested;
      s.querySelector('[data-finish-duration]').textContent = dur(E.closedSegments(a, end).reduce((t, [x, y]) => t + y - x, 0));
    };
  };

  /* Fin d'une session chronométrée sur un tome : mêmes règles, saisie au choix. */
  function finishVolumeSheet(a, b, requested, shown) {
    const O = App.omni, format = a.format || E.formatOf(b), list = O.modes(format).map((m) => m[0]);
    const values = { ls: a.pageStart ?? '', vs: a.pctStart ?? '', ...(a.g ? (a.g.unit === 'percent' ? { gs: a.g.start ?? '' } : { gps: a.g.start ?? '' }) : {}) };
    const local = a.pageStart != null;
    const derived = a.g ? (a.g.unit === 'percent' ? (local ? 'l%' : 'g%') : local ? 'l' : 'gp') : local ? 'l' : a.pctStart != null ? 'v%' : null;
    const chosen = App.ui.omniMode && App.ui.omniMode[b.omnibusId];
    let mode = [chosen, derived].find((m) => list.includes(m)) || O.defaultMode(b, format);
    const others = E.volumesOf(App.st, b.omnibusId).length > 1;
    let saved = false;
    App.sheet('Terminer la session', `<form novalidate>
      <p class="finish-time"><span data-finish-duration>${esc(dur(E.elapsed(a)))}</span><small>de lecture réelle, pauses exclues</small></p><p class="sub">${esc(bookLabel(b))}</p>
      ${O.modeSelect(mode, format)}<div id="page-fields">${O.fields(b, mode, values, true, format)}</div>
      ${others ? O.crossCheck : ''}
      <small class="muted">Laissez la position atteinte vide si vous ne la connaissez pas.</small>
      <details><summary>Vous aviez oublié d’arrêter le chronomètre ?</summary>${field('Heure réelle de fin', `<input type="datetime-local" name="end" id="f-end" value="${shown}" min="${localDateTime(a.segments[0][0])}" max="${shown}">`, 'Le temps après cette heure sera retiré.')}</details>
      ${field('Note (facultatif)', '<textarea name="note" rows="2"></textarea>')}${submit('Enregistrer la session')}
      <button type="button" class="btn link" data-back>Revenir à la session</button></form>`, {
      onSubmit: async (d, sheet) => {
        const input = { ...O.toInput(d.vmode, d), note: d.note };
        if (d.end && d.end !== shown) input.endMs = new Date(d.end).getTime();
        const r = E.finishTimer(App.st, input);
        if (r.errors.length) return sheet.error(r.errors);
        if (!d.cross && !O.hasEnd(d) && !(await App.confirm('Enregistrer la session sans la position atteinte ? La progression de cette session restera inconnue.', { ok: 'Enregistrer ainsi', no: 'Saisir la position' }))) return;
        if (!(await confirmWarnings(r.warnings || []))) return;
        O.remember(b, d.vmode);
        App.ui.omniStart = null;
        if (d.cross) {
          saved = true; sheet.close();
          App.openSplit(r.ops, r.session.id, { mode: d.vmode, values: { ls: d.ls, vs: d.vs, gs: d.gs, gps: d.gps } });
          return;
        }
        saved = true;
        const ok = await App.commit(r.ops);
        sheet.close();
        if (ok) App.toast(`Session enregistrée : ${dur(r.session.durationMs)}.`);
        if (r.reachedEnd) await proposeFinish(r.session.bookId, r.session.endDate);
      },
      onClose: () => { if (!saved && E.activeOf(App.st) && E.activeOf(App.st).id === a.id) App.commit(E.requestEnd(App.st, false)); },
    });
    const s = [...document.querySelectorAll('dialog[open]')].pop(), q = (x) => s.querySelector(x);
    const redraw = () => {
      for (const x of s.querySelectorAll('#page-fields input[name]')) values[x.name] = x.value;
      mode = q('#f-vmode').value;
      q('#page-fields').innerHTML = O.fields(b, mode, values, !(q('#f-cross') && q('#f-cross').checked), format);
    };
    q('#f-vmode').onchange = redraw;
    if (q('#f-cross')) q('#f-cross').onchange = redraw;
    q('[data-back]').onclick = () => s.close();
    q('#f-end').onchange = (ev) => {
      const end = ev.target.value && ev.target.value !== shown ? new Date(ev.target.value).getTime() : requested;
      q('[data-finish-duration]').textContent = dur(E.closedSegments(a, end).reduce((t, [x, y]) => t + y - x, 0));
    };
  }

  /* ---------- Session passée / modification ---------- */
  App.openSession = function ({ id, bookId, date: day }) {
    if (!books().length) { App.toast('Ajoutez d’abord un livre.', true); return App.actions['add-menu'](); }
    const prev = id ? App.st.sessions[id] : null;
    const first = prev ? prev.bookId : bookId || (E.activeOf(App.st) || {}).bookId || (books().find((b) => b.status === 'reading' && !E.isOmni(b)) || books().find((b) => !E.isOmni(b)) || books()[0]).id;
    const MODES = [['paper:pages', 'Papier · en pages'], ['digital:percent', 'Numérique · en pourcentage'], ['digital:pages', 'Numérique · en pages numériques']];
    const modeOfBook = (b) => `${E.formatOf(b)}:${E.trackingOf(b)}`;
    /* Position actuelle du livre, exprimée dans le support et l'unité demandés */
    const startAt = (bid, m) => {
      const b = App.st.books[bid], c = E.currentCycle(App.st, b);
      if (!c || c.status === 'finished') return null;
      const [format, tracking] = m.split(':');
      const pos = E.position(App.st, { ...b, format, tracking }, c, b);
      return tracking === 'percent' ? pos.pct : pos.page === null ? null : Math.round(pos.page);
    };
    const cycleField = (bid, selected) => {
      const cs = E.cyclesOf(App.st, bid);
      if (cs.length < 2) return `<input type="hidden" name="cycleId" value="${cs[0] ? cs[0].id : ''}">`;
      return field('Lecture concernée', `<select name="cycleId" id="f-cycleId">${options(cs.map((c, i) => [c.id, App.cycleName(c, i)]), selected || App.st.books[bid].currentCycleId)}</select>`);
    };
    const mode = prev ? `${E.sessionFormat(App.st, prev)}:${E.unitOf(prev)}` : modeOfBook(App.st.books[first]);
    /* Tome : saisie dans le tome, dans l'intégrale ou les deux. */
    const O = App.omni, isVol = (bid) => !!App.st.books[bid].omnibusId;
    const mine = (bid) => !!prev && prev.bookId === bid;
    const volFormat = (bid) => (mine(bid) ? E.sessionFormat(App.st, prev) : E.formatOf(App.st.books[bid]));
    const volMode = (bid) => { const f = volFormat(bid); const m = mine(bid) && O.modeOfSession(prev); return m && O.modes(f).some((x) => x[0] === m) ? m : O.defaultMode(App.st.books[bid], f); };
    const volValues = (bid) => (mine(bid) ? O.fromSession(prev) : O.startValues(App.st.books[bid]));
    const others = (bid) => E.volumesOf(App.st, App.st.books[bid].omnibusId).length > 1;
    const unitIn = (m) => m.split(':')[1];
    const v = prev || { date: day || today(), startTime: '', endTime: '', durationMs: null, note: '' };
    const same = (m) => !!prev && `${E.sessionFormat(App.st, prev)}:${E.unitOf(prev)}` === m;
    const fields = (bid, m, start, end) => rangeFields(unitIn(m), App.st.books[bid], start, end, ['Page de départ', 'Page de fin', 'Départ (%)', 'Fin (%)'], m.split(':')[0], same(m) && prev.bookId === bid ? prev : undefined);
    const original = (m) => (same(m) ? (unitIn(m) === 'percent' ? [prev.pctStart, prev.pctEnd] : [prev.pageStart, prev.pageEnd]) : null);
    /* La durée n'est préremplie que si elle apporte une information distincte des horaires. */
    const initialDuration = prev ? prev.durationMs : null;
    const track = (bid, m, values) => {
      if (isVol(bid)) {
        const vm = volMode(bid);
        return `${O.modeSelect(vm, volFormat(bid))}<div id="page-fields">${O.fields(App.st.books[bid], vm, volValues(bid), true, volFormat(bid))}</div>${!prev && others(bid) ? O.crossCheck : ''}`;
      }
      return `${field('Support et suivi de cette session', `<select name="mode" id="f-mode">${options(MODES, m)}</select>`)}<div class="pair" id="page-fields">${fields(bid, m, ...values)}</div>`;
    };
    const extra = !prev ? ''
      : isVol(prev.bookId) && others(prev.bookId) ? `<button type="button" class="btn ghost" data-act="split-session" data-id="${prev.id}">Répartir sur deux tomes</button>`
        : E.isOmni(App.st.books[prev.bookId]) && E.volumesOf(App.st, prev.bookId).length ? `<button type="button" class="btn ghost" data-act="assign-session" data-id="${prev.id}">Attribuer à un tome</button>` : '';
    const sheet = App.sheet(prev ? 'Modifier la session' : 'Ajouter une session passée', `<form novalidate>
      ${bookSelect(first)}<div id="cycle-field">${cycleField(first, prev && prev.cycleId)}</div>
      ${field('Date', dateInput('date', v.date))}
      <div class="pair">${field('Heure de début', timeInput('startTime', v.startTime), 'facultatif')}${field('Heure de fin', timeInput('endTime', v.endTime), 'facultatif')}</div>
      ${field('Durée réelle de lecture', durationInput('d', initialDuration), 'Vide : calculée à partir des heures, sinon inconnue.')}
      <div id="track-block">${track(first, mode, isVol(first) ? null : original(mode) || [startAt(first, mode), null])}</div>
      ${prev && prev.group ? '<small class="muted">Partie d’une session répartie sur deux tomes : elle n’est comptée qu’une fois.</small>' : ''}
      ${field('Note', `<textarea name="note" rows="2">${esc(v.note)}</textarea>`)}
      ${prev && prev.source === 'timer' ? '<small class="muted">Session chronométrée : modifier la date, les heures ou la durée remplace le détail des pauses.</small>' : ''}
      ${submit(prev ? 'Enregistrer les modifications' : 'Ajouter la session')}${extra}
      ${prev ? `<button type="button" class="btn link danger-text" data-act="delete-session" data-id="${prev.id}">Supprimer cette session</button>` : ''}</form>`, {
      onSubmit: async (d, s) => {
        const durationMs = readDuration(d, 'd');
        const volume = isVol(d.bookId);
        const common = { id: prev && prev.id, bookId: d.bookId, cycleId: d.cycleId, date: d.date, startTime: normalizeTime(d.startTime), endTime: normalizeTime(d.endTime), durationMs, note: d.note };
        let input;
        if (volume) {
          let typed = d;
          /* Lecture continuée : la répartition demandera ensuite les positions atteintes. */
          if (d.cross && durationMs === null && !(common.startTime && common.endTime)) typed = { ...d, le: d.ls, ge: d.gs, gpe: d.gps, ve: d.vs };
          input = { ...common, format: volFormat(d.bookId), ...O.toInput(d.vmode, typed) };
        } else {
          const [format, unit] = d.mode.split(':');
          input = { ...common, format, unit, pageStart: d.pageStart, pageEnd: d.pageEnd, pctStart: d.pctStart, pctEnd: d.pctEnd };
        }
        /* Si les horaires changent sans que la durée ait été retouchée, on ne conserve pas l'ancienne durée. */
        if (prev) {
          const sameDur = durationMs !== null && prev.durationMs !== null && Math.abs(durationMs - prev.durationMs) < 1000 || durationMs === null && prev.durationMs === null;
          input.timingUnchanged = sameDur && input.date === prev.date && (input.startTime || null) === prev.startTime && (input.endTime || null) === prev.endTime;
          const span = prev.startMs && prev.endMs ? prev.endMs - prev.startMs : null;
          if (input.timingUnchanged) input.durationMs = prev.durationMs;
          else if (sameDur && span !== null && Math.abs(span - prev.durationMs) < E.MIN && input.startTime && input.endTime) input.durationMs = null;
        }
        const r = E.saveSession(App.st, input);
        if (r.errors.length) return s.error(r.errors);
        if (!(await confirmWarnings(r.warnings))) return;
        if (volume) O.remember(App.st.books[d.bookId], d.vmode);
        s.close();
        if (volume && d.cross) return App.openSplit(r.ops, r.session.id, { mode: d.vmode, values: { ls: d.ls, vs: d.vs, gs: d.gs, gps: d.gps, ge: '', gpe: '' } });
        await App.run(r, prev ? 'Session modifiée.' : 'Session ajoutée.');
        if (r.reachedEnd) await proposeFinish(r.session.bookId, r.session.endDate);
      },
    });
    const q = (x) => sheet.el.querySelector(x);
    let shown = mode;
    const bindTrack = (bid) => {
      if (isVol(bid)) {
        const values = volValues(bid);
        const again = () => {
          for (const x of sheet.el.querySelectorAll('#page-fields input[name]')) values[x.name] = x.value;
          q('#page-fields').innerHTML = O.fields(App.st.books[bid], q('#f-vmode').value, values, !(q('#f-cross') && q('#f-cross').checked), volFormat(bid));
        };
        q('#f-vmode').onchange = again;
        if (q('#f-cross')) q('#f-cross').onchange = again;
      } else q('#f-mode').onchange = (ev) => { if (ev.target.value !== shown) redraw(q('#f-bookId').value, ev.target.value, !!prev); };
    };
    const redraw = (bid, next, keep) => {
      const values = original(next) || (keep ? null : [startAt(bid, next), null]) || [null, null];
      q('#page-fields').innerHTML = fields(bid, next, ...values);
      shown = next;
    };
    q('#f-bookId').onchange = (ev) => {
      const bid = ev.target.value, m = modeOfBook(App.st.books[bid]);
      q('#cycle-field').innerHTML = cycleField(bid);
      /* En modification, les valeurs d'origine sont conservées si le mode reste le même. */
      const values = isVol(bid) ? null : original(m) || (prev ? [null, null] : [startAt(bid, m), null]);
      q('#track-block').innerHTML = track(bid, m, values);
      shown = m;
      bindTrack(bid);
    };
    bindTrack(first);
  };
  App.actions['add-session'] = (el) => App.openSession({ bookId: el.dataset.id, date: el.dataset.date });
  App.actions['edit-session'] = (el) => App.openSession({ id: el.dataset.id });
  App.actions['delete-session'] = async (el) => {
    const dialog = el.closest('dialog'), s = App.st.sessions[el.dataset.id];
    const parts = s && s.group ? E.groupOf(App.st, s.group) : [];
    const question = parts.length > 1 ? `Cette session est répartie en ${parts.length} parties : elles seront toutes supprimées, définitivement. Les statistiques seront recalculées.` : 'Supprimer définitivement cette session ? Les statistiques seront recalculées.';
    if (!(await App.confirm(question, { danger: true, ok: 'Supprimer' }))) return;
    if (dialog) dialog.close();
    await App.commit((parts.length > 1 ? parts.map((x) => x.id) : [el.dataset.id]).map((id) => E.del('sessions', id))); App.toast('Session supprimée.');
  };
  App.actions['assign-session'] = (el) => {
    const dialog = el.closest('dialog'), x = App.st.sessions[el.dataset.id];
    if (dialog) dialog.close();
    const list = E.volumesOf(App.st, x.bookId), current = E.omniProgress(App.st, App.st.books[x.bookId]).current;
    App.sheet('Attribuer à un tome', `<form novalidate>${field('Tome', `<select name="volume" id="f-volume">${options(list.map((v) => [v.id, v.title]), current ? current.id : list[0].id)}</select>`, 'La session garde sa date, sa durée et sa position dans l’intégrale.')}${submit('Attribuer')}</form>`, {
      small: true,
      onSubmit: async (d, s) => {
        const r = E.assignSession(App.st, x.id, d.volume);
        if (r.errors.length) return s.error(r.errors);
        s.close(); await App.run(r, 'Session attribuée au tome.');
      },
    });
  };

  /* ---------- Anciennes lectures et lectures existantes ---------- */
  App.openCycle = function ({ id, bookId }) {
    if (!books().length) { App.toast('Ajoutez d’abord le livre concerné.', true); return App.actions['add-menu'](); }
    const prev = id ? App.st.cycles[id] : null;
    const first = prev ? prev.bookId : bookId || (books().find((b) => !E.isOmni(b)) || books()[0]).id;
    const d = (prev && prev.declared) || {};
    const own = prev ? E.sessionsOfCycle(App.st, prev.id) : [];
    const sheet = App.sheet(prev ? 'Modifier la lecture' : 'Ancienne lecture', `<form novalidate>
      <p class="muted">Remplissez seulement ce que vous savez. Un champ vide reste « inconnu », il ne vaut pas zéro.</p>
      ${prev ? `<input type="hidden" name="bookId" value="${first}"><p><strong>${esc(bookLabel(App.st.books[first]))}</strong></p>` : bookSelect(first, (b) => !E.isOmni(b)) + '<button type="button" class="btn link" data-newbook>Le livre n’est pas dans la liste</button>'}
      ${field('État', `<select name="status" id="f-status">${options([['finished', 'Terminé'], ['abandoned', 'Abandonné'], ['paused', 'En pause'], ['reading', 'En cours']], prev ? prev.status : 'finished')}</select>`)}
      ${field('Support de cette lecture', `<select name="format" id="f-format">${options(Object.entries(E.FORMATS), prev ? E.cycleFormat(App.st, prev) : E.formatOf(App.st.books[first]))}</select>`)}
      <div class="pair">${field('Date de début', dateInput('startDate', prev && prev.startDate))}${field('Date de fin', dateInput('endDate', prev && prev.endDate))}</div>
      <fieldset><legend>Totaux pour toute cette lecture</legend>
      ${own.length ? `<p class="sub">${plural(own.length, 'session détaillée', 'sessions détaillées')} : celles qui précèdent la saisie de ces totaux y sont comprises (jamais comptées deux fois) ; les lectures suivantes s’y ajoutent.</p>` : ''}
      <div id="pages-wrap">${field('Pages lues', numInput('pages', d.pages))}<label class="check" id="all-wrap"><input type="checkbox" id="all-pages"> J’ai lu toutes les pages du livre</label></div>
      <div id="pct-wrap">${field('Part du livre lue (%)', percentInput('pct', d.pct), 'Position atteinte pendant cette lecture, si vous la connaissez.')}</div>
      ${field('Temps total de lecture', durationInput('t', d.durationMs))}${field('Nombre de sessions', numInput('sessions', d.sessions))}</fieldset>
      ${submit('Enregistrer la lecture')}
      ${prev ? '<button type="button" class="btn link danger-text" data-del>Supprimer cette lecture et ses sessions</button>' : ''}</form>`, {
      onSubmit: async (data, s) => {
        const shown = (id) => !s.el.querySelector(id).hidden;
        const r = E.saveCycle(App.st, { id: prev && prev.id, bookId: data.bookId, status: data.status, format: data.format, pagesUnit: legacyPaper() ? 'paper' : undefined, startDate: data.startDate, endDate: data.endDate, pages: shown('#pages-wrap') ? data.pages : null, pct: shown('#pct-wrap') ? data.pct : null, durationMs: readDuration(data, 't'), sessions: data.sessions });
        if (r.errors.length) return s.error(r.errors);
        const twice = r.cycle.declared && E.declaredWarning(E.applyOps(App.st, r.ops), data.bookId);
        if (!(await confirmWarnings(twice ? [...r.warnings, twice] : r.warnings))) return;
        s.close();
        if (await App.run(r, 'Lecture enregistrée.')) { App.ui.bookTab = 'historique'; App.go('livre-' + data.bookId); }
      },
    });
    const q = (s) => sheet.el.querySelector(s);
    const chosen = () => App.st.books[prev ? first : q('#f-bookId').value];
    /* Total saisi autrefois en équivalent papier pour une lecture numérique */
    function legacyPaper() { return !!prev && d.pages != null && d.unit !== 'digital' && E.cycleFormat(App.st, prev) === 'digital' && q('#f-format').value === 'digital'; }
    const total = () => { const b = chosen(); return b && E.countFor(b, legacyPaper() ? 'paper' : q('#f-format').value, d); };
    const sync = () => {
      const b = chosen(), format = q('#f-format').value, digital = format === 'digital';
      q('#all-wrap').hidden = !total();
      q('#pages-wrap').hidden = digital && E.usesPercent(b) && d.pages == null;
      q('#pct-wrap').hidden = d.pct == null && !(digital && (E.usesPercent(b) || E.formatOf(b) === 'paper'));
      q('#pages-wrap .field span').textContent = !digital ? 'Pages papier lues' : legacyPaper() ? 'Pages papier lues (équivalent)' : 'Pages numériques lues';
    };
    sync();
    /* Un nombre saisi dans l'autre unité n'est pas repris tel quel. */
    q('#f-format').onchange = () => { q('#all-pages').checked = false; q('#f-pages').value = ''; sync(); };
    q('#all-pages').onchange = (ev) => { if (ev.target.checked) q('#f-pages').value = total(); };
    if (!prev) {
      q('#f-bookId').onchange = () => { q('#all-pages').checked = false; q('#f-pages').value = ''; q('#f-pct').value = ''; q('#f-format').value = E.formatOf(chosen()); sync(); };
      q('[data-newbook]').onclick = () => { sheet.close(); App.openBookForm({}, { after: (nid) => App.openCycle({ bookId: nid }) }); };
    } else {
      q('[data-del]').onclick = async () => {
        if (!(await App.confirm(`Supprimer cette lecture et ${plural(own.length, 'session')} ? Les statistiques seront recalculées.`, { danger: true, ok: 'Supprimer' }))) return;
        sheet.close(); await App.run(E.deleteCycle(App.st, prev.id), 'Lecture supprimée.');
      };
    }
  };
  App.actions['old-reading'] = (el) => App.openCycle({ bookId: el.dataset.id });
  App.actions['edit-cycle'] = (el) => App.openCycle({ id: el.dataset.id });

  /* ---------- Statut, page actuelle, suppression ---------- */
  App.changes['book-status'] = async (el) => {
    const id = el.dataset.id, status = el.value, b = App.st.books[id];
    el.blur();
    if (status === 'finished' && b.omnibusId) { App.render(); return App.openFinishVolume(id); }
    if (status === 'reading' && b.status === 'finished') {
      if (!(await App.confirm('Commencer une relecture ? La lecture terminée et ses statistiques sont conservées.', { ok: 'Relire' }))) return App.render();
    }
    if (status === 'finished' || status === 'abandoned') {
      let done = false;
      App.sheet(status === 'finished' ? 'Livre terminé' : 'Lecture abandonnée', `<form novalidate>${field('Date de fin', dateInput('endDate', today()), 'Videz le champ si vous ne la connaissez pas.')}${submit('Enregistrer')}</form>`, {
        small: true,
        onSubmit: async (d, s) => {
          const r = E.setStatus(App.st, id, status, { endDate: d.endDate || null });
          if (r.errors.length) return s.error(r.errors);
          done = true; s.close(); await App.run(r, 'Statut mis à jour.');
        },
        onClose: () => { if (!done) App.render(); },
      });
      return;
    }
    if (!(await App.run(E.setStatus(App.st, id, status), 'Statut mis à jour.'))) App.render();
  };
  App.actions['set-page'] = (el) => {
    const target = App.st.books[el.dataset.id];
    if (E.isOmni(target)) return App.openOmniPosition(target.id);
    if (target.omnibusId) return App.openVolumePosition(target.id);
    const b = App.st.books[el.dataset.id], percent = E.usesPercent(b), p = E.progressOf(App.st, b);
    const initial = percent ? pctField(p.percent) : '';
    const digital = p.format === 'digital', shown = p.page == null ? null : Math.round(p.page);
    const input = percent ? percentInput('page', p.percent, { ref: b.pages }) : numInput('page', shown, digital && p.total ? 'sur ' + p.total : '');
    const kept = percent ? initial : shown === null ? '' : String(shown);
    App.sheet(percent ? 'Position actuelle' : 'Page actuelle', `<form novalidate>${field(percent ? 'Vous en êtes à (%)' : digital ? 'Vous en êtes à la page numérique' : 'Vous en êtes à la page', input, 'Corrige la progression sans créer de session ni ajouter de pages aux statistiques.')}${submit('Enregistrer')}</form>`, {
      small: true,
      onSubmit: async (d, s) => {
        /* Valeur inchangée : rien à écrire, la donnée d'origine reste exacte. */
        if (kept !== '' && d.page === kept) return s.close();
        const r = E.setManualPage(App.st, b.id, d.page);
        if (r.errors.length) return s.error(r.errors);
        s.close(); await App.run(r, percent ? 'Position mise à jour.' : 'Page mise à jour.');
        if (r.reachedEnd) await proposeFinish(b.id, today());
      },
    });
  };
  /* Changement de support ou de suivi : la position convertie est confirmée, et peut être corrigée. */
  function askPosition(change, prev, next, opts) {
    return new Promise((resolve) => {
      let answer = null;
      const percent = change.unit === 'percent', digital = E.formatOf(next) === 'digital', total = E.totalFor(next, E.formatOf(next));
      const before = change.from === 'percent' ? pctText(change.before.pct) : change.before.page != null ? `page ${change.fromFormat === 'digital' ? 'numérique ' : ''}${Math.round(change.before.page)}` : pctText(change.before.pct);
      const input = percent ? percentInput('position', change.proposed, { ref: next.pages }) : numInput('position', change.proposed, total ? 'sur ' + total : '');
      App.sheet('Confirmer votre position', `<form novalidate>
        <p>Vous passez à un suivi <strong>${E.FORMATS[E.formatOf(next)].toLowerCase()} ${percent ? 'en pourcentage' : digital ? 'en pages numériques' : 'en pages'}</strong>. Position actuelle : <strong>${esc(before)}</strong>.</p>
        ${field(percent ? 'Position dans le nouveau suivi (%)' : digital ? 'Page numérique actuelle' : 'Page dans le nouveau suivi', input, change.proposed === null ? 'Conversion impossible sans nombre de pages : saisissez la valeur, ou laissez vide si vous ne la connaissez pas.' : 'Corrigez si votre liseuse ou votre édition indique autre chose.')}
        <p class="sub">L’historique de vos sessions n’est pas modifié.</p>${submit('Confirmer')}</form>`, {
        small: true,
        onSubmit: async (d, s) => {
          const check = E.changeSupport(App.st, prev, next, d.position, Date.now(), opts);
          if (check.errors.length) return s.error(check.errors);
          answer = d.position; s.close();
        },
        onClose: () => resolve(answer),
      });
    });
  }
  /* Nouveau total numérique alors que des saisies utilisent l'ancien : correction ou autre pagination ? */
  function askPagination(q) {
    return new Promise((resolve) => {
      let answer = null;
      const s = App.sheet('Pages numériques modifiées', `<p>Le nombre de pages numériques passe de <strong>${q.from}</strong> à <strong>${q.to || 'inconnu'}</strong>. ${q.count >= 2 ? `${q.count} saisies passées utilisent` : 'Une saisie passée utilise'} l’ancien nombre.</p>
        <div class="menu-list"><button type="button" class="row menu" data-choice="new"><span class="grow"><strong>La pagination a changé</strong><span class="sub">Autre liseuse, police ou édition : le passé garde ${q.from} pages.</span></span></button>
        <button type="button" class="row menu" data-choice="fix"><span class="grow"><strong>Je corrige une erreur</strong><span class="sub">Les saisies passées sont recalculées avec le nouveau nombre.</span></span></button></div>`,
        { small: true, onClose: () => resolve(answer) });
      s.body.onclick = (ev) => { const b = ev.target.closest('[data-choice]'); if (b) { answer = b.dataset.choice; s.close(); } };
    });
  }
  App.actions['delete-book'] = async (el) => {
    const b = App.st.books[el.dataset.id];
    if (E.isOmni(b)) return App.deleteOmnibusSheet(b.id);
    const n = E.sessionsOfBook(App.st, b.id).length, c = E.cyclesOf(App.st, b.id).length;
    if (!(await App.confirm(`Supprimer « ${b.title} » ainsi que ${plural(c, 'lecture')} et ${plural(n, 'session')} ? Cette action est définitive.`, { danger: true, ok: 'Supprimer le livre' }))) return;
    App.go('bibliotheque');
    await App.commit(E.deleteBook(App.st, b.id)); App.toast('Livre supprimé.');
  };

  /* ---------- Fiche (création / correction) ---------- */
  function resizeImage(file) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file), img = new Image();
      img.onload = () => {
        const w = Math.min(320, img.width), h = Math.round((img.height * w) / img.width);
        const c = document.createElement('canvas'); c.width = w; c.height = h;
        c.getContext('2d').drawImage(img, 0, 0, w, h);
        URL.revokeObjectURL(url); resolve(c.toDataURL('image/jpeg', 0.82));
      };
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Image illisible.')); };
      img.src = url;
    });
  }
  /* Copie la couverture dans les données (hors connexion, export) si le site d'images l'autorise. */
  async function keepCover(url) {
    if (ART || !/^https:/.test(url) || !navigator.onLine) return url;
    try {
      const ctrl = new AbortController(); setTimeout(() => ctrl.abort(), 5000);
      const r = await fetch(url, { mode: 'cors', signal: ctrl.signal, referrerPolicy: 'no-referrer' });
      if (!r.ok) return url;
      const blob = await r.blob();
      return /^image\//.test(blob.type) && blob.size > 200 ? await resizeImage(blob) : url;
    } catch { return url; }
  }
  App.openBookForm = function (initial, opts = {}) {
    const prev = initial.id ? App.st.books[initial.id] : null;
    const v = { title: '', authors: [], genres: [], pages: null, isbn: '', publisher: '', publishedDate: '', series: '', volume: '', summary: '', cover: '', ...initial };
    const text = (name, val, extra = '') => `<input name="${name}" id="f-${name}" value="${esc(val)}" ${extra}>`;
    let coverValue = v.cover;
    /* Trois fiches : livre, intégrale, tome d'une intégrale. */
    const host = App.st.books[opts.omnibus || v.omnibusId] || null;
    const startKind = host ? 'volume' : v.kind === 'omnibus' || opts.kind === 'omnibus' ? 'omnibus' : 'book';
    const TITLES = { book: ['Nouveau livre', 'Ajouter à ma bibliothèque'], omnibus: ['Nouvelle intégrale', 'Ajouter l’intégrale'], volume: ['Nouveau tome', 'Ajouter le tome'] };
    const hostDigital = host && E.formatOf(host) === 'digital', b0 = v.bounds || {};
    const pageKeys = hostDigital ? ['digitalStart', 'digitalEnd'] : ['pageStart', 'pageEnd'];
    const volumeFields = () => `
      ${field('Numéro dans l’intégrale', text('volume', v.volume), 'Facultatif. L’ordre des tomes se règle sur la fiche de l’intégrale.')}
      <div class="pair">${field('Première page affichée', numInput('firstPage', v.firstPage))}${field('Dernière page affichée', numInput('lastPage', v.lastPage))}</div>
      <small class="muted">Numérotation propre à ce tome (elle peut commencer à 7, par exemple). Tout peut rester vide.</small>
      <details ${v.bounds ? 'open' : ''}><summary>Limites du tome dans l’intégrale (facultatif)</summary>
        <div class="pair">${field('Début (%)', percentInput('bpctStart', b0.pctStart))}${field('Fin (%)', percentInput('bpctEnd', b0.pctEnd))}</div>
        <div class="pair">${field(hostDigital ? 'Première page numérique' : 'Première page', numInput('bstart', b0[pageKeys[0]]))}${field(hostDigital ? 'Dernière page numérique' : 'Dernière page', numInput('bend', b0[pageKeys[1]]))}</div>
        <small class="muted">Dans la numérotation de l’intégrale entière. Sans limites, aucune répartition n’est inventée.</small></details>`;
    const sheet = App.sheet(prev ? 'Modifier la fiche' : TITLES[startKind][0], `<form novalidate>
      ${initial.source ? `<p class="note">Informations trouvées via ${esc(Books.SOURCES[initial.source])}. Vérifiez-les, surtout le nombre de pages de votre édition.</p>` : ''}
      ${host ? `<p class="note">Tome de « ${esc(host.title)} » · ${E.FORMATS[E.formatOf(host)].toLowerCase()}</p>` : field('Type d’ouvrage', `<select name="kind" id="f-kind">${options([['book', 'Livre individuel'], ['omnibus', 'Intégrale (plusieurs tomes)']], startKind)}</select>`)}
      ${field('Titre', text('title', v.title, 'required'))}${field('Auteur(s)', text('authors', v.authors.join(', ')), host ? 'Vide : les auteurs de l’intégrale.' : 'Séparez plusieurs noms par une virgule.')}
      ${host ? '' : field('Format', `<select name="format" id="f-format">${options([['paper', 'Papier'], ['digital', 'Numérique (ebook)']], v.format || 'paper')}</select>`)}
      <div id="entry-wrap">${field('Suivi de lecture de l’intégrale', '<select name="entry" id="f-entry"></select>', 'Ce que vous saisissez le plus souvent. Les autres saisies restent possibles à chaque session.')}</div>
      <div id="tracking-wrap">${field('Suivi de lecture', `<select name="tracking" id="f-tracking">${options([['percent', 'En pourcentage'], ['pages', 'En pages numériques']], v.format === 'digital' ? v.tracking || 'percent' : 'percent')}</select>`, 'Pour une intégrale, choisissez « Intégrale » comme type d’ouvrage. Modifiable à tout moment.')}</div>
      <div id="digital-wrap">${field('Pages de l’édition numérique', numInput('digitalPages', v.digitalPages), 'Total affiché par votre liseuse. Facultatif.')}</div>
      <div class="pair">${field('Pages édition papier', numInput('pages', v.pages))}${field('ISBN', text('isbn', v.isbn, 'inputmode="numeric" autocomplete="off"'))}</div>
      <small class="muted" id="pages-hint">Facultatif pour un ebook : les pages papier servent aux équivalents estimés.</small>
      ${field('Genre(s)', text('genres', v.genres.join(', ')), 'Le premier sert à la répartition par genre.')}
      ${host ? volumeFields() : `<div class="pair" id="series-wrap">${field('Saga', text('series', v.series))}${field('Tome', text('volume', v.volume))}</div>`}
      <div class="pair">${field('Éditeur', text('publisher', v.publisher))}${field('Date de publication', text('publishedDate', v.publishedDate, 'placeholder="2024 ou 2024-03-15"'))}</div>
      ${field('Résumé', `<textarea name="summary" rows="4">${esc(v.summary)}</textarea>`)}
      <fieldset><legend>Couverture</legend><div class="cover-edit"><span id="cover-preview">${cover(v, 'lg')}</span><div>
        <label class="btn ghost file">Choisir ou photographier<input type="file" accept="image/*" id="cover-file"></label>
        <button type="button" class="btn link" id="cover-remove">Retirer l’image</button></div></div>
        ${ART ? '' : field('Ou adresse d’une image', text('coverUrl', v.cover.startsWith('data:') ? '' : v.cover, 'type="url" placeholder="https://…"'))}</fieldset>
      ${prev ? '' : `<div id="status-wrap">${field('Statut', `<select name="status" id="f-status">${options(E.STATUS.map((s) => [s, E.STATUS_LABEL[s]]), v.status || 'to_read')}</select>`)}</div>`}
      ${submit(prev ? 'Enregistrer la fiche' : TITLES[startKind][1])}</form>`, {
      onSubmit: async (d, s) => {
        if (host) return saveVolumeForm(d, s);
        if (d.kind === 'omnibus') return saveOmnibusForm(d, s);
        if (prev && E.isOmni(prev) && E.volumesOf(App.st, prev.id).length) return s.error(['Cette intégrale contient des tomes : retirez-les avant d’en faire un livre individuel.']);
        const r = E.normalizeBook({ ...v, ...d, cover: coverValue }, prev);
        if (r.errors.length) return s.error(r.errors);
        const warnings = [];
        if (r.isbnWarning) warnings.push(r.isbnWarning);
        const twin = !prev && E.findDuplicateBook(App.st, r.book);
        if (twin) warnings.push(`« ${twin.title} » est déjà dans votre bibliothèque. Pour une relecture, ouvrez sa fiche et touchez « Relire ».`);
        let repaginate = false;
        const pagination = prev && App.st.books[prev.id] && E.paginationQuestion(App.st, App.st.books[prev.id], r.book);
        if (pagination) {
          const choice = await askPagination(pagination);
          if (choice === null) return;
          repaginate = choice === 'new';
        }
        if (prev) {
          const exceeds = (format, total) => total && E.sessionsOfBook(App.st, prev.id).some((x) => E.sessionFormat(App.st, x) === format && !x.total && Math.max(x.pageStart || 0, x.pageEnd || 0) > total);
          if (exceeds('paper', r.book.pages) || (!repaginate && exceeds('digital', r.book.digitalPages))) warnings.push('Des sessions dépassent ce nombre de pages. La progression sera plafonnée à 100 % ; les pages lues restent inchangées.');
        }
        if (!(await confirmWarnings(warnings))) return;
        App.ui.readPage = null;
        r.book.cover = await keepCover(r.book.cover);
        if (prev && App.st.books[prev.id]) {
          const blocked = E.changeSupport(App.st, App.st.books[prev.id], r.book, undefined, Date.now(), { repaginate }).errors;
          if (blocked.length) return s.error(blocked);
        }
        const change = prev && App.st.books[prev.id] && E.supportChange(App.st, App.st.books[prev.id], r.book, repaginate);
        let position = '';
        if (change) {
          position = await askPosition(change, App.st.books[prev.id], r.book, { repaginate });
          if (position === null) return;
        }
        /* Les données ont pu changer pendant l'attente : repartir de la version à jour. */
        const latest = prev && App.st.books[prev.id];
        if (prev && !latest) return s.error(['Ce livre a été supprimé entre-temps.']);
        const ops = [E.put('books', latest ? { ...r.book, status: latest.status, currentCycleId: latest.currentCycleId, rating: latest.rating, review: latest.review } : { ...r.book, status: 'to_read' })];
        if (latest) {
          const support = E.changeSupport(App.st, latest, r.book, position, Date.now(), { repaginate });
          if (support.errors.length) return s.error(support.errors);
          ops.push(...support.ops);
        }
        const status = prev ? null : d.status;
        if (status && status !== 'to_read') {
          const next = E.applyOps(App.st, ops);
          ops.push(...E.setStatus(next, r.book.id, status, { endDate: null }).ops);
        }
        s.close();
        if (await App.commit(ops)) App.toast(prev ? 'Fiche enregistrée.' : 'Livre ajouté.');
        if (opts.after) opts.after(r.book.id);
        else if (!prev) { App.ui.bookTab = 'apercu'; App.go('livre-' + r.book.id); }
      },
    });
    const q = (s) => sheet.el.querySelector(s);
    const kindNow = () => (host ? 'volume' : q('#f-kind').value);
    const ENTRIES = { digital: [['percent', 'En pourcentage de l’intégrale'], ['pages', 'En pages numériques de l’intégrale'], ['local', 'En pages de chaque tome']], paper: [['pages', 'En pages de l’intégrale'], ['local', 'En pages de chaque tome']] };
    let entry = v.entry || (v.tracking === 'pages' ? 'pages' : 'percent');
    const sync = () => {
      const kind = kindNow(), format = host ? E.formatOf(host) : q('#f-format').value, on = format === 'digital';
      q('#entry-wrap').hidden = kind !== 'omnibus';
      q('#tracking-wrap').hidden = kind !== 'book' || !on;
      q('#digital-wrap').hidden = kind === 'book' && !on;
      q('#pages-hint').hidden = !on;
      if (q('#series-wrap')) q('#series-wrap').hidden = kind === 'omnibus';
      if (q('#status-wrap')) q('#status-wrap').hidden = kind === 'omnibus';
      q('#f-entry').innerHTML = options(ENTRIES[format], ENTRIES[format].some((x) => x[0] === entry) ? entry : ENTRIES[format][0][0]);
      if (!prev) {
        sheet.el.querySelector('button[type="submit"]').textContent = TITLES[kind][1];
        const h = sheet.el.querySelector('h2'); if (h) h.textContent = TITLES[kind][0];
      }
    };
    q('#f-entry') && (q('#f-entry').onchange = (ev) => { entry = ev.target.value; });
    if (q('#f-format')) q('#f-format').onchange = sync;
    if (q('#f-kind')) q('#f-kind').onchange = sync;
    sync();

    async function saveOmnibusForm(d, s) {
      const input = { ...v, ...d, kind: 'omnibus', cover: coverValue, id: prev ? prev.id : undefined };
      const checked = E.normalizeBook(input, prev);
      const probe = E.saveOmnibus(App.st, input);
      if (probe.errors.length) return s.error(probe.errors);
      const warnings = checked.isbnWarning ? [checked.isbnWarning] : [];
      const twin = !prev && E.findDuplicateBook(App.st, probe.book);
      if (twin) warnings.push(`L’intégrale « ${twin.title} » est déjà dans votre bibliothèque.`);
      if (prev && !E.isOmni(prev) && E.cyclesOf(App.st, prev.id).length) warnings.push('Ce livre a déjà des lectures. Elles restent sur l’intégrale, sans être attribuées à un tome (vous pourrez le faire session par session). Un livre terminé ne comptera plus dans les livres lus tant que ses tomes ne sont pas marqués comme lus.');
      const latest = prev && App.st.books[prev.id];
      const question = latest && (E.isOmni(latest) ? E.omniPaginationQuestion(App.st, latest, probe.book) : E.paginationQuestion(App.st, latest, probe.book));
      let repaginate = false;
      if (question) {
        const choice = await askPagination(question);
        if (choice === null) return;
        repaginate = choice === 'new';
      }
      if (!(await confirmWarnings(warnings))) return;
      const kept = await keepCover(probe.book.cover);
      if (prev && !App.st.books[prev.id]) return s.error(['Ce livre a été supprimé entre-temps.']);
      const r = E.saveOmnibus(App.st, { ...input, cover: kept }, Date.now(), { repaginate });
      if (r.errors.length) return s.error(r.errors);
      s.close();
      if (await App.commit(r.ops)) App.toast(prev ? 'Fiche enregistrée.' : 'Intégrale ajoutée : ajoutez maintenant ses tomes.');
      if (opts.after) opts.after(r.book.id);
      else if (!prev || !E.isOmni(prev)) { App.ui.omniTab = 'tomes'; App.go('livre-' + r.book.id); }
    }
    async function saveVolumeForm(d, s) {
      const bounds = { ...b0, pctStart: d.bpctStart, pctEnd: d.bpctEnd, [pageKeys[0]]: d.bstart, [pageKeys[1]]: d.bend };
      const input = { ...v, ...d, cover: coverValue, bounds, id: prev ? prev.id : undefined };
      const probe = E.saveVolume(App.st, host.id, input);
      if (probe.errors.length) return s.error(probe.errors);
      const warnings = [...probe.warnings];
      const twin = !prev && E.findDuplicateBook(App.st, probe.book);
      if (twin) warnings.push(`« ${twin.title} » est déjà dans votre bibliothèque. Pour éviter un doublon, utilisez plutôt « Ajouter un livre existant » sur l’intégrale.`);
      const latest = prev && App.st.books[prev.id];
      const question = latest && E.paginationQuestion(App.st, latest, probe.book);
      let repaginate = false;
      if (question) {
        const choice = await askPagination(question);
        if (choice === null) return;
        repaginate = choice === 'new';
      }
      if (!(await confirmWarnings(warnings))) return;
      const kept = await keepCover(probe.book.cover);
      if (prev && !App.st.books[prev.id]) return s.error(['Ce tome a été supprimé entre-temps.']);
      const r = E.saveVolume(App.st, host.id, { ...input, cover: kept }, Date.now(), { repaginate });
      if (r.errors.length) return s.error(r.errors);
      const ops = [...r.ops];
      if (!prev && d.status && d.status !== 'to_read') {
        const status = E.setStatus(E.applyOps(App.st, ops), r.book.id, d.status, { endDate: null });
        if (status.errors.length) return s.error(status.errors);
        ops.push(...status.ops);
      }
      App.ui.readPage = null; App.ui.omniStart = null;
      s.close();
      if (await App.commit(ops)) App.toast(prev ? 'Fiche enregistrée.' : 'Tome ajouté.');
      if (opts.after) opts.after(r.book.id);
    }
    const preview = () => { q('#cover-preview').innerHTML = cover({ title: q('#f-title').value || 'Titre', authors: [], cover: coverValue }, 'lg'); };
    q('#cover-file').onchange = async (ev) => {
      if (!ev.target.files[0]) return;
      try { coverValue = await resizeImage(ev.target.files[0]); preview(); if (q('#f-coverUrl')) q('#f-coverUrl').value = ''; } catch (e) { sheet.error([e.message]); }
    };
    q('#cover-remove').onclick = () => { coverValue = ''; if (q('#f-coverUrl')) q('#f-coverUrl').value = ''; preview(); };
    if (q('#f-coverUrl')) q('#f-coverUrl').onchange = (ev) => { coverValue = ev.target.value.trim().replace(/^http:/, 'https:'); preview(); };
  };
  App.actions['edit-book'] = (el) => App.openBookForm(App.st.books[el.dataset.id]);

  /* ---------- Ajout, recherche, scan ---------- */
  App.actions['add-menu'] = () => {
    const item = (act, ic, title, sub) => `<button type="button" class="row menu" data-menu="${act}">${icon(ic)}<span class="grow"><strong>${title}</strong><span class="sub">${sub}</span></span></button>`;
    const s = App.sheet('Ajouter un livre', `<div class="menu-list">
      ${item('search', 'search', 'Rechercher en ligne', ART ? 'Indisponible dans l’Artifact' : 'Titre, auteur ou ISBN')}
      ${item('scan', 'scan', 'Scanner le code-barres', ART ? 'Photo uniquement dans l’Artifact' : 'Avec l’appareil photo')}
      ${item('manual', 'edit', 'Saisie manuelle', 'Créer entièrement la fiche')}
      ${item('omni', 'books', 'Intégrale', 'Plusieurs tomes en un seul ouvrage')}
      ${item('old', 'calendar', 'Ancienne lecture', 'Un livre déjà lu')}</div>`, { small: true });
    s.body.onclick = (ev) => {
      const b = ev.target.closest('[data-menu]');
      if (!b) return;
      s.close();
      ({ search: () => App.openSearch(), scan: () => App.openScan(), manual: () => App.openBookForm({}), omni: () => App.openBookForm({}, { kind: 'omnibus' }), old: () => App.openCycle({}) })[b.dataset.menu]();
    };
  };

  App.openSearch = function (initialQuery = '', initialType = 'all') {
    if (ART) {
      const s = App.sheet('Recherche en ligne', `<p>Un Artifact Claude bloque les connexions vers les catalogues de livres (Open Library, BnF, Google Books). La recherche fonctionne dans la version installable de BookTempo.</p><p>Ici, créez la fiche à la main : l’ISBN et la couverture (photo) peuvent être ajoutés.</p><button class="btn primary wide" data-manual>Créer la fiche</button>`, { small: true });
      s.el.querySelector('[data-manual]').onclick = () => { s.close(); App.openBookForm(initialType === 'isbn' ? { isbn: initialQuery } : {}); };
      return;
    }
    let results = [], token = 0;
    const sheet = App.sheet('Rechercher un livre', `<form novalidate class="search-form">
      <div class="toolbar"><input type="search" name="q" id="f-q" value="${esc(initialQuery)}" placeholder="Titre, auteur ou ISBN" aria-label="Recherche" enterkeyhint="search"><button class="btn primary" type="submit" aria-label="Lancer la recherche">${icon('search')}</button></div>
      <select name="type" aria-label="Type de recherche">${options([['all', 'Tout'], ['title', 'Titre'], ['author', 'Auteur'], ['isbn', 'ISBN']], initialType)}</select></form>
      <div id="search-status" aria-live="polite"></div><div id="search-results"></div>
      <button type="button" class="btn link" data-manual>Créer la fiche manuellement</button>`, {
      onSubmit: async (d) => {
        const mine = ++token;
        const status = q('#search-status'), box = q('#search-results');
        box.innerHTML = '';
        if (!navigator.onLine) { status.innerHTML = '<p class="note warn">Vous êtes hors connexion. La recherche nécessite Internet ; la saisie manuelle reste possible.</p>'; return; }
        status.innerHTML = '<p class="loading">Recherche en cours…</p>';
        const r = await Books.search(d.q, d.type, { googleKey: E.settingsOf(App.st).googleKey });
        if (mine !== token || !sheet.el.isConnected) return;
        results = r.results;
        status.innerHTML = r.errors.map((e) => `<p class="note warn">${esc(e)}</p>`).join('') + (!results.length && !r.allFailed && r.query ? '<p class="muted">Aucun résultat. Essayez l’ISBN, moins de mots, ou créez la fiche à la main.</p>' : '');
        show(results);
      },
    });
    const q = (s) => sheet.el.querySelector(s);
    const meta = (r) => [r.publisher, r.publishedDate, r.pages ? r.pages + ' p.' : '', r.language && r.language !== 'fre' ? r.language : '', r.format].filter(Boolean).join(' · ');
    const show = (list, heading) => {
      q('#search-results').innerHTML = (heading || '') + `<ul class="list">${list.map((r, i) => `<li class="result"><button type="button" class="row" data-pick="${i}">${cover(r)}<span class="grow"><strong>${esc(r.title)}</strong><span class="sub">${esc(r.authors.join(', ') || 'Auteur inconnu')}</span><span class="sub">${esc(meta(r))}</span><span class="sub">${r.isbn ? 'ISBN ' + esc(r.isbn) : 'Sans ISBN'} · ${r.combined ? 'Fiche combinée' : esc(Books.SOURCES[r.source])}</span></span></button>
        ${r.source === 'ol' && r.workKey && !heading ? `<button type="button" class="btn link" data-editions="${i}">Voir les autres éditions</button>` : ''}</li>`).join('')}</ul>`;
      current = list;
    };
    let current = [];
    sheet.body.addEventListener('click', async (ev) => {
      const pick = ev.target.closest('[data-pick]'), ed = ev.target.closest('[data-editions]');
      if (ev.target.closest('[data-manual]')) { sheet.close(); App.openBookForm({}); return; }
      if (ev.target.closest('[data-results]')) { q('#search-status').innerHTML = ''; show(results); return; }
      if (ed) {
        const base = current[Number(ed.dataset.editions)];
        q('#search-status').innerHTML = '<p class="loading">Chargement des éditions…</p>';
        try {
          const list = await Books.olEditions(base);
          q('#search-status').innerHTML = '';
          show(list, `<div class="head"><h3>${plural(list.length, 'édition')}</h3><button type="button" class="btn link" data-results>Retour aux résultats</button></div>`);
        } catch { q('#search-status').innerHTML = '<p class="note warn">Impossible de charger les éditions. Réessayez.</p>'; }
        return;
      }
      if (pick) {
        const r = current[Number(pick.dataset.pick)];
        q('#search-status').innerHTML = '<p class="loading">Récupération des détails…</p>';
        q('#search-status').scrollIntoView({ block: 'nearest' });
        pick.disabled = true;
        let full = r;
        try { full = await Books.enrich(r, { googleKey: E.settingsOf(App.st).googleKey }); } catch { /* la fiche reste modifiable */ }
        if (!sheet.el.isConnected) return;
        sheet.close(); App.openBookForm(full);
      }
    });
    if (initialQuery) q('form').requestSubmit();
    else q('#f-q').focus();
  };

  async function makeDetector() {
    if (!('BarcodeDetector' in root)) return null;
    try {
      const formats = await root.BarcodeDetector.getSupportedFormats();
      return formats.includes('ean_13') ? new root.BarcodeDetector({ formats: ['ean_13'] }) : null;
    } catch { return null; }
  }
  const bookCode = (codes) => codes.map((c) => c.rawValue).find((v) => /^97[89]\d{10}$/.test(v) && E.isbnValid(v));

  App.openScan = async function () {
    let stream = null, closed = false, timer = null;
    const stop = () => { clearTimeout(timer); if (stream) stream.getTracks().forEach((t) => t.stop()); stream = null; };
    const onHide = () => { if (document.visibilityState === 'hidden' && stream) { stop(); message('Caméra arrêtée. Fermez puis rouvrez le scanner pour reprendre.'); } };
    const sheet = App.sheet('Scanner un ISBN', `<div id="scan-view" hidden><video playsinline muted></video><span class="aim"></span></div>
      <div id="scan-msg" class="note" aria-live="polite">Préparation…</div>
      <label class="btn ghost file wide" id="scan-photo" hidden>Photographier le code-barres<input type="file" accept="image/*" capture="environment"></label>
      <form novalidate>${field('Ou saisissez l’ISBN', '<input name="isbn" id="f-isbn-manual" inputmode="numeric" autocomplete="off" placeholder="978…">')}${submit(ART ? 'Créer la fiche avec cet ISBN' : 'Rechercher cet ISBN')}</form>`, {
      onSubmit: (d) => { if (!E.isbnValid(d.isbn)) return sheet.error(['ISBN invalide : vérifiez les 10 ou 13 chiffres.']); found(E.toIsbn13(d.isbn)); },
      onClose: () => { closed = true; stop(); document.removeEventListener('visibilitychange', onHide); },
    });
    const q = (s) => sheet.el.querySelector(s);
    const message = (t) => { const m = q('#scan-msg'); if (m) m.textContent = t; };
    const found = (isbn) => {
      if (navigator.vibrate) navigator.vibrate(60);
      sheet.close();
      const mine = Object.values(App.st.books).find((b) => b.isbn && E.toIsbn13(b.isbn) === isbn);
      if (mine) { App.toast('Ce livre est déjà dans votre bibliothèque.'); return App.go('livre-' + mine.id); }
      if (ART) App.openBookForm({ isbn }); else App.openSearch(isbn, 'isbn');
    };
    document.addEventListener('visibilitychange', onHide);
    const detector = await makeDetector();
    if (closed) return;
    if (!detector) return message('Ce navigateur ne sait pas lire les codes-barres. Sur Android, utilisez Chrome à jour, ou saisissez l’ISBN ci-dessous.');
    q('#scan-photo').hidden = false;
    q('#scan-photo input').onchange = async (ev) => {
      const file = ev.target.files[0];
      if (!file) return;
      try {
        const code = bookCode(await detector.detect(await createImageBitmap(file)));
        if (code) found(code); else message('Aucun code-barres ISBN lisible sur cette photo. Cadrez-le de près, bien éclairé.');
      } catch { message('Impossible d’analyser cette photo. Saisissez l’ISBN.'); }
      ev.target.value = '';
    };
    if (ART) return message('La caméra en direct est bloquée dans un Artifact. Photographiez le code-barres ou saisissez l’ISBN.');
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) return message('La caméra n’est pas accessible ici (une adresse https est nécessaire). Saisissez l’ISBN.');
    message('Autorisez l’accès à la caméra pour scanner.');
    try {
      const s = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 } }, audio: false });
      if (closed) { s.getTracks().forEach((t) => t.stop()); return; }
      stream = s;
      const video = q('video');
      video.srcObject = s; q('#scan-view').hidden = false; await video.play();
      message('Placez le code-barres au dos du livre dans le cadre.');
      const scan = async () => {
        if (closed || !stream) return;
        try { const code = bookCode(await detector.detect(video)); if (code && !closed) return found(code); } catch { /* image pas encore prête */ }
        timer = setTimeout(scan, 220);
      };
      scan();
    } catch (e) {
      stop();
      message(e.name === 'NotAllowedError' ? 'Accès à la caméra refusé. Autorisez-le dans les paramètres du site, ou saisissez l’ISBN.'
        : e.name === 'NotFoundError' ? 'Aucune caméra détectée. Saisissez l’ISBN.'
          : e.name === 'NotReadableError' ? 'La caméra est utilisée par une autre application. Fermez-la ou saisissez l’ISBN.'
            : 'Impossible de démarrer la caméra. Saisissez l’ISBN.');
    }
  };

  /* ---------- Objectifs ---------- */
  App.actions.goals = () => {
    const g = E.goalsOf(App.st);
    const row = (key, label, unit) => { const v = g[key] || {}; return `<div class="goal-row"><label class="check"><input type="checkbox" name="on-${key}" ${v.on ? 'checked' : ''}> ${label}</label><span><input type="number" name="v-${key}" id="f-v-${key}" inputmode="numeric" min="1" value="${v.value || ''}" aria-label="${label}, en ${unit}"><em>${unit}</em></span></div>`; };
    const goalSheet = App.sheet('Objectifs facultatifs', `<form novalidate><p class="muted">Cochez ceux qui vous motivent. Aucune notification, aucun reproche.</p><p class="sub">Temps et livres terminés comptent tous les formats. Les objectifs de pages comptent les pages papier, équivalents estimés des ebooks compris. Une lecture numérique sans équivalent papier n’y compte pas, et les pages numériques ne sont jamais additionnées.</p>
      <h3>Livres</h3>${row('booksYear', 'Par an', 'livres')}<h3>Pages</h3>${row('pagesDay', 'Par jour', 'pages')}${row('pagesWeek', 'Par semaine', 'pages')}${row('pagesMonth', 'Par mois', 'pages')}
      <h3>Temps de lecture</h3>${row('minutesDay', 'Par jour', 'min')}${row('minutesWeek', 'Par semaine', 'min')}${row('minutesMonth', 'Par mois', 'min')}${submit('Enregistrer')}</form>`, {
      onSubmit: async (d, s) => {
        const goals = {};
        for (const def of E.GOALS) {
          const on = !!d['on-' + def.key], value = E.intOrNull(d['v-' + def.key]);
          if (on && !(value > 0)) return s.error(['Chaque objectif activé doit avoir une valeur entière positive.']);
          if (value > 0) goals[def.key] = { on, value };
        }
        s.close(); if (await App.commit([E.putMeta('goals', goals)])) App.toast('Objectifs enregistrés.');
      },
    });
    App.walledSheet(goalSheet, 'objectifs');
  };

  /* ---------- Sauvegardes ---------- */
  let downloads = null;
  if (ART && root.claude && root.claude.use) root.claude.use('downloads').then((d) => { downloads = d; }).catch(() => {});
  async function saveFile(name, text, type) {
    if (ART) {
      if (!downloads) { showText(name, text); return false; }
      try { await downloads.save({ filename: name, data: text }); return true; } catch (e) {
        if (e.code !== 'declined') showText(name, text);
        return false;
      }
    }
    const url = URL.createObjectURL(new Blob([text], { type }));
    const a = document.createElement('a'); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
    return true;
  }
  function showText(name, text) {
    const s = App.sheet('Copier la sauvegarde', `<p>Le téléchargement n’est pas disponible ici. Copiez ce texte et collez-le dans un fichier nommé <strong>${esc(name)}</strong>.</p><textarea rows="10" readonly></textarea><button class="btn primary wide" data-copy>Copier</button>`);
    const t = s.el.querySelector('textarea'); t.value = text;
    s.el.querySelector('[data-copy]').onclick = async () => { try { await navigator.clipboard.writeText(text); App.toast('Copié.'); } catch { t.select(); App.toast('Sélectionnez puis copiez le texte.'); } };
  }
  const stamp = () => today() + '_' + E.timeStr(Date.now()).replace(':', 'h');
  const markBackup = () => App.commit([E.putMeta('settings', { ...E.settingsOf(App.st), lastBackupAt: Date.now() })]);
  const backupText = () => JSON.stringify(E.exportData(App.st), null, 1);
  App.actions['export-json'] = async () => {
    if (await saveFile(`booktempo-sauvegarde-${stamp()}.json`, backupText(), 'application/json')) { await markBackup(); App.toast('Sauvegarde exportée. Vérifiez qu’elle figure dans vos téléchargements.'); }
  };
  App.actions['share-json'] = async () => {
    const file = new File([backupText()], `booktempo-sauvegarde-${stamp()}.json.txt`, { type: 'text/plain' });
    try { await navigator.share({ files: [file], title: 'Sauvegarde BookTempo' }); await markBackup(); } catch (e) { if (e.name !== 'AbortError') App.toast('Partage impossible. Utilisez l’export.', true); }
  };
  const canShare = () => { try { return !ART && !!navigator.canShare && navigator.canShare({ files: [new File(['x'], 'x.txt', { type: 'text/plain' })] }); } catch { return false; } };
  App.actions['export-csv'] = () => {
    const s = App.sheet('Exporter en CSV (Excel)', `<p class="muted">Séparateur point-virgule, accents et décimales à la française.</p><div class="menu-list">
      <button class="btn ghost wide" data-csv="sessions">Toutes les sessions</button><button class="btn ghost wide" data-csv="livres">Statistiques par livre et par lecture</button><button class="btn ghost wide" data-csv="jours">Statistiques par jour</button></div>`, { small: true });
    s.body.onclick = (ev) => {
      const b = ev.target.closest('[data-csv]');
      if (!b) return;
      const k = b.dataset.csv;
      const text = k === 'sessions' ? E.sessionsCSV(App.st) : k === 'livres' ? E.booksCSV(App.st, today()) : E.dailyCSV(App.st);
      s.close(); saveFile(`booktempo-${k}-${today()}.csv`, text, 'text/csv;charset=utf-8');
    };
  };
  App.applyImport = applyImport;
  App.exportText = () => backupText();
  async function applyImport(data) {
    const count = Object.keys(App.st.books).length;
    const merge = E.importData(App.st, data, 'merge');
    if (merge.errors.length) return App.toast(merge.errors[0], true);
    const summary = (r) => `${plural(r.books, 'livre')}, ${plural(r.cycles, 'lecture')}, ${plural(r.sessions, 'session')} à ajouter · ${plural(r.duplicates, 'doublon ignoré', 'doublons ignorés')} · ${plural(r.updated, 'élément mis à jour', 'éléments mis à jour')}${r.invalid ? ` · ${plural(r.invalid, 'élément illisible ignoré', 'éléments illisibles ignorés')}` : ''}${r.images ? ` · ${plural(r.images, 'image de fond', 'images de fond')} à ajouter` : ''}${r.appearance ? ' · réglages d’apparence repris' : ''}${r.invalidImages ? ` · ${plural(r.invalidImages, 'image de fond illisible ignorée', 'images de fond illisibles ignorées')}` : ''}`;
    const s = App.sheet('Importer une sauvegarde', `<p>Fichier du ${esc(data.exportedAt ? new Date(data.exportedAt).toLocaleString('fr-FR') : 'date inconnue')} : ${plural(data.books.length, 'livre')}, ${plural(data.sessions.length, 'session')}.</p>
      <h3>${count ? 'Fusionner (recommandé)' : 'Restaurer'}</h3><p class="sub">${esc(summary(merge.report))}</p><button class="btn primary wide" data-mode="merge">${count ? 'Fusionner' : 'Restaurer'}</button>
      ${count ? `<h3>Remplacer tout</h3><p class="sub">Efface la bibliothèque actuelle (${plural(count, 'livre')}) et la remplace par le contenu du fichier.</p><button class="btn ghost danger-text wide" data-mode="replace">Remplacer tout</button>` : ''}`);
    s.body.onclick = async (ev) => {
      const b = ev.target.closest('[data-mode]');
      if (!b) return;
      const mode = count ? b.dataset.mode : 'replace'; /* bibliothèque vide : on reprend aussi l'apparence */
      if (count && mode === 'replace' && !(await App.confirm('Toutes les données actuelles seront remplacées. Continuer ?', { danger: true, ok: 'Remplacer', type: 'REMPLACER' }))) return;
      const r = E.importData(App.st, data, mode);
      if (count) { try { await App.backend.saveSnapshot(E.exportData(App.st)); } catch (e) { console.warn(e); } }
      s.close();
      if (!r.ops.length) return App.toast('Rien de nouveau : tout était déjà présent.');
      if (App.afterImport) App.afterImport();
      if (await App.commit(r.ops)) { App.applyAppearance(); App.toast('Importation terminée.'); }
    };
  }
  App.actions.import = () => {
    const input = document.createElement('input');
    input.type = 'file'; input.accept = '.json,.txt,application/json,text/plain';
    input.onchange = async () => {
      const f = input.files[0];
      if (!f) return;
      let data;
      try { data = JSON.parse((await f.text()).replace(/^﻿/, '')); } catch { return App.toast('Fichier illisible : ce n’est pas un JSON valide.', true); }
      applyImport(data);
    };
    input.click();
  };
  App.actions['restore-snapshot'] = async () => {
    const snap = await App.backend.loadSnapshot();
    if (!snap) return App.toast('Aucune copie de secours disponible.', true);
    if (!(await App.confirm(`Revenir à la copie faite le ${new Date(snap.at).toLocaleString('fr-FR')}, avant la dernière importation ou le dernier effacement complet ? Les changements faits depuis seront perdus.`, { danger: true, ok: 'Restaurer', type: 'RESTAURER' }))) return;
    const r = E.importData(App.st, snap.data, 'replace');
    if (r.errors.length) return App.toast(r.errors[0], true);
    if (App.afterImport) App.afterImport();
    if (await App.commit(r.ops)) App.toast('Copie restaurée.');
  };
  App.actions['wipe'] = async () => {
    if (!(await App.confirm('Effacer toute la bibliothèque, les sessions, les objectifs, les réglages et les fonds d’écran ? Exportez d’abord une sauvegarde.', { danger: true, ok: 'Tout effacer', type: 'EFFACER' }))) return;
    try { await App.backend.saveSnapshot(E.exportData(App.st)); } catch (e) { console.warn(e); }
    const ops = [];
    for (const c of ['books', 'cycles', 'sessions', 'meta']) for (const id in App.st[c]) if (!(c === 'meta' && id === 'drive')) ops.push(E.del(c, id)); /* la liaison Drive reste, pour pouvoir restaurer */
    if (await App.commit(ops)) { App.applyAppearance(); App.toast('Données effacées.'); }
  };
  App.actions['retry-save'] = () => App.retrySave();

  /* ---------- Réglages ---------- */
  const ACCENTS = [['#1f6f68', 'Encre sarcelle'], ['#34568b', 'Bleu reliure'], ['#7a3e6c', 'Prune'], ['#8c2f39', 'Bordeaux'], ['#4d6b2f', 'Sauge'], ['#8a5a12', 'Ocre']];
  let storageInfo = null;
  async function readStorageInfo() {
    if (!navigator.storage || !navigator.storage.persisted) return null;
    const [persisted, estimate] = await Promise.all([navigator.storage.persisted(), navigator.storage.estimate()]);
    return { persisted, used: estimate.usage };
  }
  function storageText() {
    const kind = App.backend.kind;
    if (kind === 'claude') return 'Vos données sont enregistrées dans la base privée de cet Artifact, liée à votre compte Claude. Elles nécessitent une connexion et disparaissent si l’Artifact est supprimé. Exportez régulièrement.';
    if (kind === 'memory') return 'Aucun stockage disponible : tout sera perdu à la fermeture.';
    const base = ART ? 'Vos données sont enregistrées dans ce navigateur seulement (la base de l’Artifact n’est pas disponible). Elles peuvent être effacées : exportez régulièrement.' : 'Vos données sont enregistrées sur cet appareil (IndexedDB). Effacer les données du navigateur ou changer d’adresse les fait disparaître.';
    if (!storageInfo) return base;
    return base + (storageInfo.persisted ? ' Le navigateur a accordé le stockage persistant : il ne les supprimera pas de lui-même pour libérer de la place.' : ' Le stockage persistant n’est pas encore accordé : le navigateur pourrait les supprimer si la place manque.');
  }
  App.views.reglages = () => {
    const s = E.settingsOf(App.st);
    if (!storageInfo) readStorageInfo().then((i) => { if (i) { storageInfo = i; if (App.route.name === 'reglages') App.render(); } }).catch(() => {});
    const standalone = root.matchMedia && root.matchMedia('(display-mode: standalone)').matches;
    return { title: 'Réglages', html: `
      <section><h2>Apparence et personnalisation</h2>${App.lookSettings()}${segmented('theme', [['auto', 'Automatique'], ['light', 'Clair'], ['dark', 'Sombre']], s.theme, 'Thème')}
        <div class="field"><span>Taille du texte</span>${segmented('text-size', [['normal', 'Normale'], ['large', 'Grande'], ['xlarge', 'Très grande']], s.textSize, 'Taille du texte')}</div>
        <label class="check"><input type="checkbox" id="airy" data-change="airy" ${s.airy ? 'checked' : ''}>Affichage aéré (plus d’espace entre les éléments)</label>
        <div class="swatches" role="group" aria-label="Couleur principale">${ACCENTS.map(([c, n]) => `<button type="button" data-act="accent" data-v="${c}" style="--c:${c}" aria-label="${n}" aria-pressed="${s.accent === c}"></button>`).join('')}<label class="custom">Autre<input type="color" id="accent-custom" value="${s.accent}" data-change="accent"></label></div></section>
      <section><h2>Sauvegarde</h2><p>${esc(storageText())}</p>
        <p class="sub">Dernier export : ${s.lastBackupAt ? esc(new Date(s.lastBackupAt).toLocaleString('fr-FR')) : 'jamais'}</p>
        <div class="actions"><button class="btn primary" data-act="export-json">Exporter (JSON)</button><button class="btn ghost" data-act="import">Importer</button>${canShare() ? '<button class="btn ghost" data-act="share-json">Envoyer vers Drive…</button>' : ''}<button class="btn ghost" data-act="export-csv">Exporter en CSV</button></div>
        <label class="field"><span>Me rappeler de sauvegarder</span><select id="backup-days" data-change="backup-days">${options([[1, 'Chaque jour'], [7, 'Chaque semaine'], [30, 'Chaque mois'], [0, 'Jamais']], s.backupDays)}</select></label>
        ${App.backend.kind === 'idb' ? '<div class="actions"><button class="btn link" data-act="persist">Demander le stockage persistant</button><button class="btn link" data-act="restore-snapshot">Restaurer la copie de secours</button></div>' : ''}</section>
      ${App.driveSection ? App.driveSection() : ''}
      <section><h2>Objectifs</h2><button class="btn ghost" data-act="goals">Gérer les objectifs</button></section>
      <section><h2>Application</h2>${ART ? '<p>L’installation, le hors connexion, la recherche en ligne et la caméra en direct ne sont pas possibles dans un Artifact. Utilisez la version installable, puis importez-y votre sauvegarde JSON.</p>'
      : `<p>${standalone ? 'BookTempo est ouverte comme application installée.' : App.installPrompt ? 'BookTempo peut être installée sur cet appareil.' : 'Pour installer : menu ⋮ de Chrome, puis « Installer l’application » ou « Ajouter à l’écran d’accueil ».'}</p>${App.installPrompt ? '<button class="btn primary" data-act="install">Installer BookTempo</button>' : ''}<p class="sub">${esc(App.offlineText || 'Préparation du mode hors connexion…')}</p>
        <label class="field"><span>Clé API Google Books (facultative)</span><input id="google-key" value="${esc(s.googleKey)}" data-change="google-key" autocomplete="off" spellcheck="false"><small>Utile si Google Books signale un quota dépassé. Elle reste sur cet appareil et n’est pas exportée.</small></label>`}</section>
      <section><h2>Règles de calcul</h2><ul class="rules"><li>Pages lues = page de fin − page de départ.</li><li>Temps de lecture = périodes actives, pauses exclues.</li><li>Vitesse = pages ÷ heures, uniquement quand les deux sont connues (moyenne pondérée par le temps).</li><li>Les records de vitesse portent sur des sessions d’au moins une minute.</li><li>Une session à cheval sur minuit répartit son temps entre les deux jours, jamais ses pages.</li><li>Les semaines commencent le lundi.</li></ul></section>
      <section><h2>Zone sensible</h2><button class="btn ghost danger-text" data-act="wipe">Effacer toutes les données</button></section>` };
  };
  const setSetting = (patch) => App.commit([E.putMeta('settings', { ...E.settingsOf(App.st), ...patch })]).then(App.applyAppearance);
  App.actions.theme = (el) => { setSetting({ theme: el.dataset.v }); App.applyAppearance(); };
  App.actions.accent = (el) => { setSetting({ accent: el.dataset.v }); App.applyAppearance(); };
  App.changes.accent = (el) => { setSetting({ accent: el.value }); App.applyAppearance(); };
  App.actions['text-size'] = (el) => setSetting({ textSize: el.dataset.v });
  App.changes.airy = (el) => setSetting({ airy: el.checked });
  App.changes['backup-days'] = (el) => setSetting({ backupDays: Number(el.value) });
  App.changes['google-key'] = (el) => { setSetting({ googleKey: el.value.trim() }); App.toast('Clé enregistrée.'); };
  App.actions.persist = async () => {
    if (!navigator.storage || !navigator.storage.persist) return App.toast('Ce navigateur ne propose pas le stockage persistant.', true);
    const ok = await navigator.storage.persist();
    storageInfo = null; App.render();
    App.toast(ok ? 'Stockage persistant accordé.' : 'Refusé pour l’instant : installez l’application puis réessayez.', !ok);
  };
  App.actions.install = async () => {
    const p = App.installPrompt;
    if (!p) return;
    p.prompt(); await p.userChoice; App.installPrompt = null; App.render();
  };

  /* ---------- Démarrage ---------- */
  App.ready = function () {
    if (ART) return;
    if (!('serviceWorker' in navigator)) { App.offlineText = 'Hors connexion indisponible sur ce navigateur.'; return; }
    navigator.serviceWorker.register('sw.js').then(() => navigator.serviceWorker.ready).then(() => {
      App.offlineText = 'Prête hors connexion : bibliothèque, chronomètre et statistiques fonctionnent sans Internet.';
      if (App.route.name === 'reglages') App.render();
    }).catch(() => { App.offlineText = 'Le mode hors connexion n’a pas pu être activé (adresse https nécessaire).'; });
    let hadController = !!navigator.serviceWorker.controller;
    navigator.serviceWorker.addEventListener('controllerchange', () => { if (hadController) App.toast('Mise à jour installée : elle s’appliquera à la prochaine ouverture.'); hadController = true; });
  };
  if (!ART) root.addEventListener('beforeinstallprompt', (ev) => { ev.preventDefault(); App.installPrompt = ev; if (App.route.name === 'reglages') App.render(); });
})(typeof globalThis !== 'undefined' ? globalThis : this);
