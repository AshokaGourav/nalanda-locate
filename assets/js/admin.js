/*!
 * NALANDA Locate — admin panel.
 * Works in two modes:
 *   server  — api.php is present: password login, saves to data/config.json, uploads, backups, usage.
 *   browser — no PHP: edits are kept in this browser; export config.json and upload it to publish.
 */
(function () {
  'use strict';
  var L = window.Locate, U = L.util, CN = L.CN, h = U.h, icon = L.icon, D = L.defaults;

  var A = {
    cfg: null, savedJson: '', mode: 'local', api: null, csrf: '',
    tab: 'dashboard', floorId: null, sel: null, tool: 'select',
    undo: [], redo: [], engine: null, mv: null, ed: null, lastColl: null,
    filters: { q: '', floor: '', coll: '', problems: false },
    rackOrder: null, focusSel: false
  };
  var app = document.getElementById('app');
  var live = document.getElementById('live');

  var TABS = [
    { id: 'dashboard', name: 'Overview', icon: 'dashboard', render: renderDashboard },
    { id: 'map', name: 'Map editor', icon: 'map', render: renderMapEditor },
    { id: 'racks', name: 'Racks & ranges', icon: 'grid', render: renderRacks },
    { id: 'collections', name: 'Collections', icon: 'book', render: renderCollections },
    { id: 'floors', name: 'Floors', icon: 'layers', render: renderFloors },
    { id: 'branding', name: 'Branding & text', icon: 'palette', render: renderBranding, sep: true },
    { id: 'koha', name: 'Koha link', icon: 'puzzle', render: renderKoha },
    { id: 'data', name: 'Backup & data', icon: 'archive', render: renderData },
    { id: 'usage', name: 'Usage', icon: 'chart', render: renderUsage, server: true },
    { id: 'security', name: 'Password', icon: 'lock', render: renderSecurity, server: true },
    { id: 'help', name: 'Setup guide', icon: 'help', render: renderHelp, sep: true }
  ];

  var TOOLS = [
    { id: 'select', name: 'Select', icon: 'cursor', key: 'v', hint: 'Select, move and resize (V)' },
    { id: 'draw', name: 'Draw rack', icon: 'rect', key: 'r', hint: 'Drag on the map to draw a rack face (R)' },
    { id: 'landmark', name: 'Landmark', icon: 'flag', key: 'l', hint: 'Click to place stairs, a desk, the lift… (L)' },
    { id: 'here', name: 'You are here', icon: 'here', key: 'h', hint: 'Click to place the \u201cYou are here\u201d marker (H)' }
  ];

  /* ------------------------------------------------------------- helpers */
  function say(msg) { live.textContent = ''; setTimeout(function () { live.textContent = msg; }, 40); }
  function clone(o) { return JSON.parse(JSON.stringify(o)); }
  function snapshot(cfg) { var c = clone(cfg); c.updatedAt = ''; return JSON.stringify(c); }
  function isDirty() { return !!A.cfg && snapshot(A.cfg) !== A.savedJson; }
  function byId(list, id) { for (var i = 0; i < list.length; i++) if (list[i].id === id) return list[i]; return null; }
  function shelf(id) { return byId(A.cfg.shelves, id); }
  function floor(id) { return byId(A.cfg.floors, id); }
  function coll(id) { return byId(A.cfg.collections, id); }
  function today() { return new Date().toISOString().slice(0, 10); }
  function rackName(s) { return L.rackName(s, true); }

  function swatch(color) {
    var s = h('span', { class: 'swatch', 'aria-hidden': 'true' });
    s.style.setProperty('--c', color);
    return s;
  }

  function field(id, label, control, hint) {
    if (hint && control && control.setAttribute) control.setAttribute('aria-describedby', id + '-hint');
    return h('div', { class: 'field' }, h('label', { for: id }, label), control, hint ? h('p', { class: 'hint', id: id + '-hint' }, hint) : null);
  }

  function textInput(id, value, onCommit, attrs) {
    var el = h('input', Object.assign({ class: 'input', id: id, type: 'text', value: value == null ? '' : String(value), autocomplete: 'off' }, attrs || {}));
    el.addEventListener('change', function () { onCommit(el.value, el); });
    return el;
  }

  function textArea(id, value, onCommit, attrs) {
    var el = h('textarea', Object.assign({ class: 'input', id: id, rows: 3 }, attrs || {}));
    el.value = value == null ? '' : String(value);
    el.addEventListener('change', function () { onCommit(el.value, el); });
    return el;
  }

  function selectInput(id, options, value, onCommit, attrs) {
    var el = h('select', Object.assign({ class: 'input', id: id }, attrs || {}),
      options.map(function (o) { return h('option', { value: o.value, selected: o.value === value }, o.label); }));
    el.addEventListener('change', function () { onCommit(el.value, el); });
    return el;
  }

  function checkbox(id, label, checked, onCommit) {
    var el = h('input', { type: 'checkbox', id: id, checked: !!checked });
    el.addEventListener('change', function () { onCommit(el.checked, el); });
    return h('label', { class: 'check', for: id }, el, label);
  }

  function btn(label, iconName, onClick, cls, attrs) {
    return h('button', Object.assign({ type: 'button', class: 'btn' + (cls ? ' ' + cls : ''), onclick: onClick }, attrs || {}), iconName ? icon(iconName) : null, label);
  }

  function iconBtn(iconName, label, onClick, cls) {
    return h('button', { type: 'button', class: 'btn btn--icon' + (cls ? ' ' + cls : ''), 'aria-label': label, title: label, onclick: onClick }, icon(iconName));
  }

  function pageHead(title, text, actions) {
    return h('div', { class: 'page-head' },
      h('div', null, h('h1', null, title), text ? h('p', null, text) : null),
      actions ? h('div', { class: 'page-actions' }, actions) : null);
  }

  function collOptions() {
    return A.cfg.collections.map(function (c) { return { value: c.id, label: c.name }; });
  }
  function floorOptions() {
    return A.cfg.floors.map(function (f) { return { value: f.id, label: f.name }; });
  }

  // Re-render without losing the caret: restore focus, selection and scroll positions by id.
  function keepFocus(fn) {
    var a = document.activeElement, id = a && a.id, s = null, e = null;
    try { if (a && typeof a.selectionStart === 'number') { s = a.selectionStart; e = a.selectionEnd; } } catch (x) { /* ignore */ }
    var scrolls = U.$$('[data-keep-scroll]').map(function (n) { return [n.id, n.scrollTop, n.scrollLeft]; });
    var wy = window.scrollY;
    fn();
    scrolls.forEach(function (sc) { var n = document.getElementById(sc[0]); if (n) { n.scrollTop = sc[1]; n.scrollLeft = sc[2]; } });
    window.scrollTo(0, wy);
    if (id) {
      var n = document.getElementById(id);
      if (n && n !== document.activeElement) {
        try { n.focus({ preventScroll: true }); } catch (x) { n.focus(); }
        try { if (s != null && typeof n.setSelectionRange === 'function') n.setSelectionRange(s, e); } catch (x) { /* ignore */ }
      }
    }
  }

  /* -------------------------------------------------------------- dialogs */
  var dlgCount = 0;
  function modal(opts) {
    return new Promise(function (resolve) {
      var tid = 'dlg-t-' + (++dlgCount);
      var d = h('dialog', { class: 'dlg' + (opts.wide ? ' dlg--wide' : ''), 'aria-labelledby': tid });
      var actions = opts.actions || [{ label: 'OK', value: 'ok', kind: 'primary' }];
      var foot = h('div', { class: 'dlg-foot' }, actions.map(function (a) {
        return h('button', {
          class: 'btn' + (a.kind ? ' btn--' + a.kind : ''), value: a.value, type: 'submit',
          formnovalidate: a.value === 'cancel' ? true : null, autofocus: a.autofocus ? true : null
        }, a.label);
      }));
      var form = h('form', { method: 'dialog' }, h('div', { class: 'dlg-body' }, opts.body), foot);
      d.appendChild(h('div', { class: 'dlg-head' }, h('h2', { id: tid }, opts.title)));
      d.appendChild(form);
      document.body.appendChild(d);
      d.addEventListener('close', function () {
        var v = d.returnValue || '';
        d.returnValue = '';
        resolve({ value: v, dialog: d });
        setTimeout(function () { d.remove(); }, 0);
      });
      if (typeof d.showModal === 'function') d.showModal(); else d.setAttribute('open', '');
    });
  }

  function confirmBox(title, text, okLabel, danger) {
    return modal({
      title: title,
      body: h('p', null, text),
      actions: [{ label: 'Cancel', value: 'cancel', autofocus: true }, { label: okLabel || 'OK', value: 'ok', kind: danger ? 'danger' : 'primary' }]
    }).then(function (r) { return r.value === 'ok'; });
  }

  function pickFile(accept) {
    return new Promise(function (resolve) {
      var inp = h('input', { type: 'file', accept: accept, class: 'sr-only', 'aria-hidden': 'true', tabindex: '-1' });
      inp.addEventListener('change', function () { resolve(inp.files && inp.files[0] ? inp.files[0] : null); inp.remove(); });
      document.body.appendChild(inp);
      inp.click();
    });
  }

  function readText(file) {
    if (file.text) return file.text();
    return new Promise(function (res, rej) { var r = new FileReader(); r.onload = function () { res(r.result); }; r.onerror = rej; r.readAsText(file); });
  }

  /* ----------------------------------------------------------------- boot */
  function boot() {
    L.store.ping().then(function (api) {
      if (api) {
        A.mode = 'server';
        A.api = api;
        if (api.setup) return showAuth('setup');
        if (!api.loggedIn) return showAuth('login');
        A.csrf = api.csrf || '';
        return loadConfig();
      }
      A.mode = 'local';
      return loadConfig();
    }).catch(fatal);
  }

  function fatal(err) {
    U.clear(app);
    app.appendChild(h('div', { class: 'auth' }, h('div', { class: 'auth-card' },
      h('h1', null, 'Something went wrong'),
      h('p', null, 'The admin panel could not start.'),
      h('p', { class: 'form-error' }, String(err && err.message || err)),
      h('a', { class: 'btn', href: 'admin.html' }, icon('refresh'), 'Try again'))));
  }

  function loadConfig() {
    return L.store.loadPublished().then(null, function () { return null; }).then(function (published) {
      var cfg = published;
      if (A.mode === 'local') {
        var draft = L.store.loadDraft();
        if (draft && (!published || (draft.updatedAt || '') > (published.updatedAt || ''))) cfg = draft;
      }
      if (!cfg) cfg = D.normalize({});
      setConfig(cfg, true);
      document.body.classList.remove('is-auth');
      renderShell();
    });
  }

  function setConfig(cfg, markSaved) {
    A.cfg = D.normalize(cfg);
    A.engine = new L.Engine(A.cfg);
    if (markSaved) A.savedJson = snapshot(A.cfg);
    if (!A.floorId || !A.engine.floorById[A.floorId]) A.floorId = A.cfg.floors[0] ? A.cfg.floors[0].id : null;
  }

  /* ----------------------------------------------------------------- auth */
  function showAuth(kind) {
    U.clear(app);
    document.body.classList.add('is-auth');
    var setup = kind === 'setup';
    var code = setup ? h('input', { class: 'input mono', id: 'setup-code', autocomplete: 'off', spellcheck: 'false', maxlength: 8, required: true, style: { 'text-transform': 'uppercase', 'letter-spacing': '2px' } }) : null;
    var pw = h('input', { class: 'input', type: 'password', id: 'pw', autocomplete: setup ? 'new-password' : 'current-password', required: true });
    var pw2 = setup ? h('input', { class: 'input', type: 'password', id: 'pw2', autocomplete: 'new-password', required: true }) : null;
    var err = h('p', { class: 'form-error', role: 'alert' });
    var go = h('button', { class: 'btn btn--primary', type: 'submit' }, setup ? 'Create password and continue' : 'Sign in');
    var form = h('form', { class: 'auth-card', novalidate: true },
      h('div', { class: 'brand-mark', 'aria-hidden': 'true' }, icon('pin')),
      h('h1', null, setup ? 'Set the admin password' : 'Locator admin'),
      h('p', { class: 'muted' }, setup
        ? 'First visit on this server. Choose a password of at least 10 characters. Anyone with this password can change the library map, so keep it with the library staff.'
        : 'Sign in to edit floors, racks and call-number ranges.'),
      code ? field('setup-code', 'Setup code', code, 'An 8-character code in the file private/setup-code.php on the server. Open it with your file manager or over SSH; it proves you manage this server.') : null,
      field('pw', setup ? 'New password' : 'Password', pw),
      pw2 ? field('pw2', 'Type it again', pw2) : null,
      err, go,
      h('a', { href: 'index.html', class: 'small' }, 'Back to the book locator'));
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      err.textContent = '';
      if (setup && !/^[A-Za-z0-9]{8}$/.test(code.value.trim())) { err.textContent = 'Enter the 8-character setup code.'; code.focus(); return; }
      if (setup && pw.value.length < 10) { err.textContent = 'Use at least 10 characters.'; pw.focus(); return; }
      if (setup && pw.value !== pw2.value) { err.textContent = 'The two passwords do not match.'; pw2.focus(); return; }
      if (!pw.value) { err.textContent = 'Enter the password.'; pw.focus(); return; }
      go.disabled = true;
      var payload = setup ? { code: code.value.trim().toUpperCase(), password: pw.value } : { password: pw.value };
      L.store.api(setup ? 'setup' : 'login', { body: payload }).then(function (r) {
        A.csrf = r.csrf;
        return loadConfig();
      }).catch(function (e2) {
        err.textContent = e2.message;
        go.disabled = false;
        pw.select();
      });
    });
    app.appendChild(h('div', { class: 'auth' }, form));
    (code || pw).focus();
  }

  // Session expired mid-edit: sign in again without losing unsaved work.
  function relogin() {
    var pw = h('input', { class: 'input', type: 'password', id: 'relogin-pw', autocomplete: 'current-password', required: true, autofocus: true });
    return modal({
      title: 'Sign in again',
      body: [h('p', null, 'Your session has ended. Sign in to continue; your unsaved changes are kept.'), field('relogin-pw', 'Password', pw)],
      actions: [{ label: 'Cancel', value: 'cancel' }, { label: 'Sign in', value: 'ok', kind: 'primary' }]
    }).then(function (r) {
      if (r.value !== 'ok') throw new Error('Not signed in. Your changes are still here; press Save again when ready.');
      return L.store.api('login', { body: { password: pw.value } }).then(function (res) { A.csrf = res.csrf; });
    });
  }

  function api(action, opts) {
    opts = opts || {};
    var send = function () { return L.store.api(action, Object.assign({}, opts, { csrf: A.csrf })); };
    return send().catch(function (err) {
      if (err.status === 401 || err.status === 403) return relogin().then(send);
      throw err;
    });
  }

  /* ---------------------------------------------------------------- shell */
  function brandMark() {
    var p = A.cfg.profile, logo = U.safeUrl(p.logo);
    var m = h('span', { class: 'brand-mark', 'aria-hidden': 'true' });
    if (logo) m.appendChild(h('img', { src: logo, alt: '' })); else m.textContent = L.initials(p.libraryName);
    return m;
  }

  function renderShell() {
    U.clear(app);
    L.applyBrand(A.cfg.profile);
    A.ui = {};
    A.ui.state = h('span', { class: 'save-state', role: 'status' });
    A.ui.undo = iconBtn('undo', 'Undo (Ctrl+Z)', undo, 'btn--ghost');
    A.ui.redo = iconBtn('redo', 'Redo (Ctrl+Y)', redo, 'btn--ghost');
    A.ui.save = h('button', { type: 'button', class: 'btn btn-save', onclick: function () { save(); } }, icon('save'), 'Save');
    var preview = h('a', { class: 'btn btn--ghost', href: 'index.html', target: A.mode === 'server' ? '_blank' : null, rel: 'noopener' }, icon('eye'), 'Public page');
    if (A.mode === 'local') {
      preview.addEventListener('click', function () { if (isDirty()) save(); });
    }
    A.ui.brand = h('a', { class: 'adm-brand', href: '#dashboard' }, brandMark(),
      h('span', null, h('strong', null, 'Locator admin'), h('span', null, A.cfg.profile.libraryName)));
    var top = h('header', { class: 'adm-top' }, A.ui.brand, A.ui.state, A.ui.undo, A.ui.redo, preview, A.ui.save,
      A.mode === 'server' ? iconBtn('logout', 'Sign out', logout, 'btn--ghost') : null);
    app.appendChild(top);
    if (A.mode === 'local') {
      app.appendChild(h('div', { class: 'adm-banner' }, icon('info'),
        h('span', null, h('strong', null, 'Browser-only mode. '),
          'No PHP backend was found beside this page, so Save keeps your changes in this browser. To publish them, export config.json from ',
          h('a', { href: '#data' }, 'Backup & data'), ' and upload it to the server\u2019s data folder.')));
    }
    var w = A.api && A.api.writable;
    if (A.mode === 'server' && w && (!w.data || !w.uploads || !w.private)) {
      var bad = ['data', 'uploads', 'private'].filter(function (k) { return !w[k]; });
      app.appendChild(h('div', { class: 'adm-banner is-bad' }, icon('alert'),
        h('span', null, h('strong', null, 'The web server cannot write to: ' + bad.join(', ') + '. '), 'Saving and uploads will fail until the folder permissions are fixed. See the Setup guide.')));
    }
    A.ui.nav = h('nav', { class: 'adm-nav', 'aria-label': 'Admin sections' });
    A.ui.main = h('main', { class: 'adm-main', id: 'main', tabindex: '-1' });
    app.appendChild(h('div', { class: 'adm-body' }, A.ui.nav, A.ui.main));
    route();
    updateState();
  }

  function visibleTabs() { return TABS.filter(function (t) { return !t.server || A.mode === 'server'; }); }

  function route() {
    var id = (location.hash || '').replace('#', '');
    var tabs = visibleTabs();
    var t = tabs.filter(function (x) { return x.id === id; })[0] || tabs.filter(function (x) { return x.id === A.tab; })[0] || tabs[0];
    showTab(t.id);
  }

  function go(id) {
    showTab(id);
    try { history.replaceState(null, '', '#' + id); } catch (e) { /* sandboxed */ }
  }

  function showTab(id) {
    A.tab = id;
    renderNav();
    renderTab();
    A.ui.main.scrollTop = 0;
  }

  function renderNav() {
    if (!A.ui || !A.ui.nav) return;
    var nav = A.ui.nav;
    U.clear(nav);
    var issues = A.engine.validate();
    var errs = issues.filter(function (i) { return i.level === 'error'; }).length;
    var warns = issues.filter(function (i) { return i.level === 'warn'; }).length;
    visibleTabs().forEach(function (t) {
      if (t.sep) nav.appendChild(h('div', { class: 'nav-sep', role: 'presentation' }));
      var b = h('button', { type: 'button', class: 'nav-btn', 'aria-current': t.id === A.tab ? 'page' : null }, icon(t.icon), t.name);
      b.addEventListener('click', function () { go(t.id); });
      if (t.id === 'racks' && (errs || warns)) {
        b.appendChild(h('span', { class: 'badge' + (errs ? '' : ' is-warn'), title: errs + ' errors, ' + warns + ' warnings' }, String(errs || warns)));
      }
      nav.appendChild(b);
    });
  }

  function renderTab() {
    var main = A.ui.main;
    if (A.mv && A.tab !== 'map') { A.mv.destroy(); A.mv = null; A.ed = null; }
    if (A.tab === 'map' && A.ed) { edRefresh(); return; }
    U.clear(main);
    var t = visibleTabs().filter(function (x) { return x.id === A.tab; })[0];
    t.render(main);
  }

  // Re-render after the browser has finished moving focus (a 'change' event fires
  // before Tab lands on the next field), so the caret ends up where the user expects.
  var pending = {};
  function later(key, fn) {
    if (pending[key]) return;
    pending[key] = true;
    setTimeout(function () { pending[key] = false; fn(); }, 0);
  }

  function refresh() {
    if (A.tab === 'map' && A.ed) edRefresh();
    else later('tab', function () { keepFocus(renderTab); });
  }

  function updateState() {
    if (!A.ui) return;
    var dirty = isDirty();
    var st = A.ui.state;
    U.clear(st);
    st.classList.toggle('is-dirty', dirty);
    U.append(st, [h('span', { class: 'dot', 'aria-hidden': 'true' }),
      dirty ? 'Unsaved changes' : (A.mode === 'server' ? 'All changes saved' : 'Saved in this browser')]);
    A.ui.save.disabled = !dirty;
    A.ui.undo.disabled = !A.undo.length;
    A.ui.redo.disabled = !A.redo.length;
    document.title = (dirty ? '\u25cf ' : '') + 'Locator admin';
  }

  /* -------------------------------------------------------- change / undo */
  function change(fn, opts) {
    opts = opts || {};
    A.undo.push(JSON.stringify(A.cfg));
    if (A.undo.length > 120) A.undo.shift();
    A.redo = [];
    fn(A.cfg);
    afterChange(opts);
  }

  function afterChange(opts) {
    opts = opts || {};
    A.cfg = D.normalize(A.cfg);
    A.engine = new L.Engine(A.cfg);
    updateState();
    renderNav();
    if (opts.render !== false) refresh();
  }

  function undo() {
    if (!A.undo.length) return;
    A.redo.push(JSON.stringify(A.cfg));
    A.cfg = JSON.parse(A.undo.pop());
    afterChange({});
    say('Undone');
  }

  function redo() {
    if (!A.redo.length) return;
    A.undo.push(JSON.stringify(A.cfg));
    A.cfg = JSON.parse(A.redo.pop());
    afterChange({});
    say('Redone');
  }

  function save() {
    if (document.activeElement && document.activeElement.blur && /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) document.activeElement.blur();
    if (!isDirty()) { U.toast('Nothing new to save.'); return Promise.resolve(); }
    var cfg = clone(A.cfg);
    cfg.updatedAt = new Date().toISOString();
    A.ui.save.disabled = true;
    if (A.mode === 'server') {
      return api('save', { body: cfg }).then(function (r) {
        if (r.config) A.cfg = D.normalize(r.config); else A.cfg.updatedAt = r.updatedAt || cfg.updatedAt;
        A.engine = new L.Engine(A.cfg);
        A.savedJson = snapshot(A.cfg);
        updateState();
        if (r.config) refresh();
        U.toast('Saved. The public locator now shows these changes.', 'good');
      }).catch(function (e) {
        updateState();
        U.toast('Not saved: ' + e.message, 'bad');
      });
    }
    try {
      L.store.saveDraft(cfg);
      A.cfg.updatedAt = cfg.updatedAt;
      A.savedJson = snapshot(A.cfg);
      U.toast('Saved in this browser. Export config.json to publish it.', 'good');
    } catch (e) {
      U.toast('This browser could not store the changes (storage full?). Export config.json now so nothing is lost.', 'bad');
    }
    updateState();
    return Promise.resolve();
  }

  function logout() {
    var doIt = function () {
      L.store.api('logout', { body: {}, csrf: A.csrf }).then(null, function () { /* ignore */ }).then(function () { location.reload(); });
    };
    if (isDirty()) confirmBox('Sign out without saving?', 'You have unsaved changes. They will be lost if you sign out now.', 'Sign out', true).then(function (ok) { if (ok) { A.savedJson = snapshot(A.cfg); doIt(); } });
    else doIt();
  }

  window.addEventListener('beforeunload', function (e) {
    if (isDirty()) { e.preventDefault(); e.returnValue = ''; }
  });

  window.addEventListener('hashchange', function () { if (A.ui) route(); });

  document.addEventListener('keydown', function (e) {
    if (!A.ui) return;
    var mod = e.ctrlKey || e.metaKey;
    var k = (e.key || '').toLowerCase();
    var tag = (e.target && e.target.tagName) || '';
    var typing = /INPUT|TEXTAREA|SELECT/.test(tag) || (e.target && e.target.isContentEditable);
    if (mod && k === 's') { e.preventDefault(); save(); return; }
    if (U.$('dialog[open]')) return;
    if (typing) return;
    if (mod && k === 'z' && !e.shiftKey) { e.preventDefault(); undo(); return; }
    if (mod && (k === 'y' || (k === 'z' && e.shiftKey))) { e.preventDefault(); redo(); return; }
    if (A.tab === 'map' && A.ed) edKey(e);
  });

  /* ------------------------------------------------------------- images */
  function prepareImage(file, maxDim, preferSmall) {
    return new Promise(function (resolve, reject) {
      if (!/^image\/(png|jpe?g|webp|gif)$/i.test(file.type)) {
        reject(new Error('Please choose a PNG, JPG, WEBP or GIF image. Export PDF or CAD floor plans as PNG first.'));
        return;
      }
      var url = URL.createObjectURL(file);
      var img = new Image();
      img.onload = function () {
        var w = img.naturalWidth, hh = img.naturalHeight;
        var scale = Math.min(1, maxDim / Math.max(w, hh));
        if (scale === 1 && !preferSmall && file.size < 8e6) {
          URL.revokeObjectURL(url);
          resolve({ blob: file, width: w, height: hh, name: file.name });
          return;
        }
        var cw = Math.max(1, Math.round(w * scale)), ch = Math.max(1, Math.round(hh * scale));
        var c = document.createElement('canvas');
        c.width = cw; c.height = ch;
        var ctx = c.getContext('2d');
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, cw, ch);
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(img, 0, 0, cw, ch);
        URL.revokeObjectURL(url);
        var type = preferSmall ? 'image/webp' : 'image/png';
        c.toBlob(function (blob) {
          if (blob && (blob.type === type || !preferSmall)) { resolve({ blob: blob, width: cw, height: ch, name: 'image.' + blob.type.split('/')[1] }); return; }
          c.toBlob(function (jpg) {
            if (!jpg) { reject(new Error('The image could not be processed.')); return; }
            resolve({ blob: jpg, width: cw, height: ch, name: 'image.jpg' });
          }, 'image/jpeg', 0.86);
        }, type, 0.86);
      };
      img.onerror = function () { URL.revokeObjectURL(url); reject(new Error('That file could not be read as an image.')); };
      img.src = url;
    });
  }

  function storeImage(prep, kind) {
    if (A.mode === 'server') {
      var fd = new FormData();
      fd.append('file', prep.blob, prep.name || 'image.png');
      fd.append('kind', kind);
      return api('upload', { form: fd, timeout: 120000 }).then(function (r) { return { url: r.path, width: r.width || prep.width, height: r.height || prep.height }; });
    }
    return new Promise(function (resolve, reject) {
      var fr = new FileReader();
      fr.onload = function () { resolve({ url: fr.result, width: prep.width, height: prep.height }); };
      fr.onerror = function () { reject(new Error('Could not read the image.')); };
      fr.readAsDataURL(prep.blob);
    });
  }

  function uploadFloorImage(fid) {
    var f = floor(fid);
    if (!f) return;
    pickFile('image/png,image/jpeg,image/webp,image/gif').then(function (file) {
      if (!file) return null;
      U.toast('Processing the floor map\u2026');
      var local = A.mode !== 'server';
      return prepareImage(file, local ? 2400 : 4096, local).then(function (p) { return storeImage(p, 'floor'); }).then(function (res) {
        change(function (cfg) {
          var ff = byId(cfg.floors, fid);
          ff.image = res.url; ff.width = res.width; ff.height = res.height;
        });
        if (A.mv && A.floorId === fid) A.mv.fit(true);
        U.toast('Floor map for ' + f.name + ' updated. Check that the racks still line up.', 'good');
      });
    }).catch(function (e) { U.toast(e.message, 'bad'); });
  }

  function uploadLogo() {
    pickFile('image/png,image/jpeg,image/webp,image/gif').then(function (file) {
      if (!file) return null;
      return prepareImage(file, 512, A.mode !== 'server').then(function (p) { return storeImage(p, 'logo'); }).then(function (res) {
        change(function (cfg) { cfg.profile.logo = res.url; });
        U.toast('Logo updated', 'good');
      });
    }).catch(function (e) { U.toast(e.message, 'bad'); });
  }

  /* ============================================================ OVERVIEW */
  function renderDashboard(main) {
    var cfg = A.cfg, eng = A.engine;
    var issues = eng.validate();
    var errs = issues.filter(function (i) { return i.level === 'error'; });
    var warns = issues.filter(function (i) { return i.level === 'warn'; });
    var ranged = cfg.shelves.filter(function (s) { return s.start || s.end; }).length;

    main.appendChild(pageHead('Overview', 'Test a call number, see what still needs attention, and follow the setup checklist.'));
    main.appendChild(h('div', { class: 'tiles' },
      tile(cfg.floors.length, cfg.floors.length === 1 ? 'Floor' : 'Floors', cfg.floors.some(function (f) { return !f.image; }) ? 'is-warn' : ''),
      tile(cfg.collections.length, cfg.collections.length === 1 ? 'Collection' : 'Collections'),
      tile(cfg.shelves.length, 'Rack faces \u00b7 ' + ranged + ' with ranges'),
      tile(errs.length + warns.length, 'Problems to check', errs.length ? 'is-bad' : warns.length ? 'is-warn' : 'is-good')));

    // test a call number
    var tcn = h('input', { class: 'input mono', id: 'testCn', placeholder: 'e.g. 330.2 S224', autocomplete: 'off', spellcheck: 'false' });
    var tloc = h('input', { class: 'input', id: 'testLoc', placeholder: 'optional, e.g. Reference', autocomplete: 'off' });
    var out = h('div', { class: 'test-result', hidden: true, 'aria-live': 'polite' });
    var form = h('form', { class: 'stack' },
      h('div', { class: 'form-grid' }, field('testCn', 'Call number', tcn), field('testLoc', 'Koha shelving location', tloc)),
      h('div', { class: 'row' }, h('button', { type: 'submit', class: 'btn btn--primary' }, icon('search'), 'Find the rack')), out);
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      var q = { callno: tcn.value.trim(), loc: tloc.value.trim() };
      if (!q.callno && !q.loc) { tcn.focus(); return; }
      var r = eng.find(q);
      U.clear(out);
      out.hidden = false;
      out.className = 'test-result ' + (r.shelf ? 'is-found' : 'is-miss');
      var link = 'index.html?callno=' + encodeURIComponent(q.callno) + (q.loc ? '&loc=' + encodeURIComponent(q.loc) : '');
      if (r.shelf) {
        U.append(out, [
          h('strong', null, rackName(r.shelf) + ' \u2014 ' + (r.floor ? r.floor.name : '?') + ', ' + (r.collection ? r.collection.name : '?')),
          h('span', null, 'Range ', h('span', { class: 'mono' }, eng.rangeText(r.shelf)), r.shelf.subject ? ' \u00b7 ' + r.shelf.subject : ''),
          r.status === 'collection' ? h('span', null, 'No range matched; the whole collection would be highlighted.') : null,
          r.shelves.length > 1 ? h('span', null, 'Also matches: ' + r.shelves.slice(1).map(rackName).join(', ')) : null,
          r.alternatives.length ? h('span', null, 'Other collections with this range: ' + r.alternatives.map(function (a) { return a.collection.name; }).join(', ')) : null,
          h('a', { href: link, target: A.mode === 'server' ? '_blank' : null }, 'Open on the public page')
        ]);
      } else {
        U.append(out, [h('strong', null, 'No rack found'), h('span', null, 'No range includes this call number. Add or widen a range in Racks & ranges.')]);
      }
    });

    var steps = [
      { done: cfg.floors.length > 0 && cfg.floors.every(function (f) { return !!f.image; }), title: 'Add your floors and upload their maps', tab: 'floors' },
      { done: cfg.collections.length > 0 && cfg.collections.every(function (c) { return !!c.match; }), title: 'Match collections to Koha shelving locations', tab: 'collections' },
      { done: cfg.shelves.length > 0 && !cfg.shelves.some(function (s) { return s.unplaced; }), title: 'Draw every rack on the map', tab: 'map' },
      { done: ranged > 0 && !errs.length, title: 'Enter call-number ranges for the racks', tab: 'racks' },
      { done: !!cfg.profile.kohaDone, title: 'Add the Locate button to the Koha OPAC', tab: 'koha' },
      { done: !isDirty(), title: A.mode === 'server' ? 'Save your changes' : 'Save, then export config.json to the server', tab: A.mode === 'server' ? null : 'data' }
    ];
    var checklist = h('ol', { class: 'checklist' }, steps.map(function (s, i) {
      return h('li', { class: s.done ? 'is-done' : '' },
        h('span', { class: 'check-dot', 'aria-hidden': 'true' }, s.done ? icon('check') : String(i + 1)),
        h('span', { class: 'ck-title' }, s.title, h('span', { class: 'sr-only' }, s.done ? ' (done)' : ' (to do)')),
        s.tab ? btn('Open', null, function () { go(s.tab); }, 'btn--sm') : (s.done ? null : btn('Save', null, function () { save(); }, 'btn--sm btn--primary')));
    }));

    main.appendChild(h('div', { class: 'grid-2' },
      h('section', { class: 'card' }, h('h2', null, 'Test a call number'), h('p', { class: 'muted' }, 'Check where the locator would send a reader before you publish.'), form),
      h('section', { class: 'card' }, h('h2', null, 'Setup checklist'), checklist)));

    main.appendChild(issuesCard(issues, 10));
    main.appendChild(h('p', { class: 'muted small' }, A.mode === 'server'
      ? 'Last published: ' + (U.fmtDate(cfg.updatedAt) || 'never') + '.'
      : 'Browser-only mode. Last saved in this browser: ' + (U.fmtDate(cfg.updatedAt) || 'not yet') + '.'));
  }

  function tile(num, label, cls) {
    return h('div', { class: 'tile ' + (cls || '') }, h('span', { class: 'num' }, String(num)), h('span', { class: 'lbl' }, label));
  }

  function issuesCard(issues, limit) {
    var card = h('section', { class: 'card' });
    var head = h('div', { class: 'card-head' }, h('h2', null, issues.length ? 'Problems to check (' + issues.length + ')' : 'No problems found'));
    if (issues.length > (limit || 999)) head.appendChild(btn('See all', 'arrow', function () { go('racks'); }, 'btn--sm'));
    card.appendChild(head);
    if (!issues.length) {
      card.appendChild(h('p', { class: 'muted' }, 'Every rack has a valid range and no two ranges overlap.'));
      return card;
    }
    card.appendChild(h('ul', { class: 'issues' }, issues.slice(0, limit || 999).map(function (it) {
      var lvl = it.level === 'error' ? 'error' : it.level === 'warn' ? 'warn' : 'info';
      var action = null;
      if (it.shelfId) action = btn('Show', null, function () { showRackRow(it.shelfId); }, 'btn--sm');
      else if (/floor/i.test(it.message)) action = btn('Floors', null, function () { go('floors'); }, 'btn--sm');
      else if (/collection/i.test(it.message)) action = btn('Collections', null, function () { go('collections'); }, 'btn--sm');
      return h('li', { class: 'issue issue--' + lvl },
        icon(lvl === 'error' ? 'alert' : lvl === 'warn' ? 'alert' : 'info'),
        h('span', null, h('span', { class: 'sr-only' }, lvl + ': '), it.message), action);
    })));
    return card;
  }

  function showRackRow(id) {
    A.filters = { q: '', floor: '', coll: '', problems: false };
    go('racks');
    setTimeout(function () {
      var row = document.getElementById('row-' + id);
      if (row) {
        row.scrollIntoView({ block: 'center' });
        row.classList.add('is-flash');
        var first = row.querySelector('input');
        if (first) first.focus({ preventScroll: true });
      }
    }, 30);
  }

  function showOnMap(id) {
    var s = shelf(id);
    if (!s) return;
    A.floorId = s.floor;
    A.sel = { type: 'shelf', id: id };
    A.focusSel = true;
    go('map');
  }

  /* ========================================================== MAP EDITOR */
  function renderMapEditor(main) {
    main.appendChild(pageHead('Map editor', 'Draw each rack face on the floor map, then give it a label and a call-number range.'));
    if (!A.cfg.floors.length) {
      main.appendChild(h('section', { class: 'card' }, h('h2', null, 'Add a floor first'),
        h('p', null, 'The editor needs at least one floor. Add the Ground Floor and upload its map.'),
        h('div', { class: 'row' }, btn('Go to Floors', 'layers', function () { go('floors'); }, 'btn--primary'))));
      return;
    }
    if (!A.engine.floorById[A.floorId]) A.floorId = A.cfg.floors[0].id;

    var floorSel = selectInput('edFloor', floorOptions(), A.floorId, function (v) {
      A.floorId = v; A.sel = null;
      edLoad(true);
    });
    var toolBtns = {};
    var seg = h('div', { class: 'seg', role: 'group', 'aria-label': 'Drawing tools' }, TOOLS.map(function (t) {
      var b = h('button', { type: 'button', 'aria-pressed': A.tool === t.id ? 'true' : 'false', title: t.hint }, icon(t.icon), t.name);
      b.addEventListener('click', function () { setTool(t.id); });
      toolBtns[t.id] = b;
      return b;
    }));
    var bar = h('div', { class: 'ed-bar' },
      h('div', { class: 'field' }, h('label', { for: 'edFloor' }, 'Floor'), floorSel),
      seg,
      btn('Floor map image', 'upload', function () { uploadFloorImage(A.floorId); }),
      h('span', { class: 'hint', id: 'edHint' }, TOOLS.filter(function (t) { return t.id === A.tool; })[0].hint));
    var canvas = h('div', { class: 'ed-canvas', id: 'edCanvas', tabindex: '0', 'aria-label': 'Floor map editor. Use the tools above; arrow keys nudge the selected item.' });
    var side = h('aside', { class: 'ed-side', id: 'edSide', 'aria-label': 'Properties', 'data-keep-scroll': '' });
    main.appendChild(bar);
    main.appendChild(h('div', { class: 'ed-main' }, canvas, side));

    A.ed = { canvas: canvas, side: side, floorSel: floorSel, toolBtns: toolBtns };
    A.mv = new L.MapView(canvas, {
      mode: 'edit',
      onSelect: function (sel) { A.sel = sel; edSide(); },
      onChange: edOnChange,
      onDrag: edOnDrag,
      onCreate: edOnCreate,
      onPlace: edOnPlace,
      onImageSize: edOnImageSize,
      onImageError: function () { var f = floor(A.floorId); if (f) edEmpty(f); }
    });
    A.mv.setTool(A.tool);
    edLoad(true);
    if (A.focusSel && A.sel) {
      A.focusSel = false;
      var id = A.sel.id;
      setTimeout(function () { if (A.mv) A.mv.focus([id], true); }, 60);
    }
  }

  function setTool(t) {
    A.tool = t;
    if (!A.ed) return;
    Object.keys(A.ed.toolBtns).forEach(function (k) { A.ed.toolBtns[k].setAttribute('aria-pressed', k === t ? 'true' : 'false'); });
    var hint = document.getElementById('edHint');
    if (hint) hint.textContent = TOOLS.filter(function (x) { return x.id === t; })[0].hint;
    if (A.mv) A.mv.setTool(t);
    say(TOOLS.filter(function (x) { return x.id === t; })[0].name + ' tool');
  }

  function edLoad(refit) {
    var f = A.engine.floorById[A.floorId];
    if (!f || !A.mv) return;
    A.mv.setData({
      floor: f,
      shelves: A.cfg.shelves.filter(function (s) { return s.floor === f.id; }),
      landmarks: A.cfg.landmarks.filter(function (l) { return l.floor === f.id; }),
      collById: A.engine.collById,
      refit: !!refit
    });
    if (A.sel && !selectionExists(A.sel)) A.sel = null;
    A.mv.select(A.sel, false);
    edEmpty(f);
    later('side', function () { keepFocus(edSide); });
  }

  function edRefresh() {
    if (!A.ed) return;
    if (!A.engine.floorById[A.floorId]) A.floorId = A.cfg.floors[0] ? A.cfg.floors[0].id : null;
    if (!A.floorId) { A.mv.destroy(); A.mv = null; A.ed = null; renderTab(); return; }
    var sel = A.ed.floorSel;
    U.clear(sel);
    floorOptions().forEach(function (o) { sel.appendChild(h('option', { value: o.value, selected: o.value === A.floorId }, o.label)); });
    edLoad(false);
  }

  function selectionExists(sel) {
    if (sel.type === 'shelf') { var s = shelf(sel.id); return !!s && s.floor === A.floorId; }
    if (sel.type === 'landmark') { var l = byId(A.cfg.landmarks, sel.id); return !!l && l.floor === A.floorId; }
    if (sel.type === 'here') { var f = floor(A.floorId); return !!(f && f.youAreHere); }
    return false;
  }

  function edEmpty(f) {
    if (f.image && !A.mv.imageError) { A.mv.setEmpty(null); return; }
    A.mv.setEmpty(h('div', { class: 'ed-empty' },
      h('strong', null, f.image ? 'The map image for this floor could not be loaded' : 'No floor map for ' + f.name + ' yet'),
      h('span', null, 'Upload a PNG or JPG of the floor plan. You can still draw racks on the grid and line them up later.'),
      btn('Upload floor map', 'upload', function () { uploadFloorImage(f.id); }, 'btn--primary')));
  }

  function edOnImageSize(nw, nh, f) {
    if (!f || (f.width === nw && f.height === nh)) return;
    // The stored size only scales the drawing; racks are kept as fractions, so this is safe.
    var ff = floor(f.id);
    if (!ff) return;
    ff.width = nw; ff.height = nh;
    A.engine = new L.Engine(A.cfg);
    updateState();
    if (A.mv && A.floorId === f.id) edLoad(true);
  }

  function edOnChange(type, id, geom) {
    change(function (cfg) {
      if (type === 'shelf') { var s = byId(cfg.shelves, id); if (s) { Object.assign(s, geom); s.unplaced = false; } }
      else if (type === 'landmark') { var l = byId(cfg.landmarks, id); if (l) Object.assign(l, { x: geom.x, y: geom.y }); }
      else if (type === 'here') { var f = byId(cfg.floors, A.floorId); if (f && f.youAreHere) { f.youAreHere.x = geom.x; f.youAreHere.y = geom.y; } }
    }, { render: false });
    edLoad(false);
    say('Moved');
  }

  function edOnDrag(type, id, g) {
    if (type !== 'shelf') return;
    ['x', 'y', 'w', 'h'].forEach(function (k) {
      var n = document.getElementById('g-' + k);
      if (n && g[k] != null) n.value = U.round(g[k] * 100, 2);
    });
  }

  function nextLabel() {
    var best = 0, prefix = 'R';
    var counts = {};
    A.cfg.shelves.forEach(function (s) {
      var m = /^(.*?)(\d+)\s*$/.exec(s.label || '');
      if (!m) return;
      counts[m[1]] = (counts[m[1]] || 0) + 1;
      best = Math.max(best, parseInt(m[2], 10));
    });
    var top = Object.keys(counts).sort(function (a, b) { return counts[b] - counts[a]; })[0];
    if (top != null) prefix = top;
    return prefix + (best + 1);
  }

  function defaultCollId() {
    if (A.lastColl && A.engine.collById[A.lastColl]) return A.lastColl;
    var d = A.engine.defaultCollection();
    return d ? d.id : null;
  }

  function edOnCreate(rect) {
    var cid = defaultCollId();
    if (!cid) { U.toast('Create a collection first (Collections).', 'bad'); return; }
    var id = U.uid('sh');
    change(function (cfg) {
      cfg.shelves.push({ id: id, floor: A.floorId, collection: cid, label: nextLabel(), side: 'A', start: '', end: '', subject: '', note: '', color: '',
        x: rect.x, y: rect.y, w: rect.w, h: rect.h });
    }, { render: false });
    A.sel = { type: 'shelf', id: id };
    edLoad(false);
    say('Rack added. Type its call-number range.');
    setTimeout(function () { var st = document.getElementById('f-start'); if (st) st.focus(); }, 30);
  }

  function edOnPlace(kind, pt) {
    if (kind === 'landmark') {
      var id = U.uid('lm');
      change(function (cfg) { cfg.landmarks.push({ id: id, floor: A.floorId, type: 'info', label: '', x: pt.x, y: pt.y }); }, { render: false });
      A.sel = { type: 'landmark', id: id };
      setTool('select');
      edLoad(false);
      setTimeout(function () { var t = document.getElementById('lm-type'); if (t) t.focus(); }, 30);
    } else if (kind === 'here') {
      change(function (cfg) {
        var f = byId(cfg.floors, A.floorId);
        f.youAreHere = { x: pt.x, y: pt.y, label: (f.youAreHere && f.youAreHere.label) || 'You are here' };
      }, { render: false });
      A.sel = { type: 'here', id: '__here' };
      setTool('select');
      edLoad(false);
    }
  }

  function edKey(e) {
    var k = (e.key || '').toLowerCase();
    if (e.ctrlKey || e.metaKey) {
      if (k === 'd' && A.sel && A.sel.type === 'shelf') { e.preventDefault(); duplicateShelf(A.sel.id, 'next'); }
      return;
    }
    if (k === 'escape') {
      if (A.tool !== 'select') setTool('select');
      else if (A.sel) { A.sel = null; A.mv.select(null, false); edSide(); }
      return;
    }
    var tool = TOOLS.filter(function (t) { return t.key === k; })[0];
    if (tool && !e.altKey) { setTool(tool.id); return; }
    if ((k === 'delete' || k === 'backspace') && A.sel) { e.preventDefault(); deleteSelection(); return; }
    if (/^arrow/.test(k) && A.sel) {
      e.preventDefault();
      var step = e.shiftKey ? 0.01 : 0.0015;
      var dx = k === 'arrowleft' ? -step : k === 'arrowright' ? step : 0;
      var dy = k === 'arrowup' ? -step : k === 'arrowdown' ? step : 0;
      nudge(dx, dy);
    }
  }

  function nudge(dx, dy) {
    var sel = A.sel;
    change(function (cfg) {
      if (sel.type === 'shelf') {
        var s = byId(cfg.shelves, sel.id);
        if (!s) return;
        s.x = U.round(U.clamp(s.x + dx, 0, 1 - s.w), 5);
        s.y = U.round(U.clamp(s.y + dy, 0, 1 - s.h), 5);
        s.unplaced = false;
      } else if (sel.type === 'landmark') {
        var l = byId(cfg.landmarks, sel.id);
        if (l) { l.x = U.round(U.clamp(l.x + dx, 0, 1), 5); l.y = U.round(U.clamp(l.y + dy, 0, 1), 5); }
      } else if (sel.type === 'here') {
        var f = byId(cfg.floors, A.floorId);
        if (f && f.youAreHere) { f.youAreHere.x = U.clamp(f.youAreHere.x + dx, 0, 1); f.youAreHere.y = U.clamp(f.youAreHere.y + dy, 0, 1); }
      }
    }, { render: false });
    edLoad(false);
  }

  function deleteSelection() {
    var sel = A.sel;
    if (!sel) return;
    var name = '';
    change(function (cfg) {
      if (sel.type === 'shelf') {
        var s = byId(cfg.shelves, sel.id); name = s ? rackName(s) : 'Rack';
        cfg.shelves = cfg.shelves.filter(function (x) { return x.id !== sel.id; });
      } else if (sel.type === 'landmark') {
        name = 'Landmark';
        cfg.landmarks = cfg.landmarks.filter(function (x) { return x.id !== sel.id; });
      } else if (sel.type === 'here') {
        name = '\u201cYou are here\u201d marker';
        var f = byId(cfg.floors, A.floorId); if (f) f.youAreHere = null;
      }
    }, { render: false });
    A.sel = null;
    edLoad(false);
    U.toast(name + ' deleted. Press Ctrl+Z to undo.');
  }

  function otherSide(side) {
    var s = String(side || '').trim();
    if (!s || s.toUpperCase() === 'A') return 'B';
    if (s.toUpperCase() === 'B') return 'A';
    if (/^\d+$/.test(s)) return String(parseInt(s, 10) + 1);
    return s + '2';
  }

  function incLabel(label) {
    var m = /^(.*?)(\d+)(\D*)$/.exec(label || '');
    if (!m) return (label || 'R') + ' 2';
    return m[1] + (parseInt(m[2], 10) + 1) + m[3];
  }

  function duplicateShelf(id, mode) {
    var s = shelf(id);
    if (!s) return;
    var f = floor(s.floor);
    var horizontal = s.w * f.width >= s.h * f.height;
    var c = clone(s);
    c.id = U.uid('sh');
    c.start = ''; c.end = ''; c.subject = ''; c.note = '';
    if (mode === 'otherSide') {
      if (horizontal) c.y = s.y + s.h; else c.x = s.x + s.w;
      c.side = otherSide(s.side);
    } else if (s.section && isFinite(parseFloat(s.section))) {
      var prev = faceSibling(s, parseFloat(s.section) - 1);
      if (horizontal) c.x = s.x + (prev && prev.x > s.x ? -1 : 1) * s.w;
      else c.y = s.y + (prev && prev.y > s.y ? -1 : 1) * s.h;
      c.section = String(parseFloat(s.section) + 1);
    } else {
      if (horizontal) c.y = s.y + s.h * 2.6; else c.x = s.x + s.w * 2.6;
      c.label = incLabel(s.label);
    }
    var twin = A.cfg.shelves.filter(function (x) {
      return x.id !== s.id && x.floor === c.floor && U.norm(x.label) === U.norm(c.label) && U.norm(x.side) === U.norm(c.side) && U.norm(x.section) === U.norm(c.section);
    })[0];
    if (twin) {   // it already exists: go to it, so ranges can be typed in one after another
      A.sel = { type: 'shelf', id: twin.id };
      A.mv.select(A.sel, false);
      A.mv.focus([twin.id], true);
      edSide();
      say('Showing ' + rackName(twin));
      setTimeout(function () { var st = document.getElementById('f-start'); if (st) st.focus(); }, 30);
      return;
    }
    c.x = U.round(U.clamp(c.x, 0, 1 - c.w), 5);
    c.y = U.round(U.clamp(c.y, 0, 1 - c.h), 5);
    change(function (cfg) {
      if (mode === 'otherSide' && !s.side) { var o = byId(cfg.shelves, id); if (o) o.side = 'A'; }
      cfg.shelves.push(c);
    }, { render: false });
    A.sel = { type: 'shelf', id: c.id };
    edLoad(false);
    say(mode === 'otherSide' ? 'Other side added' : 'Rack duplicated');
    setTimeout(function () { var st = document.getElementById('f-start'); if (st) st.focus(); }, 30);
  }

  function faceKey(x) { return x.floor + '|' + U.norm(x.label) + '|' + U.norm(x.side); }

  function faceSibling(s, num) {
    return A.cfg.shelves.filter(function (x) { return x.id !== s.id && x.section && faceKey(x) === faceKey(s) && parseFloat(x.section) === num; })[0] || null;
  }

  var FROM_OPTS = [{ value: 'left', label: 'Left' }, { value: 'right', label: 'Right' }];

  // Which end section 1 is at, for a reader standing in front of the face. Applies to every section of that face.
  function setFaceFrom(s, v) {
    var key = faceKey(s);
    change(function (cfg) { cfg.shelves.forEach(function (x) { if (x.section && faceKey(x) === key) x.numberFrom = v; }); }, { render: false });
    if (A.tab === 'map' && A.ed) edLoad(false); else refresh();
    say('Section 1 of ' + L.rackName({ label: s.label, side: s.side }, true) + ' is on the ' + v);
  }

  function levelsInput(s) {
    var lv = h('input', { class: 'input', id: 'f-levels', type: 'number', min: '0', max: '20', step: '1', value: s.levels ? String(s.levels) : '', placeholder: 'e.g. 6' });
    lv.addEventListener('change', function () { setShelf(s.id, { levels: U.clamp(parseInt(lv.value, 10) || 0, 0, 20) }); });
    return lv;
  }

  // Divide one rack face into numbered sections, as on a plan where each face has (say) 9 sections.
  function splitShelf(id) {
    var s = shelf(id);
    if (!s) return;
    var f = floor(s.floor);
    var horizontal = s.w * f.width >= s.h * f.height;
    var n = h('input', { class: 'input', id: 'sp-n', type: 'number', min: '2', max: '30', value: '9', required: true });
    var lv = h('input', { class: 'input', id: 'sp-levels', type: 'number', min: '0', max: '20', value: s.levels ? String(s.levels) : '6' });
    var dir = selectInput('sp-dir', horizontal
      ? [{ value: 'fwd', label: 'Left end of the rack' }, { value: 'rev', label: 'Right end of the rack' }]
      : [{ value: 'fwd', label: 'Top end of the rack' }, { value: 'rev', label: 'Bottom end of the rack' }], 'fwd', function () {});
    var from = selectInput('sp-from', FROM_OPTS, s.numberFrom === 'right' ? 'right' : 'left', function () {});
    modal({
      title: 'Split ' + rackName(s) + ' into sections',
      body: [
        h('p', null, 'The rack face is cut into equal sections numbered 1, 2, 3\u2026 Each gets its own call-number range, so readers are sent to the exact section.'),
        (s.start || s.end) ? h('p', { class: 'issue issue--warn' }, icon('alert'), h('span', null, 'This face\u2019s range (' + A.engine.rangeText(s) + ') will be removed. Enter a range for each section afterwards; until then searches skip them.'), null) : null,
        h('div', { class: 'form-grid' }, field('sp-n', 'Number of sections', n), field('sp-levels', 'Shelves in each section', lv),
          field('sp-dir', 'On this map, section 1 is at the', dir), field('sp-from', 'Facing the shelf, section 1 is on the', from))
      ],
      actions: [{ label: 'Cancel', value: 'cancel' }, { label: 'Split', value: 'ok', kind: 'primary', autofocus: true }]
    }).then(function (r) {
      if (r.value !== 'ok') return;
      var count = U.clamp(parseInt(n.value, 10) || 0, 2, 30);
      var levels = U.clamp(parseInt(lv.value, 10) || 0, 0, 20);
      var rev = dir.value === 'rev', numberFrom = from.value === 'right' ? 'right' : 'left';
      var ids = [];
      change(function (cfg) {
        cfg.shelves = cfg.shelves.filter(function (x) { return x.id !== id; });
        for (var i = 0; i < count; i++) {
          var k = rev ? count - i : i + 1;
          var part = {
            id: U.uid('sh'), floor: s.floor, collection: s.collection, label: s.label, side: s.side, section: String(k), levels: levels, numberFrom: numberFrom,
            start: '', end: '', subject: s.subject, note: '', color: s.color,
            x: horizontal ? U.round(s.x + s.w * i / count, 5) : s.x, y: horizontal ? s.y : U.round(s.y + s.h * i / count, 5),
            w: horizontal ? U.round(s.w / count, 5) : s.w, h: horizontal ? s.h : U.round(s.h / count, 5)
          };
          ids.push(part);
          cfg.shelves.push(part);
        }
      }, { render: false });
      var first = ids.filter(function (x) { return x.section === '1'; })[0] || ids[0];
      A.sel = { type: 'shelf', id: first.id };
      edLoad(false);
      U.toast(rackName(s) + ' split into ' + count + ' sections. Enter a range for each' + ((s.start || s.end) ? ' (the face held ' + A.engine.rangeText(s) + ').' : '.'), 'good');
    });
  }

  function setShelf(id, patch, opts) {
    change(function (cfg) { var s = byId(cfg.shelves, id); if (s) Object.assign(s, patch); }, { render: false });
    if (A.tab === 'map' && A.ed) edLoad(false);
    else if (!opts || opts.render !== false) refresh();
  }

  /* --------------------------------------------------------- side panel */
  function edSide() {
    if (!A.ed) return;
    var side = A.ed.side;
    U.clear(side);
    var sel = A.sel;
    if (sel && sel.type === 'shelf' && shelf(sel.id)) return edShelfForm(side, shelf(sel.id));
    if (sel && sel.type === 'landmark' && byId(A.cfg.landmarks, sel.id)) return edLandmarkForm(side, byId(A.cfg.landmarks, sel.id));
    if (sel && sel.type === 'here' && floor(A.floorId) && floor(A.floorId).youAreHere) return edHereForm(side, floor(A.floorId));
    edFloorSummary(side);
  }

  function parseNote(id, value, collection) {
    var n = h('p', { class: 'parse-note', id: id + '-note' });
    if (!value) return n;
    var p = CN.parse(value, collection ? collection.scheme : 'ddc', collection ? collection.prefixes : '');
    if (!p.valid) { n.classList.add('is-bad'); n.textContent = 'Not a valid ' + schemeName(collection) + ' call number.'; }
    return n;
  }

  function schemeName(c) {
    var s = D.schemes.filter(function (x) { return x.id === (c ? c.scheme : 'ddc'); })[0];
    return s ? s.name.replace(/ \(.*\)$/, '') : 'DDC';
  }

  function edShelfForm(side, s) {
    var col = A.engine.collById[s.collection];
    var commit = function (key, clean) { return function (v) { var p = {}; p[key] = clean ? clean(v) : v; setShelf(s.id, p); }; };
    var trim = function (v) { return String(v).trim(); };
    side.appendChild(h('div', { class: 'card-head' },
      h('h2', null, rackName(s)),
      iconBtn('close', 'Deselect (Esc)', function () { A.sel = null; A.mv.select(null, false); edSide(); }, 'btn--ghost btn--sm')));
    if (s.unplaced) side.appendChild(h('p', { class: 'issue issue--warn' }, icon('alert'), h('span', null, 'Imported without a position. Drag it into place.'), null));

    var testIn = h('input', { class: 'input mono', id: 'f-test', placeholder: 'Try a call number', autocomplete: 'off', spellcheck: 'false' });
    var testOut = h('p', { class: 'parse-note', id: 'f-test-out', 'aria-live': 'polite' });
    testIn.addEventListener('input', function () {
      var v = testIn.value.trim();
      if (!v) { testOut.textContent = ''; testOut.className = 'parse-note'; return; }
      var c2 = A.engine.collById[s.collection];
      var p = CN.parse(v, c2 ? c2.scheme : 'ddc', c2 ? c2.prefixes : '');
      var pr = A.engine.prepared[s.id];
      var inside = p.valid && pr && !pr.zone && CN.inRange(p.key, pr.startKey, pr.endKey);
      testOut.className = 'parse-note' + (inside ? '' : ' is-bad');
      testOut.textContent = !p.valid ? 'Not a valid call number for this collection.' : inside ? '\u2713 Inside this rack\u2019s range' : '\u2717 Outside this rack\u2019s range';
    });

    side.appendChild(h('div', { class: 'form-grid' },
      field('f-label', 'Rack label', textInput('f-label', s.label, commit('label', trim), { placeholder: 'e.g. R12' })),
      field('f-side', 'Side / face', textInput('f-side', s.side, commit('side', trim), { placeholder: 'A, B or blank', maxlength: 12 })),
      field('f-section', 'Section', textInput('f-section', s.section, commit('section', trim), { placeholder: 'e.g. 4 (or blank)', maxlength: 8 })),
      field('f-levels', 'Shelves in a section', levelsInput(s)),
      s.section ? h('div', { class: 'span-all' }, field('f-from', 'Facing the shelf, section 1 is on the', selectInput('f-from', FROM_OPTS, s.numberFrom === 'right' ? 'right' : 'left', function (v) { setFaceFrom(s, v); }))) : null,
      h('div', { class: 'span-all' }, field('f-coll', 'Collection', selectInput('f-coll', collOptions(), s.collection, function (v) { A.lastColl = v; setShelf(s.id, { collection: v }); }))),
      h('div', null, field('f-start', 'From call number', textInput('f-start', s.start, commit('start', trim), { class: 'input mono', placeholder: 'e.g. 330', spellcheck: 'false' })), parseNote('f-start', s.start, col)),
      h('div', null, field('f-end', 'To call number', textInput('f-end', s.end, commit('end', trim), { class: 'input mono', placeholder: 'e.g. 339.99', spellcheck: 'false' })), parseNote('f-end', s.end, col)),
      h('p', { class: 'hint span-all' }, 'Leave both blank for a display area (New Arrivals, journals). The \u201cTo\u201d number includes everything under it: 339.99 covers 339.99 S224.'),
      h('div', { class: 'span-all' }, field('f-test', 'Check a call number', testIn), testOut),
      h('div', { class: 'span-all' }, field('f-subject', 'Subject shown to readers', textInput('f-subject', s.subject, commit('subject', trim), { placeholder: 'e.g. Economics \u2014 general' }))),
      h('div', { class: 'span-all' }, field('f-note', 'Note (optional)', textArea('f-note', s.note, commit('note', trim), { rows: 2, placeholder: 'e.g. Textbooks are on the top two shelves' })))
    ));

    var own = !!s.color;
    var colorIn = h('input', { type: 'color', class: 'input', id: 'f-color', value: s.color || (col ? col.color : '#3D7EA6'), disabled: !own, 'aria-label': 'Rack colour' });
    colorIn.addEventListener('change', function () { setShelf(s.id, { color: colorIn.value }); });
    side.appendChild(h('div', { class: 'row' },
      checkbox('f-owncolor', 'Own colour', own, function (on) { setShelf(s.id, { color: on ? (col ? col.color : '#3D7EA6') : '' }); }),
      colorIn));

    var geo = h('div', { class: 'geo' }, ['x', 'y', 'w', 'h'].map(function (k) {
      var inp = h('input', { type: 'number', class: 'input', id: 'g-' + k, step: '0.1', min: '0', max: '100', value: U.round(s[k] * 100, 2), 'aria-label': { x: 'Left, %', y: 'Top, %', w: 'Width, %', h: 'Height, %' }[k] });
      inp.addEventListener('change', function () {
        var v = parseFloat(inp.value);
        if (!isFinite(v)) return;
        var p = {}; p[k] = U.round(U.clamp(v / 100, k === 'w' || k === 'h' ? 0.002 : 0, 1), 5);
        p.unplaced = false;
        setShelf(s.id, p);
      });
      return h('label', { class: 'field small' }, h('span', null, { x: 'Left %', y: 'Top %', w: 'Width %', h: 'Height %' }[k]), inp);
    }));
    side.appendChild(h('details', null, h('summary', { class: 'label' }, 'Exact position and size'), geo));

    side.appendChild(h('div', { class: 'row' },
      s.section ? null : btn('Split into sections', 'grid', function () { splitShelf(s.id); }, 'btn--sm', { title: 'Divide this rack face into numbered sections' }),
      btn('Other side', 'duplicate', function () { duplicateShelf(s.id, 'otherSide'); }, 'btn--sm', { title: 'Add the opposite face of this rack' }),
      btn(s.section ? 'Next section' : 'Next rack', 'plus', function () { duplicateShelf(s.id, 'next'); }, 'btn--sm', { title: s.section ? 'Add the next section beside this one (Ctrl+D)' : 'Copy this rack with the next number (Ctrl+D)' }),
      btn('Delete', 'trash', deleteSelection, 'btn--sm btn--danger')));
  }

  function edLandmarkForm(side, l) {
    side.appendChild(h('div', { class: 'card-head' }, h('h2', null, 'Landmark'),
      iconBtn('close', 'Deselect (Esc)', function () { A.sel = null; A.mv.select(null, false); edSide(); }, 'btn--ghost btn--sm')));
    var set = function (patch) { change(function (cfg) { var x = byId(cfg.landmarks, l.id); if (x) Object.assign(x, patch); }, { render: false }); edLoad(false); };
    side.appendChild(h('div', { class: 'stack' },
      field('lm-type', 'Type', selectInput('lm-type', D.landmarkTypes.map(function (t) { return { value: t.id, label: t.name }; }), l.type, function (v) { set({ type: v }); })),
      field('lm-label', 'Label', textInput('lm-label', l.label, function (v) { set({ label: v.trim() }); }, { placeholder: 'e.g. Circulation desk' })),
      h('p', { class: 'hint' }, 'Drag the icon to move it. Landmarks help readers orient themselves; their labels appear when the map is zoomed in.'),
      h('div', { class: 'field' }, h('span', { class: 'label' }, 'Link for a \u201cYou are here\u201d QR sticker at this spot'),
        h('p', { class: 'mono small', style: { 'word-break': 'break-all' } }, locatorBase() + 'index.html?here=' + encodeURIComponent(l.id)),
        h('div', { class: 'row' }, btn('Copy link', 'copy', function () {
          U.copy(locatorBase() + 'index.html?here=' + encodeURIComponent(l.id)).then(function (ok) { U.toast(ok ? 'Link copied. Make a QR code from it for a sticker here.' : 'Could not copy', ok ? 'good' : 'bad'); });
        }, 'btn--sm'))),
      h('div', { class: 'row' }, btn('Delete landmark', 'trash', deleteSelection, 'btn--sm btn--danger'))));
  }

  function edHereForm(side, f) {
    side.appendChild(h('div', { class: 'card-head' }, h('h2', null, 'You are here'),
      iconBtn('close', 'Deselect (Esc)', function () { A.sel = null; A.mv.select(null, false); edSide(); }, 'btn--ghost btn--sm')));
    side.appendChild(h('div', { class: 'stack' },
      field('here-label', 'Label on the map', textInput('here-label', f.youAreHere.label, function (v) {
        change(function (cfg) { var ff = byId(cfg.floors, f.id); if (ff && ff.youAreHere) ff.youAreHere.label = v.trim() || 'You are here'; }, { render: false });
        edLoad(false);
      }, { placeholder: 'e.g. Main entrance' })),
      h('p', { class: 'hint' }, 'Put it where readers start on this floor: the entrance, an OPAC kiosk or the top of the stairs. Drag the blue dot to move it.'),
      h('div', { class: 'row' }, btn('Remove marker', 'trash', deleteSelection, 'btn--sm btn--danger'))));
  }

  function edFloorSummary(side) {
    var f = floor(A.floorId);
    var shelves = A.engine.sortedShelves().filter(function (s) { return s.floor === f.id; });
    var lms = A.cfg.landmarks.filter(function (l) { return l.floor === f.id; });
    side.appendChild(h('h2', null, f.name));
    side.appendChild(h('p', { class: 'muted small' }, f.image ? 'Map image ' + f.width + ' \u00d7 ' + f.height + ' px' : 'No map image yet'));
    side.appendChild(h('ol', { class: 'tips' },
      h('li', null, 'Choose ', h('strong', null, 'Draw rack'), ' (R) and drag a rectangle over one face of a rack.'),
      h('li', null, 'Type its label, side and call-number range in this panel.'),
      h('li', null, h('strong', null, 'Other side'), ' adds the opposite face; ', h('strong', null, 'Next rack'), ' copies it with the next number.'),
      h('li', null, 'Drag to move, drag the square handles to resize. Arrow keys nudge; hold Shift for bigger steps.'),
      h('li', null, 'Scroll or pinch to zoom. Drag empty space to pan. Ctrl+Z undoes.')));
    side.appendChild(h('h3', null, 'Racks on this floor (' + shelves.length + ')'));
    if (!shelves.length) side.appendChild(h('p', { class: 'muted small' }, 'None yet.'));
    else side.appendChild(h('ul', { class: 'mini-list' }, shelves.map(function (s) {
      var c = A.engine.collById[s.collection];
      var b = h('button', { type: 'button' }, swatch(c ? c.color : '#999'), h('span', null, rackName(s)), h('span', { class: 'mono' }, A.engine.rangeText(s)));
      b.addEventListener('click', function () { A.sel = { type: 'shelf', id: s.id }; A.mv.select(A.sel, false); A.mv.focus([s.id], true); edSide(); });
      return h('li', null, b);
    })));
    if (lms.length) {
      side.appendChild(h('h3', null, 'Landmarks (' + lms.length + ')'));
      side.appendChild(h('ul', { class: 'mini-list' }, lms.map(function (l) {
        var b = h('button', { type: 'button' }, h('span'), h('span', null, l.label || l.type), h('span', { class: 'mono' }, l.type));
        b.addEventListener('click', function () { A.sel = { type: 'landmark', id: l.id }; A.mv.select(A.sel, false); edSide(); });
        return h('li', null, b);
      })));
    }
  }

  /* ======================================================= RACKS TABLE */
  function renderRacks(main) {
    var eng = A.engine;
    var issues = eng.validate();
    var byShelf = {};
    issues.forEach(function (it) {
      [it.shelfId, it.extra].forEach(function (id) { if (id) (byShelf[id] = byShelf[id] || []).push(it); });
    });

    main.appendChild(pageHead('Racks & call-number ranges',
      'When books shift, change the From and To numbers here. Every change shows on the map at once; press Save to publish.',
      [btn('Add rack', 'plus', addRackRow, 'btn--primary'), btn('Import CSV', 'upload', importCsv), btn('Export CSV', 'download', exportCsv), btn('Copy CSV', 'copy', copyCsv)]));

    if (issues.length) {
      var det = h('details', { class: 'card', open: issues.some(function (i) { return i.level === 'error'; }) ? true : null });
      det.appendChild(h('summary', { class: 'label' }, 'Problems to check (' + issues.length + ')'));
      det.appendChild(issuesCard(issues, 999));
      main.appendChild(det);
    }

    var f = A.filters;
    var q = h('input', { class: 'input', id: 'rf-q', type: 'search', placeholder: 'Rack, subject or call number', value: f.q, autocomplete: 'off' });
    q.addEventListener('input', U.debounce(function () { f.q = q.value; keepFocus(renderTab); }, 200));
    main.appendChild(h('div', { class: 'tbl-tools' },
      h('div', { class: 'grow' }, field('rf-q', 'Search', q)),
      field('rf-floor', 'Floor', selectInput('rf-floor', [{ value: '', label: 'All floors' }].concat(floorOptions()), f.floor, function (v) { f.floor = v; keepFocus(renderTab); })),
      field('rf-coll', 'Collection', selectInput('rf-coll', [{ value: '', label: 'All collections' }].concat(collOptions()), f.coll, function (v) { f.coll = v; keepFocus(renderTab); })),
      h('div', { class: 'field' }, h('span', { class: 'label' }, '\u00a0'), checkbox('rf-problems', 'Only racks with problems', f.problems, function (v) { f.problems = v; keepFocus(renderTab); })),
      h('div', { class: 'field' }, h('span', { class: 'label' }, '\u00a0'), btn('Sort by range', 'refresh', function () { A.rackOrder = null; keepFocus(renderTab); }, '', { title: 'Re-sort the table by collection and call number' }))));

    // Keep the row order stable while editing so rows do not jump.
    var sorted = eng.sortedShelves();
    if (!A.rackOrder) A.rackOrder = sorted.map(function (s) { return s.id; });
    var known = {};
    A.rackOrder.forEach(function (id) { known[id] = 1; });
    sorted.forEach(function (s) { if (!known[s.id]) A.rackOrder.push(s.id); });
    var rows = A.rackOrder.map(shelf).filter(Boolean);

    var words = U.norm(f.q).split(' ').filter(Boolean);
    var cnQuery = CN.looksLikeCallNumber(f.q) ? f.q : '';
    rows = rows.filter(function (s) {
      if (f.floor && s.floor !== f.floor) return false;
      if (f.coll && s.collection !== f.coll) return false;
      if (f.problems && !byShelf[s.id]) return false;
      if (!words.length) return true;
      if (cnQuery) {
        var c = eng.collById[s.collection];
        if (c && eng.matchIn(c, cnQuery).ranged.indexOf(s) >= 0) return true;
      }
      var hay = U.norm([s.label, s.side, s.start, s.end, s.subject, s.note].join(' '));
      return words.every(function (w) { return hay.indexOf(w) >= 0; });
    });

    var tbody = h('tbody');
    rows.forEach(function (s) {
      var its = byShelf[s.id] || [];
      var hasErr = its.some(function (i) { return i.level === 'error'; });
      var hasWarn = its.some(function (i) { return i.level === 'warn'; });
      var flag = h('span', { class: 'row-flag ' + (hasErr ? 'is-error' : hasWarn ? 'is-warn' : 'is-ok'), title: its.map(function (i) { return i.message; }).join('\n') || 'OK' },
        icon(hasErr || hasWarn ? 'alert' : 'check'), h('span', { class: 'sr-only' }, its.length ? its.map(function (i) { return i.message; }).join('. ') : 'No problems'));
      var p = function (key) { return 'r-' + s.id + '-' + key; };
      var set = function (key) { return function (v) { var o = {}; o[key] = String(v).trim(); setShelf(s.id, o); }; };
      tbody.appendChild(h('tr', { id: 'row-' + s.id, class: hasErr ? 'has-error' : hasWarn ? 'has-warn' : '' },
        h('td', null, flag),
        h('td', null, selectInput(p('floor'), floorOptions(), s.floor, set('floor'), { 'aria-label': 'Floor' })),
        h('td', null, selectInput(p('coll'), collOptions(), s.collection, function (v) { setShelf(s.id, { collection: v }); }, { 'aria-label': 'Collection' })),
        h('td', null, textInput(p('label'), s.label, set('label'), { class: 'input w-s', 'aria-label': 'Rack label' })),
        h('td', null, textInput(p('side'), s.side, set('side'), { class: 'input w-xs', 'aria-label': 'Side' })),
        h('td', null, textInput(p('section'), s.section, set('section'), { class: 'input w-xs', 'aria-label': 'Section' })),
        h('td', null, textInput(p('start'), s.start, set('start'), { class: 'input mono w-m', 'aria-label': 'From call number', spellcheck: 'false', 'aria-invalid': its.some(function (i) { return /start/.test(i.message) && i.level === 'error'; }) ? 'true' : null })),
        h('td', null, textInput(p('end'), s.end, set('end'), { class: 'input mono w-m', 'aria-label': 'To call number', spellcheck: 'false', 'aria-invalid': its.some(function (i) { return /end/.test(i.message) && i.level === 'error'; }) ? 'true' : null })),
        h('td', null, textInput(p('subject'), s.subject, set('subject'), { class: 'input w-l', 'aria-label': 'Subject' })),
        h('td', null, textInput(p('note'), s.note, set('note'), { class: 'input w-l', 'aria-label': 'Note' })),
        h('td', null, h('div', { class: 'row', style: { 'flex-wrap': 'nowrap', gap: '2px' } },
          iconBtn('map', 'Show ' + rackName(s) + ' on the map', function () { showOnMap(s.id); }, 'btn--ghost btn--sm'),
          iconBtn('trash', 'Delete ' + rackName(s), function () {
            change(function (cfg) { cfg.shelves = cfg.shelves.filter(function (x) { return x.id !== s.id; }); });
            U.toast(rackName(s) + ' deleted. Press Ctrl+Z to undo.');
          }, 'btn--ghost btn--sm btn--danger')))));
    });

    var table = h('table', { class: 'tbl' },
      h('thead', null, h('tr', null, ['', 'Floor', 'Collection', 'Rack', 'Side', 'Section', 'From', 'To', 'Subject', 'Note', ''].map(function (t, i) {
        return h('th', { scope: 'col' }, t || h('span', { class: 'sr-only' }, i === 0 ? 'Status' : 'Actions'));
      }))), tbody);
    main.appendChild(h('div', { class: 'tbl-wrap', id: 'tblWrap', 'data-keep-scroll': '' }, table));
    main.appendChild(h('div', { class: 'tbl-foot' },
      h('span', null, rows.length + ' of ' + A.cfg.shelves.length + ' rack faces shown'),
      h('span', null, 'Tip: export to CSV, edit the ranges in Excel, then import the file back.')));
    if (!rows.length) tbody.appendChild(h('tr', null, h('td', { colspan: '11' }, h('p', { class: 'muted', style: { padding: '1rem' } }, A.cfg.shelves.length ? 'No racks match these filters.' : 'No racks yet. Draw them in the Map editor or import a CSV.'))));
  }

  function addRackRow() {
    var fid = A.filters.floor || A.floorId || (A.cfg.floors[0] && A.cfg.floors[0].id);
    if (!fid) { U.toast('Add a floor first.', 'bad'); return; }
    var cid = A.filters.coll || defaultCollId();
    if (!cid) { U.toast('Add a collection first.', 'bad'); return; }
    var id = U.uid('sh');
    change(function (cfg) {
      cfg.shelves.push({ id: id, floor: fid, collection: cid, label: nextLabel(), side: '', start: '', end: '', subject: '', note: '', color: '',
        x: 0.44, y: 0.47, w: 0.12, h: 0.025, unplaced: true });
    });
    setTimeout(function () {
      var row = document.getElementById('row-' + id);
      if (row) { row.scrollIntoView({ block: 'center' }); row.classList.add('is-flash'); var inp = document.getElementById('r-' + id + '-label'); if (inp) { inp.focus(); inp.select(); } }
    }, 30);
  }

  /* ---------------------------------------------------------------- CSV */
  var CSV_COLS = ['id', 'floor', 'collection', 'label', 'side', 'section', 'levels', 'start', 'end', 'subject', 'note', 'x', 'y', 'w', 'h'];

  function racksCsv() {
    var eng = A.engine;
    var rows = [CSV_COLS.slice()];
    eng.sortedShelves().forEach(function (s) {
      var f = eng.floorById[s.floor], c = eng.collById[s.collection];
      rows.push([s.id, f ? f.name : s.floor, c ? c.name : s.collection, s.label, s.side, s.section, s.levels || '', s.start, s.end, s.subject, s.note, s.x, s.y, s.w, s.h]);
    });
    return U.toCSV(rows);
  }

  function exportCsv() {
    if (U.download('racks-' + today() + '.csv', racksCsv(), 'text/csv;charset=utf-8')) U.toast('CSV downloaded', 'good');
  }

  function copyCsv() {
    U.copy(racksCsv()).then(function (ok) { U.toast(ok ? 'CSV copied. Paste it into a spreadsheet.' : 'Could not copy', ok ? 'good' : 'bad'); });
  }

  var ALIASES = {
    id: ['id'], floor: ['floor', 'level'], collection: ['collection', 'section', 'location', 'coll'],
    label: ['label', 'rack', 'rackno', 'racknumber', 'shelf'], side: ['side', 'face'],
    section: ['section', 'sec', 'sectionno', 'bay'], levels: ['levels', 'shelves', 'shelvesinasection', 'shelvespersection'],
    start: ['start', 'from', 'startcallnumber', 'fromcallnumber', 'begin'], end: ['end', 'to', 'endcallnumber', 'tocallnumber', 'until'],
    subject: ['subject', 'subjects', 'description'], note: ['note', 'notes', 'remarks'],
    x: ['x', 'left'], y: ['y', 'top'], w: ['w', 'width'], h: ['h', 'height']
  };

  function importCsv() {
    pickFile('.csv,text/csv,text/plain').then(function (file) {
      if (!file) return null;
      return readText(file).then(function (text) {
        var rows = U.parseCSV(text);
        if (rows.length < 2) throw new Error('The file has a header row but no racks.');
        var head = rows[0].map(function (x) { return U.norm(x).replace(/[^a-z]/g, ''); });
        var col = {};
        Object.keys(ALIASES).forEach(function (k) {
          for (var i = 0; i < head.length; i++) if (ALIASES[k].indexOf(head[i]) >= 0) { col[k] = i; break; }
        });
        if (col.floor == null || col.collection == null || col.label == null) throw new Error('The CSV needs at least the columns floor, collection and label. Download a template with Export CSV.');
        planImport(rows.slice(1), col);
      });
    }).catch(function (e) { U.toast(e.message, 'bad'); });
  }

  function findFloor(v) {
    var n = U.norm(v);
    return A.cfg.floors.filter(function (f) { return U.norm(f.id) === n || U.norm(f.name) === n || (f.shortName && U.norm(f.shortName) === n); })[0] || null;
  }

  function findColl(v) {
    var n = U.norm(v);
    return A.cfg.collections.filter(function (c) {
      return U.norm(c.id) === n || U.norm(c.name) === n || CN.splitList(c.match).map(U.norm).indexOf(n) >= 0;
    })[0] || null;
  }

  function planImport(rows, col) {
    var get = function (r, k) { return col[k] == null ? '' : String(r[col[k]] == null ? '' : r[col[k]]).trim(); };
    var plan = { update: [], add: [], skip: [] };
    var staged = {};
    rows.forEach(function (r, i) {
      var line = i + 2;
      var f = findFloor(get(r, 'floor')), c = findColl(get(r, 'collection'));
      if (!f) { plan.skip.push('Row ' + line + ': unknown floor \u201c' + get(r, 'floor') + '\u201d'); return; }
      if (!c) { plan.skip.push('Row ' + line + ': unknown collection \u201c' + get(r, 'collection') + '\u201d'); return; }
      var label = get(r, 'label');
      if (!label) { plan.skip.push('Row ' + line + ': no rack label'); return; }
      var data = { floor: f.id, collection: c.id, label: label };
      ['side', 'section', 'start', 'end', 'subject', 'note'].forEach(function (k) { if (col[k] != null) data[k] = get(r, k); });
      if (col.levels != null && get(r, 'levels') !== '') data.levels = parseInt(get(r, 'levels'), 10) || 0;
      ['x', 'y', 'w', 'h'].forEach(function (k) { var v = parseFloat(get(r, k)); if (isFinite(v)) data[k] = v; });
      var id = get(r, 'id');
      var existing = (id && shelf(id)) || A.cfg.shelves.filter(function (s) {
        return s.floor === f.id && U.norm(s.label) === U.norm(label) && U.norm(s.side) === U.norm(data.side || '') && U.norm(s.section) === U.norm(data.section || '');
      })[0];
      if (existing) plan.update.push({ id: existing.id, data: data });
      else {
        if (data.x == null || data.y == null || data.w == null || data.h == null) {
          var n = staged[f.id] = (staged[f.id] || 0) + 1;
          data.x = 0.03 + Math.floor((n - 1) / 28) * 0.17; data.y = 0.05 + ((n - 1) % 28) * 0.032; data.w = 0.15; data.h = 0.022; data.unplaced = true;
        }
        data = Object.assign({ side: '', section: '', levels: 0, start: '', end: '', subject: '', note: '' }, data);
        data.id = U.uid('sh');
        plan.add.push(data);
      }
    });
    var mode = 'merge';
    var r1 = h('input', { type: 'radio', name: 'imp-mode', id: 'imp-merge', checked: true });
    var r2 = h('input', { type: 'radio', name: 'imp-mode', id: 'imp-replace' });
    r1.addEventListener('change', function () { mode = 'merge'; });
    r2.addEventListener('change', function () { mode = 'replace'; });
    var body = [
      h('ul', { class: 'issues' },
        h('li', { class: 'issue' }, icon('refresh'), h('span', null, plan.update.length + ' existing rack faces will be updated'), null),
        h('li', { class: 'issue' }, icon('plus'), h('span', null, plan.add.length + ' new rack faces will be added' + (plan.add.some(function (a) { return a.unplaced; }) ? ' (those without x/y/w/h are stacked at the left edge for you to drag into place)' : '')), null),
        plan.skip.length ? h('li', { class: 'issue issue--warn' }, icon('alert'), h('span', null, plan.skip.length + ' rows skipped: ' + plan.skip.slice(0, 6).join('; ') + (plan.skip.length > 6 ? '\u2026' : '')), null) : null),
      h('fieldset', { class: 'stack', style: { border: '0', padding: '0', margin: '0' } },
        h('legend', { class: 'label' }, 'How to apply'),
        h('label', { class: 'check', for: 'imp-merge' }, r1, 'Update matching racks and add new ones (keep the rest)'),
        h('label', { class: 'check', for: 'imp-replace' }, r2, 'Replace all racks with the racks in this file'))
    ];
    modal({ title: 'Import racks from CSV', body: body, actions: [{ label: 'Cancel', value: 'cancel' }, { label: 'Import', value: 'ok', kind: 'primary', autofocus: true }] }).then(function (r) {
      if (r.value !== 'ok') return;
      change(function (cfg) {
        if (mode === 'replace') {
          var keep = {};
          plan.update.forEach(function (u) { keep[u.id] = 1; });
          cfg.shelves = cfg.shelves.filter(function (s) { return keep[s.id]; });
        }
        plan.update.forEach(function (u) { var s = byId(cfg.shelves, u.id); if (s) Object.assign(s, u.data); });
        plan.add.forEach(function (a) { cfg.shelves.push(Object.assign({ color: '' }, a)); });
      });
      A.rackOrder = null;
      refresh();
      U.toast('Imported: ' + plan.update.length + ' updated, ' + plan.add.length + ' added.', 'good');
    });
  }

  /* ======================================================== COLLECTIONS */
  function renderCollections(main) {
    main.appendChild(pageHead('Collections',
      'A collection is a part of the library with its own shelf order, such as General Stacks or Reference. Tell the locator which Koha codes belong to each one.',
      [btn('Add collection', 'plus', addCollection, 'btn--primary')]));

    var tester = h('input', { class: 'input', id: 'ct-in', placeholder: 'e.g. General Stacks or REF', autocomplete: 'off' });
    var tOut = h('p', { class: 'parse-note', 'aria-live': 'polite' });
    tester.addEventListener('input', function () {
      var v = tester.value.trim();
      if (!v) { tOut.textContent = ''; return; }
      var c = A.cfg.collections.filter(function (x) { return CN.splitList(x.match).map(U.norm).indexOf(U.norm(v)) >= 0; })[0];
      tOut.className = 'parse-note' + (c ? '' : ' is-bad');
      tOut.textContent = c ? '\u2192 ' + c.name : 'No collection lists \u201c' + v + '\u201d. Readers sent from Koha with this location would see the default collection.';
    });
    main.appendChild(h('section', { class: 'card' },
      h('h2', null, 'Check a Koha location'),
      h('p', { class: 'muted' }, 'Type a shelving location or collection exactly as Koha shows it (code or description) to see which collection it maps to. You find them in Koha under Administration \u203a Authorized values \u203a LOC and CCODE.'),
      field('ct-in', 'Koha location or collection', tester), tOut));

    var schemeOpts = D.schemes.map(function (s) { return { value: s.id, label: s.name }; });
    A.cfg.collections.forEach(function (c) {
      var count = A.cfg.shelves.filter(function (s) { return s.collection === c.id; }).length;
      var set = function (key, clean) {
        return function (v) { change(function (cfg) { var x = byId(cfg.collections, c.id); if (x) x[key] = clean ? clean(v) : v; }); };
      };
      var trim = function (v) { return String(v).trim(); };
      var p = function (k) { return 'c-' + c.id + '-' + k; };
      var defRadio = h('input', { type: 'radio', name: 'default-coll', id: p('def'), checked: c.isDefault });
      defRadio.addEventListener('change', function () { change(function (cfg) { cfg.collections.forEach(function (x) { x.isDefault = x.id === c.id; }); }); });
      var colorIn = h('input', { type: 'color', class: 'input', id: p('color'), value: c.color, 'aria-label': 'Colour on the map' });
      colorIn.addEventListener('change', function () { set('color')(colorIn.value); });
      var card = h('section', { class: 'card coll-card' },
        h('div', { class: 'card-head' },
          h('h2', null, swatch(c.color), c.name),
          h('div', { class: 'row' },
            h('span', { class: 'chip' }, count + (count === 1 ? ' rack face' : ' rack faces')),
            h('label', { class: 'check', for: p('def') }, defRadio, 'Default'),
            iconBtn('trash', 'Delete ' + c.name, function () { deleteCollection(c.id); }, 'btn--ghost btn--sm btn--danger'))),
        h('div', { class: 'form-grid' },
          field(p('name'), 'Name shown to readers', textInput(p('name'), c.name, set('name', trim))),
          field(p('scheme'), 'Call-number scheme', selectInput(p('scheme'), schemeOpts, c.scheme, set('scheme'))),
          h('div', { class: 'span-all' }, field(p('match'), 'Koha codes and names that mean this collection', textInput(p('match'), c.match, set('match', trim), { placeholder: 'e.g. GEN, General Stacks, Non-fiction' }),
            'Separate with commas. Include the shelving location (LOC) code and description, and any collection code (CCODE) or item type used for it.')),
          field(p('prefixes'), 'Call-number prefixes', textInput(p('prefixes'), c.prefixes, set('prefixes', trim), { placeholder: 'e.g. REF, R', class: 'input mono' }),
            'Letters in front of the call number that mark this collection, like REF 030 BRI.'),
          h('div', { class: 'field' }, h('label', { for: p('color') }, 'Colour on the map'), h('div', { class: 'color-row' }, colorIn, h('span', { class: 'mono small' }, c.color))),
          h('div', { class: 'span-all' }, field(p('note'), 'Note shown to readers', textInput(p('note'), c.note, set('note', trim), { placeholder: 'e.g. For use inside the library only' })))));
      card.style.setProperty('--c', c.color);
      main.appendChild(card);
    });
    if (!A.cfg.collections.length) main.appendChild(h('section', { class: 'card' }, h('p', null, 'No collections yet. Add one for each part of the library that has its own shelf order.')));
  }

  function addCollection() {
    var id = U.uid('co');
    var n = A.cfg.collections.length;
    change(function (cfg) {
      cfg.collections.push({ id: id, name: 'New collection', match: '', scheme: 'ddc', prefixes: '', color: D.palette[n % D.palette.length], note: '', isDefault: !cfg.collections.length });
    });
    setTimeout(function () {
      var inp = document.getElementById('c-' + id + '-name');
      if (inp) { inp.scrollIntoView({ block: 'center' }); inp.focus(); inp.select(); }
    }, 30);
  }

  function deleteCollection(id) {
    var c = coll(id);
    var racks = A.cfg.shelves.filter(function (s) { return s.collection === id; });
    if (!racks.length) {
      confirmBox('Delete \u201c' + c.name + '\u201d?', 'It has no racks. You can undo this with Ctrl+Z until you save.', 'Delete', true).then(function (ok) {
        if (ok) change(function (cfg) { cfg.collections = cfg.collections.filter(function (x) { return x.id !== id; }); });
      });
      return;
    }
    var others = A.cfg.collections.filter(function (x) { return x.id !== id; });
    var sel = others.length ? selectInput('dc-target', others.map(function (x) { return { value: x.id, label: 'Move them to ' + x.name }; }).concat([{ value: '__delete', label: 'Delete the racks too' }]), others[0].id, function () {}) :
      selectInput('dc-target', [{ value: '__delete', label: 'Delete the racks too' }], '__delete', function () {});
    modal({
      title: 'Delete \u201c' + c.name + '\u201d?',
      body: [h('p', null, racks.length + ' rack faces belong to this collection. What should happen to them?'), field('dc-target', 'Racks', sel)],
      actions: [{ label: 'Cancel', value: 'cancel', autofocus: true }, { label: 'Delete collection', value: 'ok', kind: 'danger' }]
    }).then(function (r) {
      if (r.value !== 'ok') return;
      var target = sel.value;
      change(function (cfg) {
        if (target === '__delete') cfg.shelves = cfg.shelves.filter(function (s) { return s.collection !== id; });
        else cfg.shelves.forEach(function (s) { if (s.collection === id) s.collection = target; });
        cfg.collections = cfg.collections.filter(function (x) { return x.id !== id; });
      });
      U.toast('Collection deleted. Press Ctrl+Z to undo.');
    });
  }

  /* ============================================================= FLOORS */
  function renderFloors(main) {
    main.appendChild(pageHead('Floors',
      'One entry per floor, with its floor-plan image. Upload a top-down plan as PNG or JPG, ideally 2000 px wide or more.',
      [btn('Add floor', 'plus', addFloor, 'btn--primary')]));
    A.cfg.floors.forEach(function (f, i) {
      var p = function (k) { return 'fl-' + f.id + '-' + k; };
      var set = function (key) { return function (v) { change(function (cfg) { var x = byId(cfg.floors, f.id); if (x) x[key] = String(v).trim(); }); }; };
      var racks = A.cfg.shelves.filter(function (s) { return s.floor === f.id; }).length;
      var img = U.safeUrl(f.image);
      var thumb = h('div', { class: 'floor-thumb' }, img ? h('img', { src: img, alt: 'Floor plan of ' + f.name }) : 'No map image yet');
      var defRadio = h('input', { type: 'radio', name: 'default-floor', id: p('def'), checked: A.cfg.profile.defaultFloor ? A.cfg.profile.defaultFloor === f.id : i === 0 });
      defRadio.addEventListener('change', function () { change(function (cfg) { cfg.profile.defaultFloor = f.id; }); });
      main.appendChild(h('section', { class: 'card' },
        h('div', { class: 'card-head' },
          h('h2', null, icon('layers'), f.name),
          h('div', { class: 'row' },
            h('span', { class: 'chip' }, racks + ' rack faces'),
            h('label', { class: 'check', for: p('def'), title: 'The floor readers see first, where the entrance is' }, defRadio, 'Entrance floor'),
            iconBtn('arrow', 'Move up', function () { moveFloor(f.id, -1); }, 'btn--ghost btn--sm up-btn'),
            iconBtn('arrow', 'Move down', function () { moveFloor(f.id, 1); }, 'btn--ghost btn--sm down-btn'),
            iconBtn('trash', 'Delete ' + f.name, function () { deleteFloor(f.id); }, 'btn--ghost btn--sm btn--danger'))),
        h('div', { class: 'floor-card' },
          h('div', { class: 'stack' }, thumb,
            h('div', { class: 'row' },
              btn(img ? 'Replace map' : 'Upload map', 'upload', function () { uploadFloorImage(f.id); }, 'btn--sm' + (img ? '' : ' btn--primary')),
              btn('Edit racks', 'map', function () { A.floorId = f.id; A.sel = null; go('map'); }, 'btn--sm')),
            img ? h('p', { class: 'hint' }, f.width + ' \u00d7 ' + f.height + ' px') : null),
          h('div', { class: 'form-grid' },
            field(p('name'), 'Floor name', textInput(p('name'), f.name, set('name'))),
            field(p('short'), 'Short name', textInput(p('short'), f.shortName, set('shortName'), { placeholder: 'e.g. GF' })),
            h('div', { class: 'span-all' }, field(p('style'), 'Racks on the public map', selectInput(p('style'), [
              { value: 'fill', label: 'Coloured blocks (for simple plans)' },
              { value: 'outline', label: 'Outline only (for plans that already show the racks)' },
              { value: 'hidden', label: 'Hidden until a book is found' }], f.rackStyle, set('rackStyle')), 'The rack a reader is looking for is always highlighted in full.')),
            h('div', { class: 'span-all' }, field(p('dir'), 'How to get to this floor', textArea(p('dir'), f.directions, set('directions'), { rows: 3, placeholder: 'e.g. Take the stairs next to the entrance to the First Floor. Stacks 600\u2013999 are on your right.' }),
              'Shown as step 1 of the directions.')),
            h('div', { class: 'span-all' }, h('p', { class: 'hint' }, f.youAreHere
              ? '\u201cYou are here\u201d marker: ' + f.youAreHere.label + '. Move it in the map editor.'
              : 'No \u201cYou are here\u201d marker on this floor. Place one in the map editor with the You are here tool.'))))));
    });
    if (!A.cfg.floors.length) main.appendChild(h('section', { class: 'card' }, h('p', null, 'No floors yet. Add the Ground Floor first.')));
  }

  function addFloor() {
    var name = h('input', { class: 'input', id: 'nf-name', required: true, placeholder: 'e.g. Second Floor', autofocus: true });
    modal({ title: 'Add a floor', body: field('nf-name', 'Floor name', name), actions: [{ label: 'Cancel', value: 'cancel' }, { label: 'Add floor', value: 'ok', kind: 'primary' }] }).then(function (r) {
      if (r.value !== 'ok' || !name.value.trim()) return;
      var base = U.slug(name.value) || 'floor', id = base, n = 2;
      while (floor(id)) id = base + '-' + (n++);
      change(function (cfg) { cfg.floors.push({ id: id, name: name.value.trim(), shortName: '', image: '', width: 1600, height: 1000, directions: '', youAreHere: null }); });
      A.floorId = id;
      U.toast(name.value.trim() + ' added. Upload its map next.', 'good');
    });
  }

  function moveFloor(id, dir) {
    var i = A.cfg.floors.findIndex(function (f) { return f.id === id; });
    var j = i + dir;
    if (i < 0 || j < 0 || j >= A.cfg.floors.length) return;
    change(function (cfg) { var t = cfg.floors[i]; cfg.floors[i] = cfg.floors[j]; cfg.floors[j] = t; });
  }

  function deleteFloor(id) {
    var f = floor(id);
    var n = A.cfg.shelves.filter(function (s) { return s.floor === id; }).length;
    confirmBox('Delete ' + f.name + '?', n ? 'Its ' + n + ' rack faces and its landmarks will be deleted too. You can undo with Ctrl+Z until you save.' : 'You can undo with Ctrl+Z until you save.', 'Delete floor', true).then(function (ok) {
      if (!ok) return;
      change(function (cfg) {
        cfg.floors = cfg.floors.filter(function (x) { return x.id !== id; });
        cfg.shelves = cfg.shelves.filter(function (s) { return s.floor !== id; });
        cfg.landmarks = cfg.landmarks.filter(function (l) { return l.floor !== id; });
        if (cfg.profile.defaultFloor === id) cfg.profile.defaultFloor = '';
      });
    });
  }

  /* =========================================================== BRANDING */
  function renderBranding(main) {
    var pr = A.cfg.profile;
    var set = function (key) { return function (v) { change(function (cfg) { cfg.profile[key] = typeof v === 'string' ? v.trim() : v; }); }; };
    main.appendChild(pageHead('Branding & text', 'Name, logo, colours and the messages readers see on the locator.'));

    var logo = U.safeUrl(pr.logo);
    var mark = h('span', { class: 'brand-mark', 'aria-hidden': 'true' });
    if (logo) mark.appendChild(h('img', { src: logo, alt: '' })); else mark.textContent = L.initials(pr.libraryName);
    var preview = h('div', { class: 'preview-head', 'aria-label': 'Header preview' }, mark,
      h('div', null, h('strong', null, pr.libraryName), h('span', null, [pr.appTitle, pr.institution].filter(Boolean).join(' \u00b7 '))));

    function colorField(key, label, hint) {
      var id = 'b-' + key;
      var val = U.safeColor(pr[key], D.profile[key]);
      var picker = h('input', { type: 'color', class: 'input', id: id, value: val });
      var hex = h('input', { type: 'text', class: 'input', id: id + '-hex', value: val, 'aria-label': label + ' hex code', maxlength: 7 });
      picker.addEventListener('change', function () { set(key)(picker.value); });
      hex.addEventListener('change', function () {
        var v = hex.value.trim();
        if (!/^#?[0-9a-f]{6}$/i.test(v)) { U.toast('Use a 6-digit hex colour like #0E4D64', 'bad'); hex.value = val; return; }
        set(key)(v.charAt(0) === '#' ? v : '#' + v);
      });
      return h('div', { class: 'field' }, h('label', { for: id }, label), h('div', { class: 'color-row' }, picker, hex), hint ? h('p', { class: 'hint' }, hint) : null);
    }

    main.appendChild(h('section', { class: 'card' }, h('h2', null, 'Library'), preview,
      h('div', { class: 'form-grid' },
        field('b-name', 'Library name', textInput('b-name', pr.libraryName, set('libraryName'))),
        field('b-inst', 'Institution', textInput('b-inst', pr.institution, set('institution'))),
        field('b-title', 'Page title', textInput('b-title', pr.appTitle, set('appTitle'), { placeholder: 'Book Locator' })),
        h('div', { class: 'field' }, h('span', { class: 'label' }, 'Logo'), h('div', { class: 'row' },
          btn(logo ? 'Replace logo' : 'Upload logo', 'upload', uploadLogo, 'btn--sm'),
          logo ? btn('Remove', 'trash', function () { set('logo')(''); }, 'btn--sm btn--danger') : null),
          h('p', { class: 'hint' }, 'Square PNG works best. Without a logo the initials are shown.')))));

    main.appendChild(h('section', { class: 'card' }, h('h2', null, 'Colours'),
      h('div', { class: 'form-grid' },
        colorField('primaryColor', 'Main colour', 'Header, buttons and floor tabs.'),
        colorField('accentColor', 'Accent', 'Logo badge and focus outlines.'),
        colorField('highlightColor', 'Your book', 'The rack and pin readers walk to. Keep it bright.'),
        colorField('hereColor', 'You are here', 'The blue dot.'))));

    main.appendChild(h('section', { class: 'card' }, h('h2', null, 'Messages'),
      h('div', { class: 'form-grid' },
        h('div', { class: 'span-all' }, field('b-help', 'Help message', textArea('b-help', pr.helpText, set('helpText'), { rows: 2 }), 'Shown in the footer and when a call number cannot be placed.')),
        h('div', { class: 'span-all' }, field('b-hint', 'How books are arranged on a shelf', textInput('b-hint', pr.shelvingHint, set('shelvingHint')))),
        field('b-examples', 'Example searches', textInput('b-examples', pr.examples, set('examples'), { placeholder: '330.2 S224, 658.8 KOT, marketing' }), 'Shown as buttons on the start screen. Leave blank to hide.'),
        field('b-opac', 'Catalogue (OPAC) address', textInput('b-opac', pr.opacUrl, set('opacUrl'), { placeholder: 'https://opac.example.ac.in', type: 'url' }), 'Adds a Catalogue button to the header.'),
        field('b-email', 'Contact e-mail', textInput('b-email', pr.contactEmail, set('contactEmail'), { type: 'email' })),
        field('b-phone', 'Contact phone', textInput('b-phone', pr.contactPhone, set('contactPhone'))),
        h('div', { class: 'span-all' }, field('b-foot', 'Footer note', textInput('b-foot', pr.footerNote, set('footerNote')))))));

    main.appendChild(h('section', { class: 'card' }, h('h2', null, 'Features'),
      h('div', { class: 'stack' },
        checkbox('b-qr', 'Show \u201cSend to phone\u201d QR code', pr.showQr, set('showQr')),
        checkbox('b-print', 'Show Print button', pr.showPrint, set('showPrint')),
        checkbox('b-staff', 'Show \u201cStaff login\u201d link in the footer', pr.showStaffLink, set('showStaffLink')),
        checkbox('b-log', 'Count lookups for the Usage report (no reader details are stored)', pr.logUsage, set('logUsage')))));
  }

  /* =============================================================== KOHA */
  function locatorBase() {
    var p = A.cfg.profile;
    if (p.kohaUrl) return p.kohaUrl;
    try {
      var u = new URL('./', location.href);
      u.search = ''; u.hash = '';
      return u.toString();
    } catch (e) { return ''; }
  }

  function renderKoha(main) {
    var pr = A.cfg.profile;
    var set = function (key) { return function (v) { change(function (cfg) { cfg.profile[key] = typeof v === 'string' ? v.trim() : v; }); }; };
    main.appendChild(pageHead('Koha link', 'Add a \u201cLocate\u201d button next to every call number in the Koha OPAC. Readers tap it and see the shelf on this map.'));

    var urlIn = textInput('k-url', locatorBase(), function (v) {
      v = v.trim();
      if (v && !/\/$/.test(v)) v += '/';
      set('kohaUrl')(v);
    }, { type: 'url', class: 'input mono', placeholder: 'https://opac.example.ac.in/locate/' });
    var code = h('textarea', { class: 'code', id: 'k-code', readOnly: true, rows: 16, spellcheck: 'false', 'aria-label': 'Code for OPACUserJS' });
    code.value = 'Loading the code\u2026';
    var http = /^http:/i.test(locatorBase());

    main.appendChild(h('section', { class: 'card' }, h('h2', null, '1. Choose the options'),
      h('div', { class: 'form-grid' },
        h('div', { class: 'span-all' }, field('k-url', 'Address of this locator', urlIn,
          'Where index.html is published, ending with a slash. Hosting it on the Koha server itself (for example https://your-opac/locate/) lets the pop-up work without any browser warnings.')),
        field('k-mode', 'Open the map', selectInput('k-mode', [{ value: 'modal', label: 'In a pop-up over the catalogue' }, { value: 'tab', label: 'In a new browser tab' }], pr.kohaMode, set('kohaMode'))),
        field('k-text', 'Button text', textInput('k-text', pr.kohaButton, set('kohaButton'), { maxlength: 30 })),
        h('div', { class: 'span-all' }, checkbox('k-results', 'Also show the button in search results (needs call numbers shown in results; see step 3)', pr.kohaResults, set('kohaResults')))),
      http ? h('p', { class: 'issue issue--warn' }, icon('alert'), h('span', null, 'The address starts with http://. If your OPAC uses https://, browsers block the pop-up; use an https address or choose \u201cnew browser tab\u201d.'), null) : null));

    main.appendChild(h('section', { class: 'card' },
      h('div', { class: 'card-head' }, h('h2', null, '2. Copy this code into Koha'),
        h('div', { class: 'row' },
          btn('Copy code', 'copy', function () { U.copy(code.value).then(function (ok) { U.toast(ok ? 'Code copied' : 'Select the code and copy it', ok ? 'good' : 'bad'); }); }, 'btn--primary'),
          btn('Download .js', 'download', function () { U.download('koha-opacuserjs-locate.js', code.value, 'text/javascript'); }))),
      h('ol', { class: 'tips' },
        h('li', null, 'In the Koha staff interface open ', h('strong', null, 'Administration \u203a System preferences'), ' and search for ', h('span', { class: 'kbd' }, 'OPACUserJS'), '.'),
        h('li', null, 'Paste the code at the end of what is already there (do not delete existing code), then press ', h('strong', null, 'Save all OPAC preferences'), '.'),
        h('li', null, 'Open any book in the OPAC. A ', h('strong', null, pr.kohaButton || 'Locate'), ' button now appears under each call number.')),
      code));

    main.appendChild(h('section', { class: 'card' }, h('h2', null, '3. Recommended Koha settings'),
      h('ul', { class: 'tips' },
        h('li', null, h('span', { class: 'kbd' }, 'OPACItemLocation'), ' = \u201cshelving location and call number\u201d or \u201ccall number only\u201d, so search results show call numbers the button can use.'),
        h('li', null, h('span', { class: 'kbd' }, 'OpacLocationOnDetail'), ' left at its default, so the record page shows the shelving location next to each item.'),
        h('li', null, 'Shelving locations (LOC) and collections (CCODE) in Koha should match the codes listed under ', h('a', { href: '#collections' }, 'Collections'), '.')),
      checkbox('k-done', 'The button is live in our OPAC (ticks the setup checklist)', pr.kohaDone, set('kohaDone'))));

    var tcn = h('input', { class: 'input mono', id: 'k-tcn', value: '330.2 S224', spellcheck: 'false' });
    var tloc = h('input', { class: 'input', id: 'k-tloc', value: 'General Stacks' });
    var tlink = h('a', { class: 'btn', target: A.mode === 'server' ? '_blank' : null, rel: 'noopener' }, icon('external'), 'Open this link');
    var tout = h('p', { class: 'mono small', style: { 'word-break': 'break-all' } });
    var upd = function () {
      var u = locatorBase() + 'index.html?callno=' + encodeURIComponent(tcn.value.trim()) + (tloc.value.trim() ? '&loc=' + encodeURIComponent(tloc.value.trim()) : '');
      tlink.href = A.mode === 'server' ? u : 'index.html?callno=' + encodeURIComponent(tcn.value.trim()) + (tloc.value.trim() ? '&loc=' + encodeURIComponent(tloc.value.trim()) : '');
      tout.textContent = u;
    };
    tcn.addEventListener('input', upd); tloc.addEventListener('input', upd); upd();
    main.appendChild(h('section', { class: 'card' }, h('h2', null, 'Test the link Koha will open'),
      h('div', { class: 'form-grid' }, field('k-tcn', 'Call number', tcn), field('k-tloc', 'Shelving location', tloc)), tout, h('div', { class: 'row' }, tlink)));

    fetch('koha/opacuserjs.js', { cache: 'no-store' }).then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.text(); }).then(function (tpl) {
      code.value = kohaCode(tpl);
    }).catch(function () {
      code.value = '// Could not load koha/opacuserjs.js from this server.\n// Use the copy in the koha folder of the download and edit LOCATE_URL by hand.';
    });
  }

  function jsString(s) { return "'" + String(s).replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/[\r\n]/g, ' ') + "'"; }

  function kohaCode(tpl) {
    var pr = A.cfg.profile;
    return tpl
      .replace(/^(\s*var LOCATE_URL = ).*?;(.*\/\/ @locate:url.*)$/m, function (m, a, b) { return a + jsString(locatorBase()) + ';' + b; })
      .replace(/^(\s*var OPEN_IN = ).*?;(.*\/\/ @locate:mode.*)$/m, function (m, a, b) { return a + jsString(pr.kohaMode === 'tab' ? 'tab' : 'modal') + ';' + b; })
      .replace(/^(\s*var BUTTON_TEXT = ).*?;(.*\/\/ @locate:text.*)$/m, function (m, a, b) { return a + jsString(pr.kohaButton || 'Locate') + ';' + b; })
      .replace(/^(\s*var SHOW_ON_RESULTS = ).*?;(.*\/\/ @locate:results.*)$/m, function (m, a, b) { return a + (pr.kohaResults ? 'true' : 'false') + ';' + b; })
      .replace(/^(\s*var BUTTON_COLOR = ).*?;(.*\/\/ @locate:color.*)$/m, function (m, a, b) { return a + jsString(U.safeColor(pr.highlightColor, '#F25C05')) + ';' + b; });
  }

  /* =============================================================== DATA */
  function renderData(main) {
    main.appendChild(pageHead('Backup & data', 'Everything the locator knows is one file, config.json. Keep a copy before big changes.'));

    var exportCard = h('section', { class: 'card' }, h('h2', null, 'Export'),
      h('p', null, A.mode === 'server'
        ? 'Download the current settings as config.json, for a backup or to move the locator to another server.'
        : 'To publish your changes: download config.json and upload it to the data folder on the server, replacing the old file.'),
      h('div', { class: 'row' },
        btn('Download config.json', 'download', function () {
          var cfg = clone(A.cfg);
          if (!cfg.updatedAt || isDirty()) cfg.updatedAt = new Date().toISOString();
          U.download('config.json', JSON.stringify(cfg, null, 1) + '\n', 'application/json');
        }, 'btn--primary'),
        btn('Copy JSON', 'copy', function () { U.copy(JSON.stringify(A.cfg, null, 1)).then(function (ok) { U.toast(ok ? 'Copied' : 'Could not copy', ok ? 'good' : 'bad'); }); }),
        btn('Download racks as CSV', 'grid', exportCsv)));
    if (A.mode === 'local' && A.cfg.floors.some(function (f) { return /^data:/.test(f.image); })) {
      exportCard.appendChild(h('p', { class: 'hint' }, 'Floor maps you uploaded in this browser are stored inside config.json. When you later move to a server with PHP, they are turned into image files automatically on the first save.'));
    }

    var importCard = h('section', { class: 'card' }, h('h2', null, 'Import'),
      h('p', null, 'Load a config.json exported earlier. It replaces the current setup; you can still undo until you save.'),
      h('div', { class: 'row' }, btn('Choose config.json\u2026', 'upload', importJson)));

    main.appendChild(h('div', { class: 'grid-2' }, exportCard, importCard));

    if (A.mode === 'server') {
      var list = h('div', { class: 'stack' }, h('p', { class: 'muted' }, 'Loading backups\u2026'));
      main.appendChild(h('section', { class: 'card' }, h('h2', null, 'Automatic backups'),
        h('p', { class: 'muted' }, 'A copy is kept each time you save (the latest 60).'), list));
      api('backups').then(function (r) {
        U.clear(list);
        if (!r.backups.length) { list.appendChild(h('p', { class: 'muted' }, 'No backups yet. One is made each time you save.')); return; }
        list.appendChild(h('ul', { class: 'rank' }, r.backups.map(function (b) {
          return h('li', null,
            h('span', null, h('strong', null, U.fmtDate(b.time * 1000)), h('span', { class: 'muted small' }, ' \u00b7 ' + Math.round(b.size / 1024) + ' KB')),
            h('span', { class: 'row' },
              h('a', { class: 'btn btn--sm', href: L.store.apiUrl + '?action=backup&name=' + encodeURIComponent(b.name) }, icon('download'), 'Download'),
              btn('Restore', 'refresh', function () { restoreBackup(b); }, 'btn--sm')));
        })));
      }).catch(function (e) { U.clear(list); list.appendChild(h('p', { class: 'form-error' }, e.message)); });
    } else {
      main.appendChild(h('section', { class: 'card' }, h('h2', null, 'This browser'),
        h('p', null, 'Changes saved here are not visible to readers until config.json is uploaded. Discarding them reloads the published settings.'),
        h('div', { class: 'row' }, btn('Discard changes saved in this browser', 'trash', function () {
          confirmBox('Discard browser changes?', 'The settings saved in this browser are removed and the published config.json is loaded again.', 'Discard', true).then(function (ok) {
            if (!ok) return;
            L.store.clearDraft();
            A.savedJson = snapshot(A.cfg);
            location.reload();
          });
        }, 'btn--danger'))));
    }

    main.appendChild(h('section', { class: 'card' }, h('h2', null, 'Start again'),
      h('p', null, 'Remove all floors, collections and racks (the sample data, for example) and keep only the branding. Use this once, before you enter your own library.'),
      h('div', { class: 'row' }, btn('Clear floors, collections and racks', 'trash', function () {
        confirmBox('Clear everything except branding?', 'All floors, collections, racks and landmarks are removed. You can undo until you save.', 'Clear', true).then(function (ok) {
          if (!ok) return;
          change(function (cfg) { cfg.floors = []; cfg.collections = []; cfg.shelves = []; cfg.landmarks = []; cfg.profile.defaultFloor = ''; cfg.profile.examples = ''; });
          A.floorId = null;
          U.toast('Cleared. Add your floors next.', 'good');
        });
      }, 'btn--danger'))));
  }

  function importJson() {
    pickFile('.json,application/json').then(function (file) {
      if (!file) return null;
      return readText(file).then(function (t) {
        var raw;
        try { raw = JSON.parse(t); } catch (e) { throw new Error('This is not a valid JSON file.'); }
        if (!raw || !Array.isArray(raw.floors) || !Array.isArray(raw.shelves)) throw new Error('This file is not a locator config.json.');
        var cfg = D.normalize(raw);
        return confirmBox('Replace the current setup?', 'The file has ' + cfg.floors.length + ' floors, ' + cfg.collections.length + ' collections and ' + cfg.shelves.length + ' rack faces. You can undo until you save.', 'Replace').then(function (ok) {
          if (!ok) return;
          change(function (c) { Object.keys(cfg).forEach(function (k) { c[k] = cfg[k]; }); });
          A.floorId = null; A.sel = null; A.rackOrder = null;
          setConfig(A.cfg, false);
          refresh();
          U.toast('Imported. Press Save to publish.', 'good');
        });
      });
    }).catch(function (e) { U.toast(e.message, 'bad'); });
  }

  function restoreBackup(b) {
    confirmBox('Restore this backup?', 'The settings from ' + U.fmtDate(b.time * 1000) + ' are loaded into the editor. Press Save to publish them.', 'Restore').then(function (ok) {
      if (!ok) return;
      api('restore', { body: { name: b.name } }).then(function (r) {
        var cfg = D.normalize(r.config);
        change(function (c) { Object.keys(cfg).forEach(function (k) { c[k] = cfg[k]; }); });
        A.floorId = null; A.sel = null; A.rackOrder = null;
        setConfig(A.cfg, false);
        refresh();
        U.toast('Backup loaded. Press Save to publish it.', 'good');
      }).catch(function (e) { U.toast(e.message, 'bad'); });
    });
  }

  /* ============================================================== USAGE */
  function renderUsage(main) {
    var days = A.usageDays || 30;
    main.appendChild(pageHead('Usage', 'How often readers use the locator, and which call numbers it could not place. No reader details are recorded.',
      [selectInput('u-days', [{ value: '7', label: 'Last 7 days' }, { value: '30', label: 'Last 30 days' }, { value: '90', label: 'Last 90 days' }, { value: '365', label: 'Last 12 months' }], String(days), function (v) { A.usageDays = parseInt(v, 10); renderTab(); }, { 'aria-label': 'Period' })]));
    if (!A.cfg.profile.logUsage) main.appendChild(h('p', { class: 'issue issue--warn' }, icon('alert'), h('span', null, 'Counting is switched off in Branding & text, so new lookups are not recorded.'), null));
    var body = h('div', { class: 'stack' }, h('p', { class: 'muted' }, 'Loading\u2026'));
    main.appendChild(body);
    api('stats', { query: 'days=' + days }).then(function (r) {
      U.clear(body);
      var foundPct = r.total ? Math.round(r.found * 100 / r.total) : 0;
      body.appendChild(h('div', { class: 'tiles' },
        tile(r.total, 'Lookups'),
        tile(r.total ? foundPct + '%' : '\u2014', 'Found a rack', !r.total ? '' : foundPct >= 90 ? 'is-good' : foundPct >= 70 ? 'is-warn' : 'is-bad'),
        tile(r.notfound, 'Not placed', r.notfound ? 'is-warn' : 'is-good'),
        tile(r.fromKoha, 'Opened from Koha')));
      var max = Math.max.apply(null, r.days.map(function (d) { return d.total; }).concat([1]));
      var bars = h('div', { class: 'bars', role: 'img', 'aria-label': 'Lookups per day' }, r.days.map(function (d) {
        var b = h('div', { class: 'bar', title: d.date + ': ' + d.total + ' lookups, ' + (d.total - d.found) + ' not placed' });
        b.style.height = (d.total / max * 100) + '%';
        var miss = h('div', { class: 'miss' });
        miss.style.height = (d.total ? (d.total - d.found) / d.total * 100 : 0) + '%';
        b.appendChild(miss);
        return b;
      }));
      body.appendChild(h('section', { class: 'card' }, h('div', { class: 'card-head' }, h('h2', null, 'Lookups per day'),
        h('span', { class: 'legend-inline small muted' }, h('span', { class: 'row' }, swatch('var(--brand)'), 'placed', swatch('var(--signal)'), 'not placed'))),
        bars, h('div', { class: 'bar-axis' }, h('span', null, r.days.length ? r.days[0].date : ''), h('span', null, r.days.length ? r.days[r.days.length - 1].date : ''))));
      var rank = function (title, rows, empty) {
        return h('section', { class: 'card' }, h('h2', null, title), rows.length ? h('ol', { class: 'rank' }, rows.map(function (x) {
          return h('li', null, h('span', null, x.name), h('span', { class: 'n' }, String(x.count)));
        })) : h('p', { class: 'muted' }, empty));
      };
      body.appendChild(h('div', { class: 'grid-2' },
        rank('Call numbers that could not be placed', r.unmatched.map(function (u) { return { name: u.q, count: u.count }; }), 'None. Every lookup found a rack.'),
        rank('Busiest racks', r.topShelves, 'No lookups yet.'),
        rank('Collections', r.topCollections, 'No lookups yet.')));
      body.appendChild(h('p', null, h('a', { class: 'btn', href: L.store.apiUrl + '?action=usagecsv&days=' + days }, icon('download'), 'Download the log as CSV')));
    }).catch(function (e) { U.clear(body); body.appendChild(h('p', { class: 'form-error' }, e.message)); });
  }

  /* =========================================================== SECURITY */
  function renderSecurity(main) {
    main.appendChild(pageHead('Password', 'Change the admin password. Everyone who edits the map shares this password.'));
    var cur = h('input', { class: 'input', type: 'password', id: 's-cur', autocomplete: 'current-password', required: true });
    var nw = h('input', { class: 'input', type: 'password', id: 's-new', autocomplete: 'new-password', required: true });
    var nw2 = h('input', { class: 'input', type: 'password', id: 's-new2', autocomplete: 'new-password', required: true });
    var err = h('p', { class: 'form-error', role: 'alert' });
    var form = h('form', { class: 'card', style: { 'max-width': '520px' } },
      field('s-cur', 'Current password', cur), field('s-new', 'New password (at least 10 characters)', nw), field('s-new2', 'Type the new password again', nw2), err,
      h('div', { class: 'row' }, h('button', { class: 'btn btn--primary', type: 'submit' }, icon('lock'), 'Change password')));
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      err.textContent = '';
      if (nw.value.length < 10) { err.textContent = 'Use at least 10 characters.'; nw.focus(); return; }
      if (nw.value !== nw2.value) { err.textContent = 'The new passwords do not match.'; nw2.focus(); return; }
      api('password', { body: { current: cur.value, next: nw.value } }).then(function (r) {
        if (r && r.csrf) A.csrf = r.csrf;
        cur.value = nw.value = nw2.value = '';
        U.toast('Password changed', 'good');
      }).catch(function (e2) { err.textContent = e2.message; });
    });
    main.appendChild(form);
  }

  /* =============================================================== HELP */
  function renderHelp(main) {
    main.appendChild(pageHead('Setup guide', 'Follow these steps once. After that, the only regular job is updating ranges when books shift.'));
    var link = function (tab, text) { var a = h('a', { href: '#' + tab }, text); a.addEventListener('click', function (e) { e.preventDefault(); go(tab); }); return a; };
    main.appendChild(h('section', { class: 'card' }, h('ol', { class: 'guide' },
      h('li', null, h('div', null, h('h3', null, 'Name and brand the locator'), h('p', null, 'Set the library name, logo and colours in ', link('branding', 'Branding & text'), '.'))),
      h('li', null, h('div', null, h('h3', null, 'Add floors and upload the floor plans'), h('p', null, 'In ', link('floors', 'Floors'), ', add the Ground Floor and First Floor and upload each plan as PNG or JPG (export PDF or AutoCAD drawings as images first). Mark the entrance floor.'))),
      h('li', null, h('div', null, h('h3', null, 'Create collections that match Koha'), h('p', null, 'In ', link('collections', 'Collections'), ', add one entry per shelf sequence (General Stacks, Reference, Book Bank\u2026) and list the Koha shelving location codes and names for each.'))),
      h('li', null, h('div', null, h('h3', null, 'Draw the racks and enter the ranges'), h('p', null, 'In the ', link('map', 'Map editor'), ', draw each rack face, then type its label and From/To call numbers. Place landmarks (stairs, lift, desk) and the \u201cYou are here\u201d dot.'),
        h('ul', null, h('li', null, 'Faster for many racks: draw them first, then fill the ranges in ', link('racks', 'Racks & ranges'), ' or import a CSV prepared in Excel.')))),
      h('li', null, h('div', null, h('h3', null, 'Check and test'), h('p', null, 'The ', link('dashboard', 'Overview'), ' lists overlapping or invalid ranges. Test a few call numbers from your catalogue.'))),
      h('li', null, h('div', null, h('h3', null, 'Save and connect Koha'), h('p', null, A.mode === 'server' ? 'Press Save, then follow the three steps in ' : 'Press Save, export config.json from Backup & data and upload it to the server. Then follow ', link('koha', 'Koha link'), ' to add the Locate button to the OPAC.'))))));
    main.appendChild(h('section', { class: 'card' }, h('h2', null, 'When books are shifted'),
      h('ol', { class: 'tips' },
        h('li', null, 'Open ', link('racks', 'Racks & ranges'), ' and filter by floor or collection.'),
        h('li', null, 'Change the From and To numbers of the racks that moved. Problems (overlapping ranges, numbers that are not valid call numbers) appear at the top.'),
        h('li', null, 'Press Save. Readers see the new locations immediately; a backup of the old ranges is kept automatically.'))));
    main.appendChild(h('section', { class: 'card' }, h('h2', null, 'Server checklist'),
      h('ul', { class: 'tips' },
        h('li', null, 'PHP 7.4 or newer must be enabled for this folder so that Save, uploads and backups work. Without PHP the panel runs in browser-only mode.'),
        h('li', null, 'The web server user needs write access to the ', h('span', { class: 'kbd' }, 'data'), ', ', h('span', { class: 'kbd' }, 'uploads'), ' and ', h('span', { class: 'kbd' }, 'private'), ' folders.'),
        h('li', null, 'Use HTTPS, and keep the admin password among library staff. Five wrong passwords lock sign-in for 15 minutes.'),
        h('li', null, 'Full instructions are in INSTALL.md in the download.'))));
  }

  /* --------------------------------------------------------------- go */
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
