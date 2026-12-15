/* MLS listing search and detail pages (SimplyRETS via the Cloudflare proxy). */
(function () {
  var C = window.IDX_CONFIG || {};
  var params = new URLSearchParams(location.search);
  // ?demo=1 previews the layout with SimplyRETS' public demo listings (not RASE data).
  var DEMO = params.get('demo') === '1';
  var BASE = DEMO ? 'https://api.simplyrets.com' : (C.apiBase || '').replace(/\/+$/, '');
  var PAGE = C.pageSize || 24;

  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function money(n) { return n == null ? '' : '$' + Math.round(n).toLocaleString('en-US'); }
  function num(n) { return n == null ? '' : Number(n).toLocaleString('en-US'); }
  function baths(p) { var f = p.bathsFull || 0, h = p.bathsHalf || 0; var t = f + h * 0.5; return t || p.bathrooms || ''; }
  function addr(l) { var a = l.address || {}; return { line: a.full || [a.streetNumberText, a.streetName].filter(Boolean).join(' '), city: [a.city, a.state].filter(Boolean).join(', ') + (a.postalCode ? ' ' + a.postalCode : '') }; }
  function showAddress(l) { return l.internetAddressDisplay !== false; }
  function fmtDate(s) { var d = new Date(s); return isNaN(d) ? '' : d.toLocaleString('en-US', { month: 'long', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' }); }
  function courtesy(l) {
    var o = l.office || {}, a = l.agent || {};
    var who = [a.firstName, a.lastName].filter(Boolean).join(' ');
    var name = o.name || o.servingName;
    if (!name && !who) return '';
    return 'Listing courtesy of ' + esc(name || '') + (who ? (name ? ', ' : '') + esc(who) : '');
  }

  function api(path, query) {
    var u = BASE + path + (query ? '?' + query : '');
    var opts = { headers: { Accept: 'application/json' } };
    if (DEMO) opts.headers.Authorization = 'Basic ' + btoa('simplyrets:simplyrets');
    return fetch(u, opts).then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.json().then(function (data) { return { data: data, updated: r.headers.get('X-SimplyRETS-Last-Update'), total: r.headers.get('X-Total-Count') }; });
    });
  }

  function setDisclaimer(el, updated) {
    if (!el) return;
    var txt = (C.disclaimer || '').replace('{updated}', updated ? fmtDate(updated) : fmtDate(new Date()));
    el.textContent = txt;
    el.hidden = false;
  }

  function card(l) {
    var a = addr(l), p = l.property || {};
    var photo = (l.photos && l.photos[0]) || 'images/banner-listings.jpg';
    var status = (l.mls && l.mls.status) || '';
    var meta = [p.bedrooms != null ? p.bedrooms + ' Bd' : '', baths(p) ? baths(p) + ' Ba' : '', p.area ? num(p.area) + ' Sq Ft' : ''].filter(Boolean).join(' &middot; ');
    return '<a class="listing idx-card" href="listing.html?id=' + encodeURIComponent(l.mlsId) + (DEMO ? '&demo=1' : '') + '">' +
      '<div class="ph" style="background-image:url(\'' + esc(photo).replace(/'/g, '%27') + '\')">' + (status ? '<span class="tagline">' + esc(status) + '</span>' : '') + '</div>' +
      '<div class="body"><div class="price">' + money(l.listPrice) + '</div>' +
      '<div class="addr">' + (showAddress(l) ? esc(a.line) + '<br>' : '') + esc(a.city) + '</div>' +
      '<div class="meta">' + meta + '</div>' +
      '<div class="idx-court">' + courtesy(l) + '</div></div></a>';
  }

  /* ---------- Search page ---------- */
  var form = document.getElementById('idx-form');
  if (form) {
    var results = document.getElementById('idx-results');
    var status = document.getElementById('idx-status');
    var pager = document.getElementById('idx-pager');
    var disc = document.getElementById('idx-disclaimer');
    var citySel = form.elements.cities;
    (C.cities || []).forEach(function (c) { var o = document.createElement('option'); o.value = c; o.textContent = c; citySel.appendChild(o); });

    if (!BASE) {
      form.hidden = true;
      document.getElementById('idx-off').hidden = false;
    } else {
      if (DEMO) document.getElementById('idx-demo').hidden = false;
      // Fill the form from the address bar so searches can be shared and bookmarked.
      Array.prototype.forEach.call(form.elements, function (el) { if (el.name && params.has(el.name)) el.value = params.get(el.name); });
      var offset = Math.max(0, parseInt(params.get('offset'), 10) || 0);

      function query(off) {
        var q = new URLSearchParams();
        Array.prototype.forEach.call(form.elements, function (el) { if (el.name && el.value) q.set(el.name, el.value.trim()); });
        if (!q.get('status')) q.set('status', 'Active');
        q.set('limit', PAGE); q.set('offset', off);
        return q;
      }

      function run(off, push) {
        offset = off;
        var q = query(off);
        if (push) {
          var shown = new URLSearchParams(q); shown.delete('limit'); if (!off) shown.delete('offset'); if (DEMO) shown.set('demo', '1');
          history.replaceState(null, '', location.pathname + '?' + shown.toString());
        }
        status.textContent = 'Searching…';
        results.setAttribute('aria-busy', 'true');
        api('/properties', q.toString()).then(function (r) {
          var list = Array.isArray(r.data) ? r.data : [];
          results.innerHTML = list.map(card).join('');
          var total = r.total ? parseInt(r.total, 10) : null;
          var from = list.length ? off + 1 : 0, to = off + list.length;
          status.textContent = list.length ? ('Showing ' + from + '–' + to + (total ? ' of ' + total.toLocaleString('en-US') : '') + ' homes') : 'No homes match that search. Try widening the price range or picking another area.';
          pager.querySelector('[data-prev]').hidden = off === 0;
          pager.querySelector('[data-next]').hidden = total ? to >= total : list.length < PAGE;
          pager.hidden = pager.querySelector('[data-prev]').hidden && pager.querySelector('[data-next]').hidden;
          setDisclaimer(disc, r.updated);
        }).catch(function () {
          results.innerHTML = '';
          status.textContent = 'Listings couldn’t load right now. Please try again in a minute, or call (605) 251-3116.';
          pager.hidden = true;
        }).then(function () { results.removeAttribute('aria-busy'); });
      }

      form.addEventListener('submit', function (e) { e.preventDefault(); run(0, true); });
      form.addEventListener('reset', function () { setTimeout(function () { run(0, true); }, 0); });
      pager.querySelector('[data-prev]').addEventListener('click', function () { run(Math.max(0, offset - PAGE), true); form.scrollIntoView({ behavior: 'smooth' }); });
      pager.querySelector('[data-next]').addEventListener('click', function () { run(offset + PAGE, true); form.scrollIntoView({ behavior: 'smooth' }); });
      run(offset, false);
    }
  }

  /* ---------- Detail page ---------- */
  var detail = document.getElementById('idx-detail');
  if (detail) {
    var id = params.get('id');
    var dDisc = document.getElementById('idx-disclaimer');
    if (!BASE || !id || !/^\d+$/.test(id)) {
      detail.innerHTML = '<div class="empty"><h2>Listing not found</h2><p>This home may no longer be available.</p><a class="btn" href="listings.html">Back to search</a></div>';
      return;
    }
    if (DEMO) document.getElementById('idx-demo').hidden = false;
    api('/properties/' + id).then(function (r) {
      var l = r.data || {};
      if (l.internetEntireListingDisplay === false) throw new Error('hidden');
      var a = addr(l), p = l.property || {}, mls = l.mls || {}, sch = l.school || {};
      var title = (showAddress(l) ? a.line + ', ' : '') + a.city;
      document.title = title + ' | ' + money(l.listPrice) + ' | Landon Farley';
      var photos = (l.photos || []).slice(0, 40);
      var facts = [
        ['Price', money(l.listPrice)], ['Status', mls.status], ['Bedrooms', p.bedrooms], ['Bathrooms', baths(p)],
        ['Square feet', p.area ? num(p.area) : ''], ['Lot size', p.lotSizeArea ? num(p.lotSizeArea) + ' ' + (p.lotSizeAreaUnits || '') : (p.lotSize || '')],
        ['Year built', p.yearBuilt], ['Property type', [p.type === 'RES' ? 'Residential' : p.type, p.subType].filter(Boolean).join(' · ')],
        ['Garage', p.garageSpaces], ['Days on market', mls.daysOnMarket], ['Subdivision', p.subdivision],
        ['School district', sch.district], ['Taxes', l.tax && l.tax.taxAnnualAmount ? money(l.tax.taxAnnualAmount) + (l.tax.taxYear ? ' (' + l.tax.taxYear + ')' : '') : ''],
        ['MLS #', l.listingId]
      ].filter(function (f) { return f[1] !== '' && f[1] != null; });
      detail.innerHTML =
        '<a class="idx-back" href="listings.html' + (DEMO ? '?demo=1' : '') + '">&larr; Back to search</a>' +
        (photos.length ? '<div class="idx-gallery"><img id="idx-main" src="' + esc(photos[0]) + '" alt="Photo 1 of ' + esc(title) + '">' +
          (photos.length > 1 ? '<div class="idx-thumbs">' + photos.map(function (src, i) { return '<button type="button" data-i="' + i + '" aria-label="Show photo ' + (i + 1) + '"><img loading="lazy" src="' + esc(src) + '" alt=""></button>'; }).join('') + '</div>' : '') + '</div>' : '') +
        '<div class="idx-head"><div><h1>' + (showAddress(l) ? esc(a.line) : 'Address available on request') + '</h1><p>' + esc(a.city) + '</p></div><div class="idx-price">' + money(l.listPrice) + '</div></div>' +
        '<p class="idx-court">' + courtesy(l) + '</p>' +
        '<dl class="idx-facts">' + facts.map(function (f) { return '<div><dt>' + f[0] + '</dt><dd>' + esc(f[1]) + '</dd></div>'; }).join('') + '</dl>' +
        (l.remarks ? '<h2>About this home</h2><p class="idx-remarks">' + esc(l.remarks) + '</p>' : '') +
        (l.disclaimer ? '<p class="idx-court" style="margin-top:18px">' + esc(l.disclaimer) + '</p>' : '') +
        '<div class="btn-row" style="margin-top:28px"><a class="btn" href="lets-talk.html?home=' + encodeURIComponent(title) + '">Schedule a Showing</a><a class="btn ghost" href="tel:+16052513116">Call (605) 251-3116</a></div>';
      var main = document.getElementById('idx-main');
      detail.addEventListener('click', function (e) {
        var b = e.target.closest('[data-i]'); if (!b) return;
        var i = +b.getAttribute('data-i'); main.src = photos[i]; main.alt = 'Photo ' + (i + 1) + ' of ' + title;
      });
      setDisclaimer(dDisc, r.updated);
    }).catch(function () {
      detail.innerHTML = '<div class="empty"><h2>Listing not available</h2><p>This home may have sold or been taken off the market.</p><a class="btn" href="listings.html">Back to search</a></div>';
    });
  }
})();
