/* BookTempo — personnalisation visuelle : modèle, contraste et sauvegardes.
   Rien ici ne touche aux livres, aux sessions ni aux calculs.
   meta.appearance : { mode, protect, global, sections, changedAt }
   meta['bg-<empreinte>'] : une image importée, enregistrée une seule fois quel que soit le nombre de rubriques. */
(function (root) {
  'use strict';
  const E = root.BT.E;
  const SECTIONS = [
    ['accueil', 'Accueil'], ['bibliotheque', 'Bibliothèque et fiches'], ['lecture', 'Sessions de lecture'], ['historique', 'Historique des livres'],
    ['calendrier', 'Calendrier'], ['statistiques', 'Statistiques'], ['objectifs', 'Objectifs (fenêtre de réglage)'], ['bilan', 'Bilan annuel'], ['reglages', 'Réglages'],
  ];
  const MODES = ['original', 'global', 'sections'];
  const CATEGORIES = [['classiques', 'Fonds classiques'], ['saisons', 'Saisons'], ['fetes', 'Fêtes et événements'], ['lecture', 'Lecture et cocooning']];
  /* [identifiant, nom, catégorie] — tous accessibles toute l'année, aucun changement automatique. */
  const PRESETS = [
    ['bibliotheque', 'Bibliothèque ancienne', 'classiques'], ['magie', 'Ambiance magique', 'classiques'], ['foret', 'Forêt enchantée', 'classiques'], ['cosy', 'Ambiance cosy', 'classiques'],
    ['parchemin', 'Parchemin', 'classiques'], ['etoiles', 'Ciel étoilé', 'classiques'], ['ocean', 'Bord de mer', 'classiques'], ['herbier', 'Herbier', 'classiques'],
    ['hiver', 'Hiver', 'saisons'], ['printemps', 'Printemps', 'saisons'], ['ete', 'Été', 'saisons'], ['automne', 'Automne', 'saisons'],
    ['nouvelan', 'Nouvel An', 'fetes'], ['epiphanie', 'Épiphanie', 'fetes'], ['chandeleur', 'Chandeleur', 'fetes'], ['valentin', 'Saint-Valentin', 'fetes'], ['carnaval', 'Carnaval / Mardi gras', 'fetes'],
    ['patrick', 'Saint-Patrick', 'fetes'], ['paques', 'Pâques', 'fetes'], ['muguet', '1er mai : muguet', 'fetes'], ['meres', 'Fête des Mères', 'fetes'], ['peres', 'Fête des Pères', 'fetes'],
    ['musique', 'Fête de la Musique', 'fetes'], ['quatorze', '14 juillet', 'fetes'], ['halloween', 'Halloween', 'fetes'], ['nicolas', 'Saint-Nicolas', 'fetes'], ['noel', 'Noël', 'fetes'],
    ['livre', 'Journée mondiale du livre', 'lecture'], ['rentree', 'Rentrée littéraire', 'lecture'], ['cocooning', 'Lecture cocooning', 'lecture'],
  ];
  const catOf = (id) => (PRESETS.find((p) => p[0] === id) || [])[2] || 'classiques';
  /* [minimum, maximum, valeur par défaut] */
  const RANGES = {
    opacity: [0, 100, 100], brightness: [40, 160, 100], blur: [0, 24, 0], veil: [-80, 80, 0], card: [0, 70, 20],
    zoom: [100, 300, 100], x: [0, 100, 50], y: [0, 100, 50],
  };
  const MAX_IMAGE_CHARS = 2500000, MAX_IMAGES = 40, MAX_TOTAL_CHARS = 20000000;
  const clamp = (v, [min, max, def]) => (typeof v === 'number' && isFinite(v) ? Math.min(max, Math.max(min, Math.round(v))) : def);
  const isColor = (v) => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v);
  const isImageId = (v) => typeof v === 'string' && /^bg-[a-z0-9]{6,40}$/.test(v);
  const isImageData = (v) => typeof v === 'string' && v.length <= MAX_IMAGE_CHARS && /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(v);

  const defaults = () => ({ mode: 'original', protect: true, global: null, sections: {}, changedAt: 0 });
  /* Réglages d'un fond. kind : image | preset | color | none (design original pour cette rubrique) */
  function readSlot(s) {
    if (!s || typeof s !== 'object') return null;
    let base;
    if (s.kind === 'none') return { kind: 'none' };
    if (s.kind === 'image' && isImageId(s.image)) base = { kind: 'image', image: s.image };
    else if (s.kind === 'preset' && PRESETS.some(([id]) => id === s.preset)) base = { kind: 'preset', preset: s.preset };
    else if (s.kind === 'color' && isColor(s.color)) base = { kind: 'color', color: s.color.toLowerCase() };
    else return null;
    for (const k in RANGES) base[k] = clamp(s[k], RANGES[k]);
    base.fit = s.fit === 'contain' ? 'contain' : 'cover';
    return base;
  }
  /* Change l'image d'un fond en conservant ses réglages. */
  const withSource = (slot, source) => readSlot({ ...(slot && slot.kind !== 'none' ? slot : {}), image: undefined, preset: undefined, color: undefined, ...source });
  function readAppearance(a) {
    const out = defaults();
    if (!a || typeof a !== 'object') return out;
    if (MODES.includes(a.mode)) out.mode = a.mode;
    out.protect = a.protect !== false;
    const g = readSlot(a.global);
    out.global = g && g.kind !== 'none' ? g : null;
    for (const [id] of SECTIONS) { const s = readSlot(a.sections && a.sections[id]); if (s) out.sections[id] = s; }
    out.changedAt = typeof a.changedAt === 'number' && isFinite(a.changedAt) ? a.changedAt : 0;
    return out;
  }
  const appearanceOf = (st) => readAppearance(st.meta.appearance);
  const imagesOf = (st) => Object.keys(st.meta).filter(isImageId).map((id) => st.meta[id]).filter((x) => x && isImageData(x.data)).sort((a, b) => (a.addedAt || 0) - (b.addedAt || 0) || a.id.localeCompare(b.id));
  function readImage(x) {
    if (!x || !isImageId(x.id) || !isImageData(x.data)) return null;
    const n = (v) => (Number.isInteger(v) && v > 0 && v < 20000 ? v : null);
    return { id: x.id, name: String(x.name || 'Image').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, 80) || 'Image', data: x.data, w: n(x.w), h: n(x.h), addedAt: typeof x.addedAt === 'number' ? x.addedAt : 0 };
  }
  /* Empreinte du contenu : la même image redonne le même identifiant, donc une seule copie. */
  function imageId(data) {
    let a = 0x811c9dc5, b = 0x1000193;
    for (let i = 0; i < data.length; i++) { const c = data.charCodeAt(i); a = Math.imul(a ^ c, 16777619); b = Math.imul(b ^ c, 2246822519); }
    return 'bg-' + (a >>> 0).toString(36) + (b >>> 0).toString(36) + data.length.toString(36);
  }

  /* Fond à afficher pour une rubrique ; null = design original. */
  function resolve(cfg, section, hasImage) {
    if (!cfg || cfg.mode === 'original') return null;
    let slot = cfg.mode === 'sections' ? cfg.sections[section] || cfg.global : cfg.global;
    if (!slot || slot.kind === 'none') return null;
    if (slot.kind === 'image' && hasImage && !hasImage(slot.image)) {
      slot = cfg.mode === 'sections' && cfg.global && slot !== cfg.global ? cfg.global : null;
      if (slot && slot.kind === 'image' && !hasImage(slot.image)) slot = null;
    }
    return slot;
  }
  /* Rubriques dont les réglages désignent une image donnée (« global » compris). */
  const usesImage = (cfg, id) => [...(cfg.global && cfg.global.image === id ? ['global'] : []), ...Object.keys(cfg.sections).filter((k) => cfg.sections[k].image === id)];
  /* Remplace (ou retire, si next est nul) une image partout où elle sert. */
  function swapImage(cfg, id, next) {
    const out = { ...cfg, sections: { ...cfg.sections } };
    const swap = (s) => (next ? { ...s, image: next } : null);
    if (out.global && out.global.image === id) out.global = swap(out.global);
    for (const k in out.sections) if (out.sections[k].image === id) { if (next) out.sections[k] = swap(out.sections[k]); else delete out.sections[k]; }
    return out;
  }

  /* ---------- Contraste ---------- */
  const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  const lum = (c) => { const [r, g, b] = c.map((v) => { const x = v / 255; return x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4); }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
  const over = (top, under, a) => top.map((v, i) => v * a + under[i] * (1 - a));
  /* Couleur réellement visible pour un pixel du fond : luminosité, opacité sur le thème, puis voile. */
  function paint(pixel, slot, themeBg) {
    const bright = pixel.map((v) => Math.min(255, (v * (slot.kind === 'color' ? 100 : slot.brightness)) / 100));
    const seen = over(bright, themeBg, slot.opacity / 100);
    return over(slot.veil < 0 ? [0, 0, 0] : [255, 255, 255], seen, Math.abs(slot.veil) / 100);
  }
  /* Le pixel le plus gênant pour la lecture : le plus sombre en thème clair, le plus clair en thème sombre. */
  function worstPixel(pixels, slot, themeBg, dark) {
    let worst = null, value = 0;
    for (const p of pixels) { const c = paint(p, slot, themeBg), l = lum(c); if (!worst || (dark ? l > value : l < value)) { worst = c; value = l; } }
    return worst || (dark ? [255, 255, 255] : [0, 0, 0]);
  }
  /* Opacité minimale d'une surface posée sur le fond pour que tous les textes restent lisibles (4,5:1). */
  function minAlpha(worst, surface, texts, wanted = 4.5) {
    for (let a = 0; a <= 100; a++) { const bg = over(surface, worst, a / 100); if (texts.every((t) => ratio(t, bg) >= wanted)) return a / 100; }
    return 1;
  }

  /* ---------- Sauvegardes ---------- */
  const configured = (st) => !!st.meta.appearance;
  function exportPart(st) {
    const images = imagesOf(st);
    return { ...(configured(st) ? { appearance: appearanceOf(st) } : {}), ...(images.length ? { backgrounds: images } : {}) };
  }
  /* « merge » : ajoute les images manquantes et reprend les réglages du fichier s'ils sont plus récents.
     « replace » : reprend ceux du fichier ; un fichier sans personnalisation redonne l'apparence originale
     sans effacer les images déjà présentes sur l'appareil. */
  function importOps(st, raw, mode) {
    const ops = [], report = { images: 0, appearance: false, invalidImages: 0 };
    const list = Array.isArray(raw.backgrounds) ? raw.backgrounds : [];
    const incoming = new Map();
    for (const x of list) { const img = readImage(x); if (img) incoming.set(img.id, img); else report.invalidImages++; }
    const has = !!raw.appearance && typeof raw.appearance === 'object';
    for (const img of incoming.values()) {
      const old = st.meta[img.id];
      if (!old) report.images++;
      if (!old || old.data !== img.data) ops.push(E.putMeta(img.id, img));
    }
    const current = st.meta.appearance;
    const next = has ? readAppearance(raw.appearance) : null;
    if (mode === 'replace') {
      if (has || list.length) for (const id of Object.keys(st.meta)) if (isImageId(id) && !incoming.has(id)) ops.push(E.del('meta', id));
      const value = next || (current ? { ...readAppearance(current), mode: 'original' } : null);
      if (value && JSON.stringify(value) !== JSON.stringify(current)) { ops.push(E.putMeta('appearance', value)); report.appearance = has; }
    } else if (next && (!current || next.changedAt > readAppearance(current).changedAt) && JSON.stringify(next) !== JSON.stringify(current)) {
      ops.push(E.putMeta('appearance', next)); report.appearance = true;
    }
    return { ops, report };
  }

  const baseExport = E.exportData, baseImport = E.importData, baseTrack = E.trackChanges;
  const own = (id) => id === 'appearance' || isImageId(id);
  E.exportData = (st, now) => ({ ...baseExport(st, now), ...exportPart(st) });
  E.importData = (st, raw, mode, now) => {
    const r = baseImport(st, raw, mode, now);
    if (r.errors.length) return r;
    const look = importOps(st, raw, mode);
    return { ...r, ops: [...r.ops.filter((o) => !(o.c === 'meta' && own(o.id))), ...look.ops], report: { ...r.report, ...look.report } };
  };
  /* Un changement d'apparence est lui aussi à sauvegarder sur Drive. */
  E.trackChanges = (st, ops, now = Date.now()) => {
    const drive = st.meta.drive;
    if (!drive || !drive.clientId || ops.some((o) => o.c === 'meta' && o.id === 'drive') || !ops.some((o) => o.c === 'meta' && own(o.id))) return baseTrack(st, ops, now);
    return [...ops, E.putMeta('drive', { ...drive, changedAt: now })];
  };

  const api = { SECTIONS, MODES, PRESETS, CATEGORIES, catOf, RANGES, MAX_IMAGE_CHARS, MAX_IMAGES, MAX_TOTAL_CHARS, defaults, readSlot, withSource, readAppearance, appearanceOf, imagesOf, readImage, imageId, isImageId, isImageData, resolve, usesImage, swapImage, rgb, lum, ratio, over, paint, worstPixel, minAlpha, exportPart, importOps };
  root.BT.Look = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
