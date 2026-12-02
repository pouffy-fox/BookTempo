/* BookTempo — sauvegarde sur Google Drive (version installable uniquement).
   Le jeton d'accès Google reste en mémoire : il n'est ni enregistré ni exporté. Portée « drive.file » :
   BookTempo ne voit que les fichiers qu'elle a créés. */
(function (root) {
  'use strict';
  const { E, App } = root.BT;
  const { esc, today, plural } = root.BT.U;
  const ART = App.ENV === 'artifact';
  const SCOPE = 'https://www.googleapis.com/auth/drive.file';
  const GIS = 'https://accounts.google.com/gsi/client';
  const API = 'https://www.googleapis.com/drive/v3/files';
  const UPLOAD = 'https://www.googleapis.com/upload/drive/v3/files';
  const FOLDER = 'application/vnd.google-apps.folder';
  const KEEP = 30, MULTIPART_MAX = 4.5e6;
  const CLIENT_ID = /^[\w-]+\.apps\.googleusercontent\.com$/;
  const COUNTED = ['books', 'cycles', 'sessions'];
  let token = null, script = null, running = null, timer = 0;

  const fail = (code, message) => Object.assign(new Error(message), { code });
  const conf = () => (!ART && App.st.meta.drive) || null;
  const connected = () => !!token && !!conf() && token.clientId === conf().clientId && Date.now() < token.until;
  const canAuto = () => !!conf() && conf().auto && connected() && navigator.onLine !== false;

  /* ---------- Connexion Google ---------- */
  const libraryReady = () => !!(root.google && root.google.accounts && root.google.accounts.oauth2);
  function loadLibrary() {
    if (libraryReady()) return Promise.resolve();
    if (!script) script = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      const no = () => { script = null; s.remove(); reject(fail('offline', 'Impossible de joindre Google. Vérifiez la connexion Internet.')); };
      s.src = GIS; s.async = true; s.onerror = no; s.onload = () => (libraryReady() ? resolve() : no());
      document.head.appendChild(s);
    });
    return script;
  }
  /* À appeler directement depuis un toucher : Google ouvre une fenêtre. */
  function connect() {
    const clientId = conf().clientId;
    const ask = () => new Promise((resolve, reject) => {
      root.google.accounts.oauth2.initTokenClient({
        client_id: clientId, scope: SCOPE,
        callback: (r) => {
          if (!r || r.error || !r.access_token) return reject(fail('auth', r && r.error === 'access_denied' ? 'Autorisation refusée dans la fenêtre Google.' : `Google a refusé la connexion (${(r && r.error) || 'réponse vide'}).`));
          if (!String(r.scope || '').split(' ').includes(SCOPE)) return reject(fail('auth', 'L’accès à Drive n’a pas été accordé. Recommencez et cochez cette autorisation.'));
          token = { value: r.access_token, clientId, until: Date.now() + (Number(r.expires_in) || 3600) * 1000 - 60000 };
          resolve();
        },
        error_callback: (e) => reject(fail('auth', e && e.type === 'popup_failed_to_open' ? 'La fenêtre Google ne s’est pas ouverte. Touchez de nouveau le bouton.'
          : e && e.type === 'popup_closed' ? 'La fenêtre Google a été fermée avant la fin.' : 'Connexion Google impossible. Vérifiez l’identifiant client et l’adresse autorisée.')),
      }).requestAccessToken();
    });
    return libraryReady() ? ask() : loadLibrary().then(ask);
  }

  /* ---------- Requêtes Drive ---------- */
  async function call(url, init = {}) {
    if (!token) throw fail('auth', 'Connexion Google nécessaire.');
    const { timeout = 30000, ...options } = init;
    let r;
    try { r = await fetch(url, { ...options, cache: 'no-store', headers: { ...options.headers, Authorization: 'Bearer ' + token.value }, signal: AbortSignal.timeout(timeout) }); }
    catch { throw fail('offline', 'Google Drive ne répond pas. Vérifiez la connexion puis réessayez.'); }
    if (r.ok) return r;
    if (r.status === 401) { token = null; throw fail('auth', 'La connexion Google a expiré. Touchez de nouveau le bouton.'); }
    const body = await r.json().catch(() => null);
    const info = (body && body.error) || {};
    const reason = (info.errors && info.errors[0] && info.errors[0].reason) || info.status || '';
    const known = { accessNotConfigured: 'L’API Google Drive n’est pas activée dans votre projet Google Cloud (étape 2 du guide).', storageQuotaExceeded: 'Votre Google Drive est plein.' };
    throw fail('http', known[reason] || `Google Drive a renvoyé une erreur (${r.status}${reason ? ', ' + reason : ''}).`);
  }
  const mark = (value) => `appProperties has { key='booktempo' and value='${value}' }`;
  async function search(query, extra) {
    const p = new URLSearchParams({ q: query + ' and trashed=false', fields: 'files(id,name,modifiedTime,appProperties)', pageSize: '100', spaces: 'drive', ...extra });
    return (await (await call(`${API}?${p}`)).json()).files || [];
  }
  const listBackups = () => search(mark('backup'), { orderBy: 'modifiedTime desc' });
  const json = (method, body) => ({ method, headers: { 'Content-Type': 'application/json; charset=UTF-8' }, body: JSON.stringify(body) });
  async function folderId() {
    const found = await search(`mimeType='${FOLDER}' and ${mark('folder')}`);
    if (found[0]) return found[0].id;
    return (await (await call(`${API}?fields=id`, json('POST', { name: 'BookTempo sauvegardes', mimeType: FOLDER, appProperties: { booktempo: 'folder' } }))).json()).id;
  }
  async function send(id, meta, blob) {
    const url = UPLOAD + (id ? '/' + encodeURIComponent(id) : ''), method = id ? 'PATCH' : 'POST';
    if (blob.size <= MULTIPART_MAX) {
      const b = 'booktempo' + Math.random().toString(36).slice(2);
      const head = 'Content-Type: application/json; charset=UTF-8\r\n\r\n';
      const body = new Blob([`--${b}\r\n${head}${JSON.stringify(meta)}\r\n--${b}\r\n${head}`, blob, `\r\n--${b}--`]);
      return (await call(`${url}?uploadType=multipart&fields=id,size`, { method, headers: { 'Content-Type': `multipart/related; boundary=${b}` }, body, timeout: 90000 })).json();
    }
    const start = json(method, meta);
    Object.assign(start.headers, { 'X-Upload-Content-Type': 'application/json', 'X-Upload-Content-Length': String(blob.size) });
    const session = (await call(`${url}?uploadType=resumable&fields=id,size`, start)).headers.get('Location');
    if (!session) throw fail('http', 'Google Drive n’a pas accepté l’envoi. Réessayez.');
    return (await call(session, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: blob, timeout: 300000 })).json();
  }

  /* ---------- Sauvegarde ---------- */
  async function upload() {
    const st = App.st, takenAt = Date.now(), day = today();
    if (!Object.keys(st.books).length) throw fail('empty', 'La bibliothèque est vide : rien à sauvegarder. Les sauvegardes déjà sur Drive restent intactes.');
    const blob = new Blob([App.exportText()], { type: 'application/json' });
    const counts = Object.fromEntries(COUNTED.map((k) => [k, Object.keys(st[k]).length]));
    counts.images = root.BT.Look.imagesOf(st).length;
    const install = conf().installId;
    /* Le fichier du jour n'est réécrit que s'il vient de cet appareil et que rien n'a diminué :
       une suppression ou une réinstallation crée un nouveau fichier au lieu d'écraser l'ancien. */
    const same = (await listBackups()).find((f) => {
      const p = f.appProperties || {};
      return p.day === day && p.install === install && Object.keys(counts).every((k) => counts[k] >= Number(p[k] || 0));
    });
    const meta = {
      name: same ? same.name : `booktempo-${day}_${E.timeStr(takenAt).replace(':', 'h')}.json`,
      appProperties: { booktempo: 'backup', day, install, ...Object.fromEntries(Object.keys(counts).map((k) => [k, String(counts[k])])) },
      ...(same ? {} : { parents: [await folderId()], mimeType: 'application/json' }),
    };
    const sent = await send(same && same.id, meta, blob);
    if (Number(sent.size) !== blob.size) throw fail('http', 'Le fichier reçu par Drive est incomplet. Réessayez.');
    if (conf()) await App.commit([E.putMeta('drive', { ...conf(), lastAt: takenAt, lastName: meta.name, error: '' })], { render: false });
    await prune().catch((e) => console.warn(e));
  }
  /* Garde les 30 fichiers les plus récents (et toujours le plus fourni) ; les autres vont à la corbeille de Drive. */
  async function prune() {
    const files = await listBackups();
    if (files.length <= KEEP) return;
    const size = (f) => Number((f.appProperties || {}).sessions || 0);
    const fullest = files.reduce((a, b) => (size(b) > size(a) ? b : a));
    for (const f of files.slice(KEEP)) if (f !== fullest) await call(`${API}/${encodeURIComponent(f.id)}`, json('PATCH', { trashed: true }));
  }
  function backup() {
    if (!running) running = upload().finally(() => { running = null; });
    return running;
  }
  /* Ne redessine que les écrans qui affichent l'état Drive, jamais pendant une saisie. */
  function refresh() {
    const typing = document.activeElement && document.activeElement.matches('input:not([type="checkbox"]), textarea');
    if (['accueil', 'reglages'].includes(App.route.name) && !typing && !document.querySelector('dialog[open]')) App.render();
  }
  async function remember(error) {
    if (conf() && error.code !== 'empty') await App.commit([E.putMeta('drive', { ...conf(), error: error.message })], { render: false });
  }
  function schedule(delay = 4000) {
    clearTimeout(timer);
    if (canAuto()) timer = setTimeout(async () => {
      if (!canAuto() || !E.drivePending(App.st)) return;
      try { await backup(); if (E.drivePending(App.st)) schedule(); } catch (e) { console.warn(e); await remember(e); }
      refresh();
    }, delay);
  }
  App.afterCommit = (ops) => { if (ops.some((o) => o.c !== 'meta' || ['goals', 'appearance'].includes(o.id) || root.BT.Look.isImageId(o.id))) schedule(); };
  if (!ART) root.addEventListener('online', () => schedule(1000));
  /* Après une importation, les prochains envois créent de nouveaux fichiers sans réécrire les précédents. */
  App.afterImport = () => { if (conf()) App.commit([E.putMeta('drive', { ...conf(), installId: E.uid('i') })], { render: false }); };

  App.actions['drive-backup'] = async (el) => {
    el.disabled = true;
    try {
      if (!connected()) await connect();
      App.toast('Envoi vers Google Drive…');
      await backup();
      if (E.drivePending(App.st)) await backup(); /* un envoi précédent était peut-être déjà en route */
      App.toast('Sauvegarde enregistrée sur Google Drive.');
    } catch (e) { console.warn(e); App.toast(e.message, true); await remember(e); }
    el.disabled = false;
    refresh();
  };
  App.actions['drive-restore'] = async (el) => {
    el.disabled = true;
    try {
      if (!connected()) await connect();
      const files = await listBackups();
      if (!files.length) App.toast('Aucune sauvegarde BookTempo trouvée sur ce Drive.', true);
      else {
        const line = (f) => {
          const p = f.appProperties || {};
          return `<button type="button" class="row" data-file="${esc(f.id)}"><span class="grow"><strong>${esc(new Date(f.modifiedTime).toLocaleString('fr-FR', { dateStyle: 'long', timeStyle: 'short' }))}</strong><span class="sub">${plural(Number(p.books || 0), 'livre')} · ${plural(Number(p.sessions || 0), 'session')}${Number(p.images) > 0 ? ' · ' + plural(Number(p.images), 'image de fond', 'images de fond') : ''}</span></span></button>`;
        };
        const sheet = App.sheet('Restaurer depuis Drive', `<p class="muted">Choisissez une sauvegarde. Rien ne change avant votre confirmation à l’écran suivant.</p><div class="menu-list">${files.map(line).join('')}</div>`);
        sheet.body.onclick = async (ev) => {
          const b = ev.target.closest('[data-file]');
          if (!b || b.disabled) return;
          b.disabled = true;
          try {
            const text = await (await call(`${API}/${encodeURIComponent(b.dataset.file)}?alt=media`, { timeout: 90000 })).text();
            let data;
            try { data = JSON.parse(text); } catch { throw fail('http', 'Ce fichier Drive est illisible. Choisissez-en un autre.'); }
            sheet.close();
            App.applyImport(data);
          } catch (e) { b.disabled = false; App.toast(e.message, true); }
        };
      }
    } catch (e) { console.warn(e); App.toast(e.message, true); }
    el.disabled = false;
  };
  App.actions['drive-save'] = async () => {
    const clientId = document.getElementById('drive-client').value.trim();
    if (!CLIENT_ID.test(clientId)) return App.toast('Identifiant incorrect : il se termine par « .apps.googleusercontent.com ».', true);
    document.activeElement.blur();
    if (await App.commit([E.putMeta('drive', { clientId, auto: true, installId: E.uid('i'), lastAt: null, changedAt: null, error: '' })])) {
      loadLibrary().catch(() => {});
      App.toast('Identifiant enregistré. Touchez maintenant « Sauvegarder sur Drive ».');
    }
  };
  App.changes['drive-auto'] = async (el) => { if (await App.commit([E.putMeta('drive', { ...conf(), auto: el.checked })])) schedule(500); };
  App.actions['drive-disconnect'] = async () => {
    if (!(await App.confirm('Dissocier Google Drive ? Les fichiers déjà sauvegardés restent sur votre Drive et vos données restent sur ce téléphone.', { ok: 'Dissocier' }))) return;
    clearTimeout(timer);
    if (connected()) { try { root.google.accounts.oauth2.revoke(token.value, () => {}); } catch (e) { console.warn(e); } }
    token = null;
    await App.commit([E.del('meta', 'drive')]);
  };
  App.actions['drive-origin'] = async () => {
    try { await navigator.clipboard.writeText(location.origin); App.toast('Adresse copiée.'); } catch { App.toast('Appuyez longuement sur l’adresse pour la copier.', true); }
  };

  /* ---------- Affichage ---------- */
  const link = (url, text) => `<a href="${url}" target="_blank" rel="noopener">${text}</a>`;
  function guide() {
    return `<ol class="guide">
      <li>Ouvrez ${link('https://console.cloud.google.com/auth/overview', 'la console Google Cloud')} avec votre compte Google, puis touchez « Get started » (Commencer). Donnez le nom « BookTempo » et votre adresse e-mail. Si le mode « Personal » (réservé à votre seul compte) est proposé, choisissez-le : ce choix est définitif. Sinon choisissez « External », puis, dans « Audience », touchez « Publish app ».</li>
      <li>Dans le même projet, ouvrez ${link('https://console.cloud.google.com/apis/library/drive.googleapis.com', 'Google Drive API')} et touchez « Enable » (Activer).</li>
      <li>Menu « Clients » → créer un client de type « Web application » (s’il a déjà été créé à l’étape 1, ouvrez-le). Dans « Authorized JavaScript origins », ajoutez exactement l’adresse ci-dessous, puis enregistrez. Une case « AI-powered agent » peut rester décochée.</li>
      <li>Copiez le « Client ID » (il se termine par .apps.googleusercontent.com) et collez-le ici. Le « Client secret » ne sert pas : ne le collez nulle part.</li>
      <li>La prise en compte par Google peut demander de quelques minutes à quelques heures.</li></ol>`;
  }
  App.driveSection = () => {
    if (ART) return '<section><h2>Google Drive</h2><p class="sub">La sauvegarde Google Drive n’est pas possible dans un Artifact. Elle fonctionne dans la version installable.</p></section>';
    const c = conf();
    if (!c) return `<section><h2>Google Drive</h2><p>Gardez une copie de vos données sur votre Google Drive. Il faut d’abord créer un identifiant Google, une seule fois.</p>
      <details><summary>Comment créer l’identifiant</summary>${guide()}</details>
      <p class="sub">Adresse à autoriser :</p><code class="code" id="drive-origin">${esc(location.origin)}</code><button class="btn link" data-act="drive-origin">Copier l’adresse</button>
      <label class="field"><span>Identifiant client Google</span><input id="drive-client" autocomplete="off" autocapitalize="none" spellcheck="false" placeholder="…apps.googleusercontent.com"></label>
      <button class="btn primary" data-act="drive-save">Enregistrer l’identifiant</button></section>`;
    const pending = E.drivePending(App.st);
    return `<section><h2>Google Drive</h2>
      <p id="drive-status">${c.lastAt ? `Dernière sauvegarde sur Drive : <strong>${esc(new Date(c.lastAt).toLocaleString('fr-FR'))}</strong>.` : 'Aucune sauvegarde envoyée pour le moment.'}${pending && c.lastAt ? ' Des changements plus récents attendent.' : ''}</p>
      ${c.error ? `<p class="note bad">${esc(c.error)}</p>` : ''}
      <div class="actions"><button class="btn primary" data-act="drive-backup">Sauvegarder sur Drive</button><button class="btn ghost" data-act="drive-restore">Restaurer depuis Drive</button></div>
      <label class="check"><input type="checkbox" id="drive-auto" data-change="drive-auto" ${c.auto ? 'checked' : ''}>Envoyer automatiquement tant que la connexion Google est active</label>
      <p class="sub">La connexion Google est temporaire : après la fermeture de l’application ou au bout d’environ une heure, un toucher sur « Sauvegarder sur Drive » est de nouveau nécessaire. Les fichiers vont dans le dossier « BookTempo sauvegardes » (30 conservés).</p>
      <details><summary>En cas de problème</summary>${guide()}<code class="code">${esc(location.origin)}</code><p class="sub">Si la fenêtre Google ne revient pas à l’application installée, ouvrez la même adresse dans Chrome et sauvegardez depuis là.</p></details>
      <button class="btn link danger-text" data-act="drive-disconnect">Dissocier Google Drive</button></section>`;
  };
  App.driveNote = () => {
    const c = conf();
    if (!c || !E.drivePending(App.st) || running || (canAuto() && !c.error)) return '';
    return `<div class="note" id="drive-note"><strong>Sauvegarde Drive en attente.</strong> ${esc(c.error || 'Vos derniers changements ne sont pas encore sur Drive.')}<div class="actions"><button class="btn small primary" data-act="drive-backup">Sauvegarder sur Drive</button></div></div>`;
  };
  const ready = App.ready;
  App.ready = function () { ready.call(App); if (conf()) loadLibrary().catch(() => {}); };
})(typeof globalThis !== 'undefined' ? globalThis : this);
