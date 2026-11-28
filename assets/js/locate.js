/*!
 * NALANDA Locate — public locator page.
 * Reads the call number (and Koha location) from the URL, finds the rack and
 * shows it on the floor map.
 *
 * URL parameters (all optional):
 *   callno | cn | shelf | text   call number, e.g. 330.2 S224
 *   loc | location               Koha shelving location (code or description)
 *   ccode | collection           Koha collection code / description
 *   itype                        Koha item type
 *   title, status                shown on the result card
 *   floor                        floor id to open first
 *   here                         landmark id to use as "You are here"
 *   embed=1                      compact mode for the Koha pop-up
 *   searchbar=false              hide the search bar
 *   kiosk=120                    reset to the start screen after 120 s idle
 */
(function () {
  'use strict';
  var L = window.Locate, U = L.util, CN = L.CN, h = U.h, icon = L.icon;
  var NS = 'http://www.w3.org/2000/svg';

  var state = {
    cfg: null, engine: null, api: null, mv: null,
    floorId: null, result: null, targets: null, here: null,
    params: U.params(), embed: false
  };
  var el = {};

  function isTrue(v) { return v === '1' || v === 'true' || v === 'yes'; }

  /* ------------------------------------------------------------------ boot */
  function boot() {
    ['panel', 'map', 'mapcard', 'floorTabs', 'legend', 'q', 'qColl', 'searchForm', 'btnBrowse', 'lnkOpac', 'helpText', 'footNote',
      'staffLink', 'libName', 'appTitle', 'brandMark', 'draftBanner', 'qrDlg', 'qrCode', 'qrUrl', 'browseDlg', 'browseList',
      'browseFilter', 'searchIco', 'qrClose', 'browseClose', 'where'].forEach(function (id) { el[id] = document.getElementById(id); });

    var p = state.params;
    state.embed = isTrue(p.embed) || p.menu === 'false';
    document.body.classList.toggle('is-embed', state.embed);
    // Tell the Koha pop-up that the map page has arrived, so it does not offer its "not loading" fallback.
    if (window.parent !== window) { try { window.parent.postMessage({ source: 'nalanda-locate', type: 'ready' }, '*'); } catch (e) { /* not framed by Koha */ } }
    if (p.searchbar === 'false') document.body.classList.add('no-search');

    el.searchIco.appendChild(icon('search'));
    U.append(el.btnBrowse, [icon('list'), h('span', { class: 'lbl' }, 'Browse subjects')]);
    el.qrClose.appendChild(icon('close'));
    el.browseClose.appendChild(icon('close'));
    bindStatic();

    Promise.all([
      L.store.ping(),
      L.store.loadPublished().then(null, function (err) { state.loadError = err; return null; })
    ]).then(function (r) {
      state.api = r[0];
      var published = r[1];
      var draft = state.api ? null : L.store.loadDraft();
      var cfg = published;
      // Browser-only mode: an administrator's unpublished edits preview in their own browser.
      if (draft && (!published || (draft.updatedAt || '') > (published.updatedAt || ''))) {
        cfg = draft;
        el.draftBanner.hidden = false;
      }
      if (!cfg) throw state.loadError || new Error('No configuration found.');
      start(cfg);
    }).catch(fatal);
  }

  function fatal(err) {
    U.clear(el.panel);
    U.append(el.panel, [
      h('p', { class: 'eyebrow' }, 'Setup needed'),
      h('h2', null, 'The locator could not load its map settings'),
      h('p', null, 'The file data/config.json is missing or unreadable. If you look after this site, open the admin panel to set it up.'),
      h('p', { class: 'muted mono' }, String(err && err.message || err)),
      h('a', { class: 'btn btn--primary', href: 'admin.html' }, icon('sliders'), 'Open admin panel')
    ]);
  }

  function start(cfg) {
    state.cfg = cfg;
    state.engine = new L.Engine(cfg);
    L.applyBrand(cfg.profile);
    renderChrome();
    state.here = resolveHere();

    var fullBtn = h('button', { type: 'button', class: 'mv-btn', 'aria-label': 'Full-screen map', title: 'Full-screen map', 'aria-pressed': 'false' }, icon('expand'));
    fullBtn.addEventListener('click', function () { toggleFull(fullBtn); });
    state.fullBtn = fullBtn;

    state.mv = new L.MapView(el.map, {
      mode: 'view',
      extraControls: [fullBtn],
      onShelfClick: onShelfClick
    });

    if (!cfg.floors.length) {
      fatal(new Error('No floors have been set up yet.'));
      return;
    }

    var q = readQuery(state.params);
    if (q.callno || q.loc || q.ccode || q.coll) {
      el.q.value = q.callno || '';
      if (q.coll && state.engine.collById[q.coll]) el.qColl.value = q.coll;
      lookup(q, { fromUrl: true, source: state.params.src || 'link' });
    } else {
      showIntro();
      var f = state.engine.floorById[state.params.floor] ? state.params.floor : defaultFloorId();
      showFloor(f, {});
    }
    startKiosk();
  }

  function readQuery(p) {
    return {
      callno: U.first(p, ['callno', 'callnumber', 'cn', 'shelf', 'call', 'q', 'text']),
      loc: U.first(p, ['loc', 'location', 'shelvingloc']),
      ccode: U.first(p, ['ccode', 'collection', 'department']),
      itype: U.first(p, ['itype', 'itemtype']),
      coll: U.first(p, ['coll']),
      title: U.first(p, ['title']).slice(0, 300),
      status: U.first(p, ['status']).slice(0, 80)
    };
  }

  function defaultFloorId() {
    var p = state.cfg.profile;
    return state.engine.floorById[p.defaultFloor] ? p.defaultFloor : state.cfg.floors[0].id;
  }

  function resolveHere() {
    var id = state.params.here;
    if (id) {
      var lm = state.cfg.landmarks.filter(function (l) { return l.id === id; })[0];
      if (lm) return { floor: lm.floor, point: { x: lm.x, y: lm.y, label: 'You are here' } };
    }
    var fid = defaultFloorId();
    var f = state.engine.floorById[fid];
    return { floor: fid, point: f && f.youAreHere ? f.youAreHere : null };
  }

  /* ---------------------------------------------------------------- chrome */
  function renderChrome() {
    var p = state.cfg.profile;
    document.title = p.appTitle + ' · ' + p.libraryName;
    el.libName.textContent = p.libraryName;
    el.appTitle.textContent = [p.appTitle, p.institution].filter(Boolean).join(' · ');
    U.clear(el.brandMark);
    var logo = U.safeUrl(p.logo);
    if (logo) {
      el.brandMark.classList.add('has-logo');
      el.brandMark.appendChild(h('img', { src: logo, alt: '' }));
    } else {
      el.brandMark.textContent = L.initials(p.libraryName);
    }
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', U.safeColor(p.primaryColor, '#0E4D64'));
    el.helpText.textContent = p.helpText || '';
    el.footNote.textContent = p.footerNote || '';
    el.staffLink.hidden = !p.showStaffLink;
    var opac = U.safeUrl(p.opacUrl);
    if (opac && /^https?:/i.test(opac)) {
      el.lnkOpac.href = opac;
      U.clear(el.lnkOpac);
      U.append(el.lnkOpac, [icon('book'), h('span', { class: 'lbl' }, 'Catalogue')]);
      el.lnkOpac.hidden = false;
    }
    var sel = el.qColl;
    while (sel.options.length > 1) sel.remove(1);
    state.cfg.collections.forEach(function (c) {
      if ((state.engine.byColl[c.id] || []).length) sel.appendChild(h('option', { value: c.id }, c.name));
    });
  }

  function bindStatic() {
    el.searchForm.addEventListener('submit', function (e) {
      e.preventDefault();
      var v = el.q.value.trim();
      var coll = el.qColl.value;
      if (!v && !coll) { el.q.focus(); return; }
      if (window.matchMedia && window.matchMedia('(pointer: coarse)').matches) el.q.blur();
      lookup({ callno: v, coll: coll }, { source: 'search' });
    });
    el.btnBrowse.addEventListener('click', openBrowse);
    el.browseFilter.addEventListener('input', U.debounce(function () { renderBrowse(el.browseFilter.value); }, 120));
    el.floorTabs.addEventListener('keydown', function (e) {
      if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft' && e.key !== 'Home' && e.key !== 'End') return;
      var tabs = U.$$('.floor-tab', el.floorTabs);
      var i = tabs.indexOf(document.activeElement);
      if (i < 0) return;
      var n = e.key === 'ArrowRight' ? (i + 1) % tabs.length : e.key === 'ArrowLeft' ? (i - 1 + tabs.length) % tabs.length : e.key === 'Home' ? 0 : tabs.length - 1;
      e.preventDefault();
      tabs[n].click();
      var again = U.$$('.floor-tab', el.floorTabs)[n];
      if (again) again.focus();
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && el.mapcard.classList.contains('is-full')) toggleFull(state.fullBtn);
      var t = e.target && e.target.tagName;
      if (e.key === '/' && !/INPUT|TEXTAREA|SELECT/.test(t || '')) { e.preventDefault(); el.q.focus(); el.q.select(); }
    });
    [el.qrDlg, el.browseDlg].forEach(lightDismiss);
  }

  // Click-outside-to-close where the browser lacks <dialog closedby>.
  function lightDismiss(dialog) {
    if ('closedBy' in HTMLDialogElement.prototype) return;
    var outside = function (e) {
      var r = dialog.getBoundingClientRect();
      return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    };
    var pressedOutside = false;
    dialog.addEventListener('pointerdown', function (e) { pressedOutside = outside(e); });
    dialog.addEventListener('pointerup', function (e) { if (pressedOutside && outside(e)) dialog.close(); });
  }

  function openDialog(d) {
    if (typeof d.showModal === 'function') d.showModal(); else d.setAttribute('open', '');
  }

  function toggleFull(btn) {
    var on = !el.mapcard.classList.contains('is-full');
    el.mapcard.classList.toggle('is-full', on);
    btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    U.clear(btn);
    btn.appendChild(icon(on ? 'shrink' : 'expand'));
    btn.setAttribute('aria-label', on ? 'Exit full-screen map' : 'Full-screen map');
    btn.title = btn.getAttribute('aria-label');
  }

  /* ------------------------------------------------------------- floors */
  function shelfById(id) {
    var list = state.cfg.shelves;
    for (var i = 0; i < list.length; i++) if (list[i].id === id) return list[i];
    return null;
  }

  function showFloor(fid, opts) {
    opts = opts || {};
    var f = state.engine.floorById[fid];
    if (!f) return;
    state.floorId = fid;
    var here = state.here && state.here.floor === fid && state.here.point ? state.here.point : f.youAreHere;
    state.mv.setData({
      floor: f,
      shelves: state.engine.shelvesOnFloor(fid),
      landmarks: state.cfg.landmarks.filter(function (l) { return l.floor === fid; }),
      collById: state.engine.collById,
      hereOverride: here
    });
    applyTargets(!!opts.focus);
    renderTabs();
    renderLegend();
  }

  function applyTargets(focus) {
    var t = state.targets || { ids: [] };
    var onFloor = t.ids.filter(function (id) { var s = shelfById(id); return s && s.floor === state.floorId; });
    var primary = null;
    if (onFloor.length) primary = t.noPin ? false : (onFloor.indexOf(t.primary) >= 0 ? t.primary : onFloor[0]);
    state.mv.setTargets(onFloor, primary, t.label);
    renderWhere();
    if (focus && onFloor.length) {
      // On a roomy map, frame the entrance (or kiosk) and the rack together so the route reads at a glance.
      var extra = null;
      var here = state.mv.here;
      if (here && primary && el.map.getBoundingClientRect().width >= 700) extra = [here];
      state.mv.focus(onFloor, true, extra);
    } else if (focus) state.mv.fit(true);
  }

  // One-line answer shown above the map on phones, where the details panel sits below it.
  function renderWhere() {
    var w = el.where;
    if (!w) return;
    U.clear(w);
    var r = state.result;
    if (!r || !r.shelf || (r.status !== 'found' && r.status !== 'zone')) { w.hidden = true; return; }
    var f = state.engine.floorById[r.shelf.floor];
    var c = state.engine.collById[r.shelf.collection];
    U.append(w, [icon('pin'), h('span', null, h('strong', null, rackName(r.shelf)), ' · ' + [f && f.name, c && c.name].filter(Boolean).join(', '))]);
    w.hidden = false;
  }

  function renderTabs() {
    U.clear(el.floorTabs);
    var marked = {};
    if (state.targets) state.targets.ids.forEach(function (id) { var s = shelfById(id); if (s) marked[s.floor] = 1; });
    state.cfg.floors.forEach(function (f) {
      var sel = f.id === state.floorId;
      var b = h('button', {
        type: 'button', role: 'tab', class: 'floor-tab', id: 'tab-' + f.id,
        'aria-selected': sel ? 'true' : 'false', tabindex: sel ? '0' : '-1', 'aria-controls': 'map'
      }, f.name, marked[f.id] ? h('span', { class: 'dot', title: 'Highlighted on this floor' }) : null);
      b.addEventListener('click', function () { if (f.id !== state.floorId) showFloor(f.id, { focus: true }); });
      el.floorTabs.appendChild(b);
    });
    el.map.setAttribute('aria-labelledby', 'tab-' + state.floorId);
  }

  function renderLegend() {
    U.clear(el.legend);
    var seen = {};
    state.engine.shelvesOnFloor(state.floorId).forEach(function (s) { seen[s.collection] = 1; });
    state.cfg.collections.forEach(function (c) {
      if (!seen[c.id]) return;
      el.legend.appendChild(h('span', { class: 'legend-item' }, swatch(c.color), c.name));
    });
    if (state.targets && state.targets.ids.length) el.legend.appendChild(h('span', { class: 'legend-item' }, swatch('var(--signal)'), 'Your result'));
    var f = state.engine.floorById[state.floorId];
    if (f && (f.youAreHere || (state.here && state.here.floor === f.id && state.here.point))) {
      el.legend.appendChild(h('span', { class: 'legend-item' }, h('span', { class: 'here-dot' }), 'You are here'));
    }
  }

  function swatch(color) {
    var s = h('span', { class: 'swatch', 'aria-hidden': 'true' });
    s.style.setProperty('--c', color);
    return s;
  }

  /* ------------------------------------------------------------- lookup */
  function lookup(q, opts) {
    opts = opts || {};
    var callno = (q.callno || '').trim();
    if (callno && !CN.looksLikeCallNumber(callno) && !q.loc && !q.ccode && !q.itype) {
      subjectSearch(callno, q.coll);
      if (!opts.fromUrl) updateUrl({ callno: callno, coll: q.coll });
      logUse({ callno: callno }, { status: 'subject' }, opts.source);
      return;
    }
    var res = state.engine.find(q);
    state.result = res;
    state.targets = targetsFor(res);
    renderResult(res, q);
    var floor = res.floor ? res.floor.id : (res.shelves[0] ? res.shelves[0].floor : (state.floorId || defaultFloorId()));
    showFloor(floor, { focus: true });
    if (!opts.fromUrl) updateUrl(q);
    logUse(q, res, opts.source);
  }

  function targetsFor(res) {
    if (!res || !res.shelves || !res.shelves.length) return { ids: [] };
    var ids = res.shelves.map(function (s) { return s.id; });
    if (res.status === 'collection') return { ids: ids, noPin: true };
    return { ids: ids, primary: res.shelf.id, label: pinLabel(res.shelf) };
  }

  function rackName(s) { return L.rackName(s, false); }
  function pinLabel(s) { return L.rackName(s, true); }

  function logUse(q, res, source) {
    if (!state.api || !state.cfg.profile.logUsage) return;
    L.store.log({
      q: String(q.callno || '').slice(0, 80),
      loc: String(q.loc || q.ccode || '').slice(0, 80),
      status: res.status || '',
      floor: res.floor ? res.floor.name : '',
      shelf: res.shelf ? rackName(res.shelf) : '',
      coll: res.collection ? res.collection.name : '',
      src: source || 'search'
    });
  }

  function updateUrl(q) {
    var keep = ['embed', 'searchbar', 'here', 'kiosk', 'menu'];
    var parts = [];
    var add = function (k, v) { if (v) parts.push(encodeURIComponent(k) + '=' + encodeURIComponent(v)); };
    add('callno', q.callno); add('loc', q.loc); add('ccode', q.ccode); add('itype', q.itype); add('coll', q.coll);
    add('title', q.title); add('status', q.status);
    keep.forEach(function (k) { add(k, state.params[k]); });
    try { history.replaceState(null, '', location.pathname + (parts.length ? '?' + parts.join('&') : '')); } catch (e) { /* sandboxed */ }
  }

  function fullUrl() {
    var u;
    try { u = new URL(location.href); } catch (e) { return location.href; }
    ['embed', 'menu', 'searchbar', 'kiosk', 'src'].forEach(function (k) { u.searchParams.delete(k); });
    u.hash = '';
    return u.toString();
  }

  /* ------------------------------------------------------------- panels */
  function panel(nodes) {
    U.clear(el.panel);
    U.append(el.panel, nodes);
    el.panel.scrollTop = 0;
  }

  function spineEl(text, color) {
    var lines = Array.isArray(text) ? text : CN.spineLines(text);
    var sp = h('div', { class: 'spine', 'aria-hidden': 'true' },
      h('div', { class: 'spine-label' }, lines.slice(0, 4).map(function (l) { return h('span', null, l); })));
    if (color) sp.style.setProperty('--c', color);
    return sp;
  }

  function statusChip(status) {
    if (!status) return null;
    var s = status.toLowerCase(), cls = 'chip';
    if (/available|on shelf/.test(s) && !/not available|unavailable/.test(s)) cls += ' chip--good';
    else if (/checked out|due|loan|issued|transit|hold|lost|missing|withdrawn|damaged|not for loan|unavailable/.test(s)) cls += ' chip--warn';
    return h('span', { class: cls + ' status' }, status);
  }

  function step(lead, main, sub) {
    return { lead: lead, main: main, sub: sub };
  }

  function stepsFor(shelf, callno) {
    var f = state.engine.floorById[shelf.floor];
    var col = state.engine.collById[shelf.collection];
    var items = [];
    var floorSub = f ? f.directions : '';
    if (f && state.here && state.here.floor && state.here.floor !== f.id) {
      var hf = state.engine.floorById[state.here.floor];
      floorSub = (hf ? 'From the ' + hf.name + ', go to the ' + f.name + '. ' : '') + (f.directions || '');
    }
    items.push(step(icon('layers'), f ? f.name : 'Unknown floor', floorSub));
    if (col) items.push(step(swatch(col.color), col.name, col.note));
    items.push(step(null, rackName(shelf), shelf.subject ? [shelf.subject, faceDiagram(shelf)] : faceDiagram(shelf)));
    if (shelf.start || shelf.end) {
      var hint = state.cfg.profile.shelvingHint || 'Books run left to right along each shelf, top shelf to bottom.';
      var sub = callno ? ['Your call number ', h('span', { class: 'mono' }, CN.clean(callno)), ' is in this range. ' + hint] : hint;
      items.push(step(null, h('span', { class: 'range' }, state.engine.rangeText(shelf)), sub));
    }
    return h('ol', { class: 'steps' }, items.map(function (it, i) {
      return h('li', { class: 'step' },
        h('span', { class: 'step-n', 'aria-hidden': 'true' }, String(i + 1)),
        h('div', null,
          h('div', { class: 'step-main' }, it.lead, it.main),
          it.sub ? h('div', { class: 'step-sub' }, it.sub) : null));
    }));
  }

  // The rack face drawn as the library's own key shows it: sections across, shelves S1 (top) to S6 down.
  function faceDiagram(s) {
    if (!s.section || !(s.levels > 0)) return null;
    var faces = state.engine.faceSections(s);
    if (faces.length < 2) return null;
    var cols = faces.length, rows = s.levels;
    // Drawn as the reader sees the face when standing in front of it; staff say which end section 1 is at.
    var order = s.numberFrom === 'right' ? faces.slice().reverse() : faces;
    var where = 'counted from the ' + (s.numberFrom === 'right' ? 'right' : 'left') + ' end as you face the shelf';
    var grid = h('div', {
      class: 'face-grid', role: 'img',
      'aria-label': L.rackName(s, false) + ': section ' + s.section + ' of ' + cols + ', ' + where + '. Shelves run S1 at the top to S' + rows + ' at the bottom.'
    });
    grid.style.setProperty('--cols', cols);
    grid.appendChild(h('span', { class: 'face-corner', 'aria-hidden': 'true' }));
    order.forEach(function (f) {
      grid.appendChild(h('span', { class: 'face-head' + (f === s ? ' is-hit' : ''), 'aria-hidden': 'true' }, f.section));
    });
    for (var r = 1; r <= rows; r++) {
      grid.appendChild(h('span', { class: 'face-row', 'aria-hidden': 'true' }, 'S' + r));
      order.forEach(function (f) { grid.appendChild(h('span', { class: 'face-cell' + (f === s ? ' is-hit' : ''), 'aria-hidden': 'true' })); });
    }
    return h('figure', { class: 'face' }, grid,
      h('figcaption', null, 'Section ' + s.section + ' of ' + cols + ', ' + where + '. Check shelves S1 (top) to S' + rows + '.'));
  }

  function actionsRow() {
    var p = state.cfg.profile;
    var row = h('div', { class: 'actions' });
    if (p.showQr) row.appendChild(h('button', { type: 'button', class: 'btn', onclick: openQr }, icon('qr'), 'Send to phone'));
    if (p.showPrint) row.appendChild(h('button', { type: 'button', class: 'btn', onclick: function () { try { window.print(); } catch (e) { /* blocked */ } } }, icon('print'), 'Print'));
    row.appendChild(h('button', { type: 'button', class: 'btn', onclick: copyLink }, icon('link'), 'Copy link'));
    if (state.embed) row.appendChild(h('a', { class: 'btn', href: fullUrl(), target: '_blank', rel: 'noopener' }, icon('external'), 'Open full page'));
    return row;
  }

  function renderResult(res, q) {
    if (res.status === 'empty') { showIntro(); return; }
    if (res.status === 'notfound') { notFound(res, q); return; }
    var col = res.collection;
    var nodes = [];
    var eyebrow = res.status === 'found' ? 'Your book is here' : res.status === 'zone' ? 'Find it in this area' : 'Look in this section';
    nodes.push(h('p', { class: 'eyebrow' }, eyebrow));
    var titleText = q.title || (q.callno ? CN.clean(q.callno) : col ? col.name : 'Result');
    nodes.push(h('div', { class: 'result-head' },
      spineEl(q.callno ? q.callno : [L.initials(col ? col.name : '')], col ? col.color : null),
      h('div', { class: 'result-meta' },
        h('h2', { class: 'result-title' }, titleText),
        q.title && q.callno ? h('p', { class: 'result-cn' }, CN.clean(q.callno)) : null,
        statusChip(q.status))));

    if (res.status === 'collection') {
      nodes.push(h('div', { class: 'note note--signal' },
        h('strong', null, 'No rack range includes this call number yet.'),
        h('span', null, 'Koha lists the item in ' + col.name + ', so every rack in that section is highlighted. Staff at the desk can confirm the exact shelf.')));
      nodes.push(collectionSteps(col, res.shelves));
    } else {
      nodes.push(stepsFor(res.shelf, q.callno));
      if (res.shelf.note) nodes.push(h('div', { class: 'note' }, h('strong', null, 'Note'), h('span', null, res.shelf.note)));
      var more = res.shelves.slice(1);
      if (more.length) {
        nodes.push(h('div', { class: 'also' },
          h('h3', null, 'Also check'),
          h('p', { class: 'muted' }, 'This call number range continues on ' + (more.length === 1 ? 'another rack' : 'other racks') + '. Tap one to show it.'),
          hitList(more)));
      }
      if (res.alternatives && res.alternatives.length) {
        nodes.push(h('div', { class: 'also' },
          h('h3', null, 'It may also be in'),
          hitList(res.alternatives.map(function (a) { return a.shelf; }))));
      }
    }
    nodes.push(actionsRow());
    panel(nodes);
  }

  function collectionSteps(col, shelves) {
    var floors = {};
    shelves.forEach(function (s) { floors[s.floor] = 1; });
    var names = state.cfg.floors.filter(function (f) { return floors[f.id]; }).map(function (f) { return f.name; });
    return h('ol', { class: 'steps' },
      h('li', { class: 'step' }, h('span', { class: 'step-n', 'aria-hidden': 'true' }, '1'),
        h('div', null, h('div', { class: 'step-main' }, icon('layers'), names.join(' and ') || 'Floor not set'))),
      h('li', { class: 'step' }, h('span', { class: 'step-n', 'aria-hidden': 'true' }, '2'),
        h('div', null, h('div', { class: 'step-main' }, swatch(col.color), col.name), col.note ? h('div', { class: 'step-sub' }, col.note) : null)));
  }

  function hitList(shelves) {
    return h('ul', { class: 'hits' }, shelves.map(function (s) {
      var col = state.engine.collById[s.collection];
      var f = state.engine.floorById[s.floor];
      return h('li', null, h('button', { type: 'button', class: 'hit', onclick: function () { showShelf(s); } },
        swatch(col ? col.color : '#888'),
        h('span', null, h('strong', null, rackName(s)),
          h('span', { class: 'sub' }, [s.subject, col && col.name, f && f.name].filter(Boolean).join(' · '))),
        h('span', { class: 'range mono' }, state.engine.rangeText(s))));
    }));
  }

  function showShelf(s) {
    var col = state.engine.collById[s.collection];
    state.result = { status: 'found', shelf: s, shelves: [s], collection: col, floor: state.engine.floorById[s.floor], alternatives: [] };
    state.targets = { ids: [s.id], primary: s.id, label: pinLabel(s) };
    panel([
      h('p', { class: 'eyebrow' }, 'Rack'),
      h('div', { class: 'result-head' },
        spineEl(s.start ? [CN.clean(s.start), '↓', CN.clean(s.end)].filter(Boolean) : [L.initials(col ? col.name : s.label)], col ? col.color : null),
        h('div', { class: 'result-meta' }, h('h2', { class: 'result-title' }, rackName(s)), s.subject ? h('p', null, s.subject) : null)),
      stepsFor(s, ''),
      s.note ? h('div', { class: 'note' }, h('strong', null, 'Note'), h('span', null, s.note)) : null,
      actionsRow()
    ]);
    showFloor(s.floor, { focus: true });
  }

  function onShelfClick(s, e) {
    var col = state.engine.collById[s.collection];
    var btn = h('button', { type: 'button', class: 'btn btn--sm btn--signal' }, 'Show this rack');
    btn.addEventListener('click', function () { state.mv.hideTip(); showShelf(s); });
    state.mv.showTip([
      h('strong', null, rackName(s)),
      h('span', null, [col && col.name, s.subject].filter(Boolean).join(' · ')),
      h('span', { class: 'mono' }, state.engine.rangeText(s)),
      h('span', { style: { 'margin-top': '.35rem' } }, btn)
    ], e.clientX, e.clientY);
  }

  function showIntro() {
    state.result = null;
    state.targets = null;
    var p = state.cfg.profile;
    var ex = CN.splitList(p.examples).length ? String(p.examples).split(',').map(function (x) { return x.trim(); }).filter(Boolean) : [];
    var sample = ex.filter(function (x) { return CN.looksLikeCallNumber(x); })[0] || '330.2 S224';
    var nodes = [
      h('div', { class: 'intro-callout' },
        spineEl(sample, null),
        h('div', null,
          h('h2', null, 'Find a book on the shelf'),
          h('p', { class: 'muted' }, 'Type the call number from the catalogue. It is the code on the label at the foot of the book’s spine, like the one shown here.')))
    ];
    if (ex.length) {
      nodes.push(h('div', null,
        h('p', { class: 'eyebrow' }, 'Try one'),
        h('div', { class: 'examples' }, ex.slice(0, 8).map(function (x) {
          var word = !CN.looksLikeCallNumber(x);
          return h('button', { type: 'button', class: 'example' + (word ? ' is-word' : ''), onclick: function () { el.q.value = x; lookup({ callno: x }, { source: 'example' }); } }, x);
        }))));
    }
    nodes.push(directory());
    panel(nodes);
    if (state.mv && state.floorId) applyTargets(false);
  }

  function directory() {
    var eng = state.engine;
    var wrap = h('div', { class: 'dir' }, h('p', { class: 'eyebrow' }, 'What’s on each floor'));
    state.cfg.floors.forEach(function (f) {
      var groups = {};
      eng.shelvesOnFloor(f.id).forEach(function (s) { (groups[s.collection] = groups[s.collection] || []).push(s); });
      var items = state.cfg.collections.filter(function (c) { return groups[c.id]; }).map(function (c) {
        return h('li', null, h('button', { type: 'button', class: 'dir-item', onclick: function () { showCollection(c, f.id); } },
          swatch(c.color), h('span', null, c.name), h('span', { class: 'range mono' }, summaryRange(groups[c.id]))));
      });
      if (!items.length) return;
      wrap.appendChild(h('section', { class: 'dir-floor' }, h('h3', null, icon('layers'), f.name), h('ul', { class: 'dir-list' }, items)));
    });
    return wrap;
  }

  function summaryRange(shelves) {
    var eng = state.engine;
    var ranged = shelves.map(function (s) { return eng.prepared[s.id]; }).filter(function (p) { return p && !p.zone && !p.unset; });
    if (!ranged.length) return shelves.some(function (s) { return s.section; }) ? 'Ranges not set' : 'Area';
    ranged.sort(function (a, b) { return CN.compare(a.startKey, b.startKey); });
    var first = ranged[0].shelf;
    var last = ranged.slice().sort(function (a, b) { return CN.compare(a.endKey || CN.TOP, b.endKey || CN.TOP); }).pop().shelf;
    return (first.start ? CN.clean(first.start) : '…') + ' – ' + (last.end ? CN.clean(last.end) : '…');
  }

  function showCollection(c, floorId) {
    var list = (state.engine.byColl[c.id] || []).map(function (p) { return p.shelf; });
    var here = list.filter(function (s) { return s.floor === floorId; });
    state.result = null;
    state.targets = { ids: here.map(function (s) { return s.id; }), noPin: true };
    var f = state.engine.floorById[floorId];
    panel([
      h('p', { class: 'eyebrow' }, 'Section'),
      h('div', { class: 'result-head' },
        spineEl([L.initials(c.name)], c.color),
        h('div', { class: 'result-meta' }, h('h2', { class: 'result-title' }, c.name), h('p', { class: 'muted' }, (f ? f.name + ' · ' : '') + here.length + (here.length === 1 ? ' rack' : ' racks')))),
      c.note ? h('div', { class: 'note' }, h('span', null, c.note)) : null,
      hitList(here),
      h('button', { type: 'button', class: 'btn', onclick: function () { showIntro(); showFloor(state.floorId, { focus: true }); } }, icon('arrow'), 'Back to all floors')
    ]);
    showFloor(floorId, { focus: true });
  }

  function subjectSearch(text, collId) {
    var hits = state.engine.searchText(text, 40);
    if (collId) hits = hits.filter(function (s) { return s.collection === collId; });
    state.result = null;
    state.targets = { ids: hits.map(function (s) { return s.id; }), noPin: true };
    var nodes = [h('p', { class: 'eyebrow' }, 'Subject search')];
    if (!hits.length) {
      nodes.push(h('h2', null, 'Nothing matches “' + text + '”'));
      nodes.push(h('p', null, 'Try a broader word (for example “finance” instead of “derivatives”), or search with a call number.'));
      nodes.push(directory());
    } else {
      nodes.push(h('h2', null, hits.length + (hits.length === 1 ? ' rack' : ' racks') + ' for “' + text + '”'));
      nodes.push(h('p', { class: 'muted' }, 'Highlighted on the map. Tap a rack for directions.'));
      nodes.push(hitList(hits));
    }
    panel(nodes);
    var first = hits[0];
    showFloor(first ? first.floor : (state.floorId || defaultFloorId()), { focus: true });
  }

  function notFound(res, q) {
    var nodes = [
      h('p', { class: 'eyebrow' }, 'No exact match'),
      h('h2', null, 'We couldn’t place “' + CN.clean(q.callno) + '”'),
      h('p', null, 'None of the shelf ranges includes this call number. Check it for typing mistakes, or search with just the class number (for example ' + (CN.parse(q.callno).classNumber || '330.2') + ').')
    ];
    if (state.cfg.profile.helpText) nodes.push(h('div', { class: 'note' }, h('span', null, state.cfg.profile.helpText)));
    nodes.push(directory());
    panel(nodes);
    state.targets = null;
    showFloor(state.floorId || defaultFloorId(), { focus: true });
  }

  /* --------------------------------------------------------- QR, links */
  function qrSvg(text) {
    if (typeof window.qrcode !== 'function') return null;
    var qr = window.qrcode(0, 'M');
    qr.addData(text);
    qr.make();
    var n = qr.getModuleCount(), m = 4, size = n + m * 2, d = '';
    for (var r = 0; r < n; r++) for (var c = 0; c < n; c++) if (qr.isDark(r, c)) d += 'M' + (c + m) + ' ' + (r + m) + 'h1v1h-1z';
    var svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('viewBox', '0 0 ' + size + ' ' + size);
    svg.setAttribute('role', 'img');
    svg.setAttribute('aria-label', 'QR code that opens this map');
    svg.setAttribute('shape-rendering', 'crispEdges');
    var bg = document.createElementNS(NS, 'rect');
    bg.setAttribute('width', size); bg.setAttribute('height', size); bg.setAttribute('fill', '#FFFFFF');
    var path = document.createElementNS(NS, 'path');
    path.setAttribute('d', d); path.setAttribute('fill', '#000000');
    svg.appendChild(bg); svg.appendChild(path);
    return svg;
  }

  function openQr() {
    var url = fullUrl();
    U.clear(el.qrCode);
    var svg = null;
    try { svg = qrSvg(url); } catch (e) { svg = null; }
    if (svg) el.qrCode.appendChild(svg);
    el.qrUrl.textContent = url;
    openDialog(el.qrDlg);
  }

  function copyLink() {
    U.copy(fullUrl()).then(function (ok) { U.toast(ok ? 'Link copied' : 'Could not copy the link', ok ? 'good' : 'bad'); });
  }

  /* ------------------------------------------------------------- browse */
  function openBrowse() {
    el.browseFilter.value = '';
    renderBrowse('');
    openDialog(el.browseDlg);
    el.browseFilter.focus();
  }

  function renderBrowse(filter) {
    var eng = state.engine, list = el.browseList;
    U.clear(list);
    var words = U.norm(filter).split(' ').filter(Boolean);
    var isCN = CN.looksLikeCallNumber(filter);
    var count = 0;
    state.cfg.floors.forEach(function (f) {
      state.cfg.collections.forEach(function (c) {
        var shelves = (eng.byColl[c.id] || []).map(function (p) { return p.shelf; }).filter(function (s) { return s.floor === f.id; });
        if (words.length) {
          shelves = shelves.filter(function (s) {
            if (isCN) {
              var m = eng.matchIn(c, filter);
              if (m.ranged.indexOf(s) >= 0) return true;
            }
            var hay = U.norm([s.label, s.side, s.subject, s.note, c.name, eng.rangeText(s)].join(' '));
            return words.every(function (w) { return hay.indexOf(w) >= 0; });
          });
        }
        if (!shelves.length) return;
        count += shelves.length;
        var group = h('section', { class: 'browse-group' }, h('h3', null, swatch(c.color), c.name + ' · ' + f.name));
        var ul = hitList(shelves);
        U.$$('button.hit', ul).forEach(function (b) { b.addEventListener('click', function () { el.browseDlg.close(); }); });
        group.appendChild(ul);
        list.appendChild(group);
      });
    });
    if (!count) list.appendChild(h('p', { class: 'muted' }, 'No racks match “' + filter + '”.'));
  }

  /* -------------------------------------------------------------- kiosk */
  function startKiosk() {
    var secs = parseInt(state.params.kiosk, 10);
    if (!secs || secs < 20) return;
    var timer;
    var reset = function () {
      clearTimeout(timer);
      timer = setTimeout(function () {
        try { history.replaceState(null, '', location.pathname + '?kiosk=' + secs); } catch (e) { /* ignore */ }
        el.q.value = '';
        if (el.mapcard.classList.contains('is-full')) toggleFull(state.fullBtn);
        U.$$('dialog[open]').forEach(function (d) { d.close(); });
        showIntro();
        showFloor(defaultFloorId(), { focus: true });
      }, secs * 1000);
    };
    ['pointerdown', 'keydown', 'wheel'].forEach(function (ev) { document.addEventListener(ev, reset, { passive: true }); });
    reset();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
