/* ===== NALANDA Locate: "Locate" buttons for the Koha OPAC ==========================
 * Paste this at the END of Koha staff interface > Administration > System preferences
 * > OPACUserJS, then press "Save all OPAC preferences".
 *
 * Record page:    a button under every call number in the Holdings table.
 * Search results: a small button after the call numbers (needs OPACItemLocation to
 *                 show call numbers).
 * The button opens the library map with the call number, shelving location,
 * collection, item type, title and status, so the map can point to the exact rack.
 * Built against the current Koha OPAC markup (td.call_no, span.shelvingloc,
 * span.CallNumber); safe to paste once, and it ignores pages without call numbers.
 * ================================================================================= */
(function () {
  'use strict';
  var LOCATE_URL = 'https://ashokagourav.github.io/nalanda-locate/';   // @locate:url      where index.html lives, ending with /
  var OPEN_IN = 'modal';                                       // @locate:mode     'modal' (pop-up) or 'tab'
  var BUTTON_TEXT = 'Locate';                                  // @locate:text
  var SHOW_ON_RESULTS = true;                                  // @locate:results  also add buttons in search results
  var BUTTON_COLOR = '#F25C05';                                // @locate:color

  if (window.__nalandaLocate) return;
  window.__nalandaLocate = true;

  var script = document.currentScript;
  var NONCE = (script && (script.nonce || script.getAttribute('nonce'))) || '';
  var SVG = 'http://www.w3.org/2000/svg';

  // A pop-up cannot show an http:// map inside an https:// catalogue; use a new tab instead.
  if (location.protocol === 'https:' && /^http:/i.test(LOCATE_URL)) OPEN_IN = 'tab';

  // Still the example address from the download: explain that, rather than open a page that does not exist.
  var NOT_SET = /\bexample\.(ac\.in|com|org|net|edu)\b/i.test(LOCATE_URL);
  if (NOT_SET && window.console) console.warn('NALANDA Locate: LOCATE_URL is still the example address. Set it to where the locator is installed, for example https://your-opac/locate/');

  function base() {
    if (/\.html?(\?.*)?$/i.test(LOCATE_URL)) return LOCATE_URL.replace(/\?.*$/, '');
    return LOCATE_URL.replace(/\/?$/, '/') + 'index.html';
  }

  function buildUrl(p) {
    var q = [];
    for (var k in p) if (Object.prototype.hasOwnProperty.call(p, k) && p[k]) q.push(encodeURIComponent(k) + '=' + encodeURIComponent(p[k]));
    return base() + '?' + q.join('&');
  }

  function txt(el) { return el ? String(el.textContent || '').replace(/\s+/g, ' ').trim() : ''; }

  // The call-number cell also holds "(Browse shelf)" links and screen-reader text; drop those.
  function callNumberFrom(td) {
    var c = td.cloneNode(true);
    var junk = c.querySelectorAll('.visually-hidden, .sr-only, .locate-btn, button, script, style, a.close_shelf');
    for (var i = 0; i < junk.length; i++) junk[i].parentNode.removeChild(junk[i]);
    var links = c.querySelectorAll('a');
    for (var j = 0; j < links.length; j++) {
      if (/browse shelf|shelf browser/i.test(txt(links[j])) || /shelfbrowse_itemnumber/.test(links[j].getAttribute('href') || '')) links[j].parentNode.removeChild(links[j]);
    }
    return txt(c).replace(/\(\s*\)/g, '').replace(/\(\s*browse shelf[^)]*\)/ig, '').replace(/\s+/g, ' ').trim();
  }

  function recordTitle() {
    var t = document.querySelector('#catalogue_detail_biblio h1.title, h1.title, #catalogue_detail_biblio h1');
    return t ? txt(t).replace(/[\s\/:;,.=]+$/, '').slice(0, 200) : '';
  }

  function recordNumber() {
    var d = document.querySelector('[data-biblionumber]');
    if (d) return d.getAttribute('data-biblionumber');
    var m = /[?&]biblionumber=(\d+)/.exec(location.search);
    return m ? m[1] : '';
  }

  function pinIcon() {
    var s = document.createElementNS(SVG, 'svg');
    s.setAttribute('viewBox', '0 0 24 24');
    s.setAttribute('aria-hidden', 'true');
    s.setAttribute('focusable', 'false');
    var p = document.createElementNS(SVG, 'path');
    p.setAttribute('d', 'M12 2a7 7 0 0 0-7 7c0 5 7 13 7 13s7-8 7-13a7 7 0 0 0-7-7zm0 9.5A2.5 2.5 0 1 1 12 6.5a2.5 2.5 0 0 1 0 5z');
    s.appendChild(p);
    return s;
  }

  function makeButton(url, cn, small) {
    var a = document.createElement('a');
    a.className = 'locate-btn' + (small ? ' locate-btn--sm' : '');
    a.href = url;
    a.target = '_blank';
    a.rel = 'noopener';
    a.title = 'Show ' + cn + ' on the library map';
    a.setAttribute('aria-label', BUTTON_TEXT + ': show ' + cn + ' on the library map');
    a.appendChild(pinIcon());
    a.appendChild(document.createTextNode(BUTTON_TEXT));
    a.addEventListener('click', function (e) {
      if ((OPEN_IN !== 'modal' && !NOT_SET) || e.ctrlKey || e.metaKey || e.shiftKey || e.button === 1) return;
      if (!window.HTMLDialogElement || typeof document.createElement('dialog').showModal !== 'function') return;
      e.preventDefault();
      openModal(url, cn);
    });
    return a;
  }

  /* ---- record page: Holdings and Other holdings tables ---- */
  function enhanceHoldings() {
    var cells = document.querySelectorAll('#holdingst td.call_no, #otherholdingst td.call_no, table[id$="holdingst"] td.call_no');
    if (!cells.length) return;
    var title = recordTitle(), bib = recordNumber();
    var strips = [];
    for (var i = 0; i < cells.length; i++) {
      var td = cells[i];
      if (td.getAttribute('data-locate')) continue;
      var cn = callNumberFrom(td);
      if (!cn) continue;
      var tr = td.closest ? td.closest('tr') : td.parentNode;
      var loc = txt(tr && tr.querySelector('.shelvingloc'));
      var ccode = txt(tr && tr.querySelector('td.collection'));
      var itype = txt(tr && tr.querySelector('td.itype .itypetext')) || txt(tr && tr.querySelector('td.itype'));
      var status = txt(tr && tr.querySelector('td.status')).slice(0, 60);
      var url = buildUrl({ callno: cn, loc: loc, ccode: ccode, itype: itype, title: title, status: status, bib: bib, src: 'koha' });
      var wrap = document.createElement('div');
      wrap.className = 'locate-wrap';
      wrap.appendChild(makeButton(url, cn, false));
      td.appendChild(wrap);
      td.setAttribute('data-locate', '1');
      var table = td.closest ? td.closest('table') : null;
      var entry = null;
      for (var k = 0; k < strips.length; k++) if (strips[k].table === table) entry = strips[k];
      if (!entry) { entry = { table: table, items: [] }; strips.push(entry); }
      entry.items.push({ cn: cn, loc: loc, url: url });
    }
    for (var s = 0; s < strips.length; s++) addPhoneStrip(strips[s].table, strips[s].items);
  }

  // "658.8 KOT c.2" sits next to "658.8 KOT": one button is enough.
  function baseCopy(cn) { return cn.replace(/[\s,]+(c|cop|copy)\.?\s*\d+$/i, '').toUpperCase(); }

  /* ---- phones: Koha folds the call-number column away, so add a strip above the table ---- */
  function addPhoneStrip(table, items) {
    if (!table || table.getAttribute('data-locate-strip') || !items.length) return;
    table.setAttribute('data-locate-strip', '1');
    var seen = {}, list = [];
    for (var i = 0; i < items.length; i++) {
      var key = baseCopy(items[i].cn) + '|' + items[i].loc;
      if (!seen[key]) { seen[key] = 1; list.push(items[i]); }
    }
    var box = document.createElement('div');
    box.className = 'locate-strip';
    var t = document.createElement('strong');
    t.textContent = 'Find it on the library map';
    box.appendChild(t);
    for (var j = 0; j < list.length && j < 4; j++) {
      var b = makeButton(list[j].url, list[j].cn, false);
      b.lastChild.nodeValue = list.length > 1 ? list[j].cn + (list[j].loc ? ' \u00b7 ' + list[j].loc : '') : BUTTON_TEXT + ' ' + list[j].cn;
      box.appendChild(b);
    }
    var anchor = table.closest ? (table.closest('.dt-container, .dataTables_wrapper') || table) : table;
    anchor.parentNode.insertBefore(box, anchor);
  }

  /* ---- search results: span.CallNumber inside the availability line ---- */
  function enhanceResults() {
    if (!SHOW_ON_RESULTS) return;
    var spans = document.querySelectorAll('.results_summary.availability span.CallNumber, .availability span.CallNumber');
    for (var i = 0; i < spans.length; i++) {
      var span = spans[i];
      if (span.getAttribute('data-locate')) continue;
      span.setAttribute('data-locate', '1');
      var holder = span.closest ? span.closest('.CallNumberAndLabel') || span : span;
      var label = txt(holder.querySelector && holder.querySelector('.LabelCallNumber'));
      var strongIsColl = /collection/i.test(label);
      var summary = span.closest ? span.closest('.ItemSummary') : null;
      var fallbackLoc = txt(summary && summary.querySelector('.shelvingloc'));
      var box = span.closest ? span.closest('.title_summary, td.bibliocol, .bibliocol') : null;
      var title = box ? txt(box.querySelector('a.title, .title')).replace(/[\s\/:;,.=]+$/, '').slice(0, 200) : '';
      var bm = box ? /title_summary_(\d+)/.exec(box.id || '') : null;
      var bib = bm ? bm[1] : '';

      var entries = [], seen = {}, current = '';
      for (var n = span.firstChild; n; n = n.nextSibling) {
        if (n.nodeType === 1 && /^(STRONG|B)$/.test(n.tagName)) { current = txt(n); continue; }
        if (n.nodeType !== 3 && n.nodeType !== 1) continue;
        var parts = txt(n).split(',');
        for (var p = 0; p < parts.length; p++) {
          var cn = parts[p].replace(/\.\.$/, '').trim();
          if (!cn || cn === '..' || cn.length > 60) continue;
          var key = baseCopy(cn) + '|' + current;
          if (seen[key]) continue;
          seen[key] = 1;
          entries.push({ cn: cn, place: current });
        }
      }
      if (!entries.length) continue;
      var after = holder;
      for (var e = 0; e < entries.length && e < 3; e++) {
        var en = entries[e];
        var params = { callno: en.cn, title: title, bib: bib, src: 'koha' };
        if (strongIsColl) params.ccode = en.place; else params.loc = en.place || fallbackLoc;
        var btn = makeButton(buildUrl(params), en.cn, true);
        if (entries.length > 1) btn.lastChild.nodeValue = BUTTON_TEXT + ' ' + en.cn;
        after.parentNode.insertBefore(btn, after.nextSibling);
        after = btn;
      }
    }
  }

  /* ---- pop-up with the map ---- */
  var dlg, frame, head, newTab, note, ready = false, waitTimer = 0;

  // A message above the map (or in place of it) with an optional "open in a new tab" link.
  function showNote(text, link, main) {
    while (note.firstChild) note.removeChild(note.firstChild);
    var p = document.createElement('p');
    p.appendChild(document.createTextNode(text));
    if (link) {
      p.appendChild(document.createTextNode(' '));
      var a = newTab.cloneNode(true);
      a.textContent = 'Open it in a new tab';
      p.appendChild(a);
    }
    note.appendChild(p);
    note.className = 'locate-note' + (main ? ' is-main' : '');
    note.hidden = false;
  }

  function openModal(url, cn) {
    if (!dlg) {
      dlg = document.createElement('dialog');
      dlg.className = 'locate-dlg';
      dlg.setAttribute('aria-label', 'Library map');
      var bar = document.createElement('div');
      bar.className = 'locate-dlg-bar';
      head = document.createElement('span');
      newTab = document.createElement('a');
      newTab.target = '_blank';
      newTab.rel = 'noopener';
      newTab.textContent = 'Open in new tab';
      var close = document.createElement('button');
      close.type = 'button';
      close.setAttribute('aria-label', 'Close the map');
      close.textContent = '×';
      close.addEventListener('click', function () { dlg.close(); });
      bar.appendChild(head); bar.appendChild(newTab); bar.appendChild(close);
      frame = document.createElement('iframe');
      frame.className = 'locate-frame';
      frame.title = 'Library map';
      frame.setAttribute('allow', 'clipboard-write');
      note = document.createElement('div');
      note.className = 'locate-note';
      note.setAttribute('role', 'status');
      note.hidden = true;
      dlg.appendChild(bar);
      dlg.appendChild(note);
      dlg.appendChild(frame);
      document.body.appendChild(dlg);
      // The map page says "ready" as soon as it starts; silence means it could not be reached.
      window.addEventListener('message', function (e) {
        var d = e.data;
        if (!frame || e.source !== frame.contentWindow || !d || d.source !== 'nalanda-locate' || d.type !== 'ready') return;
        ready = true;
        clearTimeout(waitTimer);
        if (!/is-main/.test(note.className)) note.hidden = true;
      });
      dlg.addEventListener('click', function (e) { if (e.target === dlg) dlg.close(); });
      dlg.addEventListener('close', function () { clearTimeout(waitTimer); frame.src = 'about:blank'; });
      // If the catalogue's security policy forbids embedding the map, fall back to a link.
      document.addEventListener('securitypolicyviolation', function (e) {
        var directive = String(e.effectiveDirective || e.violatedDirective || '');
        if (!dlg.open || frame.style.display === 'none' || !/frame-src|child-src|default-src/.test(directive)) return;
        {
          OPEN_IN = 'tab';
          frame.style.display = 'none';
          var msg = document.createElement('p');
          msg.className = 'locate-msg';
          var link = newTab.cloneNode(true);
          link.textContent = 'Open the library map';
          msg.appendChild(document.createTextNode('This catalogue does not allow the map inside a pop-up. '));
          msg.appendChild(link);
          dlg.appendChild(msg);
        }
      });
    }
    head.textContent = 'Where to find ' + cn;
    newTab.href = url;
    newTab.hidden = NOT_SET;
    note.hidden = true;
    clearTimeout(waitTimer);
    ready = false;
    if (NOT_SET) {
      frame.style.display = 'none';
      showNote('The Locate button is installed, but the map\u2019s address has not been set yet. Library staff: in Koha, open the OPACUserJS system preference and change LOCATE_URL from ' + LOCATE_URL + ' to the address where the locator is installed.', false, true);
      dlg.showModal();
      return;
    }
    frame.src = url + '&embed=1';
    waitTimer = setTimeout(function () {
      if (ready || !dlg.open || frame.style.display === 'none') return;
      showNote('The map is not loading here. (Library staff: check that ' + base().replace(/index\.html$/, '') + ' opens in a browser; if not, correct LOCATE_URL in OPACUserJS.)', true, false);
      if (window.console) console.warn('NALANDA Locate: no reply from ' + base() + ' after 8 seconds.');
    }, 8000);
    dlg.showModal();
  }

  function addStyles() {
    var c = BUTTON_COLOR;
    var css = [
      '.locate-wrap{margin-top:.35em}',
      '.locate-btn{display:inline-flex;align-items:center;gap:.3em;padding:.28em .7em;border-radius:999px;background:' + c + ';color:#fff !important;font-weight:700;font-size:.85em;line-height:1.3;text-decoration:none !important;white-space:nowrap;vertical-align:middle;border:0}',
      '.locate-btn:hover,.locate-btn:focus{filter:brightness(.9);color:#fff !important}',
      '.locate-btn:focus-visible{outline:3px solid #F2B134;outline-offset:2px}',
      '.locate-btn svg{width:1.05em;height:1.05em;fill:currentColor}',
      '.locate-btn--sm{margin-left:.4em;padding:.12em .55em;font-size:.8em}',
      '.locate-strip{display:none;margin:.5em 0 .8em;padding:.7em .8em;border-radius:10px;background:#FDF1E9;border:1px solid #F7C9AC}',
      '.locate-strip strong{display:block;margin-bottom:.45em}',
      '.locate-strip .locate-btn{margin:0 .4em .4em 0;font-size:.95em;white-space:normal;text-align:left}',
      '@media (max-width:767px){.locate-strip{display:block}}',
      '.locate-dlg{width:min(1100px,96vw);height:min(780px,92vh);max-width:96vw;max-height:92vh;padding:0;border:0;border-radius:14px;overflow:hidden;box-shadow:0 24px 64px rgba(0,0,0,.35)}',
      '.locate-dlg[open]{display:flex;flex-direction:column}',
      '.locate-dlg::backdrop{background:rgba(8,22,31,.6)}',
      '.locate-dlg-bar{display:flex;align-items:center;gap:.8em;padding:.5em .6em .5em 1em;background:#0E4D64;color:#fff;font-weight:700}',
      '.locate-dlg-bar span{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.locate-dlg-bar a{color:#fff !important;font-weight:400;font-size:.9em;text-decoration:underline}',
      '.locate-dlg-bar button{border:0;background:rgba(255,255,255,.16);color:#fff;width:2.2em;height:2.2em;border-radius:8px;font-size:1.2em;line-height:1;cursor:pointer}',
      '.locate-frame{flex:1;width:100%;border:0;background:#fff}',
      '.locate-msg{padding:2em;text-align:center}',
      '.locate-note{padding:.6em 1em;background:#FFF4E5;color:#4A3000;border-bottom:1px solid #F0D2A8;font-size:.92em;line-height:1.45}',
      '.locate-note p{margin:0}',
      '.locate-note a{color:#0E4D64 !important;font-weight:700;text-decoration:underline}',
      '.locate-note.is-main{flex:1;display:flex;align-items:center;justify-content:center;padding:2em;border:0;font-size:1em;text-align:center}',
      '.locate-note.is-main p{max-width:36em}',
      '.locate-note[hidden],.locate-dlg-bar a[hidden]{display:none !important}',
      '@media (max-width:640px){.locate-dlg{width:100vw;height:100vh;max-width:100vw;max-height:100vh;border-radius:0}}'
    ].join('\n');
    var st = document.createElement('style');
    if (NONCE) st.setAttribute('nonce', NONCE);
    st.textContent = css;
    (document.head || document.documentElement).appendChild(st);
  }

  function run() {
    try { enhanceHoldings(); enhanceResults(); }
    catch (err) { if (window.console) console.warn('Locate button:', err); }
  }

  addStyles();
  run();
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', run);
  window.addEventListener('load', run);
  if (window.jQuery) window.jQuery(document).on('init.dt draw.dt responsive-display.dt', run);
  setTimeout(run, 1500);
})();
/* ===== end of NALANDA Locate ===== */
