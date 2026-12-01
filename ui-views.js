/* BookTempo — les cinq onglets et la fiche d'un livre. */
(function (root) {
  'use strict';
  const { E, App, Charts: C } = root.BT;
  const { esc, num, dur, date, dateLong, dateShort, monthName, today, plural, icon, cover, progressBar, stat, options, segmented, percentInput, pctText, positionText, formatPill, pagesText, estHint, digiText, hasDigital, bookLabel, INSUF } = root.BT.U;
  const books = () => Object.values(App.st.books);
  const label = E.STATUS_LABEL;
  const authors = (b) => (b.authors.length ? b.authors.join(', ') : 'Auteur non renseigné');
  const seriesText = (b) => (b.series ? b.series + (b.volume ? `, tome ${b.volume}` : '') : '');
  const pct = (v) => (v == null ? '—' : Math.floor(v) + ' %');
  const speedText = (v) => (v == null ? INSUF : num(v, 1) + ' p./h');
  const durS = (ms) => dur(ms, INSUF);
  const timeRange = (s) => (s.startTime || s.endTime ? `${s.startTime || '?'} – ${s.endTime || '?'}` : 'heures inconnues');

  /* Progression d'une session, dans son unité d'origine */
  function sessionProgress(s) {
    const b = App.st.books[s.bookId], parts = [], format = E.sessionFormat(App.st, s);
    const est = E.estPagesOf(s, b), estText = () => `≈ ${plural(est, 'page papier', 'pages papier')}`;
    if (E.unitOf(s) === 'percent') {
      const d = E.pctDelta(s);
      const at = (v) => (v == null ? '?' : pctText(v));
      parts.push(s.pctStart == null && s.pctEnd == null ? 'progression inconnue' : `${at(s.pctStart)} → ${at(s.pctEnd)}`);
      if (d !== null) parts.push(`+${num(d, 2)} ${d >= 2 ? 'points' : 'point'}`);
      if (est !== null) parts.push(estText());
      if (d !== null && s.durationMs > 0) parts.push(`${num(E.speed(d, s.durationMs), 1)} %/h`);
    } else {
      const digital = format === 'digital', n = digital ? E.digitalOf(s, b) : E.pagesOf(s, b);
      parts.push(s.pageStart == null && s.pageEnd == null ? (digital ? 'pages numériques inconnues' : 'pages inconnues') : `${digital ? 'p. num.' : 'p.'} ${s.pageStart == null ? '?' : s.pageStart} → ${s.pageEnd == null ? '?' : s.pageEnd}`);
      if (n !== null) parts.push(digital ? digiText(n) : plural(n, 'page'));
      if (digital && n !== null) { const share = E.sharePctOf(s, b); if (share !== null) parts.push(`+${num(share, 2)} %`); }
      if (est !== null) parts.push(estText());
      if (n !== null && s.durationMs > 0) parts.push(`${num(E.speed(n, s.durationMs), 1)} ${digital ? 'p. num./h' : 'p./h'}`);
    }
    if (b && format !== E.formatOf(b)) parts.push(`sur ${E.FORMATS[format].toLowerCase()}`);
    if (b && b.host) {
      /* Tome : les pages ci-dessus sont les siennes ; la position dans l'intégrale est nommée à part. */
      const local = s.pageStart != null || s.pageEnd != null || s.pctStart != null || s.pctEnd != null;
      if (!local && s.g) parts.length = 0;
      else if (local && b.omnibusId) parts[0] += ' du tome';
      if (s.g) {
        const at = (v) => (v == null ? '?' : s.g.unit === 'percent' ? pctText(v) : String(v));
        parts.push(`intégrale ${s.g.unit === 'percent' ? '' : format === 'digital' ? 'p. num. ' : 'p. '}${at(s.g.start)} → ${at(s.g.end)}`);
        if (!local) { if (est !== null) parts.push(estText()); const n = format === 'digital' ? E.digitalOf(s, b) : E.pagesOf(s, b); if (n !== null) parts.push(format === 'digital' ? digiText(n) : plural(n, 'page')); }
      }
    }
    if (E.isOmni(b)) parts.push('tome non précisé');
    if (s.group) parts.push(`répartie sur deux tomes${s.splitEst ? ' (temps estimé au prorata)' : ''}`);
    return parts.join(' · ');
  }

  function sessionRow(s, opts = {}) {
    const b = App.st.books[s.bookId];
    const known = E.pagesOf(s, b) !== null || E.digitalOf(s, b) !== null || E.pctDelta(s) !== null, multi = s.parts.length > 1;
    const part = opts.day && multi ? s.parts.find((x) => x.d === opts.day) : null;
    return `<li><button type="button" class="row session" data-act="edit-session" data-id="${s.id}">
      <span class="grow">
        ${opts.title && b ? `<strong>${esc(bookLabel(b))}</strong>` : `<strong>${esc(opts.day ? timeRange(s) : dateShort(s.date) + ' ' + s.date.slice(0, 4))}</strong>`}
        <span class="sub">${opts.day && !opts.title ? '' : opts.title && !opts.day ? esc(dateShort(s.date)) + ' · ' + esc(timeRange(s)) : esc(timeRange(s))}${opts.title && opts.day ? '' : ''}</span>
        <span class="sub">${esc(sessionProgress(s))}</span>
        ${multi ? `<span class="flag">À cheval sur minuit${part && part.ms != null ? ` : ${esc(dur(part.ms))} ce jour-là${s.estimated ? ' (estimation au prorata)' : ''}` : s.estimated ? ' : temps réparti au prorata' : ''}${known ? (E.unitOf(s) === 'percent' ? ' · progression non répartie entre les jours' : ' · pages non réparties entre les jours') : ''}</span>` : ''}
        ${s.note ? `<span class="sub note-text">${esc(s.note)}</span>` : ''}
      </span>
      <span class="side">${esc(dur(s.durationMs, 'Durée inconnue'))}${icon('edit')}</span></button></li>`;
  }

  App.sessionRow = sessionRow;

  function timerCard(a) {
    const b = App.st.books[a.bookId];
    const paused = E.isPaused(a), ending = !!a.endRequestedMs, percent = E.unitOf(a) === 'percent';
    const digitalA = (a.format || E.formatOf(b)) === 'digital';
    let from = percent ? (a.pctStart == null ? 'Départ inconnu' : 'Départ ' + pctText(a.pctStart)) : a.pageStart == null ? 'Départ inconnu' : `Départ page ${!b.omnibusId && digitalA ? 'numérique ' : ''}${a.pageStart}${b.omnibusId ? ' du tome' : ''}`;
    if (b.host && a.g && a.g.start != null) {
      const g = `intégrale ${a.g.unit === 'percent' ? pctText(a.g.start) : `${digitalA ? 'p. num.' : 'p.'} ${a.g.start}`}`;
      from = from === 'Départ inconnu' ? `Départ : ${g}` : `${from} · ${g}`;
    }
    return `<section class="timer-card ${paused || ending ? 'paused' : ''}">
      <div class="timer-book">${cover(b, 'sm')}<div><strong>${esc(b.title)}</strong>${b.omnibusId && App.st.books[b.omnibusId] ? `<span class="sub">${esc(App.st.books[b.omnibusId].title)}</span>` : E.isOmni(b) ? '<span class="sub">Intégrale · tome non précisé</span>' : ''}<span class="sub">${from} · commencé à ${E.timeStr(a.segments[0][0])}${E.dateStr(a.segments[0][0]) !== today() ? ' le ' + date(E.dateStr(a.segments[0][0])) : ''}</span></div></div>
      <p class="timer" data-timer>${root.BT.U.clock(E.elapsed(a))}</p>
      <p class="timer-state">${ending ? `Arrêté, en attente ${percent ? 'du pourcentage atteint' : 'de la page atteinte'}` : paused ? 'En pause' : 'Lecture en cours'}</p>
      <div class="timer-actions">
        ${ending ? `<button class="btn primary big" data-act="finish-session">Saisir ${percent ? 'le pourcentage atteint' : 'la page atteinte'}</button><button class="btn ghost" data-act="unfinish">Revenir à la session</button>`
      : `<button class="btn big ${paused ? 'primary' : 'soft'}" data-act="${paused ? 'resume' : 'pause'}">${icon(paused ? 'play' : 'pause')}${paused ? 'Reprendre' : 'Pause'}</button>
         <button class="btn big ${paused ? 'soft' : 'primary'}" data-act="finish-session">${icon('stop')}Terminer</button>`}
      </div>
      <button class="btn link danger-text" data-act="cancel-session">Annuler la session</button>
      ${E.elapsed(a) > 6 * E.HOUR ? '<p class="note warn">Cette session dépasse 6 heures. Si vous avez oublié de l’arrêter, touchez « Terminer » puis corrigez l’heure de fin.</p>' : ''}
    </section>`;
  }

  function goalsBlock() {
    const list = E.goalProgress(App.precomputed(), E.goalsOf(App.st), today());
    if (!list.length) return '<p class="muted">Aucun objectif actif. Ils sont entièrement facultatifs.</p><button class="btn ghost" data-act="goals">Définir des objectifs</button>';
    return `<ul class="goals">${list.map((g) => {
      const label = g.metric === 'pages' && hasDigital() ? g.label.replace('Pages', 'Pages papier') : g.label;
      const f = (v) => (g.metric === 'minutes' ? dur(v * E.MIN) : plural(v, g.metric === 'pages' ? 'page' : 'livre'));
      return `<li><div class="line"><span>${esc(label)}</span><span>${esc(f(g.done))} / ${esc(f(g.target))}</span></div>${progressBar(g.percent, label)}${g.estimated > 0 ? `<small class="muted">dont ≈ ${esc(plural(g.estimated, 'page estimée', 'pages estimées'))} (ebooks)</small> ` : ''}${g.uncounted > 0 ? `<small class="muted">${esc(digiText(g.uncounted))} sans équivalent papier, non ${g.uncounted >= 2 ? 'comptées' : 'comptée'}</small> ` : ''}${g.done >= g.target ? '<small class="ok">Objectif atteint</small>' : ''}</li>`;
    }).join('')}</ul><button class="btn ghost" data-act="goals">Modifier les objectifs</button>`;
  }

  /* ---------- Accueil ---------- */
  App.views.accueil = () => {
    const st = App.st, t = today(), a = E.activeOf(st), s = E.settingsOf(st);
    const pre = App.precomputed();
    const day = E.periodStats(pre, { from: t, to: t }, t);
    const reading = books().filter((b) => b.status === 'reading' && !E.isOmni(b)).sort((x, y) => y.updatedAt - x.updatedAt);
    /* Une intégrale n'apparaît elle-même que si aucun de ses tomes n'est en cours. */
    const omnis = books().filter((b) => E.isOmni(b) && E.omniStatus(st, b) === 'reading' && !reading.some((v) => v.omnibusId === b.id));
    const recent = Object.values(st.sessions).sort(E.bySessionTime).reverse().slice(0, 4);
    const hasData = books().length > 0;
    const changed = Math.max(0, ...books().map((b) => b.updatedAt), ...Object.values(st.sessions).map((x) => x.updatedAt));
    const savedAt = Math.max(s.lastBackupAt || 0, (st.meta.drive && st.meta.drive.lastAt) || 0);
    const due = hasData && s.backupDays > 0 && changed > savedAt &&
      Date.now() - (savedAt || Math.min(...books().map((b) => b.addedAt))) > s.backupDays * 86400000;
    let html = `<p class="today">${esc(dateLong(t))}</p>`;
    if (App.ENV === 'artifact' && !hasData) html += '<div class="note"><strong>Version Artifact de BookTempo.</strong> Le suivi, le calendrier et les statistiques fonctionnent. La recherche en ligne, le scan en direct, l’installation et le mode hors connexion nécessitent la version installable (PWA).</div>';
    if (a) html += timerCard(a);
    if (App.driveNote) html += App.driveNote();
    if (due) html += `<div class="note"><strong>Pensez à sauvegarder.</strong> ${savedAt ? 'Dernière sauvegarde le ' + date(E.dateStr(savedAt)) + '.' : 'Vous n’avez pas encore sauvegardé vos données.'}<div class="actions"><button class="btn small primary" data-act="export-json">Exporter maintenant</button></div></div>`;
    if (!hasData) {
      html += `<section class="empty"><div class="shelf" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i></div><h2>Votre bibliothèque est vide</h2><p>Ajoutez le livre que vous lisez, puis lancez votre première session.</p>
        <button class="btn primary big" data-act="add-menu">${icon('plus')}Ajouter un livre</button><button class="btn link" data-act="import">Importer une sauvegarde</button></section>`;
      return { title: 'BookTempo', html };
    }
    const digi = day.digi !== null || day.excludedDigi > 0;
    html += `<section><h2>Aujourd’hui</h2><div class="stats${digi ? '' : ' three'}">
      ${stat(hasDigital() ? 'Pages papier' : 'Pages', day.pages === null && (day.noRef || digi) ? 'Inconnu' : (day.pagesEst > 0 ? '≈ ' : '') + num(day.pages || 0), [estHint(day.pages, day.pagesEst), day.noRef ? 'lecture numérique sans équivalent papier non comptée' : '', day.excludedCross ? `+ ${num(day.excludedCross)} p. à cheval sur minuit` : ''].filter(Boolean).join(' · '))}
      ${digi ? stat('Pages numériques', num(day.digi || 0), day.excludedDigi ? `+ ${num(day.excludedDigi)} à cheval sur minuit` : '') : ''}
      ${stat('Lecture', dur(day.ms || 0))}
      ${stat('Série', plural(day.streak, 'jour'), day.streak && !pre.days.has(t) ? 'à poursuivre aujourd’hui' : '')}</div></section>`;
    html += `<section><div class="head"><h2>En cours</h2><button class="btn small ghost" data-act="add-menu">${icon('plus')}Ajouter</button></div>`;
    html += reading.length || omnis.length ? `<ul class="list">${reading.map((b) => {
      const o = st.books[b.omnibusId], p = o ? E.volumeProgress(st, o, b) : E.progressOf(st, b);
      return `<li class="card-row"><a class="row" href="#livre-${b.id}">${cover(b)}<span class="grow"><strong>${esc(b.title)}</strong><span class="sub">${esc(authors(b))}</span>${o ? `<span class="sub">${esc(App.hostLine(b))}</span>` : ''}${progressBar(p.percent)}<span class="sub">${esc(positionText(p))}</span><span class="sub">${formatPill(b)}</span></span></a>
        ${a ? '' : `<button class="btn round primary" data-act="read-book" data-id="${b.id}" aria-label="Lire ${esc(b.title)}">${icon('play')}</button>`}</li>`;
    }).join('')}${omnis.map((o) => App.omniHome(o, !a)).join('')}</ul>` : '<p class="muted">Aucun livre en cours. Choisissez-en un dans la bibliothèque.</p>';
    html += '</section><section><h2>Objectifs</h2>' + goalsBlock() + '</section>';
    if (App.reviewCard) html += App.reviewCard();
    if (recent.length) html += `<section><h2>Dernières sessions</h2><ul class="list">${recent.map((x) => sessionRow(x, { title: true })).join('')}</ul></section>`;
    return { title: 'BookTempo', html };
  };

  /* ---------- Bibliothèque ---------- */
  function lastDate(b) { const c = E.currentCycle(App.st, b); return c ? c.endDate || c.startDate || '' : ''; }
  /* Un ouvrage = un livre ou une intégrale avec ses tomes. */
  const works = () => books().filter((b) => !(b.omnibusId && App.st.books[b.omnibusId]));
  const statusOf = (b) => (E.isOmni(b) ? E.omniStatus(App.st, b) : b.status);
  function libraryList() {
    const f = App.ui.lib, q = E.norm(f.q);
    const text = (b) => !q || E.norm([b.title, b.authors.join(' '), b.series, b.genres.join(' '), b.isbn].join(' ')).includes(q);
    const match = (b) => (f.status === 'all' || statusOf(b) === f.status) && text(b) &&
      (!f.format || E.formatOf(b) === f.format) && (!f.genre || b.genres.includes(f.genre)) && (!f.series || b.series === f.series) && (!f.author || b.authors.includes(f.author));
    /* Une intégrale ressort aussi quand l'un de ses tomes correspond ; seuls ces tomes sont alors listés. */
    const found = new Map();
    let list = works().filter((b) => {
      if (match(b)) return true;
      if (!E.isOmni(b)) return false;
      const hit = E.volumesOf(App.st, b.id).filter(match);
      if (hit.length) found.set(b.id, hit);
      return !!hit.length;
    });
    const key = {
      title: (b) => b.title, author: (b) => b.authors[0] || '', genre: (b) => b.genres[0] || '', series: (b) => (b.series ? b.series + ' ' + String(b.volume || '').padStart(5, '0') : ''),
      added: (b) => b.addedAt, read: (b) => (E.isOmni(b) ? [b, ...E.volumesOf(App.st, b.id)].map(lastDate).sort().pop() : lastDate(b)), published: (b) => (b.publishedDate.match(/\d{4}(-\d\d){0,2}/) || [''])[0], progress: (b) => (E.isOmni(b) ? E.omniProgress(App.st, b).pct : E.progressOf(App.st, b).percent),
    }[f.sort];
    const dir = f.dir === 'asc' ? 1 : -1;
    list = list.map((b) => ({ b, k: key(b) })).sort((x, y) => {
      const ex = x.k === '' || x.k == null, ey = y.k === '' || y.k == null;
      if (ex !== ey) return ex ? 1 : -1; /* valeurs inconnues à la fin */
      return (typeof x.k === 'number' ? x.k - y.k : String(x.k).localeCompare(String(y.k), 'fr', { numeric: true })) * dir || x.b.title.localeCompare(y.b.title, 'fr');
    });
    if (!list.length) return `<p class="muted">${books().length ? 'Aucun livre ne correspond.' : 'Votre bibliothèque est vide.'}</p>`;
    const omni = list.filter((x) => E.isOmni(x.b)).length, single = list.length - omni;
    const count = [single || !omni ? plural(single, 'livre') : '', omni ? plural(omni, 'intégrale') : ''].filter(Boolean).join(' · ');
    return `<p class="count">${count}</p><ul class="list">${list.map(({ b }) => {
      if (E.isOmni(b)) return App.omniCard(b, found.get(b.id), found.has(b.id));
      const p = E.progressOf(App.st, b);
      return `<li class="card-row"><a class="row" href="#livre-${b.id}">${cover(b)}<span class="grow"><strong>${esc(b.title)}</strong><span class="sub">${esc(authors(b))}</span>${seriesText(b) ? `<span class="sub">${esc(seriesText(b))}</span>` : ''}
        <span class="sub"><span class="pill ${b.status}">${label[b.status]}</span> ${formatPill(b)} ${b.rating ? '★'.repeat(b.rating) : ''}</span>${b.status !== 'to_read' && p.percent != null ? progressBar(p.percent) : ''}${b.status !== 'to_read' && p.format === 'digital' && p.percent != null ? `<span class="sub">${esc(positionText(p))}</span>` : ''}</span></a></li>`;
    }).join('')}</ul>`;
  }
  App.views.bibliotheque = () => {
    const f = App.ui.lib, all = books(), shelf = works();
    const uniq = (get) => [...new Set(all.flatMap(get).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'fr'));
    const sel = (name, text, values) => `<label class="field"><span>${text}</span><select data-change="lib-filter" data-key="${name}" id="lib-${name}">${options([['', 'Tous'], ...values.map((v) => [v, v])], f[name])}</select></label>`;
    const chips = [['all', `Tous ${shelf.length}`], ...E.STATUS.map((s) => [s, `${{ to_read: 'À lire', reading: 'En cours', finished: 'Terminés', paused: 'En pause', abandoned: 'Abandonnés' }[s]} ${shelf.filter((b) => statusOf(b) === s).length}`])];
    const nf = [f.format, f.genre, f.series, f.author].filter(Boolean).length;
    const formats = `<label class="field"><span>Format</span><select data-change="lib-filter" data-key="format" id="lib-format">${options([['', 'Tous'], ...Object.entries(E.FORMATS)], f.format || '')}</select></label>`;
    return { title: 'Bibliothèque', html: `
      <div class="toolbar"><input type="search" id="lib-q" data-input="lib-q" value="${esc(f.q)}" placeholder="Titre, auteur, saga, genre, ISBN" aria-label="Rechercher dans la bibliothèque"><button class="btn primary" data-act="add-menu">${icon('plus')}Ajouter</button></div>
      ${segmented('lib-status', chips, f.status, 'Statut')}
      <div class="toolbar"><select id="lib-sort" data-change="lib-sort" aria-label="Trier par">${options([['added', 'Date d’ajout'], ['read', 'Date de lecture'], ['published', 'Date de publication'], ['title', 'Titre'], ['author', 'Auteur'], ['genre', 'Genre'], ['series', 'Saga'], ['progress', 'Progression']], f.sort)}</select>
        <button class="btn ghost" data-act="lib-dir" aria-label="Inverser l’ordre">${icon('sort')}${f.dir === 'asc' ? 'Croissant' : 'Décroissant'}</button></div>
      <details class="filters" ${f.open || nf ? 'open' : ''}><summary data-act="lib-toggle">Filtres${nf ? ` (${nf})` : ''}</summary>
        ${formats}${sel('genre', 'Genre', uniq((b) => b.genres))}${sel('series', 'Saga', uniq((b) => [b.series]))}${sel('author', 'Auteur', uniq((b) => b.authors))}
        ${nf ? '<button class="btn link" data-act="lib-clear">Effacer les filtres</button>' : ''}</details>
      <div id="lib-list">${libraryList()}</div>` };
  };
  App.inputs['lib-q'] = (el) => { App.ui.lib.q = el.value; document.getElementById('lib-list').innerHTML = libraryList(); };
  App.changes['lib-sort'] = (el) => { App.ui.lib.sort = el.value; App.ui.lib.dir = ['title', 'author', 'genre', 'series'].includes(el.value) ? 'asc' : 'desc'; App.render(); };
  App.changes['lib-filter'] = (el) => { App.ui.lib[el.dataset.key] = el.value; App.render(); };
  App.actions['lib-status'] = (el) => { App.ui.lib.status = el.dataset.v; App.render(); };
  App.actions['lib-dir'] = () => { App.ui.lib.dir = App.ui.lib.dir === 'asc' ? 'desc' : 'asc'; App.render(); };
  App.actions['lib-toggle'] = (el) => { const d = el.parentElement; d.open = !d.open; App.ui.lib.open = d.open; };
  App.actions['lib-clear'] = () => { Object.assign(App.ui.lib, { format: '', genre: '', series: '', author: '', open: false }); App.render(); };

  /* ---------- Fiche d'un livre ---------- */
  const cycleName = (c, i) => `Lecture ${i + 1} · ${label[c.status].toLowerCase()}${c.endDate ? ' le ' + date(c.endDate) : c.startDate ? ' depuis le ' + date(c.startDate) : ''}`;
  App.cycleName = cycleName;

  function bookOverview(b) {
    const p = E.progressOf(App.st, b);
    const volume = !!b.omnibusId;
    const rows = [['Genre', b.genres.join(', ')], ['Éditeur', b.publisher], ['Publication', E.isDate(b.publishedDate) ? date(b.publishedDate) : b.publishedDate], ['Saga', seriesText(b)], ['ISBN', b.isbn], ['Format', E.FORMATS[E.formatOf(b)]], ...(E.formatOf(b) === 'digital' ? [['Suivi', E.usesPercent(b) ? 'En pourcentage' : 'En pages numériques'], ['Pages édition papier', b.pages], ['Pages édition numérique', b.digitalPages]] : [['Pages', b.pages], ...(b.digitalPages ? [['Pages édition numérique', b.digitalPages]] : [])]), ...(volume ? App.volumeRows(b) : []), ['Ajouté le', date(E.dateStr(b.addedAt))]];
    if (volume) rows.splice(rows.findIndex((r) => r[0] === 'Suivi'), rows.some((r) => r[0] === 'Suivi') ? 1 : 0);
    return `<section><h2>Mon avis</h2><div class="stars" role="group" aria-label="Note sur 5">${[1, 2, 3, 4, 5].map((n) => `<button type="button" data-act="rate" data-id="${b.id}" data-v="${n}" aria-label="${n} sur 5" aria-pressed="${b.rating >= n}">★</button>`).join('')}<span class="sub">${b.rating ? b.rating + ' / 5' : 'Pas encore noté'}</span></div>
      <textarea id="review" rows="5" data-input="review" data-id="${b.id}" placeholder="Ce que vous avez pensé de ce livre" aria-label="Avis personnel">${esc(b.review)}</textarea><small class="muted">Enregistré automatiquement.</small></section>
      ${b.summary ? `<section><h2>Résumé</h2><p class="summary">${esc(b.summary)}</p></section>` : ''}
      <section><h2>Informations</h2><dl>${rows.map(([k, v]) => `<div><dt>${k}</dt><dd>${v ? esc(v) : '<span class="muted">Non renseigné</span>'}</dd></div>`).join('')}</dl>
      <div class="actions"><button class="btn ghost" data-act="edit-book" data-id="${b.id}">${icon('edit')}Modifier la fiche</button><button class="btn ghost danger-text" data-act="delete-book" data-id="${b.id}">Supprimer le livre</button></div></section>
      ${volume ? (p.total ? '' : '<p class="note">La dernière page de ce tome est inconnue : sa progression reste inconnue tant que vous ne la saisissez pas. Le reste du suivi fonctionne.</p>')
      : E.formatOf(b) === 'paper' ? (p.total ? '' : '<p class="note warn">Indiquez le nombre de pages pour suivre la progression et estimer le temps restant.</p>')
      : !E.usesPercent(b) && !b.digitalPages ? '<p class="note warn">Indiquez le nombre de pages de l’édition numérique pour obtenir le pourcentage et le temps restant.</p>'
        : !b.pages ? '<p class="note">Ajoutez le nombre de pages de l’édition papier pour voir des équivalents en pages papier. Le reste du suivi fonctionne sans lui.</p>' : ''}`;
  }
  function bookStatsView(b) {
    const cycles = E.cyclesOf(App.st, b.id);
    if (!cycles.length) return '<p class="muted">Les statistiques apparaîtront après le début de la lecture.</p>';
    let scope = App.ui.bookScope;
    if (scope !== 'all' && !cycles.some((c) => c.id === scope)) scope = b.currentCycleId || cycles[cycles.length - 1].id;
    const s = E.bookStats(App.st, b.id, scope, today());
    const countText = s.countComplete ? String(s.count) : s.count ? `au moins ${s.count}` : 'Inconnu';
    const left = b.status === 'finished' ? 'Terminé' : s.remainingMs != null ? '≈ ' + dur(s.remainingMs) : INSUF;
    const etaText = b.status === 'finished' ? 'Terminé' : s.eta ? '≈ ' + date(s.eta.date) : INSUF;
    const chrono = s.sessions.slice(-30);
    const short = (d) => d.slice(8) + '/' + d.slice(5, 7);
    const percent = E.usesPercent(b), est = s.pagesEst > 0, approx = (v) => (est ? '≈ ' : '') + num(v);
    const point = (x, value) => ({ label: short(x.date), tip: date(x.date) + ' ' + (x.startTime || ''), value });
    const rate = (v) => (v == null ? INSUF : num(v, 2) + ' %/h');
    const finished = b.status === 'finished';
    const dates = `${stat('Début', date(s.startDate))}${stat('Fin', date(s.endDate, scope !== 'all' && s.cycles[0] && s.cycles[0].status === 'finished' ? 'Inconnue' : 'Pas encore'))}
        ${stat('Jours du début à la fin', s.spanDays == null ? INSUF : String(s.spanDays), 'dates incluses')}${stat('Jours de lecture', s.readingDays == null ? 'Inconnu' : (s.readingDaysPartial ? 'au moins ' : '') + s.readingDays)}`;
    const times = `${stat('Temps total', s.totalMs == null ? 'Inconnu' : dur(s.totalMs))}${stat('Sessions', countText)}
        ${stat('Durée moyenne', durS(s.avgMs))}`;
    const extremes = `${stat('Plus longue', durS(s.maxMs))}${stat('Plus courte', durS(s.minMs))}`;
    const durations = C.bars('Durée par session (minutes)', chrono.map((x) => point(x, x.durationMs == null ? null : x.durationMs / E.MIN)), (v) => dur(v * E.MIN), (v) => num(v), 'Session');
    const evolution = C.line('Évolution de la progression (%)', s.positions.slice(-30).map((x) => point(x.session, x.pct)), (v) => pctText(v), (v) => num(v), 'Session');
    const eta = (amount) => stat('Fin estimée', etaText, s.eta ? `${num(s.eta.perDay, 1)} ${amount}/jour sur ${plural(s.eta.window, 'jour')}` : finished ? '' : 'au moins 2 jours de lecture sur les 30 derniers');
    const picker = cycles.length > 1 ? `<label class="field"><span>Lecture affichée</span><select id="book-scope" data-change="book-scope">${options([...cycles.map((c, i) => [c.id, cycleName(c, i)]), ['all', 'Toutes les lectures']], scope)}</select></label>` : '';
    if (percent) {
      const pages = b.pages || s.pagesRead != null;
      const digiStat = s.digiRead == null ? '' : stat('Pages numériques lues', num(s.digiRead), 'saisies en pages');
      return `${picker}
      <p class="sub">Ebook suivi en pourcentage.${b.pages ? ` Les pages précédées de ≈ sont des équivalents estimés, sur une édition papier de ${b.pages} pages.` : ''}</p>
      <h3>Progression</h3><div class="stats">
        ${stat('Pourcentage actuel', s.percent == null ? INSUF : pctText(s.percent), 'lecture actuelle')}${stat('Pourcentage restant', s.remainingPct == null ? INSUF : pctText(s.remainingPct), finished ? 'livre terminé' : 'lecture actuelle')}
        ${pages ? `${stat('Pages papier lues', s.pagesRead == null ? INSUF : approx(s.pagesRead), estHint(s.pagesRead, s.pagesEst))}${stat('Pages papier restantes', s.remaining == null ? INSUF : (finished ? '' : '≈ ') + num(s.remaining), finished ? '' : 'estimation')}${stat('Pages édition papier', b.pages ? String(b.pages) : 'Inconnu')}` : ''}${digiStat}
        ${dates}</div>
      <h3>Temps et sessions</h3><div class="stats">
        ${times}${stat('Progression par session', s.avgPct == null ? INSUF : num(s.avgPct, 2) + (s.avgPct >= 2 ? ' points' : ' point'), 'en moyenne')}
        ${extremes}</div>
      <h3>Vitesse</h3><div class="stats">
        ${stat('Progression par heure', rate(s.pctPerHour), 'pondérée par le temps')}${stat('Temps pour lire 1 %', durS(s.msPerPct))}
        ${b.pages || s.pph != null ? stat('Pages papier par heure', s.pph == null ? INSUF : approx(Math.round(s.pph * 10) / 10), est ? 'équivalent estimé' : '') : ''}
        ${stat('Temps restant', left, s.remainingMs != null ? `à ${num(s.bookPctPerHour, 2)} %/h` : '')}${eta('%')}</div>
      ${evolution}
      ${C.line('Vitesse par session (%/h)', s.pctSpeeds.slice(-30).map((x) => point(x.session, x.value)), rate, (v) => num(v, v < 4 ? 1 : 0), 'Session')}
      ${C.bars('Progression par session (points de %)', chrono.map((x) => point(x, E.sharePctOf(x, b))), (v) => pctText(v), (v) => num(v, v < 4 ? 1 : 0), 'Session')}
      ${durations}`;
    }
    if (E.formatOf(b) === 'digital') {
      const eq = s.eq, perPage = s.dph > 0 ? dur((3600 / s.dph) * 1000) : INSUF;
      const byShare = s.remainingPct != null && s.bookPctPerHour > 0;
      const dRate = (v) => (v == null ? INSUF : num(v, 1) + ' p. num./h');
      return `${picker}
      <p class="sub">Ebook suivi en pages numériques.${b.pages ? ' Les valeurs précédées de ≈ sont des équivalents papier estimés.' : ''}</p>
      <h3>Progression</h3><div class="stats">
        ${stat('Progression', s.percent == null ? INSUF : pctText(s.percent), 'lecture actuelle')}${stat('Pages édition numérique', b.digitalPages ? String(b.digitalPages) : 'Inconnu')}
        ${stat('Pages numériques lues', s.digiRead == null ? 'Inconnu' : num(s.digiRead))}${stat('Pages numériques restantes', finished ? '0' : s.remaining == null ? INSUF : num(s.remaining), 'lecture actuelle')}
        ${stat('Pages édition papier', b.pages ? String(b.pages) : 'Inconnu')}${eq || s.pagesRead != null ? `${stat('Équivalent papier lu', s.pagesRead == null ? INSUF : approx(s.pagesRead), estHint(s.pagesRead, s.pagesEst))}${stat('Équivalent papier restant', !eq || eq.remaining == null ? INSUF : (finished ? '' : '≈ ') + num(eq.remaining), finished ? '' : 'estimation')}` : ''}
        ${dates}</div>
      <h3>Temps et sessions</h3><div class="stats">
        ${times}${stat('Pages numériques par session', num(s.avgDigi, 1))}
        ${extremes}</div>
      <h3>Vitesse</h3><div class="stats">
        ${stat('Pages numériques par heure', s.dph == null ? INSUF : num(s.dph, 1), 'pondérée par le temps')}${stat('Temps par page numérique', perPage)}
        ${stat('Vitesse maximale', dRate(s.maxDph), 'sessions d’au moins 1 min')}${stat('Vitesse minimale', dRate(s.minDph))}
        ${stat('Progression par heure', rate(s.pctPerHour))}${b.pages || s.pph != null ? stat('Équivalent papier par heure', s.pph == null ? INSUF : approx(Math.round(s.pph * 10) / 10), 'estimation') : ''}
        ${stat('Temps restant', left, s.remainingMs == null || finished ? '' : byShare ? `à ${num(s.bookPctPerHour, 2)} %/h` : `à ${num(s.dph, 1)} p. num./h`)}${eta('p. num.')}</div>
      ${evolution}
      ${C.line('Vitesse par session (p. num./h)', s.digiSpeeds.slice(-30).map((x) => point(x.session, x.pph)), dRate, (v) => num(v), 'Session')}
      ${C.bars('Pages numériques par session', chrono.map((x) => point(x, E.digitalOf(x, b))), digiText, (v) => num(v), 'Session')}
      ${durations}`;
    }
    const mixed = s.sessions.some((x) => E.unitOf(x) === 'percent' || E.sessionFormat(App.st, x) === 'digital');
    return `${picker}
      ${est ? '<p class="sub">Certaines pages (≈) sont des équivalents papier estimés de lectures numériques.</p>' : ''}
      <h3>Progression</h3><div class="stats">
        ${stat('Pages du livre', b.pages ? String(b.pages) : 'Inconnu')}${stat('Pages lues', s.pagesRead == null ? 'Inconnu' : approx(s.pagesRead), estHint(s.pagesRead, s.pagesEst))}
        ${stat('Pages restantes', finished ? '0' : s.remaining == null ? INSUF : num(s.remaining), 'lecture actuelle')}${stat('Progression', s.percent == null ? INSUF : pct(s.percent), 'lecture actuelle')}
        ${s.digiRead == null ? '' : stat('Pages numériques lues', num(s.digiRead), 'comptées à part')}
        ${dates}</div>
      <h3>Temps et sessions</h3><div class="stats">
        ${times}${stat('Pages par session', num(s.avgPages, 1))}
        ${extremes}</div>
      <h3>Vitesse</h3><div class="stats">
        ${stat('Pages par heure', num(s.pph, 1), est ? 'estimations comprises' : 'moyenne pondérée')}${stat('Pages par minute', num(s.ppm, 2))}
        ${stat('Temps par page', s.secPerPage == null ? INSUF : dur(s.secPerPage * 1000))}${stat('Vitesse maximale', speedText(s.maxSpeed), 'sessions d’au moins 1 min')}
        ${stat('Vitesse minimale', speedText(s.minSpeed))}${stat('Temps restant', left, s.remainingMs != null ? `à ${num(s.bookPph, 1)} p./h` : '')}
        ${eta('p.')}</div>
      ${mixed ? evolution : ''}
      ${C.line('Vitesse par session (p./h)', s.speeds.slice(-30).map((x) => point(x.session, x.pph)), (v) => num(v, 1) + ' p./h', (v) => num(v), 'Session')}
      ${C.bars('Pages par session', chrono.map((x) => point(x, E.anyPagesOf(x, b))), (v) => plural(v, 'page'), (v) => num(v), 'Session')}
      ${durations}`;
  }
  function bookHistory(b) {
    const cycles = E.cyclesOf(App.st, b.id);
    return `<div class="actions"><button class="btn primary" data-act="add-session" data-id="${b.id}">${icon('plus')}Session passée</button><button class="btn ghost" data-act="old-reading" data-id="${b.id}">Ancienne lecture</button></div>
      ${cycles.length ? cycles.map((c, i) => ({ c, i })).reverse().map(({ c, i }) => {
        const own = E.sessionsOfCycle(App.st, c.id).reverse(), d = c.declared;
        const total = d && (d.pages != null ? (d.unit === 'digital' ? digiText(d.pages) : plural(d.pages, 'page')) : d.pct != null ? `${pctText(d.pct)} lus` : E.usesPercent(b) ? 'progression inconnue' : 'pages inconnues');
        return `<section class="cycle"><div class="head"><div><h3>${esc(cycleName(c, i))}</h3><span class="sub">Début : ${date(c.startDate)} · Fin : ${date(c.endDate, c.status === 'finished' ? 'inconnue' : '—')} · ${E.FORMATS[E.cycleFormat(App.st, c)]}</span></div><button class="btn small ghost" data-act="edit-cycle" data-id="${c.id}">Modifier</button></div>
          ${d ? `<p class="declared">Totaux saisis pour cette lecture : ${total} · ${d.durationMs == null ? 'temps inconnu' : dur(d.durationMs)} · ${d.sessions == null ? 'nombre de sessions inconnu' : plural(d.sessions, 'session')}</p>` : ''}
          ${own.length ? `<ul class="list">${own.map((s) => sessionRow(s)).join('')}</ul>` : '<p class="muted">Aucune session détaillée.</p>'}</section>`;
      }).join('') : '<p class="muted">Aucune lecture enregistrée.</p>'}`;
  }
  App.views.livre = (id) => {
    const b = App.st.books[id];
    if (!b) return { title: 'Livre', html: '<p class="muted">Ce livre n’existe plus.</p><a class="btn primary" href="#bibliotheque">Retour à la bibliothèque</a>' };
    if (E.isOmni(b)) return App.omniView(b);
    const a = E.activeOf(App.st), tab = App.ui.bookTab, host = App.st.books[b.omnibusId];
    const p = host ? E.volumeProgress(App.st, host, b) : E.progressOf(App.st, b);
    return { title: host ? 'Fiche du tome' : 'Fiche du livre', html: `
      <div class="book-head">${cover(b, 'lg')}<div><h2>${esc(b.title)}</h2><p>${esc(authors(b))}</p>${seriesText(b) ? `<p class="sub">${esc(seriesText(b))}</p>` : ''}<p>${formatPill(b)}</p>
        <label class="status-select"><span class="sr">Statut</span><select id="book-status" data-change="book-status" data-id="${b.id}">${options(E.STATUS.map((s) => [s, label[s]]), b.status)}</select></label></div></div>
      ${host ? App.volumeBanner(b) : ''}
      ${progressBar(p.percent)}<p class="sub">${esc(!host && p.unit === 'pages' && !p.total && !(p.page > 0) ? 'Nombre de pages inconnu' : positionText(p))}${E.cyclesOf(App.st, b.id).length > 1 ? ` · ${E.cyclesOf(App.st, b.id).length} lectures` : ''}</p>
      <div class="actions">
        ${a ? (a.bookId === b.id ? '<a class="btn primary" href="#lecture">Voir la session en cours</a>' : '<a class="btn ghost" href="#lecture">Une autre session est en cours</a>')
      : `<button class="btn primary" data-act="read-book" data-id="${b.id}">${icon('play')}${b.status === 'finished' ? 'Relire' : 'Lancer une session'}</button>`}
        ${E.currentCycle(App.st, b) && b.status !== 'finished' ? `<button class="btn ghost" data-act="set-page" data-id="${b.id}">${host || E.usesPercent(b) ? 'Corriger ma position' : 'Corriger la page actuelle'}</button>` : ''}
      </div>
      ${segmented('book-tab', [['apercu', 'Aperçu'], ['stats', 'Statistiques'], ['historique', 'Historique']], tab, 'Rubrique')}
      ${tab === 'stats' ? bookStatsView(b) : tab === 'historique' ? bookHistory(b) : bookOverview(b)}` };
  };
  App.actions['book-tab'] = (el) => { if (App.flushReview) App.flushReview(); App.ui.bookTab = el.dataset.v; document.activeElement.blur(); App.render(); };
  App.changes['book-scope'] = (el) => { App.ui.bookScope = el.value; App.render(); };
  App.actions.rate = (el) => {
    if (App.flushReview) App.flushReview();
    const b = App.st.books[el.dataset.id], v = Number(el.dataset.v);
    App.commit([E.put('books', { ...b, rating: b.rating === v ? null : v, updatedAt: Date.now() })]);
  };
  let reviewTimer = null;
  App.inputs.review = (el) => {
    clearTimeout(reviewTimer);
    const id = el.dataset.id;
    App.flushReview = () => {
      clearTimeout(reviewTimer); App.flushReview = null;
      const b = App.st.books[id];
      if (b && b.review !== el.value) App.commit([E.put('books', { ...b, review: el.value.slice(0, 20000), updatedAt: Date.now() })], { render: false });
    };
    reviewTimer = setTimeout(() => App.flushReview && App.flushReview(), 500);
  };
  document.addEventListener('focusout', (ev) => { if (ev.target.id === 'review' && App.flushReview) App.flushReview(); });

  /* ---------- Lecture ---------- */
  App.views.lecture = () => {
    const a = E.activeOf(App.st);
    const links = `<section><h2>Après coup</h2><div class="actions"><button class="btn ghost" data-act="add-session">Ajouter une session passée</button><button class="btn ghost" data-act="old-reading">Enregistrer une ancienne lecture</button></div></section>`;
    if (a) {
      const done = Object.values(App.st.sessions).filter((s) => s.date === today()).length;
      return { title: 'Lecture', html: timerCard(a) + `<p class="muted center">Le temps est calculé à partir d’horodatages enregistrés : vous pouvez verrouiller l’écran ou fermer l’application.${done ? ` ${plural(done, 'session')} déjà aujourd’hui.` : ''}</p>` + links };
    }
    const order = { reading: 0, paused: 1, to_read: 2, abandoned: 3, finished: 4 };
    const list = works().sort((x, y) => order[statusOf(x)] - order[statusOf(y)] || y.updatedAt - x.updatedAt);
    if (!list.length) return { title: 'Lecture', html: `<section class="empty"><h2>Aucun livre à lire</h2><p>Ajoutez un livre pour lancer le chronomètre.</p><button class="btn primary big" data-act="add-menu">${icon('plus')}Ajouter un livre</button></section>` };
    let b = App.st.books[App.ui.readBook];
    if (!b) { b = list[0]; const current = E.isOmni(b) && E.omniProgress(App.st, b).current; if (current) b = current; }
    App.ui.readBook = b.id;
    const host = App.st.books[b.omnibusId];
    const p = host ? E.volumeProgress(App.st, host, b) : E.progressOf(App.st, b);
    /* Les tomes sont proposés sous le nom de leur intégrale. */
    const group = (name, items) => `<optgroup label="${esc(name)}">${options(items, b.id)}</optgroup>`;
    const picker = E.STATUS.slice().sort((x, y) => order[x] - order[y]).map((s) => {
      const g = list.filter((x) => statusOf(x) === s);
      if (!g.length) return '';
      const plain = g.filter((x) => !E.isOmni(x));
      return (plain.length ? group(label[s], plain.map((x) => [x.id, x.title])) : '')
        + g.filter(E.isOmni).map((o) => group(`${o.title} · ${label[s].toLowerCase()}`, [...E.volumesOf(App.st, o.id).map((v) => [v.id, `${v.title}${E.doneInRound(App.st, o, v) ? ' ✓' : ''}`]), [o.id, 'Intégrale, tome non précisé']])).join('');
    }).join('');
    const percent = p.unit === 'percent', digital = p.format === 'digital', cycle = E.currentCycle(App.st, b);
    /* Dernière position connue ; vide si elle ne peut pas être déterminée */
    const known = statusOf(b) === 'finished' || !cycle ? { page: 0, pct: 0 } : E.position(App.st, b, cycle);
    const startPage = known.page == null ? '' : Math.round(known.page);
    const typed = App.ui.readPage && App.ui.readPage.id === b.id ? App.ui.readPage.value : undefined;
    const shown = b.status === 'finished' ? 'Terminé : une nouvelle session ouvrira une relecture.' : positionText(!host && b.status === 'to_read' && !percent ? { ...p, page: 0, percent: 0, eq: p.eq && { ...p.eq, page: 0 } } : p);
    return { title: 'Lecture', html: `<section class="starter">
      <label class="field"><span>Livre</span><select id="read-book" data-change="read-pick">${picker}</select></label>
      <div class="timer-book">${cover(b, 'lg')}<div><strong>${esc(b.title)}</strong><span class="sub">${esc(authors(b))}</span>${host ? `<span class="sub">${esc(App.hostLine(b))}</span>` : ''}${progressBar(p.percent)}<span class="sub">${esc(shown)}</span><span class="sub">${formatPill(b)}</span></div></div>
      ${host ? App.omni.starter(b) + '</section>' + links : startField() + '</section>' + links}` };
    function startField() {
      return `<label class="field"><span>${percent ? 'Position de départ (%)' : digital ? 'Page numérique de départ' : 'Page de départ'}</span>${percent
        ? percentInput('readPage', known.pct, { id: 'read-page-' + b.id, raw: typed, ref: b.pages, attrs: `data-input="read-page" data-id="${b.id}"` })
        : `<input type="number" inputmode="numeric" min="0" ${p.total ? `max="${p.total}"` : ''} id="read-page-${b.id}" data-input="read-page" data-id="${b.id}" value="${esc(typed === undefined ? startPage : typed)}">`}</label>
      <button class="btn primary big wide" data-act="start" data-id="${b.id}">${icon('play')}Démarrer le chronomètre</button>`;
    }
  };
  App.inputs['read-page'] = (el) => { App.ui.readPage = { id: el.dataset.id, value: el.value }; };
  App.changes['read-pick'] = (el) => { App.ui.readBook = el.value; App.render(); };

  /* ---------- Calendrier ---------- */
  function levels(days, year, metric) {
    const values = [...days.values()].filter((x) => x.d.startsWith(year)).map((x) => (metric === 'pages' ? x.pages : x.ms / E.MIN)).filter((v) => v > 0);
    const max = Math.max(0, ...values);
    /* quatre intensités, proportionnelles à la plus forte journée de l'année affichée */
    const step = Math.max(1, Math.ceil(max / 4));
    return { step, max, of: (v) => (v > 0 ? Math.min(4, Math.ceil(v / step)) : 0) };
  }
  function dayCell(d, days, lv, metric, mini) {
    const x = days.get(d), v = x ? (metric === 'pages' ? x.pages : x.ms / E.MIN) : 0;
    const l = lv.of(v), act = x && !l;
    const paperText = x && (x.pagesKnown ? pagesText(x.pages, x.est) : x.digiKnown ? '' : 'pages inconnues');
    const text = x ? (metric === 'pages' ? [paperText, x.digiKnown ? digiText(x.digi) : ''].filter(Boolean).join(', ') : dur(x.ms)) : 'aucune lecture';
    return `<button type="button" class="day l${l}${act ? ' act' : ''}${d === App.ui.cal.day ? ' sel' : ''}${d === today() ? ' now' : ''}" data-act="cal-day" data-v="${d}" aria-label="${esc(dateLong(d) + ' : ' + text)}" aria-pressed="${d === App.ui.cal.day}">${mini ? '' : `<span>${Number(d.slice(8))}</span>${x && l ? `<small>${metric === 'pages' ? (x.est > 0 ? '≈' : '') + Math.round(x.pages) + ' p.' : x.ms >= E.HOUR ? num(x.ms / E.HOUR, 1) + ' h' : Math.round(x.ms / E.MIN) + ' min'}</small>` : ''}`}</button>`;
  }
  function monthGrid(first, days, lv, metric, mini) {
    const last = E.monthEnd(first), blanks = E.weekday(first);
    let cells = '<span></span>'.repeat(blanks);
    for (let d = first; d <= last; d = E.addDays(d, 1)) cells += dayCell(d, days, lv, metric, mini);
    return `<div class="grid7${mini ? ' mini' : ''}">${mini ? '' : ['lun', 'mar', 'mer', 'jeu', 'ven', 'sam', 'dim'].map((w) => `<b>${w}</b>`).join('')}${cells}</div>`;
  }
  function dayDetail(d, days) {
    const x = days.get(d);
    let html = `<section class="day-detail"><h2>${esc(dateLong(d))}</h2>`;
    if (!x) html += '<p class="muted">Aucune lecture ce jour-là.</p>';
    else {
      const digi = x.digiKnown || x.crossDigi > 0;
      html += `<div class="stats">${stat(hasDigital() ? 'Pages papier' : 'Pages lues', x.pagesKnown ? (x.est > 0 ? '≈ ' : '') + num(x.pages) : 'Inconnu', [x.pagesKnown ? estHint(x.pages, x.est) : '', x.noRef ? 'lectures numériques sans équivalent papier non comptées' : '', x.crossPages ? `+ ${num(x.crossPages)} p. de sessions à cheval sur minuit, non réparties` : ''].filter(Boolean).join(' · '))}${digi ? stat('Pages numériques', x.digiKnown ? num(x.digi) : 'Inconnu', x.crossDigi ? `+ ${num(x.crossDigi)} à cheval sur minuit, non réparties` : '') : ''}${stat('Temps de lecture', x.ms || x.sessions.some((s) => s.durationMs != null) ? dur(x.ms) : 'Inconnu')}
        ${stat('Sessions', String(x.count))}${stat('Vitesse moyenne', x.digiMs && !x.speedMs ? num(E.speed(x.digiPages, x.digiMs), 1) + ' p. num./h' : (x.est > 0 && x.speedMs ? '≈ ' : '') + speedText(E.speed(x.speedPages, x.speedMs)), x.digiMs && x.speedMs ? `numérique : ${num(E.speed(x.digiPages, x.digiMs), 1)} p. num./h` : '')}</div>
        <p><strong>Livres lus :</strong> ${[...x.books].map((id) => `<a href="#livre-${id}">${esc(bookLabel(App.st.books[id]))}</a>`).join(', ')}</p>
        <ul class="list">${x.sessions.map((s) => sessionRow(s, { title: true, day: d })).join('')}
        ${x.hist.map((h) => `<li><button type="button" class="row session" data-act="edit-cycle" data-id="${h.cycle.id}"><span class="grow"><strong>${esc(bookLabel(App.st.books[h.cycle.bookId]))}</strong><span class="sub">Ancienne lecture sur un seul jour : ${[h.digi != null ? digiText(h.digi) : '', h.pages != null ? pagesText(h.pages, h.est) : ''].filter(Boolean).join(' · ') || (h.pct != null ? pctText(h.pct) : 'progression inconnue')}</span></span><span class="side">${esc(dur(h.ms, 'Durée inconnue'))}${icon('edit')}</span></button></li>`).join('')}</ul>`;
    }
    html += d <= today() ? `<button class="btn primary" data-act="add-session" data-date="${d}">${icon('plus')}Ajouter une session ce jour</button>` : '<p class="muted">Jour à venir.</p>';
    return html + '</section>';
  }
  App.views.calendrier = () => {
    const c = App.ui.cal, t = today(), metric = E.settingsOf(App.st).heatMetric;
    if (!c.day) c.day = t;
    if (!c.month) c.month = E.monthStart(c.day);
    const days = App.precomputed().days, year = c.month.slice(0, 4), lv = levels(days, year, metric);
    const month = c.mode === 'month';
    const legend = `<div class="heat-legend"><span>Moins</span>${[0, 1, 2, 3, 4].map((l) => `<i class="day l${l}"></i>`).join('')}<span>Plus</span>
      <small>${lv.max ? `Chaque niveau ≈ ${metric === 'pages' ? plural(lv.step, 'page') : dur(lv.step * E.MIN)}` : 'Aucune donnée cette année'} · contour pointillé : activité sans ${metric === 'pages' ? 'pages attribuables' : 'durée'}</small></div>`;
    let grid;
    if (month) grid = monthGrid(c.month, days, lv, metric, false);
    else grid = `<div class="year">${Array.from({ length: 12 }, (_, i) => { const first = `${year}-${E.pad(i + 1)}-01`; return `<div><button type="button" class="btn link" data-act="cal-month" data-v="${first}">${monthName(first, { month: 'long' })}</button>${monthGrid(first, days, lv, metric, true)}</div>`; }).join('')}</div>`;
    const activeInYear = [...days.keys()].filter((d) => d.startsWith(year)).length;
    return { title: 'Calendrier', html: `
      <div class="toolbar">${segmented('cal-mode', [['month', 'Mois'], ['year', 'Année']], c.mode, 'Vue')}${segmented('cal-metric', [['time', 'Temps'], ['pages', 'Pages']], metric, 'La couleur représente')}</div>
      <div class="pager"><button class="icon" data-act="cal-move" data-v="-1" aria-label="Précédent">${icon('back')}</button><h2>${month ? esc(monthName(c.month)) : year}</h2><button class="icon" data-act="cal-move" data-v="1" aria-label="Suivant">${icon('next')}</button></div>
      ${grid}${legend}${metric === 'pages' && [...days.values()].some((x) => x.est > 0 && x.d.startsWith(year)) ? '<p class="sub">≈ : pages comprenant des équivalents papier estimés d’ebooks.</p>' : ''}${metric === 'pages' && hasDigital() ? '<p class="sub">Les couleurs comptent les pages papier ; les pages numériques figurent dans le détail du jour.</p>' : ''}${month ? '' : `<p class="muted">${plural(activeInYear, 'jour')} avec une activité en ${year}.</p>`}
      <button class="btn link" data-act="cal-today">Revenir à aujourd’hui</button>
      ${dayDetail(c.day, days)}` };
  };
  App.actions['cal-mode'] = (el) => { App.ui.cal.mode = el.dataset.v; App.render(); };
  App.actions['cal-metric'] = (el) => App.commit([E.putMeta('settings', { ...E.settingsOf(App.st), heatMetric: el.dataset.v })]);
  App.actions['cal-day'] = (el) => {
    App.ui.cal.day = el.dataset.v; App.render();
    if (App.ui.cal.mode === 'year') document.querySelector('.day-detail').scrollIntoView({ behavior: 'smooth', block: 'start' });
  };
  App.actions['cal-month'] = (el) => { App.ui.cal.month = el.dataset.v; App.ui.cal.mode = 'month'; App.ui.cal.day = el.dataset.v; App.render(); };
  App.actions['cal-move'] = (el) => {
    const c = App.ui.cal, n = Number(el.dataset.v) * (c.mode === 'month' ? 1 : 12);
    c.month = E.addMonths(c.month, n);
    c.day = c.month.slice(0, 7) === today().slice(0, 7) ? today() : c.month;
    App.render();
  };
  App.actions['cal-today'] = () => { App.ui.cal.day = today(); App.ui.cal.month = E.monthStart(today()); App.render(); };

  /* ---------- Statistiques ---------- */
  App.views.statistiques = () => {
    const u = App.ui.stats, t = today(), pre = App.precomputed(u.format);
    if (!u.from) { u.from = E.monthStart(t); u.to = t; }
    const range = E.periodRange(u.period, t, u);
    const s = E.periodStats(pre, range, t);
    const head = segmented('stats-format', [['all', 'Tous formats'], ['paper', 'Papier'], ['digital', 'Numérique']], u.format || 'all', 'Format')
      + segmented('stats-period', [['today', 'Aujourd’hui'], ['week', 'Semaine'], ['month', 'Mois'], ['year', 'Année'], ['all', 'Tout'], ['custom', 'Personnalisée']], u.period, 'Période')
      + (u.period === 'custom' ? `<div class="pair"><label class="field"><span>Du</span><input type="date" id="st-from" data-change="stats-date" data-key="from" value="${u.from}"></label><label class="field"><span>Au</span><input type="date" id="st-to" data-change="stats-date" data-key="to" value="${u.to}"></label></div>` : '')
      + `<p class="period">${range.from ? (range.from === range.to ? date(range.from) : `Du ${date(range.from)} au ${date(range.to)}`) : 'Depuis le début'}</p>`;
    if (!books().length) return { title: 'Statistiques', html: head + '<p class="muted">Les statistiques apparaîtront dès vos premières lectures.</p>' };
    const notes = [];
    const est = s.pagesEst > 0, approx = est ? '≈ ' : '', withEst = est ? 'estimations comprises' : '';
    const dual = hasDigital(), paperWord = dual ? 'Pages papier' : 'Pages';
    const both = s.byFormat.digital.count + s.byFormat.digital.finished + s.byFormat.digital.ms > 0;
    if (s.noRef) notes.push(`${plural(s.noRef, 'lecture numérique', 'lectures numériques')} sans équivalent papier (nombre de pages papier ou numériques manquant) : comptées dans le temps, les sessions et, le cas échéant, les pages numériques, pas dans les pages papier.`);
    if (s.excludedDigi) notes.push(`${digiText(s.excludedDigi)} d’une session à cheval sur le début ou la fin de la période ne sont pas comptées (répartition inconnue).`);
    if (s.excludedCross) notes.push(`${plural(s.excludedCross, 'page')} d’une session à cheval sur le début ou la fin de la période ne sont pas comptées (répartition inconnue). Le temps, lui, est réparti.`);
    if (s.excludedHist) notes.push(`${plural(s.excludedHist, 'ancienne lecture', 'anciennes lectures')} aux dates incomplètes ou débordant la période : leurs totaux ne sont comptés que dans « Tout ».`);
    if (s.undatedHist) notes.push(`${plural(s.undatedHist, 'ancienne lecture', 'anciennes lectures')} sans dates complètes : incluses dans les totaux, exclues des moyennes par jour, du calendrier et des records.`);
    if (s.finishedUnknownDate) notes.push(`${plural(s.finishedUnknownDate, 'livre terminé', 'livres terminés')} sans date de fin${u.period === 'all' ? ' : comptés dans le total, pas dans la moyenne mensuelle' : ' : visibles uniquement dans « Tout »'}.`);
    if (s.estimated) notes.push('Certaines sessions saisies à la main traversent minuit avec des pauses inconnues : leur temps est réparti au prorata.');
    const record = (r, f) => (r ? f(r.value) : INSUF);
    const bookCard = (title, r, f) => `<div class="stat${r ? '' : ' na'}"><span class="k">${title}</span>${r ? `<a class="v small" href="#livre-${r.book.id}">${esc(bookLabel(r.book))}</a><span class="h">${esc(f(r.value))}</span>` : `<span class="v">${INSUF}</span>`}</div>`;
    const wd = ['lun', 'mar', 'mer', 'jeu', 'ven', 'sam', 'dim'], wdl = ['Lundi', 'Mardi', 'Mercredi', 'Jeudi', 'Vendredi', 'Samedi', 'Dimanche'];
    const topDay = s.weekdays.reduce((m, x, i) => (x.ms > (m < 0 ? 0 : s.weekdays[m].ms) ? i : m), -1);
    const topHour = s.hours.reduce((m, x, i) => (x > (m < 0 ? 0 : s.hours[m]) ? i : m), -1);
    const formatRow = (key) => { const f = s.byFormat[key]; return `<div><dt>${E.FORMATS[key]}</dt><dd><strong>${esc(plural(f.finished, 'livre terminé', 'livres terminés'))}</strong> · ${esc(dur(f.ms))} · ${esc(plural(f.count, 'session'))}${f.pages > 0 ? ` · ${f.est > 0 ? '≈ ' : ''}${esc(plural(f.pages, dual ? 'page papier' : 'page', dual ? 'pages papier' : 'pages'))}` : ''}${f.digi > 0 ? ` · ${esc(digiText(f.digi))}` : ''}</dd></div>`; };
    const rank = (title, list) => `<div class="rank"><h3>${title}</h3>${list.length ? `<ol>${list.slice(0, 5).map((g) => `<li><span class="n">${esc(g.name)}</span><span class="v">${g.ms ? esc(dur(g.ms)) : 'temps inconnu'} ${g.pages > 0 ? ` · ${est ? '≈ ' : ''}${plural(g.pages, dual ? 'page papier' : 'page', dual ? 'pages papier' : 'pages')}` : ''}${g.digi > 0 ? ` · ${digiText(g.digi)}` : ''}${g.finished ? ` · ${plural(g.finished, 'livre terminé', 'livres terminés')}` : ''}</span></li>`).join('')}</ol>` : `<p class="muted">${INSUF}</p>`}</div>`;
    const cmp = E.comparison(pre, u.cmpUnit, t);
    const cmpLabel = (r) => (u.cmpUnit === 'year' ? r.from.slice(0, 4) : u.cmpUnit === 'month' ? monthName(r.from, { month: 'short' }) : r.from.slice(8) + '/' + r.from.slice(5, 7));
    const cmpTip = (r) => (u.cmpUnit === 'year' ? r.from.slice(0, 4) : u.cmpUnit === 'month' ? monthName(r.from) : `Semaine du ${date(r.from)}`);
    const cmpEst = cmp.some((r) => r.pagesEst > 0);
    const metric = { pages: [paperWord, (r) => r.pages, (v) => plural(v, 'page')], time: ['Temps', (r) => r.ms / E.HOUR, (v) => dur(v * E.HOUR)], books: ['Livres', (r) => r.finished, (v) => plural(v, 'livre')] }[u.cmpMetric];
    const last = cmp[cmp.length - 1], prev = cmp[cmp.length - 2];
    const delta = prev ? metric[1](last) - metric[1](prev) : 0;
    const series = E.speedSeries(pre, range, t);
    const session = (title, r, f) => `<div class="stat${r ? '' : ' na'}"><span class="k">${title}</span><span class="v">${r ? (r.est ? '≈ ' : '') + esc(f(r.value)) : INSUF}</span>${r ? `<span class="h">${esc(date(r.d))} · ${esc(bookLabel(App.st.books[r.bookId]))}</span>` : ''}</div>`;
    const parts = s.dayParts.filter((x) => x.share !== null);
    return { title: 'Statistiques', html: head + `
      <a class="row review-link" href="#bilan"><span class="grow"><strong>Mon bilan de l’année</strong><span class="sub">Livres terminés, temps forts et mois par mois</span></span>${icon('next')}</a>
      <div class="stats hero">${stat('Livres terminés', String(s.finished))}${stat(dual ? 'Pages papier' : 'Pages lues', s.pages == null ? 'Inconnu' : approx + num(s.pages), withEst)}${stat('Temps de lecture', s.ms == null ? 'Inconnu' : dur(s.ms))}${stat('Sessions', num(s.count))}</div>
      ${est ? `<h3>Détail des pages papier</h3><div class="stats three">${stat('Comptées', num(s.pagesReal))}${stat('Estimées (ebooks)', '≈ ' + num(s.pagesEst))}${stat('Total', '≈ ' + num(s.pages), 'avec estimations')}</div>` : ''}
      ${s.digi !== null ? `<h3>Pages numériques</h3><div class="stats three">${stat('Lues', num(s.digi), 'jamais ajoutées au papier')}${stat('Par heure', num(s.dph, 1))}${stat('Par jour', num(s.digiPerDay, 1))}</div>` : ''}
      ${(u.format || 'all') === 'all' && both ? `<h3>Par format</h3><dl class="parts">${formatRow('paper')}${formatRow('digital')}</dl>` : ''}
      <h2>Moyennes</h2><div class="stats">
        ${stat('Vitesse', (est && s.pph != null ? '≈ ' : '') + speedText(s.pph), est ? 'pondérée par le temps, estimations comprises' : 'pondérée par le temps')}${stat('Temps par jour', durS(s.msPerDay), s.calendarDays ? `sur ${plural(s.calendarDays, 'jour')}` : '')}
        ${stat(paperWord + ' par jour', num(s.pagesPerDay, 1), withEst)}${stat(paperWord + ' par session', num(s.pagesPerSession, 1), withEst)}
        ${stat('Durée d’une session', durS(s.avgMs))}${stat('Pour finir un livre', s.daysToFinish == null ? INSUF : plural(Math.round(s.daysToFinish * 10) / 10, 'jour'), s.msToFinish ? `${dur(s.msToFinish)} de lecture enregistrée` : '')}
        ${stat('Livres terminés par mois', num(s.booksPerMonth, 2), s.booksPerMonth == null ? 'à partir de 28 jours' : '')}</div>
      <h2>Régularité</h2><div class="stats">
        ${stat('Jours avec lecture', String(s.activeDays))}${stat('Jours sans lecture', s.calendarDays ? String(s.idleDays) : INSUF)}
        ${stat('Série en cours', plural(s.streak, 'jour'), 'à ce jour')}${stat('Record de série', plural(s.streakRecord, 'jour'), u.period === 'all' ? '' : `sur la période : ${s.periodStreak}`)}
        ${stat('Record de pages en un jour', (s.recPages && s.recPages.est ? '≈ ' : '') + record(s.recPages, (v) => plural(v, 'page')), s.recPages ? date(s.recPages.d) : '')}${stat('Record de temps en un jour', record(s.recMs, (v) => dur(v)), s.recMs ? date(s.recMs.d) : '')}</div>
      <h2>Records et repères</h2><div class="stats">
        ${session('Plus longue session', s.longestSession, (v) => dur(v))}${session('Plus de pages en une session', s.bigSession, (v) => plural(v, 'page'))}
        ${stat('Part des jours avec lecture', s.regularity === null ? INSUF : num(s.regularity * 100) + ' %', s.calendarDays ? `${s.activeDays} sur ${s.calendarDays}` : '')}${stat('Longueur moyenne terminée', s.avgBookPages === null ? INSUF : plural(Math.round(s.avgBookPages), 'page'))}
        ${stat('Note moyenne', s.avgRating === null ? INSUF : num(s.avgRating, 1) + ' / 5', s.ratedBooks ? `sur ${plural(s.ratedBooks, 'livre noté', 'livres notés')}` : '')}${stat('Relectures terminées', String(s.rereads))}</div>
      <h2>Livres de la période</h2>${est ? '<p class="sub">Les vitesses et longueurs en pages des ebooks reposent sur leur nombre de pages papier (estimations).</p>' : ''}<div class="stats">
        ${bookCard('Lu le plus vite', s.fastest, (v) => num(v, 1) + ' p./h')}${bookCard('Lu le plus lentement', s.slowest, (v) => num(v, 1) + ' p./h')}
        ${bookCard('Le plus long terminé', s.longest, (v) => plural(v, 'page'))}${bookCard('Le plus court terminé', s.shortest, (v) => plural(v, 'page'))}</div>
      <h2>Habitudes</h2>
      <p>${topDay >= 0 ? `Jour où vous lisez le plus : <strong>${wdl[topDay].toLowerCase()}</strong>.` : ''} ${topHour >= 0 ? `Créneau favori : <strong>${topHour} h – ${(topHour + 1) % 24} h</strong>.` : ''}</p>
      ${C.bars('Temps par jour de la semaine (minutes)', s.weekdays.map((x, i) => ({ label: wd[i], tip: wdl[i], value: x.ms / E.MIN })), (v) => dur(v * E.MIN), (v) => num(v), 'Jour')}
      ${C.bars('Temps par heure de la journée (minutes)', s.hours.map((v, i) => ({ label: i + ' h', tip: `${i} h – ${(i + 1) % 24} h`, value: v / E.MIN })), (v) => dur(v * E.MIN), (v) => num(v), 'Heure')}
      <small class="muted">Seules les sessions chronométrées ou avec heures de début et de fin sont prises en compte.</small>
      ${parts.length ? `<h3>Moments de la journée</h3><dl class="parts">${parts.map((x) => `<div><dt>${esc(x.label)}</dt><dd><strong>${num(x.share * 100)} %</strong> · ${esc(dur(x.ms))}</dd></div>`).join('')}</dl>` : ''}
      <h2>Auteurs et genres</h2>${rank('Auteurs les plus lus', s.authors)}${rank('Genres les plus lus', s.genres)}
      ${C.donut('Répartition du temps par genre principal', s.genres.map((g) => ({ label: g.name, value: g.ms / E.MIN })), (v) => dur(v * E.MIN), 'Genre')}
      <h2>Évolution de la vitesse</h2>${est ? '<p class="sub">Pages papier par heure, équivalents estimés d’ebooks compris.</p>' : ''}
      ${C.line(`${paperWord} par heure, par ${series.unit === 'day' ? 'jour' : series.unit === 'week' ? 'semaine' : 'mois'}`, series.points.map((p) => ({ label: series.unit === 'month' ? monthName(p.k, { month: 'short' }) : p.k.slice(8) + '/' + p.k.slice(5, 7), tip: series.unit === 'month' ? monthName(p.k) : (series.unit === 'week' ? 'Semaine du ' : '') + date(p.k), value: p.value })), (v) => num(v, 1) + ' p./h', (v) => num(v))}
      <h2>Comparaisons</h2><div class="toolbar">${segmented('cmp-unit', [['week', 'Semaines'], ['month', 'Mois'], ['year', 'Années']], u.cmpUnit, 'Unité')}${segmented('cmp-metric', [['pages', 'Pages'], ['time', 'Temps'], ['books', 'Livres']], u.cmpMetric, 'Mesure')}</div>
      <p class="sub">${{ week: 'Cette semaine', month: 'Ce mois-ci', year: 'Cette année' }[u.cmpUnit]} : <strong>${esc(metric[2](metric[1](last)))}</strong>${prev ? ` · ${delta >= 0 ? '+' : '−'}${esc(metric[2](Math.abs(delta)))} par rapport à la période précédente (${esc(metric[2](metric[1](prev)))})` : ''}</p>
      ${u.cmpMetric === 'pages' && cmpEst ? '<p class="sub">Pages comprenant des équivalents estimés d’ebooks.</p>' : ''}
      ${C.bars(`${metric[0]} par ${{ week: 'semaine', month: 'mois', year: 'année' }[u.cmpUnit]}`, cmp.map((r) => ({ label: cmpLabel(r), tip: cmpTip(r), value: metric[1](r) })), metric[2], (v) => num(v, v < 4 ? 1 : 0))}
      ${u.cmpMetric === 'pages' && cmp.some((r) => r.digi > 0) ? C.bars(`Pages numériques par ${{ week: 'semaine', month: 'mois', year: 'année' }[u.cmpUnit]}`, cmp.map((r) => ({ label: cmpLabel(r), tip: cmpTip(r), value: r.digi })), digiText, (v) => num(v)) : ''}
      <h2>Objectifs</h2>${u.format && u.format !== 'all' ? '<p class="sub">Les objectifs comptent tous les formats.</p>' : ''}${goalsBlock()}
      ${notes.length ? `<div class="note"><strong>À savoir sur ces chiffres</strong><ul>${notes.map((n) => `<li>${esc(n)}</li>`).join('')}</ul></div>` : ''}
      <div class="actions"><button class="btn ghost" data-act="export-csv">Exporter en CSV</button></div>` };
  };
  App.actions['stats-format'] = (el) => { App.ui.stats.format = el.dataset.v; App.render(); };
  App.actions['stats-period'] = (el) => { App.ui.stats.period = el.dataset.v; App.render(); };
  App.changes['stats-date'] = (el) => { if (E.isDate(el.value)) { App.ui.stats[el.dataset.key] = el.value; App.render(); } };
  App.actions['cmp-unit'] = (el) => { App.ui.stats.cmpUnit = el.dataset.v; App.render(); };
  App.actions['cmp-metric'] = (el) => { App.ui.stats.cmpMetric = el.dataset.v; App.render(); };
})(typeof globalThis !== 'undefined' ? globalThis : this);
