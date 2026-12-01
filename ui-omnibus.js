/* BookTempo — écrans des intégrales et de leurs tomes. */
(function (root) {
  'use strict';
  const { E, App } = root.BT;
  const U = root.BT.U;
  const { esc, num, dur, date, today, plural, icon, cover, progressBar, stat, options, segmented, field, dateInput, numInput, durationInput, readDuration, percentInput, pctText, positionText, formatPill, digiText, bookLabel, INSUF } = U;
  const label = E.STATUS_LABEL;
  const errorBox = '<div class="form-error" role="alert" hidden></div>';
  const submit = (text) => `${errorBox}<div class="actions sticky"><button type="submit" class="btn primary big wide">${esc(text)}</button></div>`;
  const menuRow = (choice, title, sub) => `<button type="button" class="row menu" data-choice="${choice}"><span class="grow"><strong>${esc(title)}</strong>${sub ? `<span class="sub">${esc(sub)}</span>` : ''}</span></button>`;
  const round2 = (v) => Math.round(v * 100) / 100;
  const hostOf = (v) => App.st.books[v.omnibusId];

  /* ---------- Saisie d'une session de tome ----------
     l : pages du tome ; l% : pages du tome + % de l'intégrale ; g% : % de l'intégrale ;
     gp : pages de l'intégrale ; v% : % du tome. */
  function modes(format) {
    return format === 'digital'
      ? [['g%', '% de l’intégrale'], ['l%', 'Pages du tome + % de l’intégrale'], ['l', 'Pages du tome seulement'], ['gp', 'Pages numériques de l’intégrale'], ['v%', '% du tome']]
      : [['gp', 'Pages de l’intégrale'], ['l', 'Pages du tome']];
  }
  function modeOfSession(s) {
    const percent = E.unitOf(s) === 'percent', local = percent ? s.pctStart != null || s.pctEnd != null : s.pageStart != null || s.pageEnd != null;
    if (s.g) return s.g.unit === 'percent' ? (local && !percent ? 'l%' : 'g%') : local ? 'l' : 'gp';
    if (local) return percent ? 'v%' : 'l';
    return null;
  }
  /* Mode proposé : celui de la dernière session de l'intégrale, sinon celui de sa fiche. */
  function defaultMode(volume, format = E.formatOf(volume)) {
    const o = hostOf(volume), list = modes(format).map((m) => m[0]);
    const chosen = App.ui.omniMode && App.ui.omniMode[volume.omnibusId];
    if (list.includes(chosen)) return chosen;
    const ids = new Set(E.volumesOf(App.st, volume.omnibusId).map((v) => v.id));
    const last = Object.values(App.st.sessions).filter((s) => ids.has(s.bookId) && E.sessionFormat(App.st, s) === format && modeOfSession(s)).sort((a, b) => b.createdAt - a.createdAt)[0];
    if (last && list.includes(modeOfSession(last))) return modeOfSession(last);
    const wanted = format !== 'digital' ? (o && o.entry === 'local' ? 'l' : 'gp') : !o || o.entry === 'percent' ? 'g%' : o.entry === 'pages' ? 'gp' : 'l%';
    return list.includes(wanted) ? wanted : list[0];
  }
  const remember = (volume, mode) => { App.ui.omniMode = { ...(App.ui.omniMode || {}), [volume.omnibusId]: mode }; };

  /* Valeurs de départ connues ; vide quand rien ne permet de les déterminer. */
  function startValues(volume) {
    const o = hostOf(volume), op = E.omniProgress(App.st, o), p = E.volumeProgress(App.st, o, volume);
    const c = E.currentCycle(App.st, volume), open = c && c.status !== 'finished' && (c.round || null) === (o.roundId || null);
    const fresh = !open;
    const first = volume.firstPage != null ? volume.firstPage : '';
    const reread = p.done;
    return {
      ls: open && p.local != null ? p.local : fresh || p.local == null ? first : '',
      vs: open ? (p.percent == null ? '' : round2(p.percent)) : 0,
      gs: reread ? '' : op.pct == null ? '' : round2(op.pct),
      gps: reread || op.page == null ? '' : Math.round(op.page),
    };
  }
  /* values : { ls, le, gs, ge, gps, gpe, vs, ve } ; ends : afficher aussi les valeurs atteintes. */
  function fields(volume, mode, values = {}, ends = true, format = E.formatOf(volume)) {
    const o = hostOf(volume), v = (k) => (values[k] === undefined || values[k] === null ? '' : values[k]);
    const span = E.spanOf(volume, format);
    const pair = (a, b) => (ends ? `<div class="pair">${a}${b}</div>` : a);
    let html = '';
    if (mode === 'l' || mode === 'l%') {
      html += pair(field('Page du tome : départ', numInput('ls', v('ls'))), ends ? field('Page du tome : atteinte', numInput('le', v('le'), span.last ? 'sur ' + span.last : '')) : '');
      html += `<small class="muted">Numérotation propre à ce tome${volume.firstPage != null && format === E.formatOf(volume) ? `, à partir de la page ${volume.firstPage}` : ''}.</small>`;
    }
    if (mode === 'g%' || mode === 'l%') {
      const opt = mode === 'l%' ? ' (facultatif)' : '';
      html += pair(field(`Intégrale : départ (%)${opt}`, percentInput('gs', v('gs'), { ref: o && o.pages })), ends ? field(`Intégrale : atteint (%)${opt}`, percentInput('ge', v('ge'), { ref: o && o.pages })) : '');
    }
    if (mode === 'gp') {
      const total = o && (format === 'digital' ? o.digitalPages : o.pages);
      const kind = format === 'digital' ? 'page numérique' : 'page';
      html += pair(field(`Intégrale : ${kind} de départ`, numInput('gps', v('gps'))), ends ? field(`Intégrale : ${kind} atteinte`, numInput('gpe', v('gpe'), total ? 'sur ' + total : '')) : '');
    }
    if (mode === 'v%') html += pair(field('Tome : départ (%)', percentInput('vs', v('vs'))), ends ? field('Tome : atteint (%)', percentInput('ve', v('ve'))) : '');
    return html;
  }
  /* Valeurs saisies → session */
  function toInput(mode, d) {
    const t = (k) => (d[k] === undefined ? '' : d[k]);
    if (mode === 'g%') return { unit: 'percent', pctStart: '', pctEnd: '', pageStart: '', pageEnd: '', g: { unit: 'percent', start: t('gs'), end: t('ge') } };
    if (mode === 'gp') return { unit: 'pages', pageStart: '', pageEnd: '', g: { unit: 'pages', start: t('gps'), end: t('gpe') } };
    if (mode === 'v%') return { unit: 'percent', pctStart: t('vs'), pctEnd: t('ve'), g: null };
    return { unit: 'pages', pageStart: t('ls'), pageEnd: t('le'), g: mode === 'l%' ? { unit: 'percent', start: t('gs'), end: t('ge') } : null };
  }
  const fromSession = (s) => ({
    ls: s.pageStart, le: s.pageEnd, vs: s.pctStart, ve: s.pctEnd,
    ...(s.g && s.g.unit === 'percent' ? { gs: s.g.start, ge: s.g.end } : {}),
    ...(s.g && s.g.unit === 'pages' ? { gps: s.g.start, gpe: s.g.end } : {}),
  });
  const hasEnd = (d) => ['le', 'ge', 'gpe', 've'].some((k) => String(d[k] || '').trim() !== '');
  const modeSelect = (mode, format, name = 'vmode') => field('Ce que vous saisissez', `<select name="${name}" id="f-${name}">${options(modes(format), mode)}</select>`);
  const crossCheck = '<label class="check"><input type="checkbox" name="cross" id="f-cross"> La lecture a continué sur un autre tome</label>';

  /* ---------- Lancement d'une session ---------- */
  function starter(volume) {
    const mode = defaultMode(volume), format = E.formatOf(volume);
    const typed = App.ui.omniStart && App.ui.omniStart.id === volume.id ? App.ui.omniStart.values : {};
    return `<div class="omni-start" data-id="${volume.id}">
      <label class="field"><span>Ce que vous saisissez</span><select id="omni-mode" data-change="omni-mode" data-id="${volume.id}">${options(modes(format), mode)}</select></label>
      ${fields(volume, mode, { ...startValues(volume), ...typed }, false)}</div>
      <button class="btn primary big wide" data-act="omni-start" data-id="${volume.id}">${icon('play')}Démarrer le chronomètre</button>`;
  }
  const readBox = (box) => Object.fromEntries([...box.querySelectorAll('input[name]')].map((x) => [x.name, x.value]));
  document.addEventListener('input', (ev) => {
    const box = ev.target.closest && ev.target.closest('.omni-start');
    if (box && ev.target.name) App.ui.omniStart = { id: box.dataset.id, values: readBox(box) };
  });
  App.changes['omni-mode'] = (el) => { remember(App.st.books[el.dataset.id], el.value); App.render(); };
  App.actions['omni-start'] = async (el) => {
    const v = App.st.books[el.dataset.id], box = document.querySelector('.omni-start');
    const mode = box.querySelector('#omni-mode').value, d = readBox(box);
    if ([...box.querySelectorAll('input[type="number"]')].some((x) => x.validity.badInput)) return App.toast('Un nombre saisi est illisible.', true);
    if (E.volumeProgress(App.st, hostOf(v), v).done && !(await App.confirm(`« ${v.title} » est déjà terminé. Commencer une relecture de ce tome ? Les lectures précédentes sont conservées.`, { ok: 'Relire' }))) return;
    const input = toInput(mode, d);
    const local = mode === 'v%' ? { pct: input.pctStart } : mode === 'l' || mode === 'l%' ? input.pageStart : '';
    remember(v, mode);
    if (await App.run(E.startTimer(App.st, v.id, local, Date.now(), input.g))) { App.ui.omniStart = null; App.go('lecture'); }
    if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
  };

  /* ---------- Session à cheval sur deux tomes ----------
     done(ops) : enregistre les opérations préalables et la répartition en une seule fois. */
  App.openSplit = function (before, sessionId, opts = {}) {
    const base = before.length ? E.applyOps(App.st, before) : App.st;
    const s = base.sessions[sessionId], a = s && base.books[s.bookId];
    if (!a || !a.omnibusId) return App.toast('Seule une session de tome peut être répartie.', true);
    const o = base.books[a.omnibusId], others = E.volumesOf(base, o.id).filter((v) => v.id !== a.id);
    if (!others.length) return App.toast('Ajoutez d’abord le tome suivant à l’intégrale.', true);
    const format = E.sessionFormat(base, s);
    const mode = opts.mode || modeOfSession(s) || defaultMode(a, format);
    const known = { ...fromSession(s), ...(opts.values || {}) };
    const first = E.nextVolume(base, a) || others[0];
    const local = mode === 'l' || mode === 'l%', global = mode === 'g%' || mode === 'l%' || mode === 'gp', own = mode === 'v%';
    const pk = mode === 'gp' ? 'gp' : 'g';
    const blank = (v) => (v === undefined || v === null ? '' : v);
    /* Limite entre les deux tomes, proposée seulement si elle est connue. */
    const boundary = () => {
      const unit = mode === 'gp' ? 'pages' : 'percent', bd = E.boundsOf(a, { unit }, format);
      if (!bd) return '';
      if (bd.unit === unit) return round2(bd.to);
      const total = format === 'digital' ? o.digitalPages : o.pages;
      return unit === 'pages' && total ? Math.round((bd.to * total) / 100) : '';
    };
    const nextFields = (bid) => {
      const b = base.books[bid], span = E.spanOf(b, format);
      let html = '';
      if (local) html += `<div class="pair">${field('Première page lue', numInput('bls', b.firstPage != null ? b.firstPage : ''))}${field('Page atteinte', numInput('ble', '', span.last ? 'sur ' + span.last : ''))}</div>`;
      if (own) html += `<div class="pair">${field('Départ (% du tome)', percentInput('bvs', 0))}${field('Atteint (% du tome)', percentInput('bve', ''))}</div>`;
      return html;
    };
    const aSpan = E.spanOf(a, format);
    const num2 = (name, v, ph) => (mode === 'gp' ? numInput(name, v, ph) : percentInput(name, v));
    let committed = false;
    const sheet = App.sheet('Répartir sur deux tomes', `<form novalidate>
      <fieldset><legend>${esc(a.title)}</legend>
      ${local ? `<div class="pair">${field('Page de départ', numInput('als', blank(known.ls)))}${field('Dernière page lue', numInput('ale', blank(aSpan.last), aSpan.last ? 'sur ' + aSpan.last : ''))}</div>` : ''}
      ${own ? `<div class="pair">${field('Départ (% du tome)', percentInput('avs', blank(known.vs)))}${field('Atteint (% du tome)', percentInput('ave', 100))}</div>` : ''}
      </fieldset>
      <fieldset><legend>Tome suivant</legend>
      ${field('Tome', `<select name="nextId" id="f-nextId">${options(others.map((v) => [v.id, v.title]), first.id)}</select>`)}
      <div id="next-fields">${nextFields(first.id)}</div></fieldset>
      ${global ? `<fieldset><legend>Position dans l’intégrale ${mode === 'gp' ? '(pages)' : '(%)'}${mode === 'l%' ? ', facultatif' : ''}</legend>
        <div class="pair">${field('Départ', num2('gstart', blank(known[pk + 's'])))}${field('Atteint', num2('gend', blank(known[pk + 'e'])))}</div>
        <div id="boundary-wrap">${field('Limite entre les deux tomes', num2('gmid', boundary()), boundary() === '' ? 'Position où commence le tome suivant, si vous la connaissez.' : 'D’après les limites du tome : corrigez si besoin.')}</div>
        ${mode === 'l%' ? '' : '<label class="check"><input type="checkbox" name="nolimit" id="f-nolimit"> Je ne connais pas cette limite : la progression reste attribuée à l’intégrale</label>'}</fieldset>` : ''}
      ${s.durationMs != null ? `<fieldset><legend>Temps de lecture : ${esc(dur(s.durationMs))}</legend>
        ${field('Répartition', `<select name="time" id="f-time">${options([['prorata', 'Au prorata de la progression (estimation)'], ['manual', 'Je saisis la durée du premier tome'], ['unknown', 'Inconnue : le temps reste sur l’intégrale']], 'prorata')}</select>`)}
        <div id="time-wrap" hidden>${field(`Durée sur « ${a.title} »`, durationInput('s', null), 'Le reste revient au tome suivant.')}</div></fieldset>` : ''}
      <p class="sub">La session reste comptée une seule fois : sa durée n’est jamais doublée.</p>
      ${submit('Répartir la session')}</form>`, {
      onSubmit: async (d, sh) => {
        const part = (p) => {
          const m = {
            ls: d[p + 'ls'], le: d[p + 'le'], vs: d[p + 'vs'], ve: d[p + 've'],
            gs: p === 'a' ? d.gstart : d.gmid, ge: p === 'a' ? d.gmid : d.gend,
            gps: p === 'a' ? d.gstart : d.gmid, gpe: p === 'a' ? d.gmid : d.gend,
          };
          return toInput(mode, m);
        };
        const unknown = !!d.nolimit;
        if (global && !unknown && mode !== 'l%' && String(d.gmid || '').trim() === '') return sh.error(['Indiquez la limite entre les deux tomes, ou cochez « Je ne connais pas cette limite ».']);
        const time = d.time ? { mode: d.time, firstMs: readDuration(d, 's') } : { mode: 'unknown' };
        const spec = { nextId: d.nextId, first: part('a'), second: part('b'), time, unknownProgress: unknown };
        if (unknown) spec.global = { unit: mode === 'gp' ? 'pages' : 'percent', start: d.gstart, end: d.gend };
        const r = E.splitSession(base, sessionId, spec);
        if (r.errors.length) return sh.error(r.errors);
        if (r.warnings.length && !(await App.confirm(r.warnings.join('\n\n'), { title: 'À vérifier', ok: 'Enregistrer quand même', no: 'Corriger' }))) return;
        committed = true; sh.close();
        if (await App.commit([...before, ...r.ops])) App.toast('Session répartie sur deux tomes.');
        const state = base.books[a.id];
        if (opts.done) opts.done();
        if (state.status !== 'finished') App.openFinishVolume(a.id, { endDate: s.date, nextId: d.nextId });
      },
      onClose: () => { if (!committed && opts.cancel) opts.cancel(); },
    });
    const q = (x) => sheet.el.querySelector(x);
    q('#f-nextId').onchange = (ev) => { q('#next-fields').innerHTML = nextFields(ev.target.value); };
    if (q('#f-time')) q('#f-time').onchange = (ev) => { q('#time-wrap').hidden = ev.target.value !== 'manual'; };
    if (q('#f-nolimit')) q('#f-nolimit').onchange = (ev) => {
      q('#boundary-wrap').hidden = ev.target.checked;
      /* Sans limite, le prorata n'a pas de base : le temps est proposé comme inconnu. */
      const time = q('#f-time');
      if (time && ev.target.checked && time.value === 'prorata') time.value = 'unknown';
    };
  };
  App.actions['split-session'] = (el) => {
    const dialog = el.closest('dialog');
    if (dialog) dialog.close();
    App.openSplit([], el.dataset.id);
  };

  /* ---------- Fin d'un tome ---------- */
  App.openFinishVolume = function (id, opts = {}) {
    const v = App.st.books[id], o = hostOf(v);
    const open = E.volumesOf(App.st, o.id).filter((x) => x.id !== id && !E.doneInRound(App.st, o, x));
    const suggested = open.find((x) => x.id === opts.nextId) || E.nextVolume(App.st, v);
    const active = E.activeOf(App.st);
    App.sheet('Tome terminé', `<form novalidate>
      <p>Marquer « <strong>${esc(v.title)}</strong> » comme terminé ?</p>
      ${field('Date de fin', dateInput('endDate', opts.endDate || today()), 'Videz le champ si vous ne la connaissez pas.')}
      ${field('Note', `<select name="rating" id="f-rating">${options([['', 'Pas de note'], ...[1, 2, 3, 4, 5].map((n) => [n, '★'.repeat(n)])], v.rating || '')}</select>`)}
      ${open.length && !active ? field('Commencer ensuite', `<select name="startId" id="f-startId">${options([['', 'Pas maintenant'], ...open.map((x) => [x.id, x.title])], suggested ? suggested.id : '')}</select>`, 'Le nouveau tome démarre à sa première page ; la position dans l’intégrale est conservée.') : ''}
      ${submit('Marquer terminé')}<button type="button" class="btn link" data-later>Pas maintenant</button></form>`, {
      small: true,
      onSubmit: async (d, s) => {
        const r = E.finishVolume(App.st, id, { endDate: d.endDate || null, rating: d.rating ? Number(d.rating) : null, startId: d.startId || null });
        if (r.errors.length) return s.error(r.errors);
        s.close();
        if (!(await App.commit(r.ops))) return;
        const done = E.omniStatus(App.st, App.st.books[o.id]) === 'finished';
        App.toast(done ? 'Intégrale terminée : tous les tomes sont lus.' : d.startId ? `Tome suivant : ${App.st.books[d.startId].title}.` : 'Tome terminé.');
        if (d.startId) { App.ui.readBook = d.startId; App.ui.omniStart = null; }
      },
    });
    const sheet = [...document.querySelectorAll('dialog[open]')].pop();
    sheet.querySelector('[data-later]').onclick = () => sheet.close();
  };
  App.actions['finish-volume'] = (el) => App.openFinishVolume(el.dataset.id);

  /* ---------- Corrections de position ---------- */
  App.openOmniPosition = function (id) {
    const o = App.st.books[id], p = E.omniProgress(App.st, o), percent = o.entry === 'percent';
    const total = E.formatOf(o) === 'digital' ? o.digitalPages : o.pages;
    const input = percent ? percentInput('value', p.pct, { ref: o.pages }) : numInput('value', p.page == null ? '' : Math.round(p.page), total ? 'sur ' + total : '');
    App.sheet('Position dans l’intégrale', `<form novalidate>${field(percent ? 'Vous en êtes à (%)' : E.formatOf(o) === 'digital' ? 'Vous en êtes à la page numérique' : 'Vous en êtes à la page', input, 'Corrige la position sans créer de session ni ajouter de pages aux statistiques.')}${submit('Enregistrer')}</form>`, {
      small: true,
      onSubmit: async (d, s) => {
        const r = E.setOmniPosition(App.st, id, d.value);
        if (r.errors.length) return s.error(r.errors);
        s.close(); await App.run(r, 'Position mise à jour.');
      },
    });
  };
  App.openVolumePosition = function (id) {
    const v = App.st.books[id], p = E.progressOf(App.st, v), span = E.spanOf(v, E.formatOf(v));
    App.sheet('Progression du tome', `<form novalidate>
      ${field('Page du tome', numInput('page', p.local == null ? '' : p.local, span.last ? 'sur ' + span.last : ''), 'Dans la numérotation de ce tome.')}
      ${field('Part du tome lue (%)', percentInput('pct', ''), 'Facultatif : utile si la dernière page du tome est inconnue.')}
      <p class="sub">Aucune session n’est créée et les statistiques ne changent pas.</p>${submit('Enregistrer')}</form>`, {
      small: true,
      onSubmit: async (d, s) => {
        const r = E.setVolumePosition(App.st, id, d);
        if (r.errors.length) return s.error(r.errors);
        s.close(); await App.run(r, 'Progression mise à jour.');
        if (r.reachedEnd) App.openFinishVolume(id);
      },
    });
  };

  /* ---------- Gestion des tomes ---------- */
  App.actions['add-volume'] = (el) => App.openBookForm({}, { omnibus: el.dataset.id });
  App.actions['move-volume'] = (el) => App.run(E.moveVolume(App.st, el.dataset.id, Number(el.dataset.step)));
  App.actions['detach-volume'] = async (el) => {
    const v = App.st.books[el.dataset.id];
    if (await App.confirm(`Retirer « ${v.title} » de l’intégrale ? Le livre reste dans la bibliothèque avec tout son historique.`, { ok: 'Retirer' })) await App.run(E.detachVolume(App.st, v.id), 'Tome retiré de l’intégrale.');
  };
  App.actions['attach-volume'] = (el) => {
    const id = el.dataset.id;
    const list = Object.values(App.st.books).filter((b) => !b.omnibusId && !E.isOmni(b)).sort((a, b) => a.title.localeCompare(b.title, 'fr'));
    if (!list.length) return App.toast('Aucun livre disponible : tous sont déjà dans une intégrale.', true);
    App.sheet('Ajouter un livre existant', `<form novalidate><p class="muted">Le livre garde sa fiche et son historique ; il devient un tome de cette intégrale. Aucun doublon n’est créé.</p>
      <div class="menu-list">${list.map((b) => `<label class="check"><input type="checkbox" name="pick" value="${b.id}"> <span><strong>${esc(b.title)}</strong> <span class="sub">${esc(b.authors.join(', '))} · ${E.FORMATS[E.formatOf(b)]}</span></span></label>`).join('')}</div>
      ${submit('Ajouter à l’intégrale')}</form>`, {
      onSubmit: async (d, s, form) => {
        const ids = new FormData(form).getAll('pick');
        if (!ids.length) return s.error(['Cochez au moins un livre.']);
        let next = App.st; const ops = [];
        for (const bid of ids) { const r = E.attachVolume(next, id, bid); if (r.errors.length) return s.error([`${App.st.books[bid].title} : ${r.errors[0]}`]); ops.push(...r.ops); next = E.applyOps(next, r.ops); }
        s.close(); if (await App.commit(ops)) App.toast(plural(ids.length, 'tome ajouté', 'tomes ajoutés') + '.');
      },
    });
  };
  App.actions['mark-read'] = (el) => {
    const o = App.st.books[el.dataset.id];
    const list = E.volumesOf(App.st, o.id).filter((v) => !E.doneInRound(App.st, o, v));
    App.sheet('Tomes déjà lus', `<form novalidate><p class="muted">Chaque tome coché compte comme un livre lu. Aucune page ni aucun temps n’est inventé : pour les préciser, utilisez « Ancienne lecture » sur le tome.</p>
      <div class="menu-list">${list.map((v) => `<label class="check"><input type="checkbox" name="pick" value="${v.id}"> <span>${esc(v.title)}</span></label>`).join('')}</div>
      ${field('Date de fin (facultatif)', dateInput('endDate', ''), 'La même pour les tomes cochés. Vide : date inconnue.')}${submit('Marquer comme lus')}</form>`, {
      onSubmit: async (d, s, form) => {
        const ids = new FormData(form).getAll('pick');
        if (!ids.length) return s.error(['Cochez au moins un tome.']);
        const r = E.markVolumesRead(App.st, ids, d.endDate || null);
        if (r.errors.length) return s.error(r.errors);
        s.close(); await App.run(r, plural(ids.length, 'tome marqué lu', 'tomes marqués lus') + '.');
      },
    });
  };
  App.actions['restart-omnibus'] = async (el) => {
    if (!(await App.confirm('Relire toute l’intégrale ? La progression et les tomes repartent à zéro pour cette nouvelle lecture ; les lectures précédentes et leurs statistiques sont conservées.', { ok: 'Relire l’intégrale' }))) return;
    await App.run(E.restartOmnibus(App.st, el.dataset.id), 'Nouvelle lecture de l’intégrale.');
  };
  App.actions['omni-state'] = (el) => App.run(E.setStatus(App.st, el.dataset.id, el.dataset.v), 'Statut mis à jour.');
  App.deleteOmnibusSheet = function (id) {
    const o = App.st.books[id], n = E.volumesOf(App.st, id).length;
    const s = App.sheet('Supprimer l’intégrale', `<p>« ${esc(o.title)} » regroupe ${plural(n, 'tome')}.</p><div class="menu-list">
      ${menuRow('keep', 'Supprimer l’intégrale, garder les tomes', 'Les tomes deviennent des livres indépendants. Les sessions non attribuées à un tome sont supprimées.')}
      ${menuRow('all', 'Tout supprimer', 'Intégrale, tomes, lectures et sessions. Action définitive.')}</div>`, { small: true });
    s.body.onclick = async (ev) => {
      const b = ev.target.closest('[data-choice]');
      if (!b) return;
      s.close();
      const all = b.dataset.choice === 'all';
      if (!(await App.confirm(all ? `Supprimer définitivement « ${o.title} » et ses ${plural(n, 'tome')} ?` : `Supprimer « ${o.title} » en gardant ses tomes ?`, { danger: true, ok: 'Supprimer' }))) return;
      App.go('bibliotheque');
      await App.commit(E.deleteOmnibus(App.st, id, all)); App.toast('Intégrale supprimée.');
    };
  };

  /* ---------- Présentation ---------- */
  function positionLine(o, p) {
    if (p.pct == null) return 'Position dans l’intégrale inconnue';
    const page = p.page != null && p.total ? `${p.format === 'digital' ? 'Page numérique' : 'Page'} ${Math.round(p.page)} sur ${p.total} · ` : '';
    const eq = p.eq ? ` · ≈ page papier ${Math.round(p.eq.page)} sur ${p.eq.total}` : '';
    return `${page}${pctText(p.pct)} de l’intégrale${eq}`;
  }
  const doneText = (p) => `${p.done} tome${p.done > 1 ? 's' : ''} terminé${p.done > 1 ? 's' : ''} sur ${p.count}`;
  function volumeLine(o, v) {
    const p = E.volumeProgress(App.st, o, v);
    if (p.done && !(p.status === 'reading')) return 'Terminé';
    if (p.status === 'to_read') return label.to_read;
    return `${p.done ? 'Relecture' : label[p.status]} · ${positionText(p)}`;
  }
  function volumeRow(o, v, i, n, manage) {
    const p = E.volumeProgress(App.st, o, v);
    return `<li class="card-row vol-row"><a class="row" href="#livre-${v.id}">${cover(v, 'sm')}<span class="grow"><strong>${esc(v.volume ? v.volume + '. ' : '')}${esc(v.title)}</strong><span class="sub">${esc(volumeLine(o, v))}</span>${p.percent == null || p.status === 'to_read' && !p.done ? '' : progressBar(p.percent, 'Progression de ' + v.title)}</span></a>
      ${manage ? `<span class="order"><button class="btn small ghost" data-act="move-volume" data-id="${v.id}" data-step="-1" aria-label="Monter ${esc(v.title)}" ${i === 0 ? 'disabled' : ''}>↑</button><button class="btn small ghost" data-act="move-volume" data-id="${v.id}" data-step="1" aria-label="Descendre ${esc(v.title)}" ${i === n - 1 ? 'disabled' : ''}>↓</button></span>` : ''}</li>`;
  }
  /* Carte de la bibliothèque, avec la liste des tomes repliable */
  App.omniCard = function (o, shown, open) {
    const p = E.omniProgress(App.st, o), list = E.volumesOf(App.st, o.id);
    const expanded = open || (App.ui.omniOpen || {})[o.id];
    return `<li class="omni-card"><a class="row" href="#livre-${o.id}">${cover(o)}<span class="grow"><strong>${esc(o.title)}</strong><span class="sub">${esc(o.authors.join(', ') || 'Auteur non renseigné')}</span>
      <span class="sub"><span class="pill">Intégrale</span> <span class="pill ${p.status}">${label[p.status]}</span> ${formatPill(o)}</span>${p.pct == null ? '<span class="sub">Position inconnue</span>' : progressBar(p.pct, 'Progression de l’intégrale') + `<span class="sub">${pctText(p.pct)} de l’intégrale</span>`}
      <span class="sub">${doneText(p)}${p.current && p.status !== 'to_read' && p.status !== 'finished' ? ` · en cours : ${esc(p.current.title)}` : ''}</span></span></a>
      ${list.length ? `<details class="tomes" ${expanded ? 'open' : ''}><summary data-act="omni-toggle" data-id="${o.id}">${plural(list.length, 'tome')}</summary><ul class="list">${(shown || list).map((v, i) => volumeRow(o, v, i, list.length, false)).join('')}</ul></details>` : ''}</li>`;
  };
  App.actions['omni-toggle'] = (el) => {
    const d = el.parentElement; d.open = !d.open;
    App.ui.omniOpen = { ...(App.ui.omniOpen || {}), [el.dataset.id]: d.open };
  };
  /* Carte de l'accueil pour une intégrale en cours sans tome en cours */
  App.omniHome = function (o, playable) {
    const p = E.omniProgress(App.st, o);
    return `<li class="card-row"><a class="row" href="#livre-${o.id}">${cover(o)}<span class="grow"><strong>${esc(o.title)}</strong><span class="sub">Intégrale · ${doneText(p)}</span>${progressBar(p.pct)}<span class="sub">${esc(positionLine(o, p))}</span></span></a>
      ${playable && p.current ? `<button class="btn round primary" data-act="read-book" data-id="${o.id}" aria-label="Lire ${esc(o.title)}">${icon('play')}</button>` : ''}</li>`;
  };
  App.hostLine = function (v) {
    const o = hostOf(v);
    if (!o) return '';
    const p = E.omniProgress(App.st, o);
    return `${o.title}${p.pct == null ? '' : ' · ' + pctText(p.pct) + ' de l’intégrale'} · ${p.done}/${p.count} tomes`;
  };
  /* Bandeau d'un tome sur sa fiche */
  App.volumeBanner = function (v) {
    const o = hostOf(v);
    if (!o) return '';
    const list = E.volumesOf(App.st, o.id), i = list.findIndex((x) => x.id === v.id);
    return `<div class="note"><span>Tome ${i + 1} sur ${list.length} de <a href="#livre-${o.id}">${esc(o.title)}</a></span>
      <div class="actions">${v.status === 'reading' ? `<button class="btn small primary" data-act="finish-volume" data-id="${v.id}">Terminer ce tome</button>` : ''}
      ${list[i - 1] ? `<a class="btn small ghost" href="#livre-${list[i - 1].id}">Tome précédent</a>` : ''}${list[i + 1] ? `<a class="btn small ghost" href="#livre-${list[i + 1].id}">Tome suivant</a>` : ''}
      <button class="btn small ghost" data-act="detach-volume" data-id="${v.id}">Retirer de l’intégrale</button></div></div>`;
  };
  /* Informations propres à un tome, sur sa fiche */
  App.volumeRows = function (v) {
    const b = v.bounds || {}, digital = E.formatOf(v) === 'digital';
    const range = (x, y, fmt = (n) => n) => (x == null && y == null ? '' : `${x == null ? '?' : fmt(x)} → ${y == null ? '?' : fmt(y)}`);
    return [['Pages du tome (numérotation locale)', range(v.firstPage, v.lastPage)], ['Limites dans l’intégrale (%)', range(b.pctStart, b.pctEnd, pctText)],
      [digital ? 'Limites en pages numériques de l’intégrale' : 'Limites en pages de l’intégrale', digital ? range(b.digitalStart, b.digitalEnd) : range(b.pageStart, b.pageEnd)]];
  };

  function statsTab(o, s) {
    const approx = (v) => (v == null ? 'Inconnu' : (s.est > 0 ? '≈ ' : '') + num(v));
    const p = s.progress;
    return `<p class="sub">Toutes les lectures de l’intégrale et de ses tomes. Rien n’est compté deux fois ; l’intégrale n’est pas un livre de plus.</p>
      <div class="stats">${stat('Position', p.pct == null ? 'Inconnu' : pctText(p.pct))}${stat('Tomes terminés', `${p.done} / ${p.count}`, 'lecture actuelle')}
      ${stat('Livres lus', String(s.booksRead), 'relectures comprises')}${stat('Temps total', s.ms == null ? 'Inconnu' : dur(s.ms))}${stat('Sessions', String(s.count))}${stat('Jours de lecture', String(s.days))}
      ${stat('Pages papier lues', approx(s.pages), s.est > 0 ? U.estHint(s.pages, s.est) : '')}${s.digi == null ? '' : stat('Pages numériques lues', num(s.digi))}
      ${stat('Pages papier par heure', s.pph == null ? INSUF : (s.est > 0 ? '≈ ' : '') + num(s.pph, 1))}${s.dph == null ? '' : stat('Pages numériques par heure', num(s.dph, 1))}
      ${stat('Progression par heure', s.pctPerHour == null ? INSUF : num(s.pctPerHour, 2) + ' %/h', 'de l’intégrale')}${stat('Temps restant', p.status === 'finished' ? 'Terminé' : s.remainingMs == null ? INSUF : '≈ ' + dur(s.remainingMs))}</div>
      <h3>Par tome</h3>${E.volumesOf(App.st, o.id).length ? `<ul class="list">${E.volumesOf(App.st, o.id).map((v) => {
        const x = E.bookStats(App.st, v.id, 'all', today());
        const bits = [x.totalMs == null ? 'temps inconnu' : dur(x.totalMs), plural(x.count, 'session'), x.pagesRead == null ? '' : (x.pagesEst > 0 ? '≈ ' : '') + plural(x.pagesRead, 'page papier', 'pages papier'), x.digiRead == null ? '' : digiText(x.digiRead), v.rating ? '★'.repeat(v.rating) : ''];
        return `<li><a class="row" href="#livre-${v.id}"><span class="grow"><strong>${esc(v.title)}</strong><span class="sub">${esc(volumeLine(o, v))}</span><span class="sub">${esc(bits.filter(Boolean).join(' · '))}</span></span></a></li>`;
      }).join('')}</ul>` : '<p class="muted">Aucun tome pour le moment.</p>'}`;
  }
  App.omniView = function (o) {
    const p = E.omniProgress(App.st, o), list = E.volumesOf(App.st, o.id), a = E.activeOf(App.st), tab = App.ui.omniTab || 'tomes';
    const mine = a && (a.bookId === o.id || list.some((v) => v.id === a.bookId));
    const lectures = list.reduce((n, v) => n + E.cyclesOf(App.st, v.id).length, E.cyclesOf(App.st, o.id).length);
    const current = p.current ? p.current.id : o.id;
    let body;
    if (tab === 'stats') body = statsTab(o, E.omniStats(App.st, o.id));
    else if (tab === 'historique') {
      const s = E.omniStats(App.st, o.id).sessions.slice().reverse();
      body = `<div class="actions"><button class="btn primary" data-act="add-session" data-id="${current}">${icon('plus')}Session passée</button><button class="btn ghost" data-act="old-reading" data-id="${current}">Ancienne lecture</button></div>
        ${s.length ? `<ul class="list">${s.map((x) => App.sessionRow(x, { title: true })).join('')}</ul>` : '<p class="muted">Aucune session détaillée.</p>'}
        ${E.cyclesOf(App.st, o.id).filter((c) => c.declared).map((c) => `<button class="btn ghost" data-act="edit-cycle" data-id="${c.id}">Totaux saisis sur l’intégrale : modifier</button>`).join('')}`;
    } else if (tab === 'apercu') {
      const rows = [['Format', E.FORMATS[E.formatOf(o)]], ['Saisie habituelle', { percent: 'Pourcentage de l’intégrale', pages: 'Pages de l’intégrale', local: 'Pages de chaque tome' }[o.entry]], ['Pages édition papier', o.pages], ['Pages édition numérique', o.digitalPages], ['Genre', o.genres.join(', ')], ['Éditeur', o.publisher], ['ISBN', o.isbn], ['Ajouté le', date(E.dateStr(o.addedAt))]];
      body = `<section><h2>Mon avis</h2><div class="stars" role="group" aria-label="Note sur 5">${[1, 2, 3, 4, 5].map((n) => `<button type="button" data-act="rate" data-id="${o.id}" data-v="${n}" aria-label="${n} sur 5" aria-pressed="${o.rating >= n}">★</button>`).join('')}<span class="sub">${o.rating ? o.rating + ' / 5' : 'Pas encore noté'}</span></div>
        <textarea id="review" rows="5" data-input="review" data-id="${o.id}" placeholder="Ce que vous avez pensé de cette intégrale" aria-label="Avis personnel">${esc(o.review)}</textarea></section>
        ${o.summary ? `<section><h2>Résumé</h2><p class="summary">${esc(o.summary)}</p></section>` : ''}
        <section><h2>Informations</h2><dl>${rows.map(([k, v]) => `<div><dt>${k}</dt><dd>${v ? esc(v) : '<span class="muted">Non renseigné</span>'}</dd></div>`).join('')}</dl>
        <div class="actions"><button class="btn ghost" data-act="edit-book" data-id="${o.id}">${icon('edit')}Modifier la fiche</button>
        ${p.status === 'paused' || p.status === 'abandoned' ? `<button class="btn ghost" data-act="omni-state" data-id="${o.id}" data-v="reading">Reprendre</button>` : p.status === 'reading' ? `<button class="btn ghost" data-act="omni-state" data-id="${o.id}" data-v="paused">Mettre en pause</button><button class="btn ghost" data-act="omni-state" data-id="${o.id}" data-v="abandoned">Abandonner</button>` : ''}
        <button class="btn ghost danger-text" data-act="delete-book" data-id="${o.id}">Supprimer l’intégrale</button></div></section>`;
    } else {
      body = `${list.length ? `<ul class="list">${list.map((v, i) => volumeRow(o, v, i, list.length, true)).join('')}</ul>` : '<p class="muted">Ajoutez les tomes de cette intégrale. Leurs pages et leurs limites peuvent rester inconnues.</p>'}
        <div class="actions"><button class="btn primary" data-act="add-volume" data-id="${o.id}">${icon('plus')}Ajouter un tome</button><button class="btn ghost" data-act="attach-volume" data-id="${o.id}">Ajouter un livre existant</button>
        ${list.some((v) => !E.doneInRound(App.st, o, v)) ? `<button class="btn ghost" data-act="mark-read" data-id="${o.id}">Marquer des tomes déjà lus</button>` : ''}</div>`;
    }
    return { title: 'Intégrale', html: `
      <div class="book-head">${cover(o, 'lg')}<div><h2>${esc(o.title)}</h2><p>${esc(o.authors.join(', ') || 'Auteur non renseigné')}</p><p><span class="pill">Intégrale</span> <span class="pill ${p.status}">${label[p.status]}</span> ${formatPill(o)}</p></div></div>
      ${p.pct == null ? '' : progressBar(p.pct, 'Progression de l’intégrale')}<p class="sub">${esc(positionLine(o, p))}</p>
      <p class="sub">${doneText(p)}${p.current && p.status !== 'to_read' && p.status !== 'finished' ? ` · en cours : <a href="#livre-${p.current.id}">${esc(p.current.title)}</a>` : ''}${p.readPct != null && p.pct != null && Math.abs(p.readPct - p.pct) >= 1 ? ` · part lue d’après les tomes : ${pctText(p.readPct)}` : ''}${lectures && o.roundId ? ' · relecture en cours' : ''}</p>
      <div class="actions">
        ${a ? (mine ? '<a class="btn primary" href="#lecture">Voir la session en cours</a>' : '<a class="btn ghost" href="#lecture">Une autre session est en cours</a>')
      : p.status === 'finished' ? '' : `<button class="btn primary" data-act="read-book" data-id="${current}">${icon('play')}Lancer une session</button>`}
        ${p.status !== 'finished' ? `<button class="btn ghost" data-act="set-page" data-id="${o.id}">Corriger ma position</button>` : ''}
        ${p.done > 0 ? `<button class="btn ghost" data-act="restart-omnibus" data-id="${o.id}">Relire l’intégrale</button>` : ''}
      </div>
      ${segmented('omni-tab', [['tomes', 'Tomes'], ['stats', 'Statistiques'], ['historique', 'Historique'], ['apercu', 'Fiche']], tab, 'Rubrique')}
      ${body}` };
  };
  App.actions['omni-tab'] = (el) => { if (App.flushReview) App.flushReview(); App.ui.omniTab = el.dataset.v; document.activeElement.blur(); App.render(); };

  App.omni = { modes, modeOfSession, defaultMode, startValues, fields, toInput, fromSession, hasEnd, modeSelect, crossCheck, starter, remember };
})(typeof globalThis !== 'undefined' ? globalThis : this);
