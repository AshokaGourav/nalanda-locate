/*!
 * NALANDA Locate — floor-map view (SVG). Used read-only on the public page and
 * as the drawing surface in the admin editor. Pan with one finger or the mouse,
 * pinch or wheel to zoom; racks are stored as fractions of the floor image.
 */
(function (root) {
  'use strict';
  var Locate = root.Locate;
  var U = Locate.util;
  var NS = 'http://www.w3.org/2000/svg';
  var XLINK = 'http://www.w3.org/1999/xlink';
  var reduceMotion = false;
  try { reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e) { /* ignore */ }

  var counter = 0;

  function S(tag, attrs, kids) {
    var el = document.createElementNS(NS, tag);
    if (attrs) for (var k in attrs) if (attrs[k] != null) el.setAttribute(k, attrs[k]);
    if (kids) kids.forEach(function (c) { if (c) el.appendChild(c); });
    return el;
  }

  function txt(s) { return document.createTextNode(s); }

  // 24 x 24 stroke icons for landmarks.
  var ICONS = {
    entrance: 'M5 21V3h10v18 M3 21h18 M11 12h.01 M15 8l4 4-4 4 M19 12H13',
    desk: 'M4 18h16 M6 18a6 6 0 0 1 12 0 M12 9V7 M10 7h4',
    stairs: 'M3 20h5v-4h4v-4h4V8h5',
    lift: 'M6 3h12v18H6z M9.5 10.5 12 8l2.5 2.5 M9.5 13.5 12 16l2.5-2.5',
    opac: 'M3 5h18v11H3z M9 20h6 M12 16v4',
    reading: 'M2.5 6c3-1.2 6.2-1 9.5 1 3.3-2 6.5-2.2 9.5-1v13c-3-1.2-6.2-1-9.5 1-3.3-2-6.5-2.2-9.5-1z M12 7v13',
    room: 'M5 21V4h14v17 M3 21h18 M14.5 12.5h.01',
    info: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z M12 11v6 M12 7.5h.01'
  };
  var PIN = 'M0 0C-3 -9 -15 -17 -15 -30A15 15 0 1 1 15 -30C15 -17 3 -9 0 0Z';

  function iconNode(type) {
    if (type === 'restroom') return S('text', { x: 12, y: 16, 'text-anchor': 'middle', class: 'mv-icon-text' }, [txt('WC')]);
    return S('path', { d: ICONS[type] || ICONS.info, class: 'mv-icon-path' });
  }

  // A section is labelled by its number (the rack name is already on the plan); a face by label and side.
  function shelfText(s) { return s.section ? String(s.section) : (s.label || '?') + (s.side ? '·' + s.side : ''); }

  function ease(t) { return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2; }

  function MapView(host, opts) {
    this.host = host;
    this.opts = opts || {};
    this.mode = this.opts.mode || 'view';
    this.tool = 'select';
    this.W = 1600; this.H = 1000;
    this.vb = { x: 0, y: 0, w: 1600, h: 1000 };
    this.floor = null;
    this.shelves = []; this.landmarks = []; this.here = null;
    this.collById = {};
    this.targetIds = []; this.primaryId = null;
    this.sel = null;
    this.pointers = {};
    this.drag = null;
    this.nodes = {};
    this.uidBase = 'mv' + (++counter);
    this._build();
    this._bind();
  }

  MapView.prototype._build = function () {
    var self = this, host = this.host;
    host.classList.add('mv', 'mv--' + this.mode);
    U.clear(host);
    var svg = this.svg = S('svg', { class: 'mv-svg', role: 'img', 'aria-label': 'Floor map', preserveAspectRatio: 'xMidYMid meet' });
    var gid = this.uidBase + '-grid';
    svg.appendChild(S('defs', null, [
      S('pattern', { id: gid, width: 50, height: 50, patternUnits: 'userSpaceOnUse' }, [S('path', { d: 'M50 0H0V50', class: 'mv-gridline' })])
    ]));
    var world = S('g', { class: 'mv-world' });
    this.paper = S('rect', { class: 'mv-paper', x: 0, y: 0 });
    this.gridRect = S('rect', { class: 'mv-gridrect', x: 0, y: 0, fill: 'url(#' + gid + ')' });
    this.image = S('image', { class: 'mv-image', x: 0, y: 0, preserveAspectRatio: 'none' });
    this.gShelves = S('g', { class: 'mv-shelves' });
    this.gPulse = S('g', { class: 'mv-pulses' });
    this.gLand = S('g', { class: 'mv-landmarks' });
    this.gHere = S('g', { class: 'mv-heres' });
    this.gSel = S('g', { class: 'mv-selection' });
    this.gPins = S('g', { class: 'mv-pins' });
    [this.paper, this.gridRect, this.image, this.gShelves, this.gPulse, this.gLand, this.gHere, this.gSel, this.gPins].forEach(function (n) { world.appendChild(n); });
    svg.appendChild(world);
    host.appendChild(svg);

    function iconBtn(label, d, fn) {
      var b = U.h('button', { type: 'button', class: 'mv-btn', 'aria-label': label, title: label });
      b.appendChild(S('svg', { viewBox: '0 0 24 24', width: 20, height: 20, 'aria-hidden': 'true' }, [S('path', { d: d })]));
      b.addEventListener('click', fn);
      return b;
    }
    this.controls = U.h('div', { class: 'mv-controls' },
      iconBtn('Zoom in', 'M12 5v14 M5 12h14', function () { self.zoomBy(1.6, true); }),
      iconBtn('Zoom out', 'M5 12h14', function () { self.zoomBy(1 / 1.6, true); }),
      iconBtn('Show the whole floor', 'M9 4L3 6v14l6-2 6 2 6-2V4l-6 2-6-2z M9 4v14 M15 6v14', function () { self.fit(true); })
    );
    if (this.opts.extraControls) this.opts.extraControls.forEach(function (b) { self.controls.appendChild(b); });
    host.appendChild(this.controls);
    this.tip = U.h('div', { class: 'mv-tip', hidden: true, role: 'status' });
    host.appendChild(this.tip);
    this.empty = U.h('div', { class: 'mv-empty', hidden: true });
    host.appendChild(this.empty);
    if (this.mode === 'view') host.setAttribute('tabindex', '0');
  };

  MapView.prototype._bind = function () {
    var self = this, svg = this.svg;
    svg.addEventListener('pointerdown', function (e) { self._down(e); });
    svg.addEventListener('pointermove', function (e) { self._move(e); });
    svg.addEventListener('pointerup', function (e) { self._up(e, false); });
    svg.addEventListener('pointercancel', function (e) { self._up(e, true); });
    svg.addEventListener('wheel', function (e) { self._wheel(e); }, { passive: false });
    svg.addEventListener('dblclick', function (e) {
      if (self.mode !== 'view') return;
      self.zoomAt(self.toMap(e.clientX, e.clientY), 2, true);
    });
    svg.addEventListener('contextmenu', function (e) { if (self.drag) e.preventDefault(); });
    this.host.addEventListener('keydown', function (e) { self._key(e); });
    if (typeof ResizeObserver !== 'undefined') {
      this.ro = new ResizeObserver(function () { self._resized(); });
      this.ro.observe(this.host);
    } else {
      window.addEventListener('resize', function () { self._resized(); });
    }
  };

  /* --------------------------------------------------------------- data */
  MapView.prototype.setData = function (d) {
    var sameFloor = this.floor && d.floor && this.floor.id === d.floor.id;
    this.floor = d.floor || null;
    this.shelves = d.shelves || [];
    this.landmarks = d.landmarks || [];
    this.collById = d.collById || {};
    this.here = this.floor ? this.floor.youAreHere : null;
    if (d.hereOverride) this.here = d.hereOverride;
    this.svg.setAttribute('aria-label', this.floor ? 'Floor map: ' + this.floor.name : 'Floor map');
    // Detailed plans that already draw the racks get a lighter overlay on the public map.
    var style = this.mode === 'view' && this.floor ? this.floor.rackStyle : 'fill';
    this.svg.classList.toggle('mv-style-outline', style === 'outline');
    this.svg.classList.toggle('mv-style-hidden', style === 'hidden');
    var W = this.floor ? this.floor.width : 1600, H = this.floor ? this.floor.height : 1000;
    var sizeChanged = W !== this.W || H !== this.H;
    this.W = W; this.H = H;
    this._setImage(this.floor ? this.floor.image : '');
    this.render();
    if (!sameFloor || sizeChanged || d.refit) this.fit(false);
    else this._apply();
  };

  MapView.prototype._setImage = function (url) {
    var self = this;
    url = U.safeUrl(url);
    [this.paper, this.gridRect, this.image].forEach(function (n) { n.setAttribute('width', self.W); n.setAttribute('height', self.H); });
    this.host.classList.toggle('mv--noimage', !url);
    this.image.setAttribute('href', url || '');
    try { this.image.setAttributeNS(XLINK, 'xlink:href', url || ''); } catch (e) { /* ignore */ }
    this.image.style.display = url ? '' : 'none';
    this._imgUrl = url;
    this.imageError = false;
    if (!url) return;
    var probe = new Image();
    probe.onload = function () {
      if (self._imgUrl !== url) return;
      var nw = probe.naturalWidth, nh = probe.naturalHeight;
      if (nw && nh && self.opts.onImageSize) self.opts.onImageSize(nw, nh, self.floor);
    };
    probe.onerror = function () {
      if (self._imgUrl !== url) return;
      self.imageError = true;
      self.host.classList.add('mv--noimage');
      self.image.style.display = 'none';
      if (self.opts.onImageError) self.opts.onImageError(url, self.floor);
    };
    probe.src = url;
  };

  MapView.prototype.render = function () {
    var self = this;
    U.clear(this.gShelves); U.clear(this.gLand); U.clear(this.gHere);
    this.nodes = {};
    this.shelves.forEach(function (s) {
      var g = self._shelfNode(s);
      self.nodes[s.id] = g;
      self.gShelves.appendChild(g);
    });
    this.landmarks.forEach(function (l) {
      var g = self._landmarkNode(l);
      self.nodes[l.id] = g;
      self.gLand.appendChild(g);
    });
    if (this.here) {
      var hg = this._hereNode(this.here);
      this.nodes.__here = hg;
      this.gHere.appendChild(hg);
    }
    this._renderTargets();
    this._renderSelection();
    this._updateFixed();
  };

  MapView.prototype.geom = function (s) {
    return { x: s.x * this.W, y: s.y * this.H, w: s.w * this.W, h: s.h * this.H };
  };

  MapView.prototype._shelfNode = function (s) {
    var g = S('g', { class: 'mv-shelf', 'data-kind': 'shelf', 'data-id': s.id });
    var col = this.collById[s.collection];
    var color = s.color || (col && col.color) || '#7E8A93';
    g.style.setProperty('--c', color);
    if (!s.start && !s.end) g.classList.add('is-zone');
    var title = S('title');
    title.textContent = Locate.rackName(s) + (s.subject ? ' — ' + s.subject : '');
    g.appendChild(title);
    g.appendChild(S('rect', { class: 'mv-shelf-rect', rx: 2, 'vector-effect': 'non-scaling-stroke' }));
    var t = S('text', { class: 'mv-shelf-label', 'text-anchor': 'middle', 'dominant-baseline': 'central' });
    t.textContent = shelfText(s);
    g.appendChild(t);
    this._placeShelf(g, this.geom(s));
    return g;
  };

  MapView.prototype._placeShelf = function (g, gm) {
    var r = g.querySelector('rect'), t = g.querySelector('text');
    r.setAttribute('x', gm.x); r.setAttribute('y', gm.y);
    r.setAttribute('width', Math.max(1, gm.w)); r.setAttribute('height', Math.max(1, gm.h));
    var cx = gm.x + gm.w / 2, cy = gm.y + gm.h / 2;
    var vertical = gm.h > gm.w * 1.4;
    var len = Math.max(3, t.textContent.length);
    var fs = vertical ? Math.min(gm.w * 0.6, gm.h * 1.6 / len, 28) : Math.min(gm.h * 0.6, gm.w * 1.6 / len, 28);
    fs = Math.max(fs, 3);
    t.setAttribute('font-size', U.round(fs, 2));
    t.setAttribute('x', cx); t.setAttribute('y', cy);
    if (vertical) t.setAttribute('transform', 'rotate(-90 ' + cx + ' ' + cy + ')');
    else t.removeAttribute('transform');
    g._fs = fs;
  };

  MapView.prototype._landmarkNode = function (l) {
    var g = S('g', { class: 'mv-lm mv-fixed', 'data-kind': 'landmark', 'data-id': l.id, 'data-type': l.type });
    var title = S('title'); title.textContent = l.label || l.type;
    g.appendChild(title);
    g.appendChild(S('circle', { r: 13, class: 'mv-lm-bg' }));
    g.appendChild(S('g', { transform: 'translate(-9 -9) scale(0.75)', class: 'mv-lm-icon' }, [iconNode(l.type)]));
    if (l.label) {
      var t = S('text', { class: 'mv-lm-label', y: 27, 'text-anchor': 'middle' });
      t.textContent = l.label;
      g.appendChild(t);
    }
    g._pos = { x: l.x * this.W, y: l.y * this.H };
    return g;
  };

  MapView.prototype._hereNode = function (h) {
    var g = S('g', { class: 'mv-here mv-fixed', 'data-kind': 'here', 'data-id': '__here' });
    g.appendChild(S('circle', { r: 9, class: 'mv-here-halo' }));
    g.appendChild(S('circle', { r: 8, class: 'mv-here-dot' }));
    var label = h.label || 'You are here';
    var t = S('text', { class: 'mv-here-text', y: 29, 'text-anchor': 'middle' }, [txt(label)]);
    var w = Math.max(70, label.length * 7.2 + 18);
    g.appendChild(S('rect', { class: 'mv-here-tag', x: -w / 2, y: 16, width: w, height: 20, rx: 10 }));
    g.appendChild(t);
    g._pos = { x: h.x * this.W, y: h.y * this.H };
    return g;
  };

  /* ------------------------------------------------------------ targets */
  MapView.prototype.setTargets = function (ids, primaryId, label) {
    this.targetIds = (ids || []).slice();
    this.primaryId = primaryId === false ? null : (primaryId || this.targetIds[0] || null);
    this.pinLabel = label || '';
    this._renderTargets();
    this._updateFixed();
  };

  MapView.prototype._renderTargets = function () {
    var self = this;
    U.clear(this.gPulse); U.clear(this.gPins);
    Object.keys(this.nodes).forEach(function (id) {
      var n = self.nodes[id];
      if (!n.classList.contains('mv-shelf')) return;
      n.classList.toggle('is-target', id === self.primaryId);
      n.classList.toggle('is-alt', id !== self.primaryId && self.targetIds.indexOf(id) >= 0);
    });
    var any = this.targetIds.some(function (id) { return self.nodes[id]; });
    this.svg.classList.toggle('has-target', any);
    var primary = null;
    this.shelves.forEach(function (s) { if (s.id === self.primaryId) primary = s; });
    if (!primary) return;
    var gm = this.geom(primary);
    if (!reduceMotion) {
      // Grow the ring by about the same distance on every side, whatever the rack's shape.
      var m = Math.max(14, Math.min(gm.w, gm.h) * 1.1, Math.max(gm.w, gm.h) * 0.07);
      var sx = (gm.w + 2 * m) / Math.max(1, gm.w), sy = (gm.h + 2 * m) / Math.max(1, gm.h);
      ['mv-pulse', 'mv-pulse mv-pulse--late'].forEach(function (cls) {
        var pr = S('rect', { class: cls, x: gm.x, y: gm.y, width: gm.w, height: gm.h, rx: 3, 'vector-effect': 'non-scaling-stroke' });
        pr.style.setProperty('--sx', U.round(sx, 3));
        pr.style.setProperty('--sy', U.round(sy, 3));
        self.gPulse.appendChild(pr);
      });
    }
    var pin = S('g', { class: 'mv-pin mv-fixed', 'data-kind': 'shelf', 'data-id': primary.id });
    var inner = S('g', { class: 'mv-pin-inner' });
    inner.appendChild(S('path', { d: PIN, class: 'mv-pin-body' }));
    inner.appendChild(S('circle', { cy: -30, r: 6, class: 'mv-pin-dot' }));
    var label = this.pinLabel || shelfText(primary);
    var tag = S('g', { class: 'mv-pin-tag', transform: 'translate(0 -62)' });
    var w = Math.max(56, label.length * 8.4 + 22);
    tag.appendChild(S('rect', { x: -w / 2, y: -15, width: w, height: 30, rx: 8, class: 'mv-pin-tagbg' }));
    tag.appendChild(S('text', { class: 'mv-pin-text', 'text-anchor': 'middle', y: 5.5 }, [txt(label)]));
    inner.appendChild(tag);
    pin.appendChild(inner);
    pin._pos = { x: gm.x + gm.w / 2, y: gm.y };
    this.gPins.appendChild(pin);
  };

  /* ------------------------------------------------------------ viewbox */
  MapView.prototype._size = function () {
    var r = this.host.getBoundingClientRect();
    return { w: Math.max(1, r.width), h: Math.max(1, r.height), ok: r.width > 2 && r.height > 2 };
  };

  MapView.prototype._fitBox = function (pad) {
    var sz = this._size(), ar = sz.h / sz.w;
    pad = pad == null ? 0.04 : pad;
    var w = this.W * (1 + pad), h = this.H * (1 + pad);
    if (h / w > ar) w = h / ar; else h = w * ar;
    return { x: this.W / 2 - w / 2, y: this.H / 2 - h / 2, w: w, h: h };
  };

  MapView.prototype._clamp = function (vb) {
    var sz = this._size(), ar = sz.h / sz.w;
    var fit = this._fitBox();
    var minW = Math.max(this.W, this.H) / 16, maxW = fit.w * 1.6;
    var cx = vb.x + vb.w / 2, cy = vb.y + vb.h / 2;
    var w = U.clamp(vb.w, minW, maxW), h = w * ar;
    // Keep the building in view: a view smaller than the map may not slide past its edges.
    var mx = this.W * 0.04, my = this.H * 0.04;
    function axis(c, size, total, m) {
      if (size >= total + 2 * m) return total / 2;
      return U.clamp(c, size / 2 - m, total - size / 2 + m);
    }
    cx = axis(cx, w, this.W, mx);
    cy = axis(cy, h, this.H, my);
    return { x: cx - w / 2, y: cy - h / 2, w: w, h: h };
  };

  MapView.prototype._apply = function () {
    var vb = this.vb;
    this.svg.setAttribute('viewBox', [vb.x, vb.y, vb.w, vb.h].map(function (v) { return U.round(v, 2); }).join(' '));
    this._updateFixed();
  };

  MapView.prototype.k = function () { return this.vb.w / this._size().w; };

  MapView.prototype._updateFixed = function () {
    var k = this.k();
    var self = this;
    U.$$('.mv-fixed', this.svg).forEach(function (g) {
      var p = g._pos;
      if (!p) return;
      g.setAttribute('transform', 'translate(' + U.round(p.x, 2) + ' ' + U.round(p.y, 2) + ') scale(' + U.round(k, 4) + ')');
    });
    U.$$('.mv-shelf', this.svg).forEach(function (g) {
      g.classList.toggle('label-off', (g._fs || 0) / k < 7);
    });
    this.svg.classList.toggle('mv-zoomed', k < 1.9);
    if (self._selDirty) self._renderSelection();
  };

  MapView.prototype._animateTo = function (target, animate) {
    var self = this;
    target = this._clamp(target);
    if (this._anim) cancelAnimationFrame(this._anim);
    if (!animate || reduceMotion) { this.vb = target; this._apply(); return; }
    var from = { x: this.vb.x, y: this.vb.y, w: this.vb.w, h: this.vb.h };
    var t0 = performance.now(), dur = 520;
    function step(now) {
      var t = Math.min(1, (now - t0) / dur), e = ease(t);
      self.vb = { x: from.x + (target.x - from.x) * e, y: from.y + (target.y - from.y) * e, w: from.w + (target.w - from.w) * e, h: from.h + (target.h - from.h) * e };
      self._apply();
      if (t < 1) self._anim = requestAnimationFrame(step);
      else self._anim = null;
    }
    this._anim = requestAnimationFrame(step);
  };

  MapView.prototype.fit = function (animate) { this._intent = { type: 'fit' }; this.hideTip(); this._animateTo(this._fitBox(), animate); };

  MapView.prototype.zoomAt = function (p, f, animate) {
    var vb = this.vb, sz = this._size(), ar = sz.h / sz.w;
    var nw = vb.w / f, nh = nw * ar;
    this._animateTo({ x: p.x - (p.x - vb.x) * nw / vb.w, y: p.y - (p.y - vb.y) * nh / vb.h, w: nw, h: nh }, animate);
  };

  MapView.prototype.zoomBy = function (f, animate) {
    this.hideTip();
    this.zoomAt({ x: this.vb.x + this.vb.w / 2, y: this.vb.y + this.vb.h / 2 }, f, animate);
  };

  // Bring a set of racks into view with enough surroundings to orient by.
  MapView.prototype.focus = function (ids, animate, extra) {
    var self = this, box = null;
    this._intent = { type: 'focus', ids: (ids || []).slice(), extra: extra || null };
    this.shelves.forEach(function (s) {
      if (ids.indexOf(s.id) < 0) return;
      var g = self.geom(s);
      if (!box) box = { x1: g.x, y1: g.y, x2: g.x + g.w, y2: g.y + g.h };
      else { box.x1 = Math.min(box.x1, g.x); box.y1 = Math.min(box.y1, g.y); box.x2 = Math.max(box.x2, g.x + g.w); box.y2 = Math.max(box.y2, g.y + g.h); }
    });
    if (!box) { this.fit(animate); return; }
    var sz = this._size(), ar = sz.h / sz.w;
    var w, h, bw, bh;
    if (extra && extra.length) {
      extra.forEach(function (pt) {
        var x = pt.x * self.W, y = pt.y * self.H;
        box.x1 = Math.min(box.x1, x); box.y1 = Math.min(box.y1, y); box.x2 = Math.max(box.x2, x); box.y2 = Math.max(box.y2, y);
      });
      bw = box.x2 - box.x1; bh = box.y2 - box.y1;
      w = Math.max(bw * 1.22, this.W * 0.42);
      h = Math.max(bh * 1.22 + this.H * 0.12, w * ar);
    } else {
      bw = box.x2 - box.x1; bh = box.y2 - box.y1;
      w = Math.max(bw * 2.2, this.W * 0.42);
      h = Math.max(bh * 2.2 + this.H * 0.14, w * ar);
    }
    if (h / w > ar) w = h / ar; else h = w * ar;
    var cx = (box.x1 + box.x2) / 2, cy = (box.y1 + box.y2) / 2 - h * 0.06;
    this._animateTo({ x: cx - w / 2, y: cy - h / 2, w: w, h: h }, animate);
  };

  MapView.prototype._resized = function () {
    var sz = this._size();
    if (!sz.ok) return;
    if (!this._sized) {
      // First real size: replay whatever view was asked for before layout settled.
      this._sized = true;
      var it = this._intent;
      if (it && it.type === 'focus') this.focus(it.ids, false, it.extra); else this.fit(false);
      if (this.opts.onReady) this.opts.onReady();
      return;
    }
    var cx = this.vb.x + this.vb.w / 2, cy = this.vb.y + this.vb.h / 2;
    var w = this.vb.w, h = w * sz.h / sz.w;
    this.vb = this._clamp({ x: cx - w / 2, y: cy - h / 2, w: w, h: h });
    this._apply();
  };

  MapView.prototype.toMap = function (cx, cy) {
    var m = this.svg.getScreenCTM && this.svg.getScreenCTM();
    if (m) {
      var pt = this.svg.createSVGPoint();
      pt.x = cx; pt.y = cy;
      var q = pt.matrixTransform(m.inverse());
      return { x: q.x, y: q.y };
    }
    var r = this.svg.getBoundingClientRect();
    return { x: this.vb.x + (cx - r.left) / r.width * this.vb.w, y: this.vb.y + (cy - r.top) / r.height * this.vb.h };
  };

  MapView.prototype.toScreen = function (x, y) {
    var r = this.svg.getBoundingClientRect();
    return { x: r.left + (x - this.vb.x) / this.vb.w * r.width, y: r.top + (y - this.vb.y) / this.vb.h * r.height };
  };

  /* ------------------------------------------------------------- input */
  MapView.prototype._hit = function (target) {
    var el = target && target.closest ? target.closest('[data-kind]') : null;
    if (!el || !this.svg.contains(el)) return null;
    return { type: el.getAttribute('data-kind'), id: el.getAttribute('data-id'), handle: el.getAttribute('data-handle') };
  };

  MapView.prototype._down = function (e) {
    if (e.pointerType === 'mouse' && e.button !== 0 && e.button !== 1) return;
    try { this.svg.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
    this.pointers[e.pointerId] = { x: e.clientX, y: e.clientY };
    var ids = Object.keys(this.pointers);
    this.hideTip();
    if (ids.length === 2) {
      if (this.drag && (this.drag.type === 'move' || this.drag.type === 'resize')) this._revertPreview(this.drag);
      if (this.drag && this.drag.type === 'draw' && this.rubber) { this.rubber.remove(); this.rubber = null; }
      var a = this.pointers[ids[0]], b = this.pointers[ids[1]];
      var mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      this.drag = { type: 'pinch', d0: Math.max(10, Math.hypot(a.x - b.x, a.y - b.y)), m0: this.toMap(mid.x, mid.y), vb0: { x: this.vb.x, y: this.vb.y, w: this.vb.w, h: this.vb.h } };
      return;
    }
    if (ids.length > 2) return;
    var hit = this._hit(e.target);
    var d = { pid: e.pointerId, sx: e.clientX, sy: e.clientY, p0: this.toMap(e.clientX, e.clientY), vb0: { x: this.vb.x, y: this.vb.y, w: this.vb.w, h: this.vb.h }, moved: false, hit: hit, type: 'pan' };
    if (this.mode === 'edit' && e.button !== 1) {
      if (hit && hit.type === 'handle') { d.type = 'resize'; d.orig = this._selGeom(); }
      else if (this.tool === 'draw') { d.type = 'draw'; }
      else if (this.tool === 'select' && hit && (hit.type === 'shelf' || hit.type === 'landmark' || hit.type === 'here')) {
        d.type = 'move';
        this.select({ type: hit.type, id: hit.id }, true);
        d.orig = this._selGeom();
      }
    }
    this.drag = d;
    this.host.classList.add('is-dragging');
    if (e.pointerType !== 'mouse' || e.button === 0) e.preventDefault();
  };

  MapView.prototype._move = function (e) {
    if (!this.pointers[e.pointerId]) return;
    this.pointers[e.pointerId] = { x: e.clientX, y: e.clientY };
    var d = this.drag;
    if (!d) return;
    if (d.type === 'pinch') {
      var ids = Object.keys(this.pointers);
      if (ids.length < 2) return;
      var a = this.pointers[ids[0]], b = this.pointers[ids[1]];
      var d1 = Math.max(10, Math.hypot(a.x - b.x, a.y - b.y));
      var mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      var r = this.svg.getBoundingClientRect(), ar = r.height / r.width;
      var nw = d.vb0.w * d.d0 / d1, nh = nw * ar;
      var vb = { x: d.m0.x - (mid.x - r.left) / r.width * nw, y: d.m0.y - (mid.y - r.top) / r.height * nh, w: nw, h: nh };
      this.vb = this._clamp(vb);
      this._apply();
      return;
    }
    if (d.pid !== e.pointerId) return;
    var dx = e.clientX - d.sx, dy = e.clientY - d.sy;
    if (!d.moved && Math.abs(dx) + Math.abs(dy) < 5) return;
    d.moved = true;
    if (d.type === 'pan') {
      var sz = this._size();
      this.vb = this._clamp({ x: d.vb0.x - dx * d.vb0.w / sz.w, y: d.vb0.y - dy * d.vb0.h / sz.h, w: d.vb0.w, h: d.vb0.h });
      this._apply();
      return;
    }
    var p = this.toMap(e.clientX, e.clientY);
    var mx = p.x - d.p0.x, my = p.y - d.p0.y;
    var W = this.W, H = this.H, o = d.orig;
    if (d.type === 'move' && o) {
      var g;
      if (o.w != null) g = { x: U.clamp(o.x + mx, 0, W - o.w), y: U.clamp(o.y + my, 0, H - o.h), w: o.w, h: o.h };
      else g = { x: U.clamp(o.x + mx, 0, W), y: U.clamp(o.y + my, 0, H) };
      this._preview(this.sel, g);
      d.geom = g;
    } else if (d.type === 'resize' && o) {
      var hd = d.hit.handle, x1 = o.x, y1 = o.y, x2 = o.x + o.w, y2 = o.y + o.h, min = 4;
      if (hd.indexOf('w') >= 0) x1 = U.clamp(o.x + mx, 0, x2 - min);
      if (hd.indexOf('e') >= 0) x2 = U.clamp(o.x + o.w + mx, x1 + min, W);
      if (hd.indexOf('n') >= 0) y1 = U.clamp(o.y + my, 0, y2 - min);
      if (hd.indexOf('s') >= 0) y2 = U.clamp(o.y + o.h + my, y1 + min, H);
      var rg = { x: x1, y: y1, w: x2 - x1, h: y2 - y1 };
      this._preview(this.sel, rg);
      d.geom = rg;
    } else if (d.type === 'draw') {
      var q0 = d.p0;
      var qx = U.clamp(p.x, 0, W), qy = U.clamp(p.y, 0, H);
      var dg = { x: Math.min(q0.x, qx), y: Math.min(q0.y, qy), w: Math.abs(qx - q0.x), h: Math.abs(qy - q0.y) };
      if (!this.rubber) { this.rubber = S('rect', { class: 'mv-rubber', 'vector-effect': 'non-scaling-stroke' }); this.gSel.appendChild(this.rubber); }
      this.rubber.setAttribute('x', dg.x); this.rubber.setAttribute('y', dg.y);
      this.rubber.setAttribute('width', dg.w); this.rubber.setAttribute('height', dg.h);
      d.geom = dg;
    }
  };

  MapView.prototype._up = function (e, cancelled) {
    var wasPinch = this.drag && this.drag.type === 'pinch';
    delete this.pointers[e.pointerId];
    try { this.svg.releasePointerCapture(e.pointerId); } catch (err) { /* ignore */ }
    var d = this.drag;
    if (!d) return;
    if (wasPinch) {
      if (Object.keys(this.pointers).length < 2) { this.drag = null; this.host.classList.remove('is-dragging'); }
      return;
    }
    if (d.pid !== e.pointerId) return;
    this.drag = null;
    this.host.classList.remove('is-dragging');
    if (this.rubber && d.type !== 'draw') { this.rubber.remove(); this.rubber = null; }
    if (cancelled) {
      if (d.type === 'move' || d.type === 'resize') this._revertPreview(d);
      if (this.rubber) { this.rubber.remove(); this.rubber = null; }
      return;
    }
    if (!d.moved) { this._click(d.hit, d.p0, e); return; }
    var W = this.W, H = this.H;
    if ((d.type === 'move' || d.type === 'resize') && d.geom && this.sel && this.opts.onChange) {
      var g = d.geom, out = { x: U.round(g.x / W, 5), y: U.round(g.y / H, 5) };
      if (g.w != null) { out.w = U.round(g.w / W, 5); out.h = U.round(g.h / H, 5); }
      this.opts.onChange(this.sel.type, this.sel.id, out);
    } else if (d.type === 'draw') {
      var dg = d.geom;
      if (this.rubber) { this.rubber.remove(); this.rubber = null; }
      var k = this.k();
      if (dg && dg.w / k > 6 && dg.h / k > 4 && this.opts.onCreate) {
        this.opts.onCreate({ x: U.round(dg.x / W, 5), y: U.round(dg.y / H, 5), w: U.round(dg.w / W, 5), h: U.round(dg.h / H, 5) });
      }
    }
  };

  MapView.prototype._click = function (hit, p, e) {
    var inside = p.x >= 0 && p.y >= 0 && p.x <= this.W && p.y <= this.H;
    var frac = { x: U.round(U.clamp(p.x / this.W, 0, 1), 5), y: U.round(U.clamp(p.y / this.H, 0, 1), 5) };
    if (this.mode === 'view') {
      if (hit && hit.type === 'shelf' && this.opts.onShelfClick) {
        var s = this.shelfById(hit.id);
        if (s) this.opts.onShelfClick(s, e);
      } else if (hit && hit.type === 'landmark') {
        var l = this.landmarkById(hit.id);
        if (l) this.showTip([U.h('strong', null, l.label || 'Landmark')], e.clientX, e.clientY);
      } else if (hit && hit.type === 'here') {
        this.showTip([U.h('strong', null, (this.here && this.here.label) || 'You are here')], e.clientX, e.clientY);
      } else if (this.opts.onBackgroundClick) this.opts.onBackgroundClick();
      return;
    }
    if (this.tool === 'landmark' || this.tool === 'here') {
      if (inside && this.opts.onPlace) this.opts.onPlace(this.tool, frac);
      return;
    }
    if (this.tool === 'select') {
      if (!hit) this.select(null, true);
    }
  };

  MapView.prototype._wheel = function (e) {
    e.preventDefault();
    this.hideTip();
    var unit = e.deltaMode === 1 ? 0.05 : e.deltaMode === 2 ? 0.5 : 0.0018;
    var f = Math.exp(-e.deltaY * unit);
    f = U.clamp(f, 0.5, 2);
    this.zoomAt(this.toMap(e.clientX, e.clientY), f, false);
  };

  MapView.prototype._key = function (e) {
    var tag = (e.target && e.target.tagName) || '';
    if (/INPUT|TEXTAREA|SELECT/.test(tag)) return;
    var step = this.vb.w * 0.12;
    if (e.key === '+' || e.key === '=') { this.zoomBy(1.4, true); e.preventDefault(); }
    else if (e.key === '-' || e.key === '_') { this.zoomBy(1 / 1.4, true); e.preventDefault(); }
    else if (e.key === '0') { this.fit(true); e.preventDefault(); }
    else if (this.mode === 'view' && /^Arrow/.test(e.key)) {
      var dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0;
      var dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0;
      this._animateTo({ x: this.vb.x + dx, y: this.vb.y + dy, w: this.vb.w, h: this.vb.h }, true);
      e.preventDefault();
    }
  };

  /* --------------------------------------------------------- edit mode */
  MapView.prototype.setTool = function (t) {
    this.tool = t;
    this.host.setAttribute('data-tool', t);
  };

  MapView.prototype.shelfById = function (id) {
    for (var i = 0; i < this.shelves.length; i++) if (this.shelves[i].id === id) return this.shelves[i];
    return null;
  };
  MapView.prototype.landmarkById = function (id) {
    for (var i = 0; i < this.landmarks.length; i++) if (this.landmarks[i].id === id) return this.landmarks[i];
    return null;
  };

  MapView.prototype.select = function (sel, notify) {
    var prev = this.sel;
    this.sel = sel && sel.id ? sel : null;
    this._renderSelection();
    var changed = (prev && prev.id) !== (this.sel && this.sel.id);
    if (notify && changed && this.opts.onSelect) this.opts.onSelect(this.sel);
  };

  MapView.prototype._selGeom = function () {
    var s = this.sel;
    if (!s) return null;
    if (s.type === 'shelf') { var sh = this.shelfById(s.id); return sh ? this.geom(sh) : null; }
    if (s.type === 'landmark') { var l = this.landmarkById(s.id); return l ? { x: l.x * this.W, y: l.y * this.H } : null; }
    if (s.type === 'here' && this.here) return { x: this.here.x * this.W, y: this.here.y * this.H };
    return null;
  };

  MapView.prototype._nodeFor = function (sel) {
    if (!sel) return null;
    return sel.type === 'here' ? this.nodes.__here : this.nodes[sel.id];
  };

  MapView.prototype._preview = function (sel, g) {
    var n = this._nodeFor(sel);
    if (!n) return;
    if (sel.type === 'shelf') this._placeShelf(n, g);
    else { n._pos = { x: g.x, y: g.y }; }
    this._previewGeom = g;
    this._updateFixed();
    this._renderSelection(g);
    if (this.opts.onDrag) {
      var out = { x: g.x / this.W, y: g.y / this.H };
      if (g.w != null) { out.w = g.w / this.W; out.h = g.h / this.H; }
      this.opts.onDrag(sel.type, sel.id, out);
    }
  };

  MapView.prototype._revertPreview = function (d) {
    if (d && d.orig && this.sel) this._preview(this.sel, d.orig);
  };

  MapView.prototype._renderSelection = function (override) {
    U.clear(this.gSel);
    if (this.rubber) this.gSel.appendChild(this.rubber);
    var s = this.sel;
    if (!s || this.mode !== 'edit') return;
    var g = override || this._selGeom();
    if (!g) return;
    var k = this.k();
    if (g.w != null) {
      this.gSel.appendChild(S('rect', { class: 'mv-sel-box', x: g.x, y: g.y, width: g.w, height: g.h, 'vector-effect': 'non-scaling-stroke' }));
      var hs = [['nw', g.x, g.y], ['n', g.x + g.w / 2, g.y], ['ne', g.x + g.w, g.y], ['e', g.x + g.w, g.y + g.h / 2],
        ['se', g.x + g.w, g.y + g.h], ['s', g.x + g.w / 2, g.y + g.h], ['sw', g.x, g.y + g.h], ['w', g.x, g.y + g.h / 2]];
      var self = this;
      hs.forEach(function (hd) {
        var hg = S('g', { class: 'mv-handle mv-handle--' + hd[0], 'data-kind': 'handle', 'data-handle': hd[0],
          transform: 'translate(' + hd[1] + ' ' + hd[2] + ') scale(' + k + ')' });
        hg.appendChild(S('rect', { x: -7, y: -7, width: 14, height: 14, class: 'mv-handle-hit' }));
        hg.appendChild(S('rect', { x: -4.5, y: -4.5, width: 9, height: 9, rx: 1.5, class: 'mv-handle-box' }));
        self.gSel.appendChild(hg);
      });
    } else {
      this.gSel.appendChild(S('circle', { class: 'mv-sel-ring', cx: g.x, cy: g.y, r: 21 * k, 'vector-effect': 'non-scaling-stroke' }));
    }
    this._selDirty = true;
  };

  /* ------------------------------------------------------------- tips */
  MapView.prototype.showTip = function (content, cx, cy) {
    var tip = this.tip;
    U.clear(tip);
    U.append(tip, content);
    tip.hidden = false;
    var r = this.host.getBoundingClientRect();
    var tw = tip.offsetWidth, th = tip.offsetHeight;
    var x = U.clamp(cx - r.left - tw / 2, 8, Math.max(8, r.width - tw - 8));
    var y = cy - r.top - th - 16;
    if (y < 8) y = cy - r.top + 18;
    tip.style.left = x + 'px';
    tip.style.top = Math.min(y, r.height - th - 8) + 'px';
  };

  MapView.prototype.hideTip = function () { if (this.tip) this.tip.hidden = true; };

  MapView.prototype.setEmpty = function (content) {
    U.clear(this.empty);
    if (content) { U.append(this.empty, content); this.empty.hidden = false; }
    else this.empty.hidden = true;
  };

  MapView.prototype.getView = function () { return { x: this.vb.x, y: this.vb.y, w: this.vb.w, h: this.vb.h }; };
  MapView.prototype.setView = function (vb) { if (vb) { this.vb = this._clamp(vb); this._apply(); } };

  MapView.prototype.destroy = function () {
    if (this.ro) this.ro.disconnect();
    U.clear(this.host);
  };

  MapView.icons = ICONS;
  MapView.iconNode = iconNode;
  MapView.svg = S;
  Locate.MapView = MapView;
})(typeof window !== 'undefined' ? window : globalThis);
