/* BookTempo — recherche de livres : Open Library, catalogue BnF, Google Books. */
(function (root) {
  'use strict';
  const E = root.BT && root.BT.E ? root.BT.E : require('./engine.js');

  const SOURCES = { ol: 'Open Library', bnf: 'BnF', google: 'Google Books' };
  const FIELDS = ['title', 'authors', 'cover', 'pages', 'isbn', 'genres', 'summary', 'publisher', 'publishedDate', 'series', 'volume'];
  const blank = (source) => ({ source, title: '', authors: [], cover: '', pages: null, isbn: '', genres: [], summary: '', publisher: '', publishedDate: '', series: '', volume: '' });
  const https = (u) => String(u || '').replace(/^http:\/\//i, 'https://');
  const stripHtml = (s) => String(s || '').replace(/<br\s*\/?>|<\/p>/gi, '\n').replace(/<[^>]+>/g, '').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').trim();
  const pickIsbn = (arr) => {
    const c = (arr || []).map(E.cleanIsbn).filter(E.isbnValid);
    return c.find((x) => /^9782|^97910/.test(x)) || c.find((x) => x.length === 13) || c[0] || '';
  };

  /* « Harry Potter -- 2 », « La saga, tome 3 », « Titre (Tome 4) » */
  function parseSeries(raw) {
    const s = String(raw || '').trim();
    const m = s.match(/^(.*?)[\s,;:(\-–—.]*(?:\btomes?\b|\bt\.|\bvol(?:ume)?\.?|#|\bbook\b|--|;)\s*([0-9]{1,3}(?:[.,]5)?|[IVXL]{1,6})\)?\s*$/i);
    if (m) return { series: m[1].replace(/[\s,;:(\-–—]+$/, ''), volume: m[2] };
    return { series: s, volume: '' };
  }

  async function getJson(url, asText, timeoutMs = 12000) {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const r = await fetch(url, { signal: ctrl.signal });
      if (!r.ok) { const e = new Error('HTTP ' + r.status); e.status = r.status; throw e; }
      return await (asText ? r.text() : r.json());
    } finally { clearTimeout(t); }
  }
  function explain(source, e) {
    const n = SOURCES[source];
    if (e && e.status === 429) return source === 'google' ? 'Google Books : quota dépassé. Vous pouvez ajouter une clé API gratuite dans les réglages.' : `${n} reçoit trop de demandes. Réessayez dans une minute.`;
    if (e && (e.status === 400 || e.status === 403) && source === 'google') return 'Google Books a refusé la demande (vérifiez la clé API dans les réglages).';
    if (e && e.status) return `${n} est indisponible (erreur ${e.status}).`;
    if (e && e.name === 'AbortError') return `${n} met trop de temps à répondre.`;
    return `${n} est injoignable (connexion ou service indisponible).`;
  }

  /* ---------- Open Library ---------- */
  const OL = 'https://openlibrary.org';
  const olCover = (id) => (id && id > 0 ? `https://covers.openlibrary.org/b/id/${id}-M.jpg` : '');
  const goodSubjects = (arr) => (arr || []).map((x) => (typeof x === 'string' ? x : x && x.name) || '').filter((x) => x && x.length < 40 && !/[:=]|nyt|accessible|protected|large type|in library/i.test(x)).slice(0, 3);

  function parseOlSearch(json, isbnQuery) {
    return (json.docs || []).map((d) => {
      const ed = (d.editions && d.editions.docs && d.editions.docs[0]) || {};
      const r = blank('ol');
      r.title = ed.title || d.title || '';
      r.authors = d.author_name || [];
      r.isbn = isbnQuery || pickIsbn(ed.isbn);
      r.cover = olCover(ed.cover_i || d.cover_i);
      r.publisher = (ed.publisher || [])[0] || '';
      r.publishedDate = (ed.publish_date || [])[0] || (d.first_publish_year ? String(d.first_publish_year) : '');
      r.genres = goodSubjects(d.subject);
      r.workKey = d.key;
      r.editionKey = ed.key || '';
      return r;
    }).filter((r) => r.title);
  }
  function parseOlEdition(e, base) {
    const r = blank('ol');
    r.title = [e.title, e.subtitle].filter(Boolean).join(' : ');
    r.authors = base.authors || [];
    r.isbn = pickIsbn([...(e.isbn_13 || []), ...(e.isbn_10 || [])]);
    r.cover = olCover((e.covers || []).find((c) => c > 0));
    r.pages = Number.isInteger(e.number_of_pages) && e.number_of_pages > 0 ? e.number_of_pages : null;
    r.publisher = (e.publishers || [])[0] || '';
    r.publishedDate = e.publish_date || '';
    r.genres = base.genres || [];
    if (e.series && e.series[0]) Object.assign(r, parseSeries(e.series[0]));
    r.summary = base.summary || '';
    r.workKey = base.workKey;
    r.language = ((e.languages || [])[0] || {}).key ? e.languages[0].key.split('/').pop() : '';
    r.format = e.physical_format || '';
    return r;
  }
  function parseOlData(json, isbn) {
    const d = json['ISBN:' + isbn];
    if (!d) return [];
    const r = blank('ol');
    r.title = [d.title, d.subtitle].filter(Boolean).join(' : ');
    r.authors = (d.authors || []).map((a) => a.name);
    r.isbn = isbn;
    r.cover = (d.cover && (d.cover.medium || d.cover.large)) || '';
    r.pages = d.number_of_pages > 0 ? d.number_of_pages : null;
    r.publisher = ((d.publishers || [])[0] || {}).name || '';
    r.publishedDate = d.publish_date || '';
    r.genres = goodSubjects(d.subjects);
    return r.title ? [r] : [];
  }

  async function searchOl(q, type) {
    if (type === 'isbn') return parseOlData(await getJson(`${OL}/api/books?bibkeys=ISBN:${q}&format=json&jscmd=data`), q);
    const param = type === 'title' ? 'title' : type === 'author' ? 'author' : 'q';
    const fields = 'key,title,author_name,cover_i,first_publish_year,subject,editions,editions.key,editions.title,editions.isbn,editions.publisher,editions.cover_i,editions.publish_date';
    return parseOlSearch(await getJson(`${OL}/search.json?${param}=${encodeURIComponent(q)}&lang=fr&limit=15&fields=${fields}`));
  }
  async function olDescription(workKey) {
    if (!/^\/works\/OL\w+W$/.test(workKey || '')) return '';
    try {
      const w = await getJson(`${OL}${workKey}.json`, false, 8000);
      return stripHtml(typeof w.description === 'string' ? w.description : (w.description && w.description.value) || '');
    } catch { return ''; }
  }
  async function olEditions(base) {
    const json = await getJson(`${OL}${base.workKey}/editions.json?limit=100`);
    const list = (json.entries || []).map((e) => parseOlEdition(e, base)).filter((r) => r.title);
    const score = (r) => (/^fre/.test(r.language) ? 8 : 0) + (r.isbn ? 4 : 0) + (r.pages ? 2 : 0) + (r.cover ? 1 : 0);
    return list.sort((a, b) => score(b) - score(a));
  }

  /* ---------- BnF (SRU, UNIMARC) ---------- */
  function parseBnf(xmlText, Parser) {
    const doc = new (Parser || root.DOMParser)().parseFromString(xmlText, 'application/xml');
    const all = (el, name) => Array.from(el.getElementsByTagNameNS('*', name));
    return all(doc, 'record').filter((rec) => Array.from(rec.childNodes).some((n) => n.localName === 'datafield')).map((rec) => {
      const fields = (tag) => all(rec, 'datafield').filter((f) => f.getAttribute('tag') === tag);
      const subs = (f, code) => all(f, 'subfield').filter((s) => s.getAttribute('code') === code).map((s) => s.textContent.replace(/[\u0088\u0089\u0098\u009c]/g, '').trim());
      const first = (tag, code) => { for (const f of fields(tag)) { const v = subs(f, code)[0]; if (v) return v; } return ''; };
      const r = blank('bnf');
      r.title = [first('200', 'a'), first('200', 'e')].filter(Boolean).join(' : ');
      r.authors = ['700', '701'].flatMap((t) => fields(t).filter((f) => { const role = subs(f, '4')[0]; return !role || role === '070'; })
        .map((f) => [subs(f, 'b')[0], subs(f, 'a')[0]].filter(Boolean).join(' ')));
      if (!r.authors.length && first('200', 'f')) r.authors = [first('200', 'f')];
      r.isbn = pickIsbn(fields('010').flatMap((f) => subs(f, 'a')).concat(first('073', 'a')));
      r.publisher = first('214', 'c') || first('210', 'c');
      r.publishedDate = (first('214', 'd') || first('210', 'd')).replace(/[^\d-]/g, '').slice(0, 10).replace(/-+$/, '');
      const m = first('215', 'a').match(/(\d{1,5})\s*(?:p\.|pages?\b)/i);
      r.pages = m ? Number(m[1]) : null;
      r.series = first('461', 't') || first('225', 'a');
      r.volume = (first('461', 'v') || first('225', 'v')).replace(/^\D*?(?=\d|[IVXL]+$)/i, '').slice(0, 10);
      r.summary = first('330', 'a');
      r.genres = [...new Set(fields('608').flatMap((f) => subs(f, 'a')).concat(fields('606').flatMap((f) => subs(f, 'a'))))].slice(0, 3);
      return r;
    }).filter((r) => r.title);
  }
  async function searchBnf(q, type) {
    const term = q.replace(/["\\]/g, ' ').trim();
    const query = type === 'isbn' ? `bib.isbn adj "${term}"`
      : `${type === 'title' ? 'bib.title' : type === 'author' ? 'bib.author' : 'bib.anywhere'} all "${term}" and bib.doctype any "a"`;
    const xml = await getJson(`https://catalogue.bnf.fr/api/SRU?version=1.2&operation=searchRetrieve&query=${encodeURIComponent(query)}&recordSchema=unimarcXchange&maximumRecords=15`, true);
    return parseBnf(xml);
  }

  /* ---------- Google Books ---------- */
  function parseGoogle(json) {
    return (json.items || []).map((it) => {
      const v = it.volumeInfo || {};
      const r = blank('google');
      r.title = [v.title, v.subtitle].filter(Boolean).join(' : ');
      r.authors = v.authors || [];
      r.isbn = pickIsbn((v.industryIdentifiers || []).filter((x) => /ISBN/.test(x.type)).map((x) => x.identifier));
      r.cover = https(v.imageLinks && (v.imageLinks.thumbnail || v.imageLinks.smallThumbnail)).replace('&edge=curl', '');
      r.pages = v.pageCount > 0 ? v.pageCount : null;
      r.publisher = v.publisher || '';
      r.publishedDate = v.publishedDate || '';
      r.genres = (v.categories || []).slice(0, 3);
      r.summary = stripHtml(v.description);
      const t = String(v.title || '').match(/^(.*?)\s*[(,–-]\s*(?:tome|t\.)\s*(\d+)\)?/i);
      if (t) { r.series = t[1]; r.volume = t[2]; }
      if (v.seriesInfo && v.seriesInfo.bookDisplayNumber) r.volume = String(v.seriesInfo.bookDisplayNumber);
      return r;
    }).filter((r) => r.title);
  }
  async function searchGoogle(q, type, key) {
    const term = type === 'isbn' ? 'isbn:' + q : type === 'title' ? 'intitle:' + q : type === 'author' ? 'inauthor:' + q : q;
    return parseGoogle(await getJson(`https://www.googleapis.com/books/v1/volumes?q=${encodeURIComponent(term)}&maxResults=15&printType=books${key ? '&key=' + encodeURIComponent(key) : ''}`));
  }

  /* Complète les champs vides d'une fiche avec ceux d'autres sources (même ISBN uniquement). */
  function merge(base, others) {
    const out = { ...base };
    for (const o of others) {
      for (const f of FIELDS) {
        const empty = Array.isArray(out[f]) ? !out[f].length : !out[f];
        const has = Array.isArray(o[f]) ? o[f].length : o[f];
        if (empty && has) out[f] = o[f];
      }
      if (!out.workKey && o.workKey) out.workKey = o.workKey;
    }
    return out;
  }

  /* Interroge les trois sources en parallèle et signale celles qui échouent. */
  async function search(query, type, opts = {}) {
    let q = String(query || '').trim();
    if (!q) return { results: [], errors: ['Saisissez un titre, un auteur ou un ISBN.'] };
    const digits = E.cleanIsbn(q);
    if (type !== 'isbn' && /^[\d\s\-xX]+$/.test(q) && (digits.length === 10 || digits.length === 13)) type = 'isbn';
    if (type === 'isbn') {
      if (!E.isbnValid(q)) return { results: [], errors: ['ISBN invalide : vérifiez les 10 ou 13 chiffres.'] };
      q = E.toIsbn13(q);
    }
    const jobs = [['bnf', searchBnf(q, type)], ['ol', searchOl(q, type)], ['google', searchGoogle(q, type, opts.googleKey)]];
    const settled = await Promise.allSettled(jobs.map((j) => j[1]));
    const errors = [], bySource = [];
    settled.forEach((s, i) => { if (s.status === 'fulfilled') bySource.push(s.value); else errors.push(explain(jobs[i][0], s.reason)); });
    let results = [];
    const max = Math.max(0, ...bySource.map((x) => x.length));
    for (let i = 0; i < max; i++) for (const l of bySource) if (l[i]) results.push(l[i]);
    if (type === 'isbn' && results.length > 1) {
      results = results.map((r) => ({ ...r, isbn: r.isbn || q }));
      results = [{ ...merge(results[0], results.slice(1)), combined: true }, ...results];
    }
    return { results, errors, type, query: q, allFailed: errors.length === jobs.length };
  }

  /* Après le choix d'un résultat : complète ce qui manque, sans écraser ce qui est connu. */
  async function enrich(result, opts = {}) {
    let r = { ...result };
    if (r.source === 'ol' && !r.pages && /^\/books\/OL\w+M$/.test(r.editionKey || '')) {
      try { const e = parseOlEdition(await getJson(`${OL}${r.editionKey}.json`, false, 8000), r); r = merge(r, [e]); } catch { /* facultatif */ }
    }
    const missing = !r.pages || !r.summary || !r.cover || !r.genres.length;
    if (missing && E.isbnValid(r.isbn) && !r.combined) {
      const found = await search(r.isbn, 'isbn', opts);
      r = merge(r, found.results);
    }
    if (!r.summary && r.workKey) r.summary = await olDescription(r.workKey);
    return r;
  }

  const api = { SOURCES, search, enrich, olDescription, olEditions, parseSeries, parseOlSearch, parseOlData, parseOlEdition, parseGoogle, parseBnf, merge };
  root.BT = root.BT || {};
  root.BT.Books = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
