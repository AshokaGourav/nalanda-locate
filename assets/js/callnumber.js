/*!
 * NALANDA Locate — call-number engine
 * Turns call numbers (DDC, LC or any alphanumeric scheme) into sort keys
 * and decides whether a call number falls inside a shelf range.
 *
 * Range rule: the END of a range is inclusive by hierarchy, the way
 * librarians write shelf guides. "339.99" includes 339.99 S224, and
 * "330.2 M" includes every 330.2 book whose book number starts with M.
 */
(function (root) {
  'use strict';

  var NUM_PAD = 9;          // numeric tokens are padded so 2 < 10
  var TOP = '￿';       // sorts after every key

  function clean(s) {
    return String(s == null ? '' : s)
      .toUpperCase()
      .replace(/[‐-―−]/g, '-')
      .replace(/[^A-Z0-9.\s\-\/:]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function padNum(d) {
    d = d.replace(/^0+(?=\d)/, '');
    while (d.length < NUM_PAD) d = '0' + d;
    return d;
  }

  function padLeft(d, n) {
    while (d.length < n) d = '0' + d;
    return d;
  }

  // Letters stay letters, digit runs become fixed-width numbers.
  function genericTokens(s) {
    var out = [];
    String(s || '').split(/[\s.\-\/:]+/).forEach(function (t) {
      if (!t) return;
      var parts = t.match(/[A-Z]+|\d+/g);
      if (!parts) return;
      parts.forEach(function (p) { out.push(/^\d/.test(p) ? padNum(p) : p); });
    });
    return out;
  }

  // "S224" -> ["S224"], "S224A" -> ["S224", "A"], "SHA" -> ["SHA"].
  // Cutter digits are decimal (S224 files before S23), so they are not padded.
  function cutterTokens(t) {
    var m = /^([A-Z]+)(\d*)([A-Z]*)(.*)$/.exec(t);
    if (!m) return genericTokens(t);
    var out = [m[1] + m[2]];
    if (m[3]) out.push(m[3]);
    if (m[4]) out = out.concat(genericTokens(m[4]));
    return out;
  }

  function splitPrefixes(list) {
    if (!list) return [];
    if (Object.prototype.toString.call(list) === '[object Array]') return list;
    return String(list).split(/[,;|]/).map(function (x) { return clean(x); }).filter(Boolean);
  }

  // Remove a configured prefix such as "REF" from "REF 330.2 S224".
  function stripPrefix(c, prefixes) {
    var list = splitPrefixes(prefixes).slice().sort(function (a, b) { return b.length - a.length; });
    for (var i = 0; i < list.length; i++) {
      var p = list[i];
      if (c === p) return { prefix: p, rest: '' };
      if (c.indexOf(p) === 0) {
        var next = c.charAt(p.length);
        if (next === ' ' || next === '-' || next === '.' || next === '/' || next === ':' || /\d/.test(next)) {
          return { prefix: p, rest: c.slice(p.length).replace(/^[\s.\-\/:]+/, '') };
        }
      }
    }
    return { prefix: '', rest: c };
  }

  // Dewey: class number (decimal) + book number + anything after it.
  function ddc(c) {
    var re = /\d+/g, m, found = null;
    while ((m = re.exec(c))) {
      if (m[0].length <= 3) { found = m; break; }
      // a long digit run before any class number (accession no.) is not DDC
      return null;
    }
    if (!found) return null;
    var idx = found.index;
    var after = idx + found[0].length;
    var frac = '';
    if (c.charAt(after) === '.') {
      var fm = /^\d*/.exec(c.slice(after + 1));
      frac = fm ? fm[0] : '';
      after = after + 1 + frac.length;
    }
    frac = frac.replace(/0+$/, '');
    var parts = [padLeft(found[0], 3) + frac];
    var toks = c.slice(after).split(/[\s.\-\/:]+/).filter(Boolean);
    var i = 0;
    if (toks.length && /^[A-Z]/.test(toks[0])) {
      parts = parts.concat(cutterTokens(toks[0]));
      i = 1;
    }
    for (; i < toks.length; i++) parts = parts.concat(genericTokens(toks[i]));
    return {
      key: parts.join(' '),
      prefix: c.slice(0, idx).replace(/[\s.\-\/:]+$/, '').trim(),
      classNumber: found[0] + (frac ? '.' + frac : '')
    };
  }

  // Library of Congress: HB171.5 .S224 2019
  function lc(c) {
    var m = /^([A-Z]{1,3})\s*(\d{1,4})(?:\.(\d+))?(.*)$/.exec(c);
    if (!m) return null;
    var parts = [m[1], padLeft(m[2], 4) + (m[3] || '').replace(/0+$/, '')];
    m[4].split(/[\s.\-\/:]+/).filter(Boolean).forEach(function (t) {
      if (/^[A-Z]+\d/.test(t)) parts = parts.concat(cutterTokens(t));
      else parts = parts.concat(genericTokens(t));
    });
    return { key: parts.join(' '), prefix: '', classNumber: m[1] + m[2] + (m[3] ? '.' + m[3] : '') };
  }

  /**
   * parse(raw, scheme, prefixes) -> { key, valid, prefix, text, scheme }
   * scheme: "ddc" (default), "lc" or "generic".
   */
  function parse(raw, scheme, prefixes) {
    scheme = String(scheme || 'ddc').toLowerCase();
    var text = clean(raw);
    var res = { key: '', valid: false, prefix: '', text: text, scheme: scheme, classNumber: '' };
    if (!text) return res;
    var sp = stripPrefix(text, prefixes);
    var body = sp.rest;
    var parsed = null;
    if (scheme === 'ddc') parsed = ddc(body);
    else if (scheme === 'lc') parsed = lc(body);
    if (parsed) {
      res.key = parsed.key;
      res.valid = true;
      res.prefix = (sp.prefix + ' ' + parsed.prefix).trim();
      res.classNumber = parsed.classNumber;
    } else {
      res.key = genericTokens(body).join(' ');
      res.valid = scheme === 'generic' ? !!res.key : false;
      res.prefix = sp.prefix;
    }
    return res;
  }

  function key(raw, scheme, prefixes) { return parse(raw, scheme, prefixes).key; }

  // Is key k inside [s, e]?  Empty s or e means open-ended.
  function inRange(k, s, e) {
    if (!k) return false;
    if (s && k < s) return false;
    if (e && k > e && k.indexOf(e) !== 0) return false;
    return true;
  }

  function upper(e) { return e ? e + TOP : TOP; }

  // Do two ranges share any call numbers?  (used by the validator)
  function overlaps(s1, e1, s2, e2) {
    return (s1 || '') <= upper(e2) && (s2 || '') <= upper(e1);
  }

  function compare(a, b) { return a < b ? -1 : a > b ? 1 : 0; }

  // Split a call number for a spine label: "330.2 S224 2019" -> ["330.2","S224","2019"]
  function spineLines(raw) {
    var c = clean(raw);
    if (!c) return [];
    var lines = c.split(' ');
    if (lines.length > 4) lines = lines.slice(0, 3).concat([lines.slice(3).join(' ')]);
    return lines;
  }

  function looksLikeCallNumber(q) {
    var c = clean(q);
    return /\d/.test(c) && c.length <= 60;
  }

  var api = {
    clean: clean,
    parse: parse,
    key: key,
    inRange: inRange,
    overlaps: overlaps,
    compare: compare,
    spineLines: spineLines,
    looksLikeCallNumber: looksLikeCallNumber,
    splitList: splitPrefixes,
    TOP: TOP
  };

  if (typeof module === 'object' && module.exports) module.exports = api;
  root.Locate = root.Locate || {};
  root.Locate.CN = api;
})(typeof window !== 'undefined' ? window : globalThis);
