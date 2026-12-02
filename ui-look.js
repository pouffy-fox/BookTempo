/* BookTempo — « Apparence et personnalisation » : calque de fond, protection du contraste et écran de réglage.
   Seul l'affichage change : aucune donnée de lecture n'est lue ni modifiée ici. */
(function (root) {
  'use strict';
  const { E, App, Look: L } = root.BT;
  const { esc, icon, segmented, options, field, plural } = root.BT.U;
  const ART = App.ENV === 'artifact';
  const THEMES = {
    light: { bg: '#f5f2ec', surface: '#fffdf9', texts: ['#1e2a2c', '#3a4648', '#8f1f25', '#1f5a2a'], ref: '#cfccc4', toward: '#000000' },
    dark: { bg: '#131a1b', surface: '#1e2627', texts: ['#ece8df', '#cdd6d6', '#ffb3b3', '#a3e0b0'], ref: '#3a4546', toward: '#ffffff' },
  };
  const LABEL = Object.fromEntries(L.SECTIONS);
  const COLORS = [['#f3ead7', 'Crème'], ['#dfe8e4', 'Brume'], ['#e9dde8', 'Lilas'], ['#f2d9cf', 'Pêche'], ['#2b3a4a', 'Ardoise'], ['#1f3b34', 'Sapin'], ['#3b2338', 'Aubergine'], ['#101418', 'Encre']];
  const SLIDERS = [
    ['opacity', 'Opacité de l’image', (v) => v + ' %'], ['brightness', 'Luminosité', (v) => v + ' %'], ['blur', 'Flou', (v) => (v ? v + ' px' : 'aucun')],
    ['veil', 'Assombrir ↔ éclaircir', (v) => (v < 0 ? `assombri de ${-v} %` : v > 0 ? `éclairci de ${v} %` : 'neutre')],
    ['card', 'Transparence des cartes et encadrés', (v) => v + ' %'],
    ['zoom', 'Zoom', (v) => v + ' %'], ['x', 'Position horizontale', (v) => v + ' %'], ['y', 'Position verticale', (v) => v + ' %'],
  ];
  const IMAGE_ONLY = ['brightness', 'blur', 'zoom', 'x', 'y'];
  const ui = { draft: null, base: '', target: 'global', source: 'classiques' };
  App.ui.look = ui;

  const saved = () => L.appearanceOf(App.st);
  /* Réglages affichés : le brouillon tant qu'il existe, sinon ceux enregistrés. */
  function current() {
    if (ui.draft && ui.base !== JSON.stringify(saved())) ui.draft = null; /* modifiés ailleurs : import, autre onglet */
    return ui.draft || saved();
  }
  const draft = () => { current(); if (!ui.draft) { ui.draft = saved(); ui.base = JSON.stringify(ui.draft); } return ui.draft; };
  const changed = () => !!ui.draft && JSON.stringify(ui.draft) !== ui.base;
  const hasImage = (id) => !!(App.st.meta[id] && L.isImageData(App.st.meta[id].data));
  const presetSrc = (id) => (ART ? (root.BT_PRESETS || {})[id] || '' : `bg-${id}.webp`);
  const thumbSrc = (id) => (ART ? (root.BT_THUMBS || {})[id] || presetSrc(id) : `th-${id}.webp`);
  const sourceOf = (s) => (s.kind === 'preset' ? L.catOf(s.preset) : s.kind);
  const srcOf = (slot) => (slot.kind === 'preset' ? presetSrc(slot.preset) : slot.kind === 'image' ? (App.st.meta[slot.image] || {}).data || '' : '');
  const darkQuery = root.matchMedia ? root.matchMedia('(prefers-color-scheme: dark)') : null;
  const isDark = () => { const t = document.documentElement.getAttribute('data-theme'); return t ? t === 'dark' : !!(darkQuery && darkQuery.matches); };

  /* ---------- Analyse du fond (contraste) ---------- */
  const samples = new Map();
  function pixels(slot) {
    if (slot.kind === 'color') return Promise.resolve([L.rgb(slot.color)]);
    const n = Math.max(8, Math.round(48 - slot.blur * 1.7)); /* le flou adoucit les extrêmes */
    const key = (slot.preset || slot.image) + '/' + n;
    if (!samples.has(key)) {
      samples.set(key, new Promise((resolve) => {
        const img = new Image();
        const unknown = () => { samples.delete(key); resolve([[0, 0, 0], [255, 255, 255]]); };
        img.onload = () => {
          try {
            const c = document.createElement('canvas'); c.width = c.height = n;
            const g = c.getContext('2d', { willReadFrequently: true });
            g.drawImage(img, 0, 0, n, n);
            const d = g.getImageData(0, 0, n, n).data, list = [];
            for (let i = 0; i < d.length; i += 4) { const a = d[i + 3] / 255; list.push([d[i], d[i + 1], d[i + 2], a]); }
            resolve(list);
          } catch (e) { console.warn(e); unknown(); }
        };
        img.onerror = unknown;
        img.src = srcOf(slot);
      }));
    }
    return samples.get(key);
  }
  async function analyse(slot) {
    const t = THEMES[isDark() ? 'dark' : 'light'], bg = L.rgb(t.bg);
    const accent = App.readable(E.settingsOf(App.st).accent, t.ref, t.toward);
    const list = (await pixels(slot)).map((p) => (p.length > 3 && p[3] < 1 ? L.over(p.slice(0, 3), bg, p[3]) : p.slice(0, 3)));
    let worst = L.worstPixel(list, slot, bg, isDark());
    if (slot.fit === 'contain') worst = L.worstPixel([worst, L.paint(bg, { ...slot, opacity: 0 }, bg)], { kind: 'color', opacity: 100, veil: 0 }, bg, isDark());
    return { accent, min: L.minAlpha(worst, L.rgb(t.surface), [...t.texts, accent].map(L.rgb)) };
  }

  /* ---------- Calque de fond ---------- */
  function layer(host) {
    let box = host.querySelector(':scope > .wp');
    if (!box) {
      box = document.createElement('div'); box.className = 'wp'; box.setAttribute('aria-hidden', 'true');
      box.innerHTML = '<div class="wp-fill"></div><div class="wp-frame"><img alt="" draggable="false"></div><div class="wp-veil"></div>';
      host.prepend(box);
    }
    return box;
  }
  /* scale : rapport entre l'aperçu et l'écran réel, pour que le flou reste fidèle. */
  function drawLayer(box, slot, scale = 1) {
    const [fill, frame, veil] = box.children, img = frame.firstChild, picture = slot.kind !== 'color';
    fill.hidden = picture; frame.hidden = !picture;
    fill.style.background = picture ? '' : slot.color;
    fill.style.opacity = slot.opacity / 100;
    if (picture) {
      const src = srcOf(slot), blur = slot.blur * scale;
      if (img.getAttribute('src') !== src) img.setAttribute('src', src);
      frame.style.inset = slot.fit === 'cover' && blur ? `${-2 * blur}px` : '0';
      img.style.objectFit = slot.fit; /* « cover » ou « contain » : jamais déformée */
      img.style.objectPosition = `${slot.x}% ${slot.y}%`;
      img.style.transformOrigin = `${slot.x}% ${slot.y}%`;
      img.style.transform = `scale(${slot.zoom / 100})`;
      img.style.filter = `brightness(${slot.brightness}%)${blur ? ` blur(${blur}px)` : ''}`;
      img.style.opacity = slot.opacity / 100;
    } else img.removeAttribute('src');
    veil.style.background = slot.veil < 0 ? '#000' : '#fff';
    veil.style.opacity = Math.abs(slot.veil) / 100;
  }
  /* Opacité réellement appliquée aux cartes : le choix de l'utilisateur, relevé si la lecture l'exige. */
  function surfaces(el, slot, protect, info) {
    const chosen = 1 - slot.card / 100, min = info ? info.min : 0.96;
    const a = protect ? Math.max(chosen, min) : chosen;
    el.style.setProperty('--wall-a', Math.round(a * 100) + '%');
    el.style.setProperty('--wall-bar', Math.round(Math.max(a, 0.9) * 100) + '%');
    el.style.setProperty('--wall-chart', Math.round(Math.max(a, 0.94) * 100) + '%');
    return { applied: a, limited: protect && min > chosen + 0.001, min };
  }

  function sectionNow() {
    const r = App.route;
    if (r.name === 'apparence') return 'reglages';
    if (r.name === 'livre') {
      const b = App.st.books[r.arg];
      const tab = b && E.isOmni && E.isOmni(b) ? App.ui.omniTab : App.ui.bookTab;
      return tab === 'historique' ? 'historique' : 'bibliotheque';
    }
    return L.SECTIONS.some(([id]) => id === r.name) ? r.name : 'accueil';
  }
  let wallKey = '', wallTurn = 0;
  App.paintWall = function () {
    const r = document.documentElement, cfg = current();
    const slot = App.backend ? L.resolve(cfg, sectionNow(), hasImage) : null;
    const wasOn = r.hasAttribute('data-wall');
    let box = document.getElementById('wallpaper');
    if (!slot) {
      wallKey = ''; wallTurn++;
      if (box) box.remove();
      if (wasOn) { r.removeAttribute('data-wall'); ['--wall-a', '--wall-bar', '--wall-chart'].forEach((v) => r.style.removeProperty(v)); baseAppearance(); }
      return;
    }
    if (!box) { box = document.createElement('div'); box.id = 'wallpaper'; document.body.prepend(box); wallKey = ''; }
    if (!wasOn) { r.setAttribute('data-wall', ''); baseAppearance(); }
    const key = JSON.stringify([slot, cfg.protect, isDark(), E.settingsOf(App.st).accent]);
    if (key === wallKey) return;
    const first = !wallKey;
    wallKey = key;
    drawLayer(layer(box), slot);
    if (first) surfaces(r, slot, cfg.protect, null);
    const turn = ++wallTurn;
    analyse(slot).then((info) => {
      if (turn !== wallTurn) return;
      const s = surfaces(r, slot, cfg.protect, info);
      r.dataset.wallAlpha = String(Math.round(s.applied * 100));
    });
  };
  const baseAppearance = App.applyAppearance;
  App.applyAppearance = function () { baseAppearance(); App.paintWall(); };
  if (darkQuery && darkQuery.addEventListener) darkQuery.addEventListener('change', () => { if (App.backend) { App.paintWall(); paintPreview(); } });

  /* Fenêtre « Objectifs » : elle porte le fond de sa rubrique, les champs restent sur des encadrés. */
  App.walledSheet = function (sheet, section) {
    const cfg = current(), slot = L.resolve(cfg, section, hasImage);
    if (!slot) return;
    const d = sheet.el;
    d.classList.add('walled');
    drawLayer(layer(d), slot);
    sheet.body.querySelectorAll('form > *').forEach((x) => x.classList.add('wp-panel'));
    surfaces(d, slot, cfg.protect, null);
    analyse(slot).then((info) => { surfaces(d, slot, cfg.protect, info); d.style.setProperty('--accent', info.accent); });
  };

  /* Blocs de l'écran posés sur le fond : chacun reçoit un encadré (les cartes en ont déjà un). */
  function panels() {
    const view = document.getElementById('view');
    for (const el of view.children) {
      const card = el.matches('.note, .timer-card, .starter, .chart, .review-head, .row, .stats, .btn:not(.link), .look-preview-wrap, .look-actions');
      el.classList.toggle('wp-panel', !card && (el.childElementCount > 0 || el.textContent.trim() !== ''));
      el.classList.toggle('wp-chip', el.matches('h2, h3'));
    }
  }

  /* ---------- Barre « aperçu non enregistré » ---------- */
  function draftBar() {
    let bar = document.getElementById('lookbar');
    const show = changed() && App.route.name !== 'apparence';
    document.documentElement.toggleAttribute('data-draft', show);
    if (!show) { if (bar) bar.remove(); return; }
    if (!bar) {
      bar = document.createElement('div'); bar.id = 'lookbar'; bar.setAttribute('role', 'region'); bar.setAttribute('aria-label', 'Aperçu non enregistré');
      bar.innerHTML = '<strong>Aperçu non enregistré</strong><div class="actions"><button type="button" class="btn small ghost" data-act="look-cancel">Annuler</button><a class="btn small ghost" href="#apparence">Modifier</a><button type="button" class="btn small primary" data-act="look-save">Enregistrer</button></div>';
      document.body.appendChild(bar);
    }
    bar.style.bottom = document.getElementById('tabs').offsetHeight + 'px';
  }
  const baseRender = App.render;
  App.render = function () {
    baseRender();
    if (!App.backend) return;
    if (App.route.name !== 'apparence' && ui.draft && !changed()) ui.draft = null;
    panels(); App.paintWall(); draftBar(); paintPreview();
  };

  /* ---------- Réglages : point d'entrée ---------- */
  const MODE_TEXT = { original: 'Design original de BookTempo', global: 'Un même fond d’écran partout', sections: 'Des fonds différents selon les rubriques' };
  App.lookSettings = () => {
    const c = saved();
    return `<a class="row" href="#apparence" id="look-entry"><span class="grow"><strong>Fonds d’écran</strong><span class="sub">${esc(MODE_TEXT[c.mode])}</span></span>${icon('next')}</a>
      ${c.mode === 'original' ? '' : '<button class="btn ghost" data-act="look-original">Revenir au design original</button>'}`;
  };

  /* ---------- Écran de personnalisation ---------- */
  const ownSlot = (c, t) => (t === 'global' ? c.global : c.sections[t] || null);
  /* Fond que l'aperçu doit montrer pour la rubrique choisie. */
  const previewSlot = (c) => (c.mode === 'original' ? null : L.resolve(c, c.mode === 'sections' && ui.target !== 'global' ? ui.target : 'global', hasImage));
  function setSlot(slot) {
    const c = draft(), t = c.mode === 'sections' ? ui.target : 'global';
    if (t === 'global') c.global = slot && slot.kind !== 'none' ? slot : null;
    else if (slot) c.sections[t] = slot; else delete c.sections[t];
  }
  const editedSlot = () => { const c = current(); return ownSlot(c, c.mode === 'sections' ? ui.target : 'global'); };
  const status = (c, id) => { const s = c.sections[id]; return !s ? 'fond général' : s.kind === 'none' ? 'design original' : 'fond propre'; };
  const slotName = (s) => (!s || s.kind === 'none' ? 'aucun fond' : s.kind === 'preset' ? (L.PRESETS.find(([id]) => id === s.preset) || [])[1] : s.kind === 'color' ? 'couleur unie' : (App.st.meta[s.image] || {}).name || 'image supprimée');
  const sizeText = (chars) => { const ko = (chars * 0.75) / 1024; return ko < 1000 ? `${Math.round(ko)} Ko` : `${(ko / 1024).toFixed(1).replace('.', ',')} Mo`; };

  const fileButton = (label, change, cls = 'ghost', id = '') => `<label class="btn ${cls} file">${label}<input type="file" accept="image/*" data-change="${change}" data-id="${id}"></label>`;
  function library(c, slot) {
    const list = L.imagesOf(App.st);
    const total = list.reduce((n, x) => n + x.data.length, 0);
    const selected = slot && slot.kind === 'image' ? slot.image : '';
    const tiles = list.map((x) => `<li><button type="button" class="tile" data-act="look-image" data-v="${x.id}" aria-pressed="${x.id === selected}" ${c.mode === 'original' ? 'disabled' : ''}><img src="${x.data}" alt="" loading="lazy"><span>${esc(x.name)}</span></button>
      <details class="tile-more"><summary aria-label="Options de ${esc(x.name)}">Options</summary><p class="sub">${esc(sizeText(x.data.length))}${L.usesImage(c, x.id).length ? ' · utilisée' : ''}</p>${fileButton('Remplacer', 'look-replace', 'ghost small', x.id)}<button type="button" class="btn small ghost danger-text" data-act="look-delete" data-id="${x.id}">Supprimer</button></details></li>`).join('');
    return `${fileButton(`${icon('plus')}Importer une image`, 'look-import', 'primary wide')}
      ${list.length ? `<ul class="tiles">${tiles}</ul><p class="sub">${plural(list.length, 'image')} · ${sizeText(total)}. Chaque image n’est enregistrée qu’une fois, même utilisée dans plusieurs rubriques.</p>` : '<p class="sub">Aucune image importée. JPEG, PNG ou WebP : BookTempo la réduit automatiquement.</p>'}`;
  }
  function picker(c, slot) {
    const kind = slot && slot.kind !== 'none' ? slot.kind : '';
    let body;
    if (ui.source === 'image') body = library(c, slot);
    else if (ui.source === 'color') {
      body = `<div class="swatches" role="group" aria-label="Couleur unie">${COLORS.map(([v, n]) => `<button type="button" data-act="look-swatch" data-v="${v}" style="--c:${v}" aria-label="${n}" aria-pressed="${kind === 'color' && slot.color === v}"></button>`).join('')}<label class="custom">Autre<input type="color" id="look-custom" value="${kind === 'color' ? slot.color : '#5f7d78'}" data-input="look-custom" data-change="look-custom"></label></div>`;
    } else {
      body = `<ul class="tiles">${L.PRESETS.filter((p) => p[2] === ui.source).map(([id, name]) => `<li><button type="button" class="tile" data-act="look-preset" data-v="${id}" aria-pressed="${kind === 'preset' && slot.preset === id}"><img src="${thumbSrc(id)}" alt="" loading="lazy" width="160" height="120"><span>${esc(name)}</span></button></li>`).join('')}</ul><p class="sub">Tous les fonds sont disponibles toute l’année, hors connexion ; aucun ne change tout seul.</p>`;
    }
    return `<section><h2>Choisir le fond</h2>${segmented('look-source', [...L.CATEGORIES.map(([id, n]) => [id, n]), ['image', 'Mes fonds'], ['color', 'Couleur unie']], ui.source, 'Catégorie de fond')}${body}
      ${kind ? `<button type="button" class="btn ghost danger-text" data-act="look-clear">Retirer ce fond</button>` : ''}</section>`;
  }
  function sliders(slot) {
    const color = slot.kind === 'color';
    return `<section><h2>Réglages visuels</h2>${color ? '' : `<div class="field"><span>Cadrage</span>${segmented('look-fit', [['cover', 'Remplir l’écran'], ['contain', 'Image entière']], slot.fit, 'Cadrage')}</div>`}
      ${SLIDERS.filter(([k]) => !color || !IMAGE_ONLY.includes(k)).map(([k, label, show]) => { const [min, max] = L.RANGES[k]; return `<label class="range"><span>${label}<output id="look-out-${k}">${show(slot[k])}</output></span><input type="range" id="look-${k}" data-input="look-range" data-k="${k}" min="${min}" max="${max}" step="1" value="${slot[k]}" aria-label="${label}"></label>`; }).join('')}
      <button type="button" class="btn ghost" data-act="look-defaults">Réglages par défaut</button></section>`;
  }
  App.views.apparence = () => {
    const c = draft();
    if (c.mode !== 'sections') ui.target = 'global';
    const t = ui.target, slot = ownSlot(c, t), editable = c.mode !== 'original' && (t === 'global' || (slot && slot.kind !== 'none'));
    let html = `<section>${segmented('look-mode', [['original', 'Originale'], ['global', 'Un seul fond'], ['sections', 'Par rubrique']], c.mode, 'Mode de personnalisation')}
      <p class="sub">${esc(MODE_TEXT[c.mode])}.${c.mode === 'original' ? ' Vos images et vos réglages sont conservés.' : ''}</p></section>`;
    if (c.mode === 'sections') {
      html += `<section>${field('Rubrique à régler', `<select id="look-target" data-change="look-target">${options([['global', `Fond général (par défaut) : ${slotName(c.global)}`], ...L.SECTIONS.map(([id, n]) => [id, `${n} : ${status(c, id)}`])], t)}</select>`)}
        ${t === 'global' ? '<p class="sub">Utilisé par les rubriques sans réglage particulier.</p>' : segmented('look-own', [['inherit', 'Fond général'], ['own', 'Fond propre'], ['none', 'Design original']], !slot ? 'inherit' : slot.kind === 'none' ? 'none' : 'own', 'Fond de la rubrique')}</section>`;
    }
    if (c.mode !== 'original') {
      html += `<div class="look-preview-wrap"><div class="look-preview" id="look-preview" role="img" aria-label="Aperçu${t === 'global' ? '' : ' : ' + esc(LABEL[t])}">
        <div class="pv-top"><b>${t === 'global' ? 'BookTempo' : esc(LABEL[t])}</b></div>
        <div class="pv-body"><div class="pv-panel"><b>Aperçu</b><span class="sub">Texte secondaire <a>et lien</a></span></div>
        <div class="pv-cards"><div class="pv-card"><span class="sub">Chiffre</span><b>123</b></div><div class="pv-card"><span class="sub">Durée</span><b>1 h 05</b></div></div>
        <div class="pv-card pv-chart" aria-hidden="true"><i style="height:35%"></i><i style="height:70%"></i><i style="height:50%"></i><i style="height:95%"></i><i style="height:60%"></i></div>
        <span class="btn primary small">Bouton</span></div></div></div>`;
      if (editable) html += picker(c, slot) + (slot ? sliders(slot) : '<p class="muted center">Choisissez un fond pour afficher les réglages visuels.</p>');
      else html += `<p class="note">${slot ? 'Cette rubrique garde le design original.' : `Cette rubrique suit le fond général : ${esc(slotName(c.global))}.`}</p>`;
      html += `<section><h2>Lisibilité</h2><label class="check"><input type="checkbox" id="look-protect" data-change="look-protect" ${c.protect ? 'checked' : ''}>Protection du contraste (recommandée)</label><p class="sub" id="look-contrast" aria-live="polite"></p></section>`;
    } else if (L.imagesOf(App.st).length) html += `<section><h2>Mes images</h2>${library(c, null)}</section>`;
    html += `<section><h2>Réinitialiser</h2>${c.mode === 'original' ? '' : `<button type="button" class="btn ghost" data-act="look-reset-one">${t === 'global' ? 'Réinitialiser le fond général' : 'Réinitialiser cette rubrique'}</button>`}
      <button type="button" class="btn ghost danger-text" data-act="look-reset-all">Réinitialiser toute la personnalisation</button>
      ${saved().mode === 'original' ? '' : '<button type="button" class="btn ghost" data-act="look-original">Revenir au design original</button>'}</section>
      <div class="look-actions"><button type="button" class="btn ghost" data-act="look-cancel">Annuler</button><button type="button" class="btn ghost" data-act="look-try" ${changed() ? '' : 'disabled'}>Essayer</button><button type="button" class="btn primary" data-act="look-save" ${changed() ? '' : 'disabled'}>Enregistrer</button></div>`;
    return { title: 'Fonds d’écran', html };
  };

  let previewTurn = 0;
  function paintPreview() {
    const el = document.getElementById('look-preview');
    if (!el || !App.backend) return;
    document.documentElement.style.setProperty('--top-h', document.getElementById('top').offsetHeight + 'px');
    const ratio = Math.max(0.46, Math.min(2.2, root.innerWidth / Math.max(1, root.innerHeight)));
    el.style.aspectRatio = String(Math.max(ratio, 0.8));
    const c = current(), slot = previewSlot(c), note = document.getElementById('look-contrast');
    const old = el.querySelector(':scope > .wp');
    const turn = ++previewTurn;
    if (!slot) {
      if (old) old.remove();
      el.classList.remove('walled'); el.removeAttribute('style'); el.style.aspectRatio = String(Math.max(ratio, 0.8));
      if (note) note.textContent = 'Aucun fond : le design original s’affiche.';
      return;
    }
    el.classList.add('walled');
    drawLayer(layer(el), slot, el.clientWidth / Math.max(1, root.innerWidth));
    surfaces(el, slot, c.protect, null);
    analyse(slot).then((info) => {
      if (turn !== previewTurn) return;
      const s = surfaces(el, slot, c.protect, info);
      el.style.setProperty('--accent', info.accent);
      el.dataset.alpha = String(Math.round(s.applied * 100));
      if (!note) return;
      note.textContent = s.limited ? `Protection active : sur ce fond, la transparence des cartes est limitée à ${Math.round((1 - s.min) * 100)} %. ${isDark() ? 'Assombrir' : 'Éclaircir'} l’arrière-plan permet plus de transparence.`
        : !c.protect && s.applied < s.min - 0.001 ? `Attention : avec ce fond, certains textes risquent d’être difficiles à lire (au-delà de ${Math.round((1 - s.min) * 100)} % de transparence).` : 'Les textes restent lisibles avec ces réglages.';
    });
  }

  /* Après un réglage : tout redessiner (choix) ou seulement l'aperçu (curseur en cours de déplacement). */
  function refreshLive() {
    paintPreview(); App.paintWall();
    document.querySelectorAll('.look-actions [data-act="look-try"], .look-actions [data-act="look-save"]').forEach((b) => { b.disabled = !changed(); });
  }
  const redraw = () => App.render();
  App.actions['look-mode'] = (el) => { const c = draft(); c.mode = el.dataset.v; ui.target = 'global'; if (c.mode !== 'original' && !c.global && !Object.keys(c.sections).length) c.global = L.readSlot({ kind: 'preset', preset: 'parchemin' }); redraw(); };
  App.changes['look-target'] = (el) => { ui.target = el.value; const s = editedSlot(); if (s && s.kind !== 'none') ui.source = sourceOf(s); redraw(); };
  App.actions['look-own'] = (el) => {
    const v = el.dataset.v, c = draft(), now = c.sections[ui.target];
    if (v === 'inherit') setSlot(null);
    else if (v === 'none') setSlot({ kind: 'none' });
    else if (!now || now.kind === 'none') setSlot(c.global ? { ...c.global } : L.readSlot({ kind: 'preset', preset: 'parchemin' }));
    const s = editedSlot(); if (s && s.kind !== 'none') ui.source = sourceOf(s);
    redraw();
  };
  App.actions['look-source'] = (el) => { ui.source = el.dataset.v; redraw(); };
  const choose = (source) => { setSlot(L.withSource(editedSlot(), source)); redraw(); };
  App.actions['look-preset'] = (el) => choose({ kind: 'preset', preset: el.dataset.v });
  App.actions['look-image'] = (el) => choose({ kind: 'image', image: el.dataset.v });
  App.actions['look-swatch'] = (el) => choose({ kind: 'color', color: el.dataset.v });
  App.inputs['look-custom'] = (el) => { setSlot(L.withSource(editedSlot(), { kind: 'color', color: el.value })); refreshLive(); };
  App.changes['look-custom'] = (el) => choose({ kind: 'color', color: el.value });
  App.actions['look-clear'] = () => { setSlot(null); redraw(); };
  App.actions['look-fit'] = (el) => { const s = editedSlot(); if (s) { setSlot({ ...s, fit: el.dataset.v }); redraw(); } };
  App.actions['look-defaults'] = () => { const s = editedSlot(); if (s) { const bare = { kind: s.kind, preset: s.preset, image: s.image, color: s.color }; setSlot(L.readSlot(bare)); redraw(); } };
  App.inputs['look-range'] = (el) => {
    const s = editedSlot(), k = el.dataset.k;
    if (!s) return;
    setSlot({ ...s, [k]: Number(el.value) });
    document.getElementById('look-out-' + k).textContent = SLIDERS.find((x) => x[0] === k)[2](Number(el.value));
    refreshLive();
  };
  App.changes['look-protect'] = (el) => { draft().protect = el.checked; refreshLive(); };

  async function write(cfg, message) {
    const value = { ...L.readAppearance(cfg), changedAt: Date.now() };
    ui.draft = null;
    const ok = await App.commit([E.putMeta('appearance', value)]);
    if (ok && message) App.toast(message);
    return ok;
  }
  App.actions['look-save'] = () => { if (changed()) write(current(), 'Apparence enregistrée.'); };
  App.actions['look-cancel'] = () => {
    const had = changed();
    ui.draft = null;
    if (App.route.name === 'apparence') App.go('reglages'); else App.render();
    if (had) App.toast('Modifications annulées.');
  };
  App.actions['look-try'] = () => { App.go('accueil'); };
  App.actions['look-original'] = () => write({ ...saved(), mode: 'original' }, 'Design original rétabli. Vos images et réglages sont conservés.');
  App.actions['look-reset-one'] = () => {
    setSlot(null); redraw();
    App.toast(changed() ? 'Rubrique réinitialisée : enregistrez pour valider.' : 'Cette rubrique n’avait aucun réglage particulier.');
  };
  App.actions['look-reset-all'] = () => {
    const images = L.imagesOf(App.st);
    const s = App.sheet('Réinitialiser la personnalisation', `<p>Tous les fonds d’écran choisis et leurs réglages sont effacés, et le design original revient. Vos livres, sessions et objectifs ne changent pas.</p>
      ${images.length ? `<label class="check"><input type="checkbox" id="look-drop">Supprimer aussi mes images importées (${images.length})</label>` : ''}
      <div class="actions"><button type="button" class="btn ghost" data-no>Annuler</button><button type="button" class="btn danger" data-yes>Réinitialiser</button></div>`, { small: true });
    s.el.querySelector('[data-no]').onclick = () => s.close();
    s.el.querySelector('[data-yes]').onclick = async () => {
      const drop = s.el.querySelector('#look-drop');
      const ops = [E.putMeta('appearance', { ...L.defaults(), changedAt: Date.now() }), ...(drop && drop.checked ? images.map((x) => E.del('meta', x.id)) : [])];
      s.close(); ui.draft = null; ui.target = 'global';
      if (await App.commit(ops)) App.toast('Personnalisation réinitialisée.');
    };
  };

  /* ---------- Images importées ---------- */
  const fail = (message) => Object.assign(new Error(message), { shown: true });
  const MAX_FILE = 30 * 1024 * 1024, TARGET = 560000;
  async function decode(file) {
    try { return await root.createImageBitmap(file, { imageOrientation: 'from-image' }); } catch (e) {
      const url = URL.createObjectURL(file);
      try {
        const img = new Image();
        await new Promise((ok, no) => { img.onload = ok; img.onerror = no; img.src = url; });
        if (!img.naturalWidth) throw e;
        return img;
      } catch { throw fail('Cette image ne peut pas être lue (format non pris en charge, par exemple HEIC, ou fichier abîmé). Choisissez un JPEG, PNG ou WebP.'); } finally { setTimeout(() => URL.revokeObjectURL(url), 1000); }
    }
  }
  /* Réduit et compresse : 1920 px au plus grand côté, autour de 400 Ko. */
  async function prepare(file) {
    if (file.type && !file.type.startsWith('image/')) throw fail('Ce fichier n’est pas une image.');
    if (file.size > MAX_FILE) throw fail('Image trop volumineuse : 30 Mo au maximum.');
    const source = await decode(file);
    const w = source.width || source.naturalWidth, h = source.height || source.naturalHeight;
    if (w * h > 120e6) throw fail('Image trop grande : réduisez ses dimensions avant de l’importer.');
    let side = 1920, data = '', cw = 0, ch = 0;
    try {
      for (;;) {
        const k = Math.min(1, side / Math.max(w, h));
        const c = document.createElement('canvas'); cw = c.width = Math.max(1, Math.round(w * k)); ch = c.height = Math.max(1, Math.round(h * k));
        const g = c.getContext('2d');
        g.imageSmoothingQuality = 'high';
        g.drawImage(source, 0, 0, cw, ch);
        for (const q of [0.84, 0.76, 0.68, 0.6]) {
          data = c.toDataURL('image/webp', q);
          if (!data.startsWith('data:image/webp')) { /* navigateur sans WebP : JPEG sur fond blanc */
            g.globalCompositeOperation = 'destination-over'; g.fillStyle = '#fff'; g.fillRect(0, 0, cw, ch); g.globalCompositeOperation = 'source-over';
            data = c.toDataURL('image/jpeg', q);
          }
          if (data.length <= TARGET) break;
        }
        if (data.length <= TARGET || side <= 900) break;
        side = Math.round(side * 0.8);
      }
    } catch (e) { console.warn(e); throw fail('Cette image est trop lourde pour être traitée sur cet appareil.'); } finally { if (source.close) source.close(); }
    if (!L.isImageData(data)) throw fail('Impossible de compresser cette image. Essayez-en une autre.');
    const name = String(file.name || 'Image').replace(/\.[^.]+$/, '');
    return L.readImage({ id: L.imageId(data), name, data, w: cw, h: ch, addedAt: Date.now() });
  }
  async function room(extra) {
    const list = L.imagesOf(App.st);
    if (list.length >= L.MAX_IMAGES) throw fail(`Limite de ${L.MAX_IMAGES} images atteinte : supprimez-en une.`);
    if (list.reduce((n, x) => n + x.data.length, 0) + extra > L.MAX_TOTAL_CHARS) throw fail('La place réservée aux images de fond est pleine (environ 15 Mo) : supprimez-en une.');
    if (App.backend.kind === 'idb' && navigator.storage && navigator.storage.estimate) {
      const e = await navigator.storage.estimate().catch(() => null);
      if (e && e.quota && e.quota - e.usage < extra * 4) throw fail('Pas assez d’espace de stockage sur cet appareil pour ajouter cette image.');
    }
  }
  /* Écrit les opérations ; en cas d'échec, l'image n'est pas gardée et les données restent intactes. */
  async function storeImage(img, ops) {
    const before = App.st;
    const ok = await App.commit(ops, { render: false });
    if (ok) return true;
    for (const o of ops) {
      App.dirty.delete(o.c + '|' + o.id);
      const old = before.meta[o.id];
      App.st = E.applyOps(App.st, [old === undefined ? E.del('meta', o.id) : E.putMeta(o.id, old)]);
    }
    App.backend.commit([E.del('meta', img.id)], App.st, App.st).catch(() => {});
    throw fail(`L’image n’a pas pu être enregistrée. ${App.saveError || ''}`.trim());
  }
  async function pickFile(input, work) {
    const file = input.files && input.files[0];
    input.value = '';
    if (!file) return;
    App.toast('Préparation de l’image…');
    try { await work(await prepare(file)); } catch (e) { console.warn(e); App.toast(e.shown ? e.message : 'L’image n’a pas pu être importée.', true); }
    App.render();
  }
  App.changes['look-import'] = (input) => pickFile(input, async (img) => {
    if (hasImage(img.id)) App.toast('Cette image est déjà dans vos images : elle est réutilisée.');
    else { await room(img.data.length); await storeImage(img, [E.putMeta(img.id, img)]); App.toast('Image ajoutée.'); }
    const c = draft(), s = editedSlot();
    if (c.mode !== 'original' && (c.mode === 'global' || ui.target === 'global' || (s && s.kind !== 'none'))) setSlot(L.withSource(s, { kind: 'image', image: img.id }));
  });
  /* Remplacement et suppression d'une image : immédiats, partout où elle sert. */
  async function retire(oldId, nextImage) {
    const pending = changed() ? current() : null, c = saved(), ops = nextImage ? [E.putMeta(nextImage.id, nextImage)] : [];
    ops.push(E.del('meta', oldId));
    if (L.usesImage(c, oldId).length) ops.push(E.putMeta('appearance', { ...L.swapImage(c, oldId, nextImage && nextImage.id), changedAt: Date.now() }));
    if (nextImage) await storeImage(nextImage, ops); else if (!(await App.commit(ops, { render: false }))) return;
    ui.draft = null;
    if (pending) { draft(); ui.draft = L.swapImage(pending, oldId, nextImage && nextImage.id); }
  }
  App.changes['look-replace'] = (input) => { const oldId = input.dataset.id; return pickFile(input, async (img) => {
    if (img.id === oldId) return App.toast('C’est déjà la même image.');
    const old = App.st.meta[oldId];
    if (!hasImage(img.id)) await room(img.data.length - (old ? old.data.length : 0));
    await retire(oldId, hasImage(img.id) ? App.st.meta[img.id] : img);
    App.toast('Image remplacée.');
  }); };
  App.actions['look-delete'] = async (el) => {
    const id = el.dataset.id, img = App.st.meta[id];
    if (!img) return;
    const used = [...new Set([...L.usesImage(saved(), id), ...L.usesImage(current(), id)])].map((k) => (k === 'global' ? 'Fond général' : LABEL[k]));
    if (!(await App.confirm(`Supprimer l’image « ${img.name} » ?${used.length ? ` Elle est utilisée par : ${used.join(', ')}. Ce fond sera retiré.` : ''} La suppression est immédiate.`, { danger: true, ok: 'Supprimer' }))) return;
    await retire(id, null);
    App.render(); App.toast('Image supprimée.');
  };
  root.addEventListener('resize', () => { if (App.backend) { paintPreview(); draftBar(); } });
})(typeof globalThis !== 'undefined' ? globalThis : this);
