/* BookTempo — socle de l'interface : état, enregistrement, formats, fenêtres, navigation. */
(function (root) {
  'use strict';
  const E = root.BT.E, C = root.BT.Charts, esc = C.esc;
  const ENV = root.BT_ENV === 'artifact' ? 'artifact' : 'pwa';
  const INSUF = 'Données insuffisantes';

  const App = {
    ENV, st: E.emptyState(), backend: null, dirty: new Map(), queue: Promise.resolve(),
    views: {}, actions: {}, changes: {}, inputs: {}, route: { name: 'accueil', arg: '' }, installPrompt: null,
    ui: {
      lib: { q: '', status: 'all', sort: 'added', dir: 'desc', format: '', genre: '', series: '', author: '', open: false },
      cal: { mode: 'month', month: null, day: null },
      stats: { format: 'all', period: 'month', from: '', to: '', cmpUnit: 'month', cmpMetric: 'pages' },
      bookTab: 'apercu', bookScope: '', readBook: '',
    },
  };
  root.BT.App = App;

  /* ---------- Formats français ---------- */
  const nf = (d) => new Intl.NumberFormat('fr-FR', { maximumFractionDigits: d, minimumFractionDigits: 0 });
  const num = (v, d = 0) => (v == null || !isFinite(v) ? INSUF : nf(d).format(v));
  function dur(ms, unknown = 'Inconnu') {
    if (ms == null || !isFinite(ms)) return unknown;
    const s = Math.round(ms / 1000);
    if (s < 60) return s + ' s';
    const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
    if (h) return m ? `${h} h ${E.pad(m)}` : `${h} h`;
    return r && m < 10 ? `${m} min ${E.pad(r)} s` : `${m} min`;
  }
  const clock = (ms) => { const s = Math.floor(ms / 1000); return `${Math.floor(s / 3600)}:${E.pad(Math.floor((s % 3600) / 60))}:${E.pad(s % 60)}`; };
  const dateObj = (d) => { const [y, m, day] = d.split('-').map(Number); return new Date(y, m - 1, day, 12); };
  const date = (d, unknown = 'Inconnue') => (d ? d.split('-').reverse().join('/') : unknown);
  const dateLong = (d) => dateObj(d).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  const dateShort = (d) => dateObj(d).toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short' });
  const monthName = (d, opt = { month: 'long', year: 'numeric' }) => dateObj(d).toLocaleDateString('fr-FR', opt);
  const today = () => E.dateStr(Date.now());
  const plural = (n, one, many) => `${nf(0).format(n)} ${Math.round(n) > 1 ? many || one + 's' : one}`;

  /* ---------- Enregistrement ---------- */
  const channel = 'BroadcastChannel' in root ? new BroadcastChannel('booktempo') : null;
  App.commit = function (ops, opts = {}) {
    if (!ops || !ops.length) return Promise.resolve(true);
    const before = App.st;
    ops = E.trackChanges(before, ops);
    const after = E.applyOps(before, ops);
    App.st = after;
    if (opts.render !== false) App.render();
    const job = App.queue.then(async () => {
      try {
        await App.backend.commit(ops, before, after);
        if (channel) channel.postMessage('changed');
        if (App.afterCommit) App.afterCommit(ops);
        return true;
      } catch (e) {
        console.error(e);
        ops.forEach((o) => App.dirty.set(o.c + '|' + o.id, { o, before }));
        App.saveError = e && e.code === 'quota_exceeded' ? 'L’espace de stockage est plein.' : (e && e.message) || 'Erreur inconnue.';
        App.renderBanner();
        return false;
      }
    });
    App.queue = job;
    return job;
  };
  /* Réessaie en écrivant les valeurs actuelles, pour ne jamais écraser du plus récent. */
  App.retrySave = function () {
    const job = App.queue.then(async () => {
      const items = [...App.dirty.values()];
      if (!items.length) return true;
      App.dirty.clear();
      const st = App.st, before = E.emptyState();
      for (const { o, before: b } of items) if (b[o.c][o.id] !== undefined) before[o.c][o.id] = b[o.c][o.id];
      const ops = items.map(({ o }) => ({ c: o.c, id: o.id, v: st[o.c][o.id] === undefined ? null : st[o.c][o.id] }));
      let ok = true;
      try {
        await App.backend.commit(ops, before, st);
        App.toast('Modifications enregistrées.');
      } catch (e) {
        ok = false;
        items.forEach((i) => App.dirty.set(i.o.c + '|' + i.o.id, i));
        App.saveError = (e && e.message) || 'Erreur inconnue.';
        App.toast('Toujours impossible d’enregistrer. Exportez une sauvegarde.', true);
      }
      App.renderBanner();
      return ok;
    });
    App.queue = job;
    return job;
  };
  /* Après une écriture interrompue (base de l'Artifact), un chronomètre déjà enregistré est écarté. */
  App.sanitize = (loaded) => {
    /* Données d'une version antérieure : complétées une fois, puis enregistrées. */
    const { st, ops } = E.migrate(loaded);
    if (ops.length) setTimeout(() => App.commit(ops, { render: false }));
    const a = st.meta.active;
    if (a && (st.sessions[a.id] || !st.books[a.bookId])) delete st.meta.active;
    return st;
  };
  App.reload = async function () {
    if (!App.backend || App.dirty.size) return;
    await App.queue;
    try { App.st = App.sanitize(await App.backend.load()); App.render(); } catch (e) { console.error(e); }
  };
  if (channel) channel.onmessage = () => App.reload();
  App.run = async function (result, success) {
    if (result.errors && result.errors.length) { App.toast(result.errors[0], true); return false; }
    const ok = await App.commit(result.ops);
    if (ok && success) App.toast(success);
    return ok;
  };

  /* ---------- Fenêtres ---------- */
  App.sheet = function (title, body, opts = {}) {
    const d = document.createElement('dialog');
    d.className = 'sheet' + (opts.small ? ' small' : '');
    d.setAttribute('aria-label', title);
    d.innerHTML = `<div class="sheet-head"><h2>${esc(title)}</h2><button type="button" class="icon" data-close aria-label="Fermer">${icon('close')}</button></div><div class="sheet-body">${body}</div>`;
    document.body.appendChild(d);
    const api = {
      el: d,
      body: d.querySelector('.sheet-body'),
      close() { if (d.open) d.close(); else done(); },
      error(list) {
        const box = d.querySelector('.form-error');
        if (!box) { if (list.length) App.toast(list[0], true); return; }
        box.hidden = !list.length;
        box.innerHTML = list.map((x) => `<p>${esc(x)}</p>`).join('');
        if (list.length) box.scrollIntoView({ block: 'nearest' });
      },
    };
    let finished = false;
    const done = () => { if (finished) return; finished = true; d.remove(); if (opts.onClose) opts.onClose(); };
    d.addEventListener('close', done);
    d.querySelector('[data-close]').addEventListener('click', () => api.close());
    const form = d.querySelector('form');
    if (form) {
      let busy = false;
      form.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        if (busy || !opts.onSubmit) return;
        /* Une saisie illisible ne doit pas passer pour un champ vide. */
        if ([...form.querySelectorAll('input[type="number"]')].some((x) => x.validity.badInput && x.offsetParent)) return api.error(['Un nombre saisi est illisible. Les pages s’écrivent en nombres entiers.']);
        busy = true;
        try { await opts.onSubmit(Object.fromEntries(new FormData(form)), api, form); } finally { busy = false; }
      });
    }
    d.showModal();
    return api;
  };
  App.confirm = function (message, opts = {}) {
    return new Promise((resolve) => {
      let answer = false;
      const s = App.sheet(opts.title || 'Confirmer', `<p class="confirm-text">${esc(message)}</p>
        ${opts.type ? `<label class="field">Pour confirmer, écrivez ${esc(opts.type)}<input id="confirm-type" autocomplete="off" autocapitalize="characters"></label>` : ''}
        <div class="actions"><button type="button" class="btn ghost" data-no>${esc(opts.no || 'Annuler')}</button><button type="button" class="btn ${opts.danger ? 'danger' : 'primary'}" data-yes>${esc(opts.ok || 'Confirmer')}</button></div>`,
        { small: true, onClose: () => resolve(answer) });
      s.el.querySelector('[data-no]').onclick = () => s.close();
      const yes = s.el.querySelector('[data-yes]');
      if (opts.type) {
        yes.disabled = true;
        s.el.querySelector('#confirm-type').oninput = (ev) => { yes.disabled = ev.target.value.trim().toUpperCase() !== opts.type; };
      }
      yes.onclick = () => { answer = true; s.close(); };
    });
  };
  App.toast = function (text, isError) {
    let box = document.getElementById('toasts');
    /* Une fenêtre modale masque le reste : le message s'affiche à l'intérieur. */
    const open = [...document.querySelectorAll('dialog[open]')].pop();
    const t = document.createElement('div');
    t.className = 'toast' + (isError ? ' error' : '');
    t.setAttribute('role', isError ? 'alert' : 'status');
    t.textContent = text;
    if (open) { box = open.querySelector('.toasts'); if (!box) { box = document.createElement('div'); box.className = 'toasts'; open.appendChild(box); } }
    box.appendChild(t);
    setTimeout(() => t.remove(), isError ? 6000 : 3200);
  };

  /* ---------- Composants ---------- */
  const PATHS = {
    home: 'M4 11l8-7 8 7M6 10v10h12V10M10 20v-6h4v6',
    books: 'M5 4h4v16H5zM9 6h4v14H9zM14.5 6.5l3.8-1 3.2 13.5-3.8 1zM3 20h18',
    timer: 'M12 7a7 7 0 100 14 7 7 0 000-14zM12 10v4l2.5 1.5M9 3h6M12 3v4',
    calendar: 'M4 6h16v14H4zM4 10h16M8 3v5M16 3v5',
    stats: 'M4 20h16M6 20v-7M11 20V5M16 20v-11',
    gear: 'M12 9a3 3 0 100 6 3 3 0 000-6zM12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M19 5l-2 2M7 17l-2 2',
    close: 'M6 6l12 12M18 6L6 18', plus: 'M12 5v14M5 12h14', back: 'M15 5l-7 7 7 7', next: 'M9 5l7 7-7 7',
    search: 'M10.5 4a6.5 6.5 0 100 13 6.5 6.5 0 000-13zM15.5 15.5L20 20', scan: 'M4 8V4h4M16 4h4v4M20 16v4h-4M8 20H4v-4M8 8v8M11 8v8M14 8v8M16.5 8v8',
    edit: 'M4 20l4-1L19 8l-3-3L5 16zM14 7l3 3', play: 'M8 5l11 7-11 7z', pause: 'M8 5v14M16 5v14', stop: 'M6 6h12v12H6z', sort: 'M8 4v16M4 8l4-4 4 4M16 20V4M12 16l4 4 4-4',
  };
  function icon(name) { return `<svg class="ico ${name}" viewBox="0 0 24 24" aria-hidden="true"><path d="${PATHS[name]}"/></svg>`; }

  function cover(book, cls = '') {
    let h = 0;
    for (const ch of book.title || '') h = (h * 31 + ch.charCodeAt(0)) % 997;
    const fallback = `<span class="spine t${h % 5}"><b>${esc(book.title)}</b><i>${esc((book.authors || [])[0] || '')}</i></span>`;
    const usable = book.cover && !(ENV === 'artifact' && !book.cover.startsWith('data:'));
    return `<span class="cover ${cls}">${fallback}${usable ? `<img src="${esc(book.cover)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : ''}</span>`;
  }
  document.addEventListener('error', (ev) => { if (ev.target.tagName === 'IMG' && ev.target.closest('.cover')) ev.target.remove(); }, true);

  const progressBar = (percent, label) => `<span class="progress" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(percent || 0)}" aria-label="${esc(label || 'Progression')}"><span style="width:${percent || 0}%"></span></span>`;
  const stat = (label, value, hint) => `<div class="stat${value === INSUF || value === 'Inconnu' || value === 'Inconnue' ? ' na' : ''}"><span class="k">${esc(label)}</span><span class="v">${esc(value)}</span>${hint ? `<span class="h">${esc(hint)}</span>` : ''}</div>`;
  const options = (list, selected) => list.map(([v, l]) => `<option value="${esc(v)}"${String(v) === String(selected) ? ' selected' : ''}>${esc(l)}</option>`).join('');
  const segmented = (act, list, selected, label) => `<div class="seg" role="group" aria-label="${esc(label)}">${list.map(([v, l]) => `<button type="button" data-act="${act}" data-v="${esc(v)}" aria-pressed="${v === selected}">${esc(l)}</button>`).join('')}</div>`;

  /* Champs de saisie communs */
  const field = (label, input, hint) => `<label class="field"><span>${esc(label)}</span>${input}${hint ? `<small>${esc(hint)}</small>` : ''}</label>`;
  const dateInput = (name, value, max) => `<input type="date" name="${name}" id="f-${name}" value="${esc(value || '')}" ${max === false ? '' : `max="${today()}"`} data-date><small class="echo">${value ? esc(dateLong(value)) : ''}</small>`;
  const timeInput = (name, value) => `<input type="text" name="${name}" id="f-${name}" value="${esc(value || '')}" inputmode="numeric" placeholder="HH:MM" maxlength="5" autocomplete="off" data-time>`;
  const numInput = (name, value, ph) => `<input type="number" name="${name}" id="f-${name}" value="${value == null ? '' : esc(value)}" inputmode="numeric" min="0" step="1" placeholder="${esc(ph || '')}">`;
  function durationInput(prefix, ms) {
    const s = ms == null ? null : Math.round(ms / 1000);
    const part = (n, v, unit, max) => `<span><input type="number" name="${prefix}${n}" id="f-${prefix}${n}" inputmode="numeric" min="0" ${max ? `max="${max}"` : ''} step="1" value="${v == null ? '' : v}" aria-label="${unit}"><em>${unit}</em></span>`;
    return `<span class="duration">${part('h', s == null ? null : Math.floor(s / 3600) || null, 'h')}${part('m', s == null ? null : Math.floor((s % 3600) / 60), 'min', 59)}${part('s', s == null || !(s % 60) ? null : s % 60, 's', 59)}</span>`;
  }
  /* null si les trois cases sont vides (durée inconnue) */
  function readDuration(data, prefix) {
    const v = ['h', 'm', 's'].map((n) => String(data[prefix + n] || '').trim());
    if (v.every((x) => x === '')) return null;
    const [h, m, s] = v.map((x) => Number(x || 0));
    const ms = (h * 3600 + m * 60 + s) * 1000;
    return isFinite(ms) ? ms : NaN;
  }
  function normalizeTime(v) {
    const t = String(v || '').trim().toLowerCase().replace(/\s/g, '').replace(/[h.]/, ':').replace(/:$/, '');
    if (!t) return '';
    let m = t.match(/^(\d{1,2})(?::(\d{1,2}))?$/);
    if (!m) m = t.match(/^(\d{1,2})(\d{2})$/);
    if (!m) return t;
    const h = Number(m[1]), mi = Number(m[2] || 0);
    return h < 24 && mi < 60 ? `${E.pad(h)}:${E.pad(mi)}` : t;
  }
  /* ---------- Pourcentages et positions (les arrondis ne servent qu'à l'affichage) ---------- */
  const pctText = (v) => (v == null ? '—' : nf(2).format(v < 100 && v > 99.99 ? 99.99 : v) + ' %');
  /* Valeur d'un champ : exacte si elle est courte, sinon (conversion) arrondie à 2 décimales */
  function pctField(v) {
    if (v === null || v === undefined || v === '') return '';
    const exact = Math.round(v * 1e6) / 1e6;
    return String(Math.abs(v - exact) < 1e-9 ? exact : Math.round(v * 100) / 100).replace('.', ',');
  }
  function percentEcho(value, ref) {
    const p = E.parsePercent(value);
    return Number.isNaN(p) ? 'Indiquez un nombre entre 0 et 100.' : p === null || !ref ? '' : `≈ page papier ${Math.round((ref * p) / 100)} sur ${ref}`;
  }
  function percentInput(name, value, opts = {}) {
    const shown = opts.raw !== undefined ? opts.raw : pctField(value);
    return `<input type="text" name="${name}" id="${esc(opts.id || 'f-' + name)}" value="${esc(shown)}" inputmode="decimal" autocomplete="off" placeholder="0 à 100" data-percent data-total="${opts.ref || ''}" ${opts.attrs || ''}><small class="echo">${percentEcho(shown, opts.ref)}</small>`;
  }
  /* Position affichée d'un livre, à partir de E.progressOf */
  function positionText(p) {
    if (p.localLast !== undefined) {
      /* Tome d'une intégrale : sa page dans sa propre numérotation, puis la part du tome si elle est connue. */
      const page = p.local == null ? '' : `Page ${p.local}${p.localLast ? ' sur ' + p.localLast : ''} du tome`;
      const share = p.percent == null ? '' : `${pctText(p.percent)} du tome`;
      return [page, share].filter(Boolean).join(' · ') || 'Progression du tome inconnue';
    }
    if (p.unit === 'percent') return p.percent == null ? 'Position inconnue' : `${pctText(p.percent)}${p.total && p.page != null ? ` · ≈ page papier ${Math.round(p.page)} sur ${p.total}` : ''}`;
    if (p.format === 'digital') {
      const share = p.percent == null ? '' : pctText(p.percent);
      const eq = p.eq && p.eq.page != null ? ` · ≈ page papier ${Math.round(p.eq.page)} sur ${p.eq.total}` : '';
      if (p.page == null) return (share || 'Position inconnue') + eq;
      return p.total ? `Page numérique ${p.page} sur ${p.total} · ${share}${eq}` : `Page numérique ${p.page}${share ? ' · ' + share : ' · total numérique inconnu'}${eq}`;
    }
    if (p.total) return p.page == null ? `Position inconnue sur ${p.total} pages` : `Page ${Math.round(p.page)} sur ${p.total} · ${Math.floor(p.percent)} %`;
    return p.page == null ? 'Position inconnue' : `Page ${p.page} · nombre de pages inconnu`;
  }
  /* Nom complet : un tome est précédé de son intégrale. */
  const bookLabel = (b) => {
    const o = b.omnibusId && root.BT.App.st.books[b.omnibusId];
    return o ? `${o.title} › ${b.title}` : E.isOmni(b) ? `${b.title} (intégrale)` : b.title;
  };
  const formatPill = (b) => `<span class="pill format">${E.FORMATS[E.formatOf(b)]}</span>`;
  /* « 120 pages », précédé de ≈ quand des équivalents estimés sont comptés */
  const pagesText = (v, est) => (est > 0 ? '≈ ' : '') + plural(v, 'page');
  const estHint = (total, est) => (est > 0 ? (Math.round(total - est) > 0 ? `dont ≈ ${nf(0).format(est)} estimées (ebooks)` : 'équivalents estimés (ebooks)') : '');
  const digiText = (v) => plural(v, 'page numérique', 'pages numériques');
  /* Dès qu'un livre numérique existe, les pages sont qualifiées « papier » ou « numériques ». */
  const hasDigital = () => Object.values(root.BT.App.st.books).some((b) => E.formatOf(b) === 'digital' || b.digitalPages);
  document.addEventListener('input', (ev) => {
    if (!ev.target.matches('[data-percent]')) return;
    const echo = ev.target.parentElement.querySelector('.echo');
    if (echo) echo.textContent = percentEcho(ev.target.value, Number(ev.target.dataset.total));
  });

  document.addEventListener('change', (ev) => {
    const t = ev.target;
    if (t.matches('[data-time]')) t.value = normalizeTime(t.value);
    if (t.matches('[data-date]')) { const e = t.parentElement.querySelector('.echo'); if (e) e.textContent = E.isDate(t.value) ? dateLong(t.value) : ''; }
    const h = t.dataset && t.dataset.change && App.changes[t.dataset.change];
    if (h) h(t, ev);
  });
  document.addEventListener('input', (ev) => { const h = ev.target.dataset && ev.target.dataset.input && App.inputs[ev.target.dataset.input]; if (h) h(ev.target, ev); });
  document.addEventListener('click', (ev) => {
    const el = ev.target.closest('[data-act]');
    if (el && !el.disabled) { const h = App.actions[el.dataset.act]; if (h) { ev.preventDefault(); h(el, ev); } }
    const mark = ev.target.closest('.chart .mark');
    if (mark) {
      const fig = mark.closest('.chart');
      fig.querySelectorAll('.mark.on').forEach((m) => m.classList.remove('on'));
      mark.classList.add('on');
      fig.querySelector('.readout').textContent = mark.dataset.tip;
    }
  });

  /* ---------- Apparence ---------- */
  const lum = (hex) => { const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4))); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
  const contrast = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
  const mix = (a, b, t) => '#' + [1, 3, 5].map((i) => Math.round(parseInt(a.slice(i, i + 2), 16) * (1 - t) + parseInt(b.slice(i, i + 2), 16) * t).toString(16).padStart(2, '0')).join('');
  /* Ajuste la couleur choisie jusqu'à ce qu'elle reste lisible sur le fond. */
  function readable(hex, bg, toward) { let c = hex; for (let t = 0.08; t <= 1 && contrast(c, bg) < 4.6; t += 0.08) c = mix(hex, toward, t); return c; }
  App.readable = readable;
  const initialTheme = document.documentElement.getAttribute('data-theme');
  App.applyAppearance = function () {
    const s = E.settingsOf(App.st), r = document.documentElement;
    if (s.theme === 'auto') { if (initialTheme) r.setAttribute('data-theme', initialTheme); else r.removeAttribute('data-theme'); } else r.setAttribute('data-theme', s.theme);
    /* Sur un fond d'écran, l'accent est renforcé pour rester lisible sur des cartes translucides. */
    const wall = r.hasAttribute('data-wall');
    const light = readable(s.accent, wall ? '#cfccc4' : '#f5f2ec', '#000000'), dark = readable(s.accent, wall ? '#3a4546' : '#1e2627', '#ffffff');
    r.style.setProperty('--accent-light', light);
    r.style.setProperty('--accent-dark', dark);
    r.style.setProperty('--on-accent-light', contrast(light, '#ffffff') >= contrast(light, '#111718') ? '#ffffff' : '#111718');
    r.style.setProperty('--on-accent-dark', contrast(dark, '#111718') >= contrast(dark, '#ffffff') ? '#111718' : '#ffffff');
    if (s.textSize === 'normal') r.removeAttribute('data-text'); else r.setAttribute('data-text', s.textSize);
    r.toggleAttribute('data-airy', !!s.airy);
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.content = getComputedStyle(document.body).backgroundColor;
  };

  /* ---------- Navigation ---------- */
  const TABS = [['accueil', 'Accueil', 'home'], ['bibliotheque', 'Bibliothèque', 'books'], ['lecture', 'Lecture', 'timer'], ['calendrier', 'Calendrier', 'calendar'], ['statistiques', 'Statistiques', 'stats']];
  App.parseHash = function () {
    const h = decodeURIComponent(location.hash.slice(1));
    if (h.startsWith('livre-')) return { name: 'livre', arg: h.slice(6) };
    const review = h.match(/^bilan(?:-(\d{4}))?$/);
    if (review) return { name: 'bilan', arg: review[1] || '' };
    return { name: h === 'reglages' || h === 'apparence' || TABS.some((t) => t[0] === h) ? h : 'accueil', arg: '' };
  };
  App.go = function (hash) {
    if (location.hash === '#' + hash) { App.route = App.parseHash(); App.render(); window.scrollTo(0, 0); } else location.hash = hash;
  };
  App.renderBanner = function () {
    const box = document.getElementById('banner');
    const parts = [];
    if (App.dirty.size) parts.push(`<div class="note bad" role="alert"><strong>Dernière modification non enregistrée.</strong> ${esc(App.saveError || '')}<div class="actions"><button class="btn small primary" data-act="retry-save">Réessayer</button><button class="btn small ghost" data-act="export-json">Exporter une sauvegarde</button></div></div>`);
    if (App.backend && App.backend.kind === 'memory') parts.push('<div class="note bad" role="alert"><strong>Rien ne sera conservé.</strong> Ce navigateur refuse le stockage (navigation privée ?). Ouvrez BookTempo dans une fenêtre normale.</div>');
    box.innerHTML = parts.join('');
  };
  App.render = function () {
    const view = document.getElementById('view');
    if (!view || !App.backend) return;
    App.route = App.parseHash();
    const r = App.route;
    const active = document.activeElement;
    if (active && view.contains(active) && active.matches('textarea') && App.renderedKey === r.name + r.arg) return;
    const focusId = active && view.contains(active) ? active.id : '';
    const focusSel = active && view.contains(active) && active.dataset.act ? `[data-act="${active.dataset.act}"]${active.dataset.v ? `[data-v="${CSS.escape(active.dataset.v)}"]` : ''}` : '';
    App.pre = null;
    const v = App.views[r.name](r.arg);
    view.innerHTML = v.html;
    App.renderedKey = r.name + r.arg;
    document.getElementById('title').textContent = v.title;
    document.getElementById('back').hidden = !['livre', 'reglages', 'bilan', 'apparence'].includes(r.name);
    document.querySelectorAll('#tabs a').forEach((a) => {
      const on = a.dataset.tab === ({ livre: 'bibliotheque', bilan: 'statistiques' }[r.name] || r.name);
      if (on) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
    });
    document.querySelector('#tabs [data-tab="lecture"]').classList.toggle('live', !!E.activeOf(App.st));
    if (focusId && document.getElementById(focusId)) document.getElementById(focusId).focus({ preventScroll: true });
    else if (focusSel) { const el = view.querySelector(focusSel); if (el) el.focus({ preventScroll: true }); }
    if (v.after) v.after(view);
    App.renderBanner();
    App.tick();
  };
  App.precomputed = (format) => (format && format !== 'all' ? E.precompute(App.st, format) : App.pre || (App.pre = E.precompute(App.st)));

  /* Le chronomètre affiché est recalculé à partir des horodatages enregistrés. */
  let lastDay = today();
  App.tick = function () {
    const a = E.activeOf(App.st);
    if (a) document.querySelectorAll('[data-timer]').forEach((el) => { el.textContent = clock(E.elapsed(a)); });
    if (today() !== lastDay) { lastDay = today(); App.render(); }
  };

  App.start = async function () {
    document.getElementById('tabs').innerHTML = TABS.map(([id, label, ic]) => `<a href="#${id}" data-tab="${id}">${icon(ic)}<span>${label}</span></a>`).join('');
    document.getElementById('back').innerHTML = icon('back');
    document.getElementById('gear').innerHTML = icon('gear');
    const view = document.getElementById('view');
    view.innerHTML = '<p class="loading">Ouverture de votre bibliothèque…</p>';
    try {
      const { backend, state, error } = await root.BT.Store.createBackend(ENV);
      App.backend = backend; App.st = App.sanitize(state); App.storageError = error;
    } catch (e) {
      view.innerHTML = `<div class="note bad"><strong>${esc(e.message)}</strong><p>Vos données n’ont pas été modifiées. Vérifiez la connexion puis réessayez.</p><button class="btn primary" id="reload">Réessayer</button></div>`;
      document.getElementById('reload').onclick = () => App.start();
      return;
    }
    App.applyAppearance();
    window.addEventListener('hashchange', () => { document.querySelectorAll('dialog[open]').forEach((d) => d.close()); App.render(); window.scrollTo(0, 0); });
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') { if (App.flushReview) App.flushReview(); return; }
      if (App.backend.kind === 'idb') App.reload(); else App.tick();
    });
    window.addEventListener('pagehide', () => { if (App.flushReview) App.flushReview(); });
    window.addEventListener('beforeunload', (ev) => { if (App.dirty.size) { ev.preventDefault(); ev.returnValue = ''; } });
    setInterval(App.tick, 500);
    App.render();
    if (App.ready) App.ready();
  };

  Object.assign(root.BT, { U: { esc, num, dur, clock, date, dateLong, dateShort, dateObj, monthName, today, plural, icon, cover, progressBar, stat, options, segmented, field, dateInput, timeInput, numInput, durationInput, readDuration, normalizeTime, percentInput, pctText, pctField, positionText, formatPill, pagesText, estHint, digiText, hasDigital, bookLabel, INSUF } });
})(typeof globalThis !== 'undefined' ? globalThis : this);
