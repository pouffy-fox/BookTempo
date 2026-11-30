/* BookTempo — bilan d'une année de lecture. */
(function (root) {
  'use strict';
  const { E, App, Charts: C } = root.BT;
  const { esc, num, dur, date, dateLong, monthName, today, plural, icon, cover, stat, INSUF } = root.BT.U;
  const WEEKDAYS = ['lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi', 'dimanche'];
  const stars = (n) => (n ? `<span class="rating" role="img" aria-label="${n} sur 5">${'★'.repeat(n)}${'☆'.repeat(5 - n)}</span>` : '');
  const shelf = (items) => `<ul class="shelf-grid">${items.map(({ book }) => `<li><a href="#livre-${book.id}">${cover(book)}<span class="title">${esc(book.title)}</span>${stars(book.rating)}</a></li>`).join('')}</ul>`;
  const card = (title, value, hint) => stat(title, value === null || value === undefined ? INSUF : value, value === null || value === undefined ? '' : hint);
  const best = (list) => list.reduce((m, x, i) => (x > (m < 0 ? 0 : list[m]) ? i : m), -1);

  /* Résumé en texte simple, pour le partager ou le coller ailleurs */
  function summaryText(r) {
    const s = r.stats;
    const lines = [`Mon année de lecture ${r.year}${r.partial ? ` (au ${date(today())})` : ''}`,
      `Livres terminés : ${s.finished}`];
    if (s.pages !== null) lines.push(`Pages lues : ${num(s.pages)}`);
    if (s.ms !== null) lines.push(`Temps de lecture : ${dur(s.ms)}`);
    if (s.authors.length && s.authors[0].name !== 'Auteur non renseigné') lines.push(`Auteur le plus lu : ${s.authors[0].name}`);
    if (r.books.length) lines.push('', 'Terminés :', ...r.books.map((x) => `• ${x.book.title}${x.book.authors.length ? ' — ' + x.book.authors.join(', ') : ''}${x.book.rating ? ` (${x.book.rating}/5)` : ''}`));
    return lines.join('\n');
  }

  function highlights(r) {
    const s = r.stats;
    const title = (id) => App.st.books[id].title;
    const day = best(s.weekdays.map((x) => x.ms)), hour = best(s.hours);
    const named = (list, unknown) => list.find((g) => g.name !== unknown) || null;
    const author = named(s.authors, 'Auteur non renseigné'), genre = named(s.genres, 'Genre non renseigné');
    const group = (g) => (g ? [g.ms ? dur(g.ms) : '', g.pages ? plural(g.pages, 'page') : '', g.finished ? plural(g.finished, 'livre terminé', 'livres terminés') : ''].filter(Boolean).join(' · ') : '');
    const bm = r.bestMonth;
    return `<div class="stats words">
      ${card('Meilleur mois', bm ? monthName(bm.from, { month: 'long' }) : null, bm ? (bm.by === 'ms' ? dur(bm.ms) + ' de lecture' : plural(bm.pages, 'page')) : '')}
      ${card('Plus longue série', s.periodStreak ? plural(s.periodStreak, 'jour') : null, 'jours consécutifs')}
      ${card('Record de pages en un jour', s.recPages ? plural(s.recPages.value, 'page') : null, s.recPages ? date(s.recPages.d) : '')}
      ${card('Record de temps en un jour', s.recMs ? dur(s.recMs.value) : null, s.recMs ? date(s.recMs.d) : '')}
      ${card('Plus longue session', s.longestSession ? dur(s.longestSession.value) : null, s.longestSession ? title(s.longestSession.bookId) : '')}
      ${card('Vitesse moyenne', s.pph === null ? null : num(s.pph, 1) + ' p./h', 'pondérée par le temps')}
      ${card('Jour préféré', day >= 0 ? WEEKDAYS[day] : null, day >= 0 ? dur(s.weekdays[day].ms) + ' au total' : '')}
      ${card('Créneau favori', hour >= 0 ? `${hour} h – ${(hour + 1) % 24} h` : null, hour >= 0 ? dur(s.hours[hour]) + ' au total' : '')}
      ${card('Auteur le plus lu', author ? author.name : null, group(author))}
      ${card('Genre le plus lu', genre ? genre.name : null, group(genre))}
      ${card('Le plus long terminé', s.longest ? s.longest.book.title : null, s.longest ? plural(s.longest.value, 'page') : '')}
      ${card('Le plus court terminé', s.shortest ? s.shortest.book.title : null, s.shortest ? plural(s.shortest.value, 'page') : '')}
      ${card('Note moyenne', s.avgRating === null ? null : num(s.avgRating, 1) + ' / 5', s.ratedBooks ? `sur ${plural(s.ratedBooks, 'livre noté', 'livres notés')}` : '')}
      ${card('Part des jours avec lecture', s.regularity === null || !s.activeDays ? null : num(s.regularity * 100) + ' %', `${s.activeDays} sur ${s.calendarDays} jours`)}</div>`;
  }

  function versus(r) {
    const p = r.previous, s = r.stats;
    const row = (label, now, before, f) => {
      if (now === null || before === null) return `<div><dt>${label}</dt><dd>${INSUF}</dd></div>`;
      const d = now - before;
      return `<div><dt>${label}</dt><dd><strong>${esc(f(now))}</strong> contre ${esc(f(before))} <span class="muted">(${d >= 0 ? '+' : '−'}${esc(f(Math.abs(d)))})</span></dd></div>`;
    };
    return `<section><h2>Par rapport à ${p.year}</h2>${r.partial ? `<p class="sub">Les deux années sont arrêtées à la même date (${esc(date(p.to))} pour ${p.year}).</p>` : ''}<dl>
      ${row('Livres', s.finished, p.finished, (v) => plural(v, 'livre'))}${row('Pages', s.pages, p.pages, (v) => plural(v, 'page'))}${row('Temps', s.ms, p.ms, (v) => dur(v))}</dl></section>`;
  }

  App.views.bilan = (arg) => {
    const pre = App.precomputed(), t = today(), years = E.reviewYears(pre, t);
    const year = years.includes(arg) ? arg : t.slice(0, 4);
    const r = E.yearReview(pre, year, t), s = r.stats, i = years.indexOf(year);
    const move = (y, ic, label) => (y ? `<a class="icon" href="#bilan-${y}" aria-label="${label}">${icon(ic)}</a>` : '<span class="icon"></span>');
    let html = `<div class="pager">${move(years[i - 1], 'back', 'Année précédente')}<h2>${year}</h2>${move(years[i + 1], 'next', 'Année suivante')}</div>`;
    if (r.empty) return { title: 'Mon bilan', html: html + `<p class="muted center">Aucune lecture enregistrée en ${year} pour le moment. Votre bilan se remplira au fil de vos sessions.</p><a class="btn ghost" href="#statistiques">Voir les statistiques</a>` };
    const months = (title, value, f, axis) => C.bars(title, r.months.map((m) => ({ label: monthName(m.from, { month: 'short' }), tip: monthName(m.from), value: value(m) })), f, axis, 'Mois');
    html += `<div class="review-head"><p class="today">Mon année de lecture</p><p class="big">${plural(s.finished, 'livre terminé', 'livres terminés')}</p>
        <p class="sub">${r.partial ? `Bilan provisoire, arrêté au ${esc(dateLong(t))}` : `Du 1er janvier au 31 décembre ${year}`}</p></div>
      <div class="stats">${stat('Pages lues', s.pages === null ? 'Inconnu' : num(s.pages))}${stat('Temps de lecture', s.ms === null ? 'Inconnu' : dur(s.ms))}${stat('Sessions enregistrées', num(s.count))}${stat('Jours avec lecture', s.activeDays || !(s.pages > 0 || s.ms > 0) ? String(s.activeDays) : 'Inconnu')}</div>
      ${r.books.length ? `<section><h2>Mes livres terminés</h2>${shelf(r.books)}</section>` : ''}
      ${r.favorites.length ? `<section><h2>Coups de cœur</h2><p class="sub">Les mieux notés (4 étoiles et plus) parmi les livres terminés cette année.</p>${shelf(r.favorites.map((book) => ({ book })))}</section>` : ''}
      <section><h2>Temps forts</h2>${highlights(r)}</section>
      <section><h2>Mois par mois</h2>
        ${months('Pages lues par mois', (m) => m.pages, (v) => plural(v, 'page'), (v) => num(v))}
        ${months('Temps de lecture par mois (heures)', (m) => (m.ms === null ? null : m.ms / E.HOUR), (v) => dur(v * E.HOUR), (v) => num(v, v < 4 ? 1 : 0))}
        ${months('Livres terminés par mois', (m) => m.finished, (v) => plural(v, 'livre'), (v) => num(v, v < 4 ? 1 : 0))}
        ${r.unassigned ? '<p class="sub">Certaines pages ou durées comptent dans l’année sans pouvoir être rattachées à un mois (session à cheval sur deux mois ou ancienne lecture) : la somme des mois est donc inférieure au total.</p>' : ''}</section>
      ${r.previous ? versus(r) : ''}
      ${s.excludedHist || s.finishedUnknownDate ? `<p class="note">Les anciennes lectures aux dates incomplètes ou sans date de fin ne figurent pas dans ce bilan. Elles restent comptées dans les statistiques « Tout ».</p>` : ''}
      <button class="btn primary" data-act="share-review" data-v="${year}">Partager le résumé</button>`;
    return { title: 'Mon bilan', html };
  };
  App.actions['share-review'] = async (el) => {
    const text = summaryText(E.yearReview(App.precomputed(), el.dataset.v, today()));
    if (navigator.share) {
      try { await navigator.share({ title: `Bilan ${el.dataset.v}`, text }); return; } catch (e) { if (e.name === 'AbortError') return; }
    }
    try { await navigator.clipboard.writeText(text); App.toast('Résumé copié.'); return; } catch { /* affichage pour copie manuelle */ }
    const sheet = App.sheet('Résumé de l’année', '<textarea rows="12" readonly></textarea>');
    sheet.el.querySelector('textarea').value = text;
  };
  /* En décembre et en janvier, l'accueil propose le bilan de l'année concernée. */
  App.reviewCard = () => {
    const t = today(), m = t.slice(5, 7);
    if (m !== '12' && m !== '01') return '';
    const year = m === '12' ? t.slice(0, 4) : String(Number(t.slice(0, 4)) - 1);
    if (!E.reviewYears(App.precomputed(), t).includes(year)) return '';
    return `<a class="row review-link" href="#bilan-${year}"><span class="grow"><strong>Votre bilan ${year}</strong><span class="sub">${m === '12' ? 'L’année se termine : voyez où vous en êtes' : 'Retrouvez votre année de lecture'}</span></span>${icon('next')}</a>`;
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
