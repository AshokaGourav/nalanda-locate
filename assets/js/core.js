/*!
 * NALANDA Locate — shared core: utilities, config storage, lookup engine, validator.
 */
(function (root) {
  'use strict';
  var Locate = root.Locate = root.Locate || {};
  var CN = Locate.CN;

  /* ------------------------------------------------------------------ util */
  var U = {};

  U.h = function (tag, attrs) {
    var el = document.createElement(tag);
    if (attrs) {
      for (var k in attrs) {
        if (!Object.prototype.hasOwnProperty.call(attrs, k)) continue;
        var v = attrs[k];
        if (v == null || v === false) continue;
        if (k === 'class') el.className = v;
        else if (k === 'text') el.textContent = v;
        else if (k === 'style' && typeof v === 'object') {
          for (var p in v) if (v[p] != null) el.style.setProperty(p, v[p]);
        } else if (k === 'dataset') {
          for (var d in v) if (v[d] != null) el.dataset[d] = v[d];
        } else if (k.indexOf('on') === 0 && typeof v === 'function') {
          el.addEventListener(k.slice(2).toLowerCase(), v);
        } else if (k === 'value' || k === 'checked' || k === 'selected' || k === 'disabled' || k === 'readOnly' || k === 'hidden' || k === 'multiple') {
          el[k] = v;
        } else {
          el.setAttribute(k, v === true ? '' : String(v));
        }
      }
    }
    for (var i = 2; i < arguments.length; i++) U.append(el, arguments[i]);
    return el;
  };

  U.append = function (el, c) {
    if (c == null || c === false) return el;
    if (Array.isArray(c)) { c.forEach(function (x) { U.append(el, x); }); return el; }
    el.appendChild(c.nodeType ? c : document.createTextNode(String(c)));
    return el;
  };

  U.clear = function (el) { while (el && el.firstChild) el.removeChild(el.firstChild); return el; };
  U.$ = function (sel, rootEl) { return (rootEl || document).querySelector(sel); };
  U.$$ = function (sel, rootEl) { return Array.prototype.slice.call((rootEl || document).querySelectorAll(sel)); };

  U.uid = function (prefix) {
    return (prefix || 'id') + '_' + Date.now().toString(36).slice(-4) + Math.random().toString(36).slice(2, 7);
  };

  U.clamp = function (v, a, b) { return Math.max(a, Math.min(b, v)); };
  U.round = function (v, n) { var f = Math.pow(10, n == null ? 4 : n); return Math.round(v * f) / f; };

  U.debounce = function (fn, ms) {
    var t;
    return function () {
      var args = arguments, self = this;
      clearTimeout(t);
      t = setTimeout(function () { fn.apply(self, args); }, ms);
    };
  };

  // Query-string and hash parameters, lower-cased keys.
  U.params = function () {
    var out = {};
    function read(str) {
      if (!str) return;
      str.replace(/^[?#]/, '').split('&').forEach(function (pair) {
        if (!pair) return;
        var i = pair.indexOf('=');
        var k = decodeURIComponent((i < 0 ? pair : pair.slice(0, i)).replace(/\+/g, ' ')).toLowerCase().trim();
        var v = i < 0 ? '' : decodeURIComponent(pair.slice(i + 1).replace(/\+/g, ' '));
        if (k) out[k] = v;
      });
    }
    try { read(location.search); } catch (e) { /* ignore */ }
    try { if (location.hash.indexOf('=') > 0) read(location.hash); } catch (e) { /* ignore */ }
    return out;
  };

  U.first = function (obj, keys) {
    for (var i = 0; i < keys.length; i++) {
      var v = obj[keys[i]];
      if (v != null && String(v).trim() !== '') return String(v).trim();
    }
    return '';
  };

  // Only same-site paths, http(s) and raster data URIs may be used as image sources.
  U.safeUrl = function (u) {
    u = String(u || '').trim();
    if (!u) return '';
    if (/^data:image\/(png|jpe?g|gif|webp);base64,/i.test(u)) return u;
    if (/^https?:\/\//i.test(u)) return u;
    if (/^[a-z][a-z0-9+.\-]*:/i.test(u)) return '';
    if (/^\/\//.test(u)) return '';
    return u;
  };

  U.safeColor = function (c, fallback) {
    c = String(c || '').trim();
    return /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(c) ? c : fallback;
  };

  function hexToRgb(hex) {
    hex = String(hex).replace('#', '');
    if (hex.length === 3) hex = hex.split('').map(function (x) { return x + x; }).join('');
    var n = parseInt(hex, 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }
  U.hexToRgb = hexToRgb;

  U.mix = function (a, b, t) {
    var x = hexToRgb(a), y = hexToRgb(b);
    var r = x.map(function (v, i) { return Math.round(v + (y[i] - v) * t); });
    return '#' + r.map(function (v) { return ('0' + v.toString(16)).slice(-2); }).join('');
  };

  U.luminance = function (hex) {
    var c = hexToRgb(hex).map(function (v) {
      v /= 255;
      return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
    });
    return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  };

  U.textOn = function (hex) { return U.luminance(hex) > 0.42 ? '#13222E' : '#FFFFFF'; };

  U.fmtDate = function (iso) {
    if (!iso) return '';
    var d = new Date(iso);
    if (isNaN(d.getTime())) return String(iso);
    return d.toLocaleString(undefined, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  };

  U.download = function (filename, content, mime) {
    try {
      var blob = content instanceof Blob ? content : new Blob([content], { type: mime || 'text/plain;charset=utf-8' });
      var url = URL.createObjectURL(blob);
      var a = U.h('a', { href: url, download: filename });
      document.body.appendChild(a);
      a.click();
      setTimeout(function () { URL.revokeObjectURL(url); a.remove(); }, 1500);
      return true;
    } catch (e) { return false; }
  };

  U.copy = function (text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      return navigator.clipboard.writeText(text).then(function () { return true; }, function () { return fallback(); });
    }
    return Promise.resolve(fallback());
    function fallback() {
      try {
        var ta = U.h('textarea', { readOnly: true, 'aria-hidden': 'true', class: 'sr-only' });
        ta.value = text;
        document.body.appendChild(ta);
        ta.select();
        var ok = document.execCommand('copy');
        ta.remove();
        return ok;
      } catch (e) { return false; }
    }
  };

  U.toast = function (msg, kind) {
    var host = document.getElementById('toasts');
    if (!host) {
      host = U.h('div', { id: 'toasts', class: 'toasts', role: 'status', 'aria-live': 'polite' });
      document.body.appendChild(host);
    }
    var el = U.h('div', { class: 'toast toast--' + (kind || 'info') }, msg);
    host.appendChild(el);
    setTimeout(function () { el.classList.add('is-leaving'); }, 3600);
    setTimeout(function () { el.remove(); }, 4100);
  };

  U.slug = function (s) {
    return String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 32);
  };

  U.norm = function (s) { return String(s == null ? '' : s).toLowerCase().replace(/\s+/g, ' ').trim(); };

  // CSV (RFC 4180) parse / build — used for rack-range import/export.
  U.parseCSV = function (text) {
    text = String(text || '').replace(/^﻿/, '');
    // Excel in some regions saves with semicolons; pick the delimiter from the header line.
    var head = text.split(/\r?\n/)[0] || '';
    var delim = (head.split(';').length > head.split(',').length) ? ';' : (head.split('\t').length > head.split(',').length ? '\t' : ',');
    var rows = [], row = [], field = '', i = 0, q = false, c;
    while (i < text.length) {
      c = text.charAt(i);
      if (q) {
        if (c === '"') {
          if (text.charAt(i + 1) === '"') { field += '"'; i += 2; continue; }
          q = false; i++; continue;
        }
        field += c; i++; continue;
      }
      if (c === '"') { q = true; i++; continue; }
      if (c === delim) { row.push(field); field = ''; i++; continue; }
      if (c === '\r') { i++; continue; }
      if (c === '\n') { row.push(field); rows.push(row); row = []; field = ''; i++; continue; }
      field += c; i++;
    }
    if (field !== '' || row.length) { row.push(field); rows.push(row); }
    return rows.filter(function (r) { return r.some(function (x) { return String(x).trim() !== ''; }); });
  };

  U.toCSV = function (rows) {
    return '﻿' + rows.map(function (r) {
      return r.map(function (v) {
        v = v == null ? '' : String(v);
        // Neutralise spreadsheet formula injection.
        if (/^[=+\-@\t\r]/.test(v) && !/^-?\d/.test(v)) v = "'" + v;
        return /[",\n\r]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v;
      }).join(',');
    }).join('\r\n') + '\r\n';
  };

  Locate.util = U;

  /* -------------------------------------------------------------- defaults */
  var DEFAULT_PROFILE = {
    libraryName: 'NALANDA Learning Resource Centre',
    institution: 'Indian Institute of Management Jammu',
    appTitle: 'Book Locator',
    logo: '',
    primaryColor: '#0E4D64',
    accentColor: '#F2B134',
    highlightColor: '#F25C05',
    hereColor: '#1A73E8',
    helpText: 'Can’t find it? Ask at the Circulation Desk on the Ground Floor.',
    contactEmail: '',
    contactPhone: '',
    opacUrl: '',
    examples: '',
    shelvingHint: 'Books run left to right along each shelf, top shelf to bottom.',
    showQr: true,
    showPrint: true,
    showStaffLink: true,
    logUsage: true,
    defaultFloor: '',
    footerNote: '',
    kohaUrl: '',
    kohaMode: 'modal',
    kohaButton: 'Locate',
    kohaResults: true,
    kohaDone: false
  };

  var SCHEMES = [
    { id: 'ddc', name: 'Dewey Decimal (DDC)' },
    { id: 'lc', name: 'Library of Congress (LC)' },
    { id: 'generic', name: 'Alphanumeric / accession' }
  ];

  var LANDMARK_TYPES = [
    { id: 'entrance', name: 'Entrance / exit' },
    { id: 'desk', name: 'Help / circulation desk' },
    { id: 'stairs', name: 'Stairs' },
    { id: 'lift', name: 'Lift' },
    { id: 'opac', name: 'OPAC / computers' },
    { id: 'reading', name: 'Reading area' },
    { id: 'room', name: 'Room' },
    { id: 'restroom', name: 'Restroom' },
    { id: 'info', name: 'Other point of interest' }
  ];

  var PALETTE = ['#3D7EA6', '#8E5BB5', '#2E9E6A', '#C2185B', '#B7791F', '#546E7A', '#00897B', '#6D4C41', '#5C6BC0', '#7CB342'];

  function emptyConfig() {
    return {
      schema: 1,
      updatedAt: '',
      profile: JSON.parse(JSON.stringify(DEFAULT_PROFILE)),
      floors: [],
      collections: [],
      shelves: [],
      landmarks: []
    };
  }

  function num(v, d) { v = parseFloat(v); return isFinite(v) ? v : d; }
  function str(v, d) { return v == null ? (d || '') : String(v); }

  // Fill gaps so the rest of the code can trust the shape of the config.
  function normalize(raw) {
    var c = emptyConfig();
    raw = raw && typeof raw === 'object' ? raw : {};
    c.schema = 1;
    c.updatedAt = str(raw.updatedAt);
    var p = raw.profile || {};
    for (var k in DEFAULT_PROFILE) {
      if (!Object.prototype.hasOwnProperty.call(DEFAULT_PROFILE, k)) continue;
      var dv = DEFAULT_PROFILE[k];
      if (p[k] == null) continue;
      c.profile[k] = typeof dv === 'boolean' ? !!p[k] : String(p[k]);
    }
    var fseen = {};
    (Array.isArray(raw.floors) ? raw.floors : []).forEach(function (f, i) {
      if (!f) return;
      var id = str(f.id) || U.uid('fl');
      if (fseen[id]) id = U.uid('fl');
      fseen[id] = 1;
      c.floors.push({
        id: id,
        name: str(f.name, 'Floor ' + (i + 1)),
        shortName: str(f.shortName),
        image: str(f.image),
        width: Math.max(100, num(f.width, 1600)),
        height: Math.max(100, num(f.height, 1000)),
        directions: str(f.directions),
        rackStyle: /^(fill|outline|hidden)$/.test(f.rackStyle) ? f.rackStyle : 'fill',
        youAreHere: f.youAreHere && isFinite(parseFloat(f.youAreHere.x)) ? {
          x: U.clamp(num(f.youAreHere.x, 0.5), 0, 1),
          y: U.clamp(num(f.youAreHere.y, 0.5), 0, 1),
          label: str(f.youAreHere.label, 'You are here')
        } : null
      });
    });
    var cseen = {};
    (Array.isArray(raw.collections) ? raw.collections : []).forEach(function (col, i) {
      if (!col) return;
      var id = str(col.id) || U.uid('co');
      if (cseen[id]) id = U.uid('co');
      cseen[id] = 1;
      var scheme = str(col.scheme, 'ddc').toLowerCase();
      if (!/^(ddc|lc|generic)$/.test(scheme)) scheme = 'ddc';
      c.collections.push({
        id: id,
        name: str(col.name, 'Collection ' + (i + 1)),
        match: str(col.match),
        scheme: scheme,
        prefixes: str(col.prefixes),
        color: U.safeColor(col.color, PALETTE[i % PALETTE.length]),
        note: str(col.note),
        isDefault: !!col.isDefault
      });
    });
    var sseen = {};
    (Array.isArray(raw.shelves) ? raw.shelves : []).forEach(function (s) {
      if (!s) return;
      var id = str(s.id) || U.uid('sh');
      if (sseen[id]) id = U.uid('sh');
      sseen[id] = 1;
      c.shelves.push({
        id: id,
        floor: str(s.floor),
        collection: str(s.collection),
        label: str(s.label),
        side: str(s.side),
        section: str(s.section).trim(),
        levels: U.clamp(parseInt(s.levels, 10) || 0, 0, 20),
        numberFrom: s.numberFrom === 'right' ? 'right' : 'left',
        start: str(s.start),
        end: str(s.end),
        subject: str(s.subject),
        note: str(s.note),
        color: s.color ? U.safeColor(s.color, '') : '',
        x: U.clamp(num(s.x, 0.45), 0, 1),
        y: U.clamp(num(s.y, 0.45), 0, 1),
        w: U.clamp(num(s.w, 0.08), 0.002, 1),
        h: U.clamp(num(s.h, 0.03), 0.002, 1),
        unplaced: !!s.unplaced
      });
    });
    (Array.isArray(raw.landmarks) ? raw.landmarks : []).forEach(function (l) {
      if (!l) return;
      var type = str(l.type, 'info');
      if (!LANDMARK_TYPES.some(function (t) { return t.id === type; })) type = 'info';
      c.landmarks.push({
        id: str(l.id) || U.uid('lm'),
        floor: str(l.floor),
        type: type,
        label: str(l.label),
        x: U.clamp(num(l.x, 0.5), 0, 1),
        y: U.clamp(num(l.y, 0.5), 0, 1)
      });
    });
    if (c.collections.length && !c.collections.some(function (x) { return x.isDefault; })) c.collections[0].isDefault = true;
    var seenDefault = false;
    c.collections.forEach(function (x) { if (x.isDefault) { if (seenDefault) x.isDefault = false; seenDefault = true; } });
    return c;
  }

  Locate.defaults = {
    profile: DEFAULT_PROFILE,
    schemes: SCHEMES,
    landmarkTypes: LANDMARK_TYPES,
    palette: PALETTE,
    empty: emptyConfig,
    normalize: normalize
  };

  /* ----------------------------------------------------------------- store */
  var DRAFT_KEY = 'nalanda-locate:draft:v1';

  function timeoutFetch(url, opts, ms) {
    return new Promise(function (resolve, reject) {
      var done = false;
      var timer = setTimeout(function () { if (!done) { done = true; reject(new Error('timeout')); } }, ms || 6000);
      fetch(url, opts).then(function (r) {
        if (done) return;
        done = true; clearTimeout(timer); resolve(r);
      }, function (e) {
        if (done) return;
        done = true; clearTimeout(timer); reject(e);
      });
    });
  }

  var Store = {
    apiUrl: 'api.php',
    configUrl: 'data/config.json',

    // Does a working PHP backend sit beside this page?
    ping: function () {
      return timeoutFetch(Store.apiUrl + '?action=ping', { credentials: 'same-origin', cache: 'no-store' }, 5000)
        .then(function (r) { return r.ok ? r.text() : null; })
        .then(function (t) {
          if (!t) return null;
          try { var j = JSON.parse(t); return j && j.app === 'nalanda-locate' ? j : null; } catch (e) { return null; }
        })
        .catch(function () { return null; });
    },

    loadPublished: function () {
      return timeoutFetch(Store.configUrl + '?v=' + Date.now(), { cache: 'no-store', credentials: 'same-origin' }, 8000)
        .then(function (r) {
          if (!r.ok) throw new Error('config.json returned HTTP ' + r.status);
          return r.json();
        })
        .then(normalize);
    },

    loadDraft: function () {
      try {
        var t = localStorage.getItem(DRAFT_KEY);
        return t ? normalize(JSON.parse(t)) : null;
      } catch (e) { return null; }
    },

    saveDraft: function (cfg) {
      localStorage.setItem(DRAFT_KEY, JSON.stringify(cfg));
    },

    clearDraft: function () {
      try { localStorage.removeItem(DRAFT_KEY); } catch (e) { /* ignore */ }
    },

    api: function (action, opts) {
      opts = opts || {};
      var init = { method: opts.method || 'GET', credentials: 'same-origin', cache: 'no-store', headers: {} };
      if (opts.csrf) init.headers['X-CSRF-Token'] = opts.csrf;
      if (opts.form) { init.method = 'POST'; init.body = opts.form; }
      else if (opts.body !== undefined) {
        init.method = 'POST';
        init.headers['Content-Type'] = 'application/json';
        init.body = JSON.stringify(opts.body);
      }
      var url = Store.apiUrl + '?action=' + encodeURIComponent(action) + (opts.query ? '&' + opts.query : '');
      return timeoutFetch(url, init, opts.timeout || 30000).then(function (r) {
        return r.text().then(function (t) {
          var j = null;
          try { j = JSON.parse(t); } catch (e) { /* not json */ }
          if (!r.ok || !j || j.ok === false) {
            var err = new Error((j && j.error) || ('Server error (HTTP ' + r.status + ')'));
            err.status = r.status;
            err.data = j;
            throw err;
          }
          return j;
        });
      });
    },

    log: function (evt) {
      try {
        var body = JSON.stringify(evt);
        if (navigator.sendBeacon) navigator.sendBeacon(Store.apiUrl + '?action=log', body);
        else fetch(Store.apiUrl + '?action=log', { method: 'POST', body: body, keepalive: true, credentials: 'same-origin' });
      } catch (e) { /* logging never breaks the page */ }
    }
  };
  Locate.store = Store;

  /* ---------------------------------------------------------------- engine */
  function tokens(list) {
    return String(list || '').split(/[,;|\n]/).map(U.norm).filter(Boolean);
  }

  function Engine(cfg) {
    this.cfg = cfg;
    this.floorById = {};
    this.collById = {};
    var self = this;
    cfg.floors.forEach(function (f) { self.floorById[f.id] = f; });
    cfg.collections.forEach(function (c) { self.collById[c.id] = c; });
    this.prepared = {};
    this.byColl = {};
    cfg.collections.forEach(function (c) { self.byColl[c.id] = []; });
    cfg.shelves.forEach(function (s) {
      var col = self.collById[s.collection];
      var scheme = col ? col.scheme : 'ddc';
      var pre = col ? col.prefixes : '';
      var ps = s.start ? CN.parse(s.start, scheme, pre) : null;
      var pe = s.end ? CN.parse(s.end, scheme, pre) : null;
      var p = {
        shelf: s,
        startKey: ps ? ps.key : '',
        endKey: pe ? pe.key : '',
        startValid: !ps || ps.valid,
        endValid: !pe || pe.valid,
        zone: !s.start && !s.end && !s.section,
        unset: !s.start && !s.end && !!s.section
      };
      self.prepared[s.id] = p;
      if (self.byColl[s.collection]) self.byColl[s.collection].push(p);
    });
    Object.keys(this.byColl).forEach(function (id) {
      self.byColl[id].sort(function (a, b) {
        if (a.zone !== b.zone) return a.zone ? 1 : -1;
        return CN.compare(a.startKey, b.startKey) || CN.compare(a.shelf.label, b.shelf.label);
      });
    });
  }

  Engine.prototype.defaultCollection = function () {
    var cs = this.cfg.collections;
    for (var i = 0; i < cs.length; i++) if (cs[i].isDefault) return cs[i];
    return cs[0] || null;
  };

  // Which collections could hold this item, best guess first.
  Engine.prototype.candidates = function (q) {
    var self = this, out = [], seen = {};
    function add(c, why) { if (c && !seen[c.id]) { seen[c.id] = 1; out.push({ coll: c, why: why }); } }
    var cs = this.cfg.collections;
    if (q.coll && this.collById[q.coll]) { add(this.collById[q.coll], 'chosen'); return out; }
    var loc = U.norm(q.loc), ccode = U.norm(q.ccode), itype = U.norm(q.itype);
    var cnPrefix = '';
    if (q.callno) {
      var dd = CN.parse(q.callno, 'ddc');
      cnPrefix = U.norm(dd.prefix);
    }
    if (loc) cs.forEach(function (c) { if (tokens(c.match).indexOf(loc) >= 0) add(c, 'location'); });
    if (q.callno) cs.forEach(function (c) {
      var pres = tokens(c.prefixes);
      if (!pres.length) return;
      var text = U.norm(CN.clean(q.callno));
      if (cnPrefix && pres.indexOf(cnPrefix) >= 0) add(c, 'prefix');
      else pres.forEach(function (p) {
        if (text === p || text.indexOf(p + ' ') === 0 || text.indexOf(p + '-') === 0) add(c, 'prefix');
      });
    });
    if (ccode) cs.forEach(function (c) { if (tokens(c.match).indexOf(ccode) >= 0) add(c, 'collection'); });
    if (itype) cs.forEach(function (c) { if (tokens(c.match).indexOf(itype) >= 0) add(c, 'itemtype'); });
    var hinted = out.length > 0;
    if (!hinted) {
      add(self.defaultCollection(), 'default');
      cs.forEach(function (c) { add(c, 'search'); });
    }
    out.hinted = hinted;
    return out;
  };

  Engine.prototype.matchIn = function (coll, callno) {
    var list = this.byColl[coll.id] || [];
    var parsed = CN.parse(callno, coll.scheme, coll.prefixes);
    var ranged = [], zones = [];
    list.forEach(function (p) {
      if (p.zone) { zones.push(p.shelf); return; }
      if (p.unset || !parsed.valid || !parsed.key) return;
      if (CN.inRange(parsed.key, p.startKey, p.endKey)) ranged.push(p);
    });
    // A range with both ends set is more precise than an open-ended one ("900 onwards"), so it wins.
    ranged.sort(function (a, b) {
      var ab = a.startKey && a.endKey ? 0 : 1, bb = b.startKey && b.endKey ? 0 : 1;
      return ab - bb || CN.compare(a.startKey, b.startKey);
    });
    ranged = ranged.map(function (p) { return p.shelf; });
    return { parsed: parsed, ranged: ranged, zones: zones, hasRanges: list.some(function (p) { return !p.zone && !p.unset; }) };
  };

  /**
   * find({ callno, loc, ccode, itype, coll }) ->
   *   { status: 'found'|'zone'|'collection'|'notfound'|'empty',
   *     shelf, shelves[], collection, floor, alternatives[] }
   */
  Engine.prototype.find = function (q) {
    q = q || {};
    var self = this;
    var callno = String(q.callno || '').trim();
    var res = { query: q, callno: callno, status: 'notfound', shelf: null, shelves: [], collection: null, floor: null, alternatives: [], reason: '' };
    var cands = this.candidates(q);
    if (!callno && !(q.loc || q.ccode || q.itype || q.coll)) { res.status = 'empty'; return res; }

    if (!callno) {
      // Only a location is known (e.g. periodicals without call numbers).
      if (cands.hinted || q.coll) {
        var c0 = cands[0].coll;
        var all = (this.byColl[c0.id] || []).map(function (p) { return p.shelf; });
        return this._finish(res, all.length ? 'collection' : 'notfound', c0, all, cands[0].why);
      }
      return res;
    }

    var hits = [];
    for (var i = 0; i < cands.length; i++) {
      var cand = cands[i];
      var m = this.matchIn(cand.coll, callno);
      if (m.ranged.length) hits.push({ coll: cand.coll, shelves: m.ranged, kind: 'found', why: cand.why });
      else if (cands.hinted && m.zones.length) hits.push({ coll: cand.coll, shelves: m.zones, kind: 'zone', why: cand.why });
      if (cands.hinted && hits.length) break;
    }

    if (hits.length) {
      var h0 = hits[0];
      this._finish(res, h0.kind, h0.coll, h0.shelves, h0.why);
      res.alternatives = hits.slice(1).map(function (x) {
        return { collection: x.coll, shelf: x.shelves[0], floor: self.floorById[x.shelves[0].floor] || null };
      });
      return res;
    }

    // Koha told us the location but the call number fits no range there:
    // show the whole collection so the reader at least knows the area.
    if (cands.hinted) {
      var c1 = cands[0].coll;
      var shelves = (this.byColl[c1.id] || []).map(function (p) { return p.shelf; });
      if (shelves.length) return this._finish(res, 'collection', c1, shelves, cands[0].why);
    }
    res.collection = cands.hinted ? cands[0].coll : null;
    return res;
  };

  Engine.prototype._finish = function (res, status, coll, shelves, why) {
    res.status = status;
    res.collection = coll;
    res.shelves = shelves;
    res.shelf = shelves[0] || null;
    res.floor = res.shelf ? this.floorById[res.shelf.floor] || null : null;
    res.reason = why || '';
    return res;
  };

  // Subject / label search for queries that are not call numbers.
  Engine.prototype.searchText = function (text, limit) {
    var words = U.norm(text).split(' ').filter(function (w) { return w.length > 1; });
    if (!words.length) return [];
    var self = this, out = [];
    this.cfg.shelves.forEach(function (s) {
      var col = self.collById[s.collection];
      var fl = self.floorById[s.floor];
      var hay = U.norm([s.subject, s.label, s.note, col && col.name, fl && fl.name].join(' '));
      var subj = U.norm(s.subject);
      var score = 0;
      for (var i = 0; i < words.length; i++) {
        var w = words[i];
        if (hay.indexOf(w) < 0) return;
        score += subj.indexOf(w) >= 0 ? 3 : 1;
        if (new RegExp('\\b' + w.replace(/[^a-z0-9]/g, '')).test(subj)) score += 2;
      }
      out.push({ shelf: s, score: score });
    });
    out.sort(function (a, b) { return b.score - a.score || CN.compare(a.shelf.label, b.shelf.label); });
    return out.slice(0, limit || 30).map(function (x) { return x.shelf; });
  };

  // All sections of one rack face (same floor, label and side), ordered by section number.
  Engine.prototype.faceSections = function (s) {
    if (!s || !s.section) return [];
    var key = s.floor + '|' + U.norm(s.label) + '|' + U.norm(s.side);
    return this.cfg.shelves.filter(function (x) {
      return x.section && (x.floor + '|' + U.norm(x.label) + '|' + U.norm(x.side)) === key;
    }).sort(function (a, b) {
      var na = parseFloat(a.section), nb = parseFloat(b.section);
      if (isFinite(na) && isFinite(nb) && na !== nb) return na - nb;
      return CN.compare(U.norm(a.section), U.norm(b.section));
    });
  };

  Engine.prototype.shelvesOnFloor = function (floorId) {
    return this.cfg.shelves.filter(function (s) { return s.floor === floorId; });
  };

  Engine.prototype.sortedShelves = function () {
    var self = this, out = [];
    this.cfg.collections.forEach(function (c) { out = out.concat((self.byColl[c.id] || []).map(function (p) { return p.shelf; })); });
    this.cfg.shelves.forEach(function (s) { if (!self.collById[s.collection]) out.push(s); });
    return out;
  };

  Engine.prototype.rangeText = function (s) {
    if (!s.start && !s.end) return s.section ? 'Range not set' : 'Whole collection';
    if (s.start && s.end) return CN.clean(s.start) + ' – ' + CN.clean(s.end);
    if (s.start) return CN.clean(s.start) + ' onwards';
    return 'up to ' + CN.clean(s.end);
  };

  function faceName(s) { return Locate.rackName(s, true); }

  // Problems an administrator should look at.
  Engine.prototype.validate = function () {
    var self = this, issues = [];
    function add(level, msg, shelfId, extra) { issues.push({ level: level, message: msg, shelfId: shelfId || null, extra: extra || null }); }
    var cfg = this.cfg;
    if (!cfg.floors.length) add('error', 'No floors yet. Add at least one floor and upload its map.');
    if (!cfg.collections.length) add('error', 'No collections yet. Add at least one collection (for example General Stacks).');
    cfg.floors.forEach(function (f) {
      if (!f.image) add('warn', f.name + ' has no floor map image yet.');
    });
    cfg.collections.forEach(function (c) {
      if (!(self.byColl[c.id] || []).length) add('warn', 'Collection “' + c.name + '” has no racks yet.');
      if (!c.match) add('info', 'Collection “' + c.name + '” has no Koha codes to match. It is only found by call-number search.');
    });
    cfg.shelves.forEach(function (s) {
      var name = s.label ? faceName(s) : '(unnamed rack)';
      if (!self.floorById[s.floor]) add('error', name + ': its floor no longer exists.', s.id);
      if (!self.collById[s.collection]) add('error', name + ': its collection no longer exists.', s.id);
      if (!s.label) add('warn', 'A rack has no label.', s.id);
      if (s.unplaced) add('warn', name + ' was imported without a position. Drag it into place in the map editor.', s.id);
      if (s.section && !s.start && !s.end) add('warn', name + ' has no call-number range yet.', s.id);
      var p = self.prepared[s.id];
      if (p && !p.startValid) add('error', name + ': start “' + s.start + '” is not a valid call number for this collection’s scheme.', s.id);
      if (p && !p.endValid) add('error', name + ': end “' + s.end + '” is not a valid call number for this collection’s scheme.', s.id);
      if (p && !p.zone && p.startKey && p.endKey && p.startKey > p.endKey + CN.TOP) {
        add('error', name + ': start comes after end (' + s.start + ' > ' + s.end + ').', s.id);
      }
    });
    cfg.collections.forEach(function (c) {
      var list = (self.byColl[c.id] || []).filter(function (p) { return !p.zone && !p.unset && p.startValid && p.endValid; });
      for (var i = 0; i < list.length; i++) {
        for (var j = i + 1; j < list.length; j++) {
          var a = list[i], b = list[j];
          if (CN.overlaps(a.startKey, a.endKey, b.startKey, b.endKey)) {
            add('warn', c.name + ': ' + faceName(a.shelf) + ' and ' + faceName(b.shelf) +
              ' share call numbers (' + self.rangeText(a.shelf) + ' / ' + self.rangeText(b.shelf) + '). Readers will be told to check both.', a.shelf.id, b.shelf.id);
          }
        }
      }
    });
    var labels = {};
    cfg.shelves.forEach(function (s) {
      var k = s.floor + '|' + U.norm(s.label) + '|' + U.norm(s.side) + '|' + U.norm(s.section);
      if (!s.label) return;
      if (labels[k]) add('info', 'Two racks on the same floor are both labelled “' + faceName(s) + '”.', s.id, labels[k]);
      else labels[k] = s.id;
    });
    var order = { error: 0, warn: 1, info: 2 };
    issues.sort(function (a, b) { return order[a.level] - order[b.level]; });
    return issues;
  };

  Locate.Engine = Engine;

  /* ------------------------------------------------------------ branding */
  Locate.applyBrand = function (profile, rootEl) {
    var r = (rootEl || document.documentElement).style;
    var primary = U.safeColor(profile.primaryColor, DEFAULT_PROFILE.primaryColor);
    var accent = U.safeColor(profile.accentColor, DEFAULT_PROFILE.accentColor);
    var hi = U.safeColor(profile.highlightColor, DEFAULT_PROFILE.highlightColor);
    var here = U.safeColor(profile.hereColor, DEFAULT_PROFILE.hereColor);
    r.setProperty('--brand', primary);
    r.setProperty('--brand-ink', U.textOn(primary));
    r.setProperty('--brand-deep', U.mix(primary, '#000000', 0.25));
    r.setProperty('--brand-soft', U.mix(primary, '#FFFFFF', 0.88));
    r.setProperty('--accent', accent);
    r.setProperty('--accent-ink', U.textOn(accent));
    r.setProperty('--signal', hi);
    r.setProperty('--signal-ink', U.textOn(hi));
    r.setProperty('--signal-soft', U.mix(hi, '#FFFFFF', 0.85));
    r.setProperty('--here', here);
  };

  // "Rack 1A · Section 4" (long) or "Rack 1A · Sec 4" (short, for pins and lists).
  Locate.rackName = function (s, short) {
    if (!s) return '';
    var out = s.label || 'Rack';
    if (s.side) out += short ? ' \u00b7 ' + s.side : ' \u00b7 Side ' + s.side;
    if (s.section) out += short ? ' \u00b7 Sec ' + s.section : ' \u00b7 Section ' + s.section;
    return out;
  };

  Locate.initials = function (name) {
    var words = String(name || 'Library').replace(/[^A-Za-z\s]/g, ' ').split(/\s+/).filter(Boolean);
    if (!words.length) return 'L';
    return (words[0][0] + (words[1] ? words[1][0] : '')).toUpperCase();
  };
})(typeof window !== 'undefined' ? window : globalThis);

/* ------------------------------------------------------------------ icons */
(function (root) {
  'use strict';
  var Locate = root.Locate;
  var P = {
    search: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14z M20 20l-4-4',
    qr: 'M4 4h6v6H4z M14 4h6v6h-6z M4 14h6v6H4z M14 14h2v2h-2z M18 14h2 M14 18h2v2 M18 18h2v2h-2',
    print: 'M7 9V3h10v6 M6 18H4v-7a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v7h-2 M7 14h10v7H7z',
    link: 'M10 14a4 4 0 0 0 5.66 0l3-3a4 4 0 0 0-5.66-5.66l-1 1 M14 10a4 4 0 0 0-5.66 0l-3 3a4 4 0 0 0 5.66 5.66l1-1',
    pin: 'M12 21s-7-6.2-7-11a7 7 0 0 1 14 0c0 4.8-7 11-7 11z M12 7.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5z',
    layers: 'M12 3l9 5-9 5-9-5 9-5z M3 13l9 5 9-5',
    list: 'M8 6h13 M8 12h13 M8 18h13 M3.5 6h.01 M3.5 12h.01 M3.5 18h.01',
    close: 'M6 6l12 12 M18 6L6 18',
    external: 'M14 4h6v6 M20 4l-9 9 M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5',
    plus: 'M12 5v14 M5 12h14',
    trash: 'M4 7h16 M9 7V4h6v3 M6 7l1 13h10l1-13 M10 11v6 M14 11v6',
    copy: 'M9 9h11v11H9z M5 15H4V4h11v1',
    download: 'M12 4v11 M7 10l5 5 5-5 M4 20h16',
    upload: 'M12 16V5 M7 10l5-5 5 5 M4 20h16',
    undo: 'M9 14L4 9l5-5 M4 9h10a6 6 0 0 1 0 12h-3',
    redo: 'M15 14l5-5-5-5 M20 9H10a6 6 0 0 0 0 12h3',
    save: 'M5 3h11l3 3v15H5z M8 3v6h8 M8 21v-7h8v7',
    eye: 'M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z',
    cursor: 'M5 3l14 8-6 2-3 6z',
    rect: 'M4 7h16v10H4z M4 12h16',
    flag: 'M5 21V4 M5 4h11l-2 4 2 4H5',
    here: 'M12 2v3 M12 19v3 M2 12h3 M19 12h3 M12 7a5 5 0 1 0 0 10 5 5 0 0 0 0-10z',
    sliders: 'M4 6h16 M4 12h16 M4 18h16 M8 4v4 M16 10v4 M10 16v4',
    help: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z M9.5 9a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.6V14 M12 17h.01',
    logout: 'M15 4h4v16h-4 M10 8l-4 4 4 4 M6 12h10',
    check: 'M5 12l5 5L20 7',
    alert: 'M12 3l10 18H2z M12 10v4 M12 17h.01',
    info: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z M12 11v6 M12 7.5h.01',
    grid: 'M4 4h16v16H4z M4 10h16 M4 15h16 M10 4v16',
    book: 'M4 5a2 2 0 0 1 2-2h13v16H6a2 2 0 0 0-2 2z M4 21V5 M8 7h7',
    building: 'M4 21V5l8-2 8 2v16 M9 21v-4h6v4 M8 8h.01 M12 8h.01 M16 8h.01 M8 12h.01 M12 12h.01 M16 12h.01',
    arrow: 'M5 12h14 M13 6l6 6-6 6',
    refresh: 'M20 12a8 8 0 1 1-2.3-5.7 M20 4v5h-5',
    dashboard: 'M4 13h7V4H4z M13 20h7v-9h-7z M13 4h7v5h-7z M4 20h7v-5H4z',
    palette: 'M12 3a9 9 0 1 0 0 18c1 0 1.5-.7 1.5-1.5 0-.5-.3-.9-.3-1.4 0-.8.7-1.5 1.5-1.5H17a4 4 0 0 0 4-4c0-5-4-9.6-9-9.6z M7.5 11.5h.01 M10 7.5h.01 M14.5 7.5h.01',
    puzzle: 'M10 4a2 2 0 1 1 4 0v2h4v4h-2a2 2 0 1 0 0 4h2v4h-4v-2a2 2 0 1 0-4 0v2H6v-4h2a2 2 0 1 0 0-4H6V6h4z',
    archive: 'M3 4h18v5H3z M5 9v11h14V9 M10 13h4',
    chart: 'M4 20V10 M10 20V4 M16 20v-7 M22 20H2',
    lock: 'M6 11h12v10H6z M8 11V7a4 4 0 0 1 8 0v4',
    stairs: 'M3 20h5v-4h4v-4h4V8h5',
    phone: 'M7 2h10v20H7z M11 18h2',
    expand: 'M4 9V4h5 M15 4h5v5 M20 15v5h-5 M9 20H4v-5',
    shrink: 'M9 4v5H4 M20 9h-5V4 M15 20v-5h5 M4 15h5v5',
    map: 'M9 4L3 6v14l6-2 6 2 6-2V4l-6 2-6-2z M9 4v14 M15 6v14',
    duplicate: 'M8 8h12v12H8z M4 16V4h12'
  };
  Locate.iconPaths = P;
  Locate.icon = function (name, cls) {
    var NS = 'http://www.w3.org/2000/svg';
    var svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('focusable', 'false');
    svg.setAttribute('class', 'ico' + (cls ? ' ' + cls : ''));
    var path = document.createElementNS(NS, 'path');
    path.setAttribute('d', P[name] || P.info);
    svg.appendChild(path);
    return svg;
  };
})(typeof window !== 'undefined' ? window : globalThis);
