/* MLS search (map, filters, draw-an-area, saved homes) and listing detail pages.
   Data: SimplyRETS via the Cloudflare Worker in /worker (South Dakota only, no Vermillion). */
(function () {
  'use strict';
  var C = window.IDX_CONFIG || {};
  var BASE = (C.apiBase || '').replace(/\/+$/, '');
  var PAGE = C.pageSize || 24;
  var G5 = C.giveMe5Max || 0;
  var DAY = 864e5;
  var params = new URLSearchParams(location.search);

  /* ---------- helpers ---------- */
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function money(n) { return n == null ? '' : '$' + Math.round(n).toLocaleString('en-US'); }
  function short(n) { if (n == null) return ''; return n >= 995000 ? '$' + (n / 1e6).toFixed(n >= 9950000 ? 0 : 1).replace(/\.0$/, '') + 'M' : '$' + Math.round(n / 1000) + 'K'; }
  function num(n) { return n == null ? '' : Number(n).toLocaleString('en-US'); }
  function bathsOf(p) { var t = (p.bathsFull || 0) + (p.bathsThreeQuarter || 0) + (p.bathsHalf || 0) * 0.5; return t || (p.bathrooms ? Number(p.bathrooms) : ''); }
  // MLS street names repeat the suffix ("S Bounty Pl Place"): keep the short form.
  var SUF = { Pl: 'Place', Ave: 'Avenue', Ln: 'Lane', St: 'Street', Dr: 'Drive', Cir: 'Circle', Ct: 'Court', Rd: 'Road', Blvd: 'Boulevard', Trl: 'Trail', Ter: 'Terrace', Pkwy: 'Parkway', Cv: 'Cove', Hwy: 'Highway', Way: 'Way', Pt: 'Point', Sq: 'Square', Xing: 'Crossing', Pass: 'Pass', Run: 'Run', Loop: 'Loop', Aly: 'Alley', Bnd: 'Bend', Crk: 'Creek', Hl: 'Hill', Hts: 'Heights', Lk: 'Lake', Pk: 'Park', Rdg: 'Ridge', Vw: 'View', Walk: 'Walk', Row: 'Row' };
  var SUF_RE = new RegExp('\\b(' + Object.keys(SUF).join('|') + ')\\s+([A-Z][a-z]+)\\b', 'g');
  function street(s) {
    return String(s || '').replace(SUF_RE, function (m, a, b) { return SUF[a] === b ? a : m; });
  }
  function addr(l) {
    var a = l.address || {};
    var line = street(a.full || [a.streetNumberText, a.streetName].filter(Boolean).join(' '));
    return { line: line, city: a.city || '', full: [a.city, a.state].filter(Boolean).join(', ') + (a.postalCode ? ' ' + a.postalCode : '') };
  }
  function showAddress(l) { return l.internetAddressDisplay !== false; }
  function fmtDate(s) { var d = new Date(s); return isNaN(d) ? '' : d.toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' }); }
  function isNew(d) { var t = Date.parse(d); return !isNaN(t) && Date.now() - t < 7 * DAY; }
  function courtesy(l) {
    var o = l.office || {}, a = l.agent || {}, ac = a.contact || {}, oc = o.contact || {};
    var parts = [o.name || o.servingName, [a.firstName, a.lastName].filter(Boolean).join(' '), ac.office || ac.cell || oc.office].filter(Boolean);
    return parts.length ? 'Listing courtesy of ' + esc(parts.join(' · ')) : '';
  }
  function feature(l) {
    var p = l.property || {}, r = (l.remarks || '').toLowerCase();
    var t = [p.interiorFeatures, p.exteriorFeatures, p.lotDescription, p.foundation, p.additionalRooms, p.style].join(' ').toLowerCase();
    var yr = new Date().getFullYear();
    if (p.pool && !/none|^no$/i.test(String(p.pool))) return 'Pool';
    // Year built only: remarks like "brand-new flooring" don't make a 1917 house new.
    if (p.yearBuilt >= yr - 1) return 'New construction';
    if (/walk ?-?out/.test(t + ' ' + r)) return 'Walkout basement';
    if (/\bfenced/.test(t)) return /partial|partly/.test(t) ? 'Partly fenced yard' : 'Fenced yard';
    if (p.garageSpaces >= 3) return p.garageSpaces + '-car garage';
    if (/cul[- ]de[- ]sac/.test(t + ' ' + r)) return 'Cul-de-sac';
    if (/shop|outbuilding|pole barn/.test(t)) return 'Shop / outbuilding';
    if (p.acres >= 1) return (Math.round(p.acres * 10) / 10) + ' acres';
    if (/\bfinished (basement|lower level)/.test(r)) return 'Finished basement';
    if (p.fireplaces > 0) return 'Fireplace';
    if (/updated kitchen|new kitchen|remodeled kitchen/.test(r)) return 'Updated kitchen';
    return (l.mls && l.mls.status) || '';
  }
  function chips(price, orig, listDate) {
    var out = [];
    if (orig && price && orig > price) out.push('<span class="hc-chip cut">&darr; ' + short(orig - price) + ' price cut</span>');
    if (isNew(listDate)) out.push('<span class="hc-chip new">New this week</span>');
    if (G5 && price && price <= G5) out.push('<span class="hc-chip g5">Give Me 5 eligible price</span>');
    return out.join('');
  }
  // One request with a time limit.
  function apiOnce(path, q) {
    var ctl = window.AbortController ? new AbortController() : null;
    var timer = ctl && setTimeout(function () { ctl.abort(); }, 20000);
    var opt = { headers: { Accept: 'application/json' } };
    if (ctl) opt.signal = ctl.signal;
    return fetch(BASE + path + (q ? '?' + q : ''), opt).then(function (r) {
      if (!r.ok) { var e = new Error('HTTP ' + r.status); e.status = r.status; throw e; }
      return r.json().then(function (data) { return { data: data, updated: r.headers.get('X-SimplyRETS-Last-Update'), total: r.headers.get('X-Total-Count'), more: r.headers.get('X-Has-More') }; });
    }).then(function (v) { clearTimeout(timer); return v; }, function (e) { clearTimeout(timer); throw e; });
  }
  // Up to 4 tries. onRetry runs before each new try; return false from it to stop.
  var WAITS = [800, 2000, 4000];
  function api(path, q, onRetry) {
    function go(n) {
      return apiOnce(path, q).catch(function (e) {
        if (e.status === 400 || e.status === 404 || n >= WAITS.length || (onRetry && onRetry() === false)) throw e;
        return new Promise(function (ok) { setTimeout(ok, WAITS[n] + Math.random() * 400); }).then(function () { return go(n + 1); });
      });
    }
    return go(0);
  }
  function setDisclaimer(el, updated) {
    if (!el) return;
    el.textContent = (C.disclaimer || '').replace('{updated}', fmtDate(updated || new Date()));
    el.hidden = false;
  }
  function toast(msg) {
    var t = document.getElementById('idx-toast'); if (!t) return;
    t.textContent = msg; t.hidden = false; clearTimeout(toast.t);
    toast.t = setTimeout(function () { t.hidden = true; }, 2600);
  }

  /* ---------- saved homes (this browser) ---------- */
  var SAVED_KEY = 'lf_saved_homes';
  function getSaved() { try { return JSON.parse(localStorage.getItem(SAVED_KEY)) || []; } catch (e) { return []; } }
  function setSaved(a) { try { localStorage.setItem(SAVED_KEY, JSON.stringify(a)); } catch (e) {} }
  function isSaved(id) { return getSaved().indexOf(String(id)) > -1; }
  function toggleSaved(id) {
    var a = getSaved(), i = a.indexOf(String(id));
    if (i > -1) a.splice(i, 1); else a.unshift(String(id));
    setSaved(a.slice(0, 100)); return i === -1;
  }
  var HEART = '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M12 21s-7.5-4.6-9.6-9.2C.9 8.4 3 4.5 6.7 4.5c2.1 0 3.6 1.2 4.3 2.4.7-1.2 2.2-2.4 4.3-2.4 3.7 0 5.8 3.9 4.3 7.3C19.5 16.4 12 21 12 21z"/></svg>';

  /* ---------- listing card ---------- */
  function card(l) {
    var a = addr(l), p = l.property || {}, id = l.mlsId;
    var href = '/listing?id=' + encodeURIComponent(id);
    var photos = (l.photos || []).slice(0, 6);
    var b = bathsOf(p);
    var facts = [p.bedrooms != null ? p.bedrooms + ' bd' : '', b !== '' ? b + ' ba' : '', p.area ? num(p.area) + ' sq ft' : ''].filter(Boolean).join(' · ');
    var line = (showAddress(l) ? a.line + ', ' : '') + a.city;
    var tag = feature(l);
    var saved = isSaved(id);
    return '<article class="hc" data-id="' + esc(id) + '" data-href="' + href + '">' +
      '<div class="hc-ph">' +
        '<div class="hc-track" role="group" aria-label="Photos of ' + esc(line) + '">' +
          (photos.length ? photos.map(function (src, i) { return '<img src="' + esc(src) + '" alt="Photo ' + (i + 1) + ' of ' + esc(line) + '"' + (i ? ' loading="lazy"' : '') + '>'; }).join('') : '<img src="/images/banner-listings.jpg" alt="">') +
        '</div>' +
        (photos.length > 1 ? '<button type="button" class="hc-nav prev" data-dir="-1" aria-label="Previous photo">&#8249;</button><button type="button" class="hc-nav next" data-dir="1" aria-label="Next photo">&#8250;</button><div class="hc-dots">' + photos.map(function (_, i) { return '<i' + (i ? '' : ' class="on"') + '></i>'; }).join('') + '</div>' : '') +
        (tag ? '<span class="hc-tag">' + esc(tag) + '</span>' : '') +
        '<button type="button" class="hc-heart' + (saved ? ' on' : '') + '" aria-pressed="' + saved + '" aria-label="' + (saved ? 'Remove from saved homes' : 'Save home') + '">' + HEART + '</button>' +
      '</div>' +
      '<a class="hc-body" href="' + href + '">' +
        '<span class="hc-price">' + money(l.listPrice) + '</span>' +
        '<span class="hc-facts">' + facts + '</span>' +
        '<span class="hc-addr">' + esc(line) + '</span>' +
        '<span class="hc-chips">' + chips(l.listPrice, l.originalListPrice, l.listDate) + '</span>' +
        '<span class="hc-court">' + courtesy(l) + '</span>' +
      '</a></article>';
  }

  /* =====================================================================
     SEARCH PAGE
     ===================================================================== */
  var app = document.getElementById('idx-app');
  if (app) {
    var bar = document.getElementById('idx-bar');
    var results = document.getElementById('idx-results');
    var countEl = document.getElementById('idx-count');
    var moreBtn = document.getElementById('idx-moreb');
    var disc = document.getElementById('idx-disclaimer');
    var areaChip = document.getElementById('idx-areachip');
    var savedBtn = document.getElementById('idx-savedbtn');
    var savedN = document.getElementById('idx-savedn');
    var hereBtn = document.getElementById('idx-here');
    var body = document.getElementById('idx-body');

    if (!BASE) {
      bar.hidden = true; body.hidden = true;
      document.getElementById('idx-viewtoggle').hidden = true;
      document.getElementById('idx-off').hidden = false;
      return;
    }

    /* ----- state (mirrored in the address bar so searches can be shared) ----- */
    var KEYS = ['q', 'minprice', 'maxprice', 'minbeds', 'minbaths', 'type', 'minarea', 'minacres', 'minGarageSpaces', 'minyear', 'dom', 'pending', 'sort'];
    var F = {};
    KEYS.forEach(function (k) { F[k] = params.get(k) || ''; });
    var area = null; // { kind: 'shape' | 'view', pts: [[lat,lng], ...] }
    if (params.get('shape')) {
      var pts = params.get('shape').split('|').map(function (s) { return s.split(',').map(Number); }).filter(function (p) { return p.length === 2 && isFinite(p[0]) && isFinite(p[1]); });
      if (pts.length >= 3) area = { kind: params.get('area') === 'view' ? 'view' : 'shape', pts: pts };
    }
    var center = (params.get('c') || '').split(',').map(Number);
    var offset = 0, loaded = 0, total = null, reqId = 0, searchId = 0, savedMode = false;
    var map = null, cluster = null, pinIndex = {}, shapeLayer = null, drawing = null, satellite = false, streetTiles, satTiles, userMoved = false, programmatic = false;

    function round(n) { return Math.round(n * 1e5) / 1e5; }
    function syncUrl() {
      var u = new URLSearchParams();
      KEYS.forEach(function (k) { if (F[k]) u.set(k, F[k]); });
      if (area) { u.set('shape', area.pts.map(function (p) { return round(p[0]) + ',' + round(p[1]); }).join('|')); if (area.kind === 'view') u.set('area', 'view'); }
      if (map) { var c = map.getCenter(); u.set('c', round(c.lat) + ',' + round(c.lng) + ',' + map.getZoom()); }
      history.replaceState(null, '', location.pathname + (u.toString() ? '?' + u.toString() : '') + location.hash);
    }
    function query() {
      var q = new URLSearchParams();
      if (F.q) q.set('q', F.q.trim());
      ['minprice', 'maxprice', 'minbeds', 'minbaths', 'minarea', 'minacres', 'minGarageSpaces', 'minyear'].forEach(function (k) { if (F[k]) q.set(k, F[k]); });
      if (F.type === 'house') { q.append('type', 'residential'); q.append('subtype', 'singlefamilyresidence'); }
      else if (F.type === 'condo') q.append('type', 'condominium');
      else q.append('type', 'residential');
      q.append('status', 'Active');
      if (F.pending) { q.append('status', 'Pending'); q.append('status', 'ActiveUnderContract'); }
      if (F.dom) q.set('minlistdate', new Date(Date.now() - Number(F.dom) * DAY).toISOString().slice(0, 10));
      if (area) area.pts.forEach(function (p) { q.append('points', round(p[0]) + ',' + round(p[1])); });
      return q;
    }

    /* ----- filter controls ----- */
    function $all(sel, root) { return Array.prototype.slice.call((root || app).querySelectorAll(sel)); }
    var qInput = document.getElementById('f-q');
    var sortSel = document.getElementById('f-sort');
    function priceNum(v) { v = String(v || '').toLowerCase().replace(/[$,\s]/g, ''); if (!v) return ''; var m = v.match(/^(\d+(?:\.\d+)?)(k|m)?$/); if (!m) return ''; return String(Math.round(Number(m[1]) * (m[2] === 'm' ? 1e6 : m[2] === 'k' ? 1e3 : 1))); }
    function fillControls() {
      qInput.value = F.q; sortSel.value = F.sort || '-listdate';
      $all('[data-pop] [data-f]').forEach(function (el) {
        var k = el.getAttribute('data-f');
        if (el.type === 'checkbox') el.checked = !!F[k];
        else if (k === 'minprice' || k === 'maxprice') el.value = F[k] ? Number(F[k]).toLocaleString('en-US') : '';
        else el.value = F[k];
      });
      $all('[data-seg]').forEach(function (seg) { var k = seg.getAttribute('data-seg'); $all('button', seg).forEach(function (b) { b.setAttribute('aria-pressed', String(b.getAttribute('data-v') === (F[k] || ''))); }); });
      $all('input[name="f-type"]').forEach(function (r) { r.checked = r.value === (F.type || ''); });
      labels();
    }
    function labels() {
      var lab = function (k, txt, on) { var el = app.querySelector('[data-label="' + k + '"]'); el.textContent = txt; el.parentNode.classList.toggle('on', !!on); };
      var pr = F.minprice || F.maxprice;
      lab('price', pr ? (F.minprice && F.maxprice ? short(+F.minprice) + '–' + short(+F.maxprice) : F.minprice ? short(+F.minprice) + '+' : 'Under ' + short(+F.maxprice)) : 'Price', pr);
      var rb = [F.minbeds ? F.minbeds + '+ bd' : '', F.minbaths ? F.minbaths + '+ ba' : ''].filter(Boolean).join(', ');
      lab('rooms', rb || 'Beds & baths', rb);
      lab('type', F.type === 'house' ? 'House' : F.type === 'condo' ? 'Condo / townhome' : 'Home type', F.type);
      var n = ['minarea', 'minacres', 'minGarageSpaces', 'minyear', 'dom', 'pending'].filter(function (k) { return F[k]; }).length;
      lab('more', n ? 'More (' + n + ')' : 'More', n);
    }
    function readPop(pop) {
      $all('[data-f]', pop).forEach(function (el) {
        var k = el.getAttribute('data-f');
        F[k] = el.type === 'checkbox' ? (el.checked ? '1' : '') : (k === 'minprice' || k === 'maxprice') ? priceNum(el.value) : el.value;
      });
      $all('[data-seg]', pop).forEach(function (seg) { var on = seg.querySelector('[aria-pressed="true"]'); F[seg.getAttribute('data-seg')] = on ? on.getAttribute('data-v') : ''; });
      var r = pop.querySelector('input[name="f-type"]:checked'); if (r) F.type = r.value;
      if (F.minprice && F.maxprice && +F.minprice > +F.maxprice) { var t = F.minprice; F.minprice = F.maxprice; F.maxprice = t; }
    }
    function closePops(except) {
      $all('.idx-pop').forEach(function (p) { if (p !== except) { p.hidden = true; var b = p.parentNode.querySelector('.idx-ddbtn'); if (b) b.setAttribute('aria-expanded', 'false'); } });
      app.classList.toggle('idx-popopen', !!app.querySelector('.idx-pop:not([hidden])'));
    }
    $all('.idx-ddbtn').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var pop = btn.parentNode.querySelector('.idx-pop');
        var open = pop.hidden;
        closePops(pop); fillControls();
        pop.hidden = !open; btn.setAttribute('aria-expanded', String(open));
        app.classList.toggle('idx-popopen', open);
        if (open) { var f = pop.querySelector('input,select,button'); if (f) f.focus(); }
      });
    });
    document.addEventListener('click', function (e) { if (!e.target.closest('.idx-dd')) closePops(); });
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape') { closePops(); closeModal(); if (drawing) endDraw(); } });
    $all('.idx-seg button').forEach(function (b) { b.addEventListener('click', function () { $all('button', b.parentNode).forEach(function (x) { x.setAttribute('aria-pressed', String(x === b)); }); }); });
    $all('[data-preset]').forEach(function (b) {
      b.addEventListener('click', function () {
        var v = b.getAttribute('data-preset').split(','), pop = b.closest('.idx-pop');
        pop.querySelector('[data-f="minprice"]').value = v[0] ? Number(v[0]).toLocaleString('en-US') : '';
        pop.querySelector('[data-f="maxprice"]').value = v[1] ? Number(v[1]).toLocaleString('en-US') : '';
      });
    });
    $all('.idx-apply').forEach(function (b) { b.addEventListener('click', function () { readPop(b.closest('.idx-pop')); closePops(); search(); }); });
    $all('.idx-reset').forEach(function (b) {
      b.addEventListener('click', function () {
        var which = b.getAttribute('data-reset');
        ({ price: ['minprice', 'maxprice'], rooms: ['minbeds', 'minbaths'], type: ['type'], more: ['minarea', 'minacres', 'minGarageSpaces', 'minyear', 'dom', 'pending'] })[which].forEach(function (k) { F[k] = ''; });
        closePops(); fillControls(); search();
      });
    });
    $all('.idx-pop input[type="text"]').forEach(function (inp) { inp.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); inp.closest('.idx-pop').querySelector('.idx-apply').click(); } }); });
    bar.addEventListener('submit', function (e) { e.preventDefault(); F.q = qInput.value.trim(); search(); });
    sortSel.addEventListener('change', function () { F.sort = sortSel.value === '-listdate' ? '' : sortSel.value; search(); });

    /* ----- results ----- */
    function areaText() { return area ? (area.kind === 'shape' ? ' in your shape' : ' in this area') : ''; }
    function search() {
      savedMode = false; savedBtn.setAttribute('aria-pressed', 'false'); savedBtn.classList.remove('on');
      offset = 0; loaded = 0; total = null;
      labels(); syncUrl(); updateAreaChip();
      results.innerHTML = '';
      // Homes first, then map pins, so the two don't compete for the listing service.
      var s = ++searchId; pinReq++;
      loadPage(true).then(function () { if (s === searchId) loadPins(); });
    }
    function loadPage(first) {
      var my = ++reqId;
      var q = query(); q.set('limit', PAGE); q.set('offset', offset); q.set('count', 'true'); q.set('sort', F.sort || '-listdate');
      if (first) countEl.textContent = 'Searching…';
      moreBtn.disabled = true; results.setAttribute('aria-busy', 'true');
      return api('/properties', q.toString(), function () {
        if (my !== reqId) return false;
        if (first) countEl.textContent = 'Still loading homes…';
      }).then(function (r) {
        if (my !== reqId) return;
        var list = Array.isArray(r.data) ? r.data : [];
        if (r.total != null && r.total !== '') total = parseInt(r.total, 10);
        results.insertAdjacentHTML('beforeend', list.map(card).join(''));
        loaded += list.length; offset += PAGE;
        if (total == null) total = loaded + (list.length < PAGE ? 0 : PAGE);
        countEl.textContent = total ? num(total) + (total === 1 ? ' home' : ' homes') + areaText() : 'No homes match' + areaText();
        if (!total) results.innerHTML = '<div class="idx-none"><p>No homes match these filters' + areaText() + '. Try widening your price range' + (area ? ', drawing a bigger shape,' : '') + ' or removing a filter.</p><p>Or <a href="/lets-talk">tell me what you want</a>. I often know about homes before they hit the market.</p></div>';
        moreBtn.hidden = !(total && offset < total && list.length);
        setDisclaimer(disc, r.updated);
      }).catch(function () {
        if (my !== reqId) return;
        if (!first) { toast('Couldn’t load more homes. Please try again.'); return; }
        countEl.textContent = 'Listings couldn’t load';
        results.innerHTML = '<div class="idx-none"><p>Listings couldn’t load right now. Please try again, or call/text (605) 251-3116.</p><p><button type="button" class="btn" data-retry>Try again</button></p></div>';
        moreBtn.hidden = true;
      }).then(function () { if (my === reqId) { moreBtn.disabled = false; results.removeAttribute('aria-busy'); } });
    }
    moreBtn.addEventListener('click', function () { loadPage(false); });

    /* card interactions: photo carousel, save heart, open listing */
    results.addEventListener('click', function (e) {
      if (e.target.closest('[data-retry]')) { if (savedMode) showSaved(); else search(); return; }
      var art = e.target.closest('.hc'); if (!art) return;
      var nav = e.target.closest('.hc-nav'), heart = e.target.closest('.hc-heart');
      if (nav) {
        var tr = art.querySelector('.hc-track');
        tr.scrollBy({ left: tr.clientWidth * Number(nav.getAttribute('data-dir')), behavior: 'smooth' });
        return;
      }
      if (heart) {
        var on = toggleSaved(art.getAttribute('data-id'));
        heart.classList.toggle('on', on); heart.setAttribute('aria-pressed', String(on));
        heart.setAttribute('aria-label', on ? 'Remove from saved homes' : 'Save home');
        updateSavedN(); toast(on ? 'Saved. Find it under “Saved”.' : 'Removed from saved homes');
        if (savedMode && !on) { art.remove(); var n = getSaved().length; countEl.textContent = n + ' saved ' + (n === 1 ? 'home' : 'homes'); }
        return;
      }
      if (e.target.closest('.hc-ph')) location.href = art.getAttribute('data-href');
    });
    results.addEventListener('scroll', function (e) {
      var tr = e.target; if (!tr.classList || !tr.classList.contains('hc-track')) return;
      var i = Math.round(tr.scrollLeft / tr.clientWidth);
      $all('.hc-dots i', tr.parentNode).forEach(function (d, k) { d.className = k === i ? 'on' : ''; });
    }, true);
    results.addEventListener('mouseover', function (e) { var art = e.target.closest('.hc'); hilite(art ? art.getAttribute('data-id') : null); });
    results.addEventListener('mouseleave', function () { hilite(null); });

    /* ----- saved homes view ----- */
    function updateSavedN() { savedN.textContent = getSaved().length; }
    updateSavedN();
    savedBtn.addEventListener('click', function () { if (savedMode) search(); else showSaved(); });
    // Loads homes 3 at a time. Each result is a listing, null (off the market) or undefined (couldn't load).
    function loadHomes(ids) {
      var out = [], next = 0;
      function worker() {
        if (next >= ids.length) return Promise.resolve();
        var i = next++;
        return api('/properties/' + encodeURIComponent(ids[i])).then(function (r) { out[i] = r.data; }, function (e) { out[i] = e.status === 404 ? null : undefined; }).then(worker);
      }
      return Promise.all([worker(), worker(), worker()]).then(function () { return ids.map(function (_, i) { return out[i]; }); });
    }
    function showSaved() {
      savedMode = true; var my = ++reqId;
      savedBtn.setAttribute('aria-pressed', 'true'); savedBtn.classList.add('on');
      moreBtn.hidden = true; results.innerHTML = ''; results.removeAttribute('aria-busy');
      var ids = getSaved();
      countEl.textContent = ids.length ? 'Loading saved homes…' : 'No saved homes yet';
      if (!ids.length) { results.innerHTML = '<div class="idx-none"><p>Tap the heart on any home to save it here. Saved homes stay on this device.</p></div>'; return; }
      loadHomes(ids.slice(0, 50)).then(function (all) {
        if (!savedMode || my !== reqId) return;
        var list = all.filter(Boolean);
        var gone = all.filter(function (x) { return x === null; }).length, failed = all.length - list.length - gone;
        countEl.textContent = list.length + ' saved ' + (list.length === 1 ? 'home' : 'homes');
        results.innerHTML = list.map(card).join('') || (failed ? '' : '<div class="idx-none"><p>Your saved homes are no longer on the market.</p></div>');
        if (gone > 0 && list.length + failed) results.insertAdjacentHTML('beforeend', '<p class="idx-gone">' + gone + ' saved ' + (gone === 1 ? 'home is' : 'homes are') + ' no longer for sale.</p>');
        if (failed) results.insertAdjacentHTML('beforeend', '<div class="idx-none"><p>' + failed + ' saved ' + (failed === 1 ? 'home' : 'homes') + ' couldn’t load right now.</p><p><button type="button" class="btn" data-retry>Try again</button></p></div>');
      });
    }

    /* ----- save search (sent to Landon through the site's contact form service) ----- */
    var modal = document.getElementById('idx-savemodal');
    function summary() {
      var s = [];
      if (F.q) s.push('Search: ' + F.q);
      if (F.minprice || F.maxprice) s.push('Price: ' + (F.minprice ? money(+F.minprice) : 'any') + ' to ' + (F.maxprice ? money(+F.maxprice) : 'any'));
      if (F.minbeds) s.push(F.minbeds + '+ beds');
      if (F.minbaths) s.push(F.minbaths + '+ baths');
      if (F.type) s.push(F.type === 'house' ? 'House' : 'Condo / townhome');
      if (F.minarea) s.push(num(+F.minarea) + '+ sq ft');
      if (F.minacres) s.push(F.minacres + '+ acres');
      if (F.minGarageSpaces) s.push(F.minGarageSpaces + '+ car garage');
      if (F.minyear) s.push('Built ' + F.minyear + '+');
      if (F.dom) s.push('New in last ' + F.dom + ' days');
      if (F.pending) s.push('Including pending');
      if (area) s.push(area.kind === 'shape' ? 'Drawn map area' : 'Map area');
      return s.join('; ') || 'All homes for sale';
    }
    function openModal() {
      syncUrl();
      document.getElementById('ss-link').value = location.href;
      document.getElementById('ss-summary').value = summary();
      modal.hidden = false; document.body.classList.add('idx-noscroll');
      setTimeout(function () { document.getElementById('ss-email').focus(); }, 30);
    }
    function closeModal() { if (!modal.hidden) { modal.hidden = true; document.body.classList.remove('idx-noscroll'); } }
    document.getElementById('idx-savesearch').addEventListener('click', openModal);
    modal.addEventListener('click', function (e) { if (e.target === modal || e.target.closest('[data-close]')) closeModal(); });

    /* ----- map ----- */
    function pinIcon(x) {
      var cls = isNew(x.d) ? ' new' : (x.o && x.p && x.o > x.p) ? ' cut' : '';
      return L.divIcon({ className: 'idx-pin' + cls, html: '<span>' + short(x.p) + '</span>', iconSize: null, iconAnchor: [28, 30] });
    }
    function initMap() {
      if (!window.L || !document.getElementById('idx-map')) return;
      var start = center.length === 3 && center.every(isFinite) ? [[center[0], center[1]], center[2]] : [C.mapCenter || [43.5446, -96.7311], C.mapZoom || 11];
      map = L.map('idx-map', { zoomControl: true, scrollWheelZoom: true }).setView(start[0], start[1]);
      streetTiles = L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '&copy; OpenStreetMap contributors' }).addTo(map);
      satTiles = L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', { maxZoom: 19, attribution: 'Imagery &copy; Esri' });
      cluster = L.markerClusterGroup({
        showCoverageOnHover: false, maxClusterRadius: 48, spiderfyOnMaxZoom: true, disableClusteringAtZoom: 16,
        iconCreateFunction: function (c) { return L.divIcon({ className: 'idx-cluster', html: '<span>' + c.getChildCount() + '</span>', iconSize: [40, 40] }); }
      });
      map.addLayer(cluster);
      if (area) drawShape(area, true);
      map.on('movestart', function () { if (!programmatic) userMoved = true; });
      map.on('moveend', function () {
        if (programmatic) { programmatic = false; syncUrl(); return; }
        syncUrl();
        if (userMoved && !drawing && !(area && area.kind === 'shape')) hereBtn.hidden = false;
        userMoved = false;
      });
      map.on('click', function (e) { if (drawing) addPoint(e.latlng); });
    }
    var pinReq = 0;
    var PINS = 500;
    function loadPins() {
      if (!map) return;
      var my = ++pinReq;
      (function page(off) {
        var q = query(); q.set('view', 'pins'); q.set('limit', String(PINS)); q.set('offset', String(off)); q.set('sort', '-listdate');
        api('/properties', q.toString(), function () { return my === pinReq; }).then(function (r) {
          if (my !== pinReq) return;
          if (!off) { cluster.clearLayers(); pinIndex = {}; }
          addPins(Array.isArray(r.data) ? r.data : []);
          var next = off + PINS;
          if (next < 5000 && (r.more != null ? r.more === '1' : total != null && next < total)) page(next);
        }).catch(function () {});
      })(0);
    }
    function addPins(list) {
      cluster.addLayers(list.map(function (x) {
        if (!x.lat || !x.lng || !isFinite(x.lat) || !isFinite(x.lng) || pinIndex[x.id]) return null;
        var m = L.marker([x.lat, x.lng], { icon: pinIcon(x), title: short(x.p) });
        var b = (x.bf || 0) + (x.bt || 0) + (x.bh || 0) * 0.5;
        m.bindPopup('<a class="idx-pop-card" href="/listing?id=' + encodeURIComponent(x.id) + '">' + (x.ph ? '<img src="' + esc(x.ph) + '" alt="">' : '') +
          '<b>' + money(x.p) + '</b><span>' + [x.b != null ? x.b + ' bd' : '', b ? b + ' ba' : '', x.sq ? num(x.sq) + ' sq ft' : ''].filter(Boolean).join(' · ') + '</span>' +
          '<span>' + esc([street(x.a), x.c].filter(Boolean).join(', ')) + '</span></a>', { closeButton: false, minWidth: 200 });
        pinIndex[x.id] = m; return m;
      }).filter(Boolean));
    }
    function hilite(id) {
      if (!map) return;
      $all('.idx-pin.hot', document.getElementById('idx-map')).forEach(function (el) { el.classList.remove('hot'); });
      var m = id && pinIndex[id]; if (!m) return;
      if (cluster.getVisibleParent(m) === m && m._icon) m._icon.classList.add('hot');
    }

    /* search this area */
    function viewPts() { var b = map.getBounds(); return [[b.getNorth(), b.getWest()], [b.getNorth(), b.getEast()], [b.getSouth(), b.getEast()], [b.getSouth(), b.getWest()]]; }
    hereBtn.addEventListener('click', function () { hereBtn.hidden = true; clearShapeLayer(); area = { kind: 'view', pts: viewPts() }; search(); });
    function updateAreaChip() {
      areaChip.hidden = !area;
      if (area) areaChip.innerHTML = (area.kind === 'shape' ? 'Drawn shape' : 'Map area') + ' <span aria-hidden="true">&times;</span><span class="sr">, remove</span>';
    }
    areaChip.addEventListener('click', function () { area = null; clearShapeLayer(); hereBtn.hidden = true; search(); });

    /* draw a shape */
    var drawBtn = document.getElementById('idx-draw'), doneBtn = document.getElementById('idx-draw-done'), cancelBtn = document.getElementById('idx-draw-cancel'), tip = document.getElementById('idx-drawtip');
    function clearShapeLayer() { if (shapeLayer && map) { map.removeLayer(shapeLayer); } shapeLayer = null; }
    function drawShape(a, fit) {
      if (!map) return; clearShapeLayer();
      shapeLayer = L.polygon(a.pts, { color: '#1B2A41', weight: 2, fillColor: '#C9A45C', fillOpacity: a.kind === 'shape' ? 0.14 : 0, dashArray: a.kind === 'view' ? '6 6' : null, interactive: false }).addTo(map);
      if (fit && a.kind === 'shape') { programmatic = true; map.fitBounds(shapeLayer.getBounds(), { padding: [20, 20] }); }
    }
    function setDrawUI(on) {
      drawBtn.hidden = on; doneBtn.hidden = !on; cancelBtn.hidden = !on; tip.hidden = !on;
      app.classList.toggle('idx-drawing', on);
      if (on) { map.doubleClickZoom.disable(); hereBtn.hidden = true; map.removeLayer(cluster); }
      else { map.doubleClickZoom.enable(); if (!map.hasLayer(cluster)) map.addLayer(cluster); }
    }
    function startDraw() {
      if (!map) return;
      if (app.classList.contains('idx-maphidden')) toggleView(true);
      map.closePopup();
      drawing = { pts: [], line: L.polyline([], { color: '#1B2A41', weight: 3, dashArray: '4 6' }).addTo(map), dots: L.layerGroup().addTo(map) };
      doneBtn.disabled = true;
      setDrawUI(true);
    }
    function addPoint(ll) {
      var p = drawing.pts;
      if (p.length >= 3) {
        var first = map.latLngToContainerPoint(p[0]), here = map.latLngToContainerPoint(ll);
        if (first.distanceTo(here) < 20) { finishDraw(); return; }
      }
      p.push([ll.lat, ll.lng]); drawing.line.setLatLngs(p);
      L.circleMarker(ll, { radius: p.length === 1 ? 8 : 5, color: '#1B2A41', weight: 2, fillColor: p.length === 1 ? '#C9A45C' : '#fff', fillOpacity: 1, interactive: false }).addTo(drawing.dots);
      doneBtn.disabled = p.length < 3;
    }
    function endDraw() { if (drawing) { map.removeLayer(drawing.line); map.removeLayer(drawing.dots); } drawing = null; setDrawUI(false); }
    function finishDraw() {
      if (!drawing || drawing.pts.length < 3) { toast('Tap at least 3 points to make a shape.'); return; }
      var pts = drawing.pts.slice(); endDraw();
      area = { kind: 'shape', pts: pts }; drawShape(area, false); search();
    }
    drawBtn.addEventListener('click', startDraw);
    doneBtn.addEventListener('click', finishDraw);
    cancelBtn.addEventListener('click', endDraw);

    /* map buttons */
    app.querySelector('.idx-mapctl').addEventListener('click', function (e) {
      var b = e.target.closest('button'); if (!b || !map) return;
      var act = b.getAttribute('data-act');
      if (act === 'layers') { satellite = !satellite; if (satellite) { map.removeLayer(streetTiles); satTiles.addTo(map); } else { map.removeLayer(satTiles); streetTiles.addTo(map); } b.classList.toggle('on', satellite); }
      if (act === 'near') {
        if (!navigator.geolocation) { toast('Location isn’t available in this browser.'); return; }
        toast('Finding homes near you…');
        navigator.geolocation.getCurrentPosition(function (pos) {
          programmatic = true; map.setView([pos.coords.latitude, pos.coords.longitude], 13);
          clearShapeLayer(); area = { kind: 'view', pts: viewPts() }; hereBtn.hidden = true; search();
        }, function () { toast('Couldn’t get your location. Check your browser’s location setting.'); }, { timeout: 10000 });
      }
      if (act === 'share') {
        syncUrl(); var url = location.href;
        if (navigator.share) navigator.share({ title: 'Homes for sale | Landon Farley', url: url }).catch(function () {});
        else if (navigator.clipboard) navigator.clipboard.writeText(url).then(function () { toast('Link copied. Paste it anywhere to share this search.'); }, function () { window.prompt('Copy this link:', url); });
        else window.prompt('Copy this link:', url);
      }
    });

    /* phones: switch between list and map */
    var viewBtn = document.getElementById('idx-viewtoggle');
    function toggleView(showMap) {
      var wantMap = showMap == null ? app.classList.contains('idx-maphidden') : showMap;
      app.classList.toggle('idx-maphidden', !wantMap);
      viewBtn.textContent = wantMap ? 'Show list' : 'Show map';
      viewBtn.setAttribute('aria-pressed', String(wantMap));
      if (wantMap && map) setTimeout(function () { map.invalidateSize(); }, 60);
    }
    viewBtn.addEventListener('click', function () { toggleView(); });
    app.classList.add('idx-maphidden');

    fillControls();
    initMap();
    search();
  }

  /* =====================================================================
     LISTING DETAIL PAGE
     ===================================================================== */
  var detail = document.getElementById('idx-detail');
  if (detail) {
    var id = params.get('id');
    var dDisc = document.getElementById('idx-disclaimer');
    var fromSearch = /\/listings(\.html)?$/.test(document.referrer.replace(/[?#].*$/, ''));
    var gone = '<div class="empty"><h2>Listing not available</h2><p>This home may have sold or been taken off the market.</p><a class="btn" href="/listings">Search homes for sale</a></div>';
    if (!BASE || !id || !/^\d+$/.test(id)) { detail.innerHTML = gone; return; }
    api('/properties/' + id).then(function (r) {
      var l = r.data || {};
      if (l.internetEntireListingDisplay === false) throw new Error('hidden');
      var a = addr(l), p = l.property || {}, mls = l.mls || {}, sch = l.school || {}, assoc = l.association || {};
      var title = (showAddress(l) ? a.line + ', ' : '') + a.full;
      document.title = title + ' | ' + money(l.listPrice) + ' | Landon Farley';
      var photos = (l.photos || []).slice(0, 60);
      var saved = isSaved(l.mlsId);
      var facts = [
        ['Price', money(l.listPrice)], ['Status', mls.status], ['Bedrooms', p.bedrooms], ['Bathrooms', bathsOf(p)],
        ['Square feet', p.area ? num(p.area) : ''], ['Lot', p.acres ? (Math.round(p.acres * 100) / 100) + ' acres' : (p.lotSize && !/unknown/i.test(p.lotSize) ? p.lotSize : '')],
        ['Year built', p.yearBuilt], ['Home type', [p.subType || p.subTypeText, p.style].filter(Boolean).join(' · ')],
        ['Garage', p.garageSpaces ? p.garageSpaces + ' car' + (p.parking && p.parking.description ? ', ' + String(p.parking.description).toLowerCase() : '') : ''],
        ['Days on market', mls.daysOnMarket], ['HOA', assoc.fee ? money(assoc.fee) + (assoc.frequency ? ' / ' + assoc.frequency : '') : ''],
        ['Subdivision', p.subdivision], ['School district', sch.district],
        ['Schools', [sch.elementarySchool, sch.middleSchool, sch.highSchool].filter(Boolean).join(', ')],
        ['Taxes', l.tax && l.tax.taxAnnualAmount ? money(l.tax.taxAnnualAmount) + (l.tax.taxYear ? ' (' + l.tax.taxYear + ')' : '') : ''],
        ['Heating / cooling', [p.heating, p.cooling].filter(Boolean).join(' · ')],
        ['Interior', p.interiorFeatures], ['Exterior', p.exteriorFeatures], ['Flooring', p.flooring], ['Foundation', p.foundation],
        ['MLS #', l.listingId]
      ].filter(function (f) { return f[1] !== '' && f[1] != null; });
      var g = l.geo || {};
      detail.innerHTML =
        '<a class="idx-back" href="/listings">&larr; Back to search</a>' +
        (photos.length ? '<div class="idx-gallery"><img id="idx-main" src="' + esc(photos[0]) + '" alt="Photo 1 of ' + esc(title) + '"><span class="idx-gcount" id="idx-gcount">1 / ' + photos.length + '</span>' +
          (photos.length > 1 ? '<button type="button" class="idx-gnav prev" data-step="-1" aria-label="Previous photo">&#8249;</button><button type="button" class="idx-gnav next" data-step="1" aria-label="Next photo">&#8250;</button><div class="idx-thumbs">' + photos.map(function (src, i) { return '<button type="button" data-i="' + i + '" aria-label="Show photo ' + (i + 1) + '"><img loading="lazy" src="' + esc(src) + '" alt=""></button>'; }).join('') + '</div>' : '') + '</div>' : '') +
        '<div class="idx-head"><div><h1>' + (showAddress(l) ? esc(a.line) : 'Address available on request') + '</h1><p>' + esc(a.full) + '</p></div>' +
        '<div class="idx-headr"><div class="idx-price">' + money(l.listPrice) + '</div><button type="button" class="hc-heart idx-dheart' + (saved ? ' on' : '') + '" aria-pressed="' + saved + '" aria-label="Save home">' + HEART + '<span>' + (saved ? 'Saved' : 'Save') + '</span></button></div></div>' +
        '<p class="hc-chips">' + chips(l.listPrice, l.originalListPrice, l.listDate) + (G5 && l.listPrice <= G5 ? ' <a class="idx-g5link" href="' + esc(C.giveMe5Link || '#') + '">What&rsquo;s Give Me 5?</a>' : '') + '</p>' +
        '<p class="idx-court">' + courtesy(l) + '</p>' +
        '<dl class="idx-facts">' + facts.map(function (f) { return '<div><dt>' + f[0] + '</dt><dd>' + esc(f[1]) + '</dd></div>'; }).join('') + '</dl>' +
        (l.remarks ? '<h2>About this home</h2><p class="idx-remarks">' + esc(l.remarks) + '</p>' : '') +
        (g.lat && g.lng && showAddress(l) ? '<h2>Location</h2><div id="idx-dmap" class="idx-dmap"></div>' : '') +
        (l.disclaimer ? '<p class="idx-court" style="margin-top:18px">' + esc(l.disclaimer) + '</p>' : '') +
        '<div class="btn-row" style="margin-top:28px"><a class="btn" href="/lets-talk?home=' + encodeURIComponent(title) + '">Schedule a Showing</a><a class="btn ghost" href="tel:+16052513116">Call or Text (605) 251-3116</a></div>';
      var backLink = detail.querySelector('.idx-back');
      if (fromSearch) backLink.addEventListener('click', function (e) { e.preventDefault(); history.back(); });
      var main = document.getElementById('idx-main'), gc = document.getElementById('idx-gcount'), cur = 0;
      function show(i) { if (!main) return; cur = (i + photos.length) % photos.length; main.src = photos[cur]; main.alt = 'Photo ' + (cur + 1) + ' of ' + title; gc.textContent = (cur + 1) + ' / ' + photos.length; }
      detail.addEventListener('click', function (e) {
        var t = e.target.closest('[data-i]'); if (t) { show(+t.getAttribute('data-i')); return; }
        var s = e.target.closest('[data-step]'); if (s) { show(cur + Number(s.getAttribute('data-step'))); return; }
        var h = e.target.closest('.idx-dheart'); if (h) { var on = toggleSaved(l.mlsId); h.classList.toggle('on', on); h.setAttribute('aria-pressed', String(on)); h.querySelector('span').textContent = on ? 'Saved' : 'Save'; }
      });
      document.addEventListener('keydown', function (e) { if (!photos.length) return; if (e.key === 'ArrowLeft') show(cur - 1); if (e.key === 'ArrowRight') show(cur + 1); });
      if (window.L && document.getElementById('idx-dmap')) {
        var dm = L.map('idx-dmap', { scrollWheelZoom: false }).setView([g.lat, g.lng], 15);
        L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '&copy; OpenStreetMap contributors' }).addTo(dm);
        L.marker([g.lat, g.lng], { icon: L.divIcon({ className: 'idx-pin', html: '<span>' + short(l.listPrice) + '</span>', iconSize: null, iconAnchor: [28, 30] }) }).addTo(dm);
      }
      setDisclaimer(dDisc, r.updated);
    }).catch(function (e) {
      if (e.status === 404 || e.status === 400 || e.message === 'hidden') { detail.innerHTML = gone; return; }
      detail.innerHTML = '<div class="empty"><h2>This home couldn’t load</h2><p>Please try again, or call/text (605) 251-3116.</p><button type="button" class="btn" id="idx-reload">Try again</button></div>';
      document.getElementById('idx-reload').addEventListener('click', function () { location.reload(); });
    });
  }
})();
