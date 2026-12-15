/**
 * SimplyRETS proxy for discoversiouxfallshomes.com (Cloudflare Worker), v2
 *
 * Keeps the SimplyRETS key/secret private and enforces site-wide rules:
 *   - South Dakota listings only (no Minnesota, Iowa, etc.)
 *   - No listings in the cities in EXCLUDED_CITIES (Vermillion)
 *
 * Secrets (Settings > Variables and Secrets, type "Secret"): SR_KEY, SR_SECRET
 */

const STATE = 'SD';
const EXCLUDED_CITIES = ['vermillion'];

const ALLOWED_ORIGINS = [
  'https://discoversiouxfallshomes.com',
  'https://www.discoversiouxfallshomes.com',
  'https://landonfarley-hue.github.io',
];

// Query parameters passed through to SimplyRETS. "state" and "idx" are set here, never by the browser.
const ALLOWED_PARAMS = new Set([
  'q', 'status', 'type', 'subtype', 'cities', 'postalCodes', 'neighborhoods', 'counties',
  'minprice', 'maxprice', 'minbeds', 'maxbeds', 'minbaths', 'maxbaths',
  'minarea', 'maxarea', 'minyear', 'maxyear', 'maxdom', 'minacres', 'maxacres',
  'minGarageSpaces', 'maxGarageSpaces', 'minlistdate', 'maxlistdate', 'points',
  'sort', 'limit', 'offset', 'count', 'include', 'agent', 'brokers',
]);

const EXPOSED = 'X-Total-Count, X-SimplyRETS-Last-Update';

function cors(origin) {
  const ok = ALLOWED_ORIGINS.includes(origin) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin || '');
  return {
    'Access-Control-Allow-Origin': ok ? origin : ALLOWED_ORIGINS[0],
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
    'Access-Control-Expose-Headers': EXPOSED,
    'Vary': 'Origin',
  };
}

function allowedListing(l) {
  const a = (l && l.address) || {};
  const city = String(a.city || '').trim().toLowerCase();
  const state = String(a.state || '').trim().toUpperCase();
  return state === STATE && !EXCLUDED_CITIES.includes(city);
}

// Small version of a listing for map pins.
function pin(l) {
  const a = l.address || {}, p = l.property || {}, g = l.geo || {};
  return {
    id: l.mlsId, lat: g.lat, lng: g.lng, p: l.listPrice, o: l.originalListPrice, d: l.listDate,
    b: p.bedrooms, bf: p.bathsFull, bh: p.bathsHalf, bt: p.bathsThreeQuarter, sq: p.area,
    a: l.internetAddressDisplay === false ? '' : (a.streetNumberText ? a.streetNumberText + ' ' : '') + (a.streetName || ''),
    c: a.city, ph: (l.photos && l.photos[0]) || '',
  };
}

async function upstream(env, path, params) {
  const target = new URL('https://api.simplyrets.com' + path);
  for (const [k, v] of params) target.searchParams.append(k, v);
  return fetch(target.toString(), {
    headers: { Authorization: 'Basic ' + btoa(env.SR_KEY + ':' + env.SR_SECRET), Accept: 'application/json' },
  });
}

function lastUpdate(r) {
  return r.headers.get('X-SimplyRETS-LastUpdate') || r.headers.get('X-SimplyRETS-Last-Update') || '';
}

function json(body, status, extra) {
  return new Response(JSON.stringify(body), {
    status,
    headers: Object.assign({ 'Content-Type': 'application/json', 'Cache-Control': status === 200 ? 'public, max-age=300' : 'no-store' }, extra || {}),
  });
}

async function handle(url, env) {
  const m = url.pathname.match(/^\/properties(?:\/(\d{1,20}))?\/?$/);
  if (!m) return json({ error: 'Not found' }, 404);

  // Single listing
  if (m[1]) {
    const r = await upstream(env, '/properties/' + m[1], []);
    if (!r.ok) return json({ error: 'Not found' }, r.status);
    const l = await r.json();
    if (!allowedListing(l)) return json({ error: 'Not found' }, 404);
    return json(l, 200, { 'X-SimplyRETS-Last-Update': lastUpdate(r) });
  }

  // Search
  const params = [];
  for (const [k, v] of url.searchParams) if (ALLOWED_PARAMS.has(k)) params.push([k, v]);
  const pins = url.searchParams.get('view') === 'pins';
  let limit = Number((params.find(p => p[0] === 'limit') || [])[1] || 20);
  limit = Math.max(1, Math.min(limit || 20, pins ? 500 : 50));
  const base = params.filter(p => p[0] !== 'limit');
  base.push(['state', STATE], ['limit', String(limit)]);
  const wantCount = url.searchParams.get('count') === 'true';

  const r = await upstream(env, '/properties', base);
  if (!r.ok) return json({ error: 'Upstream error', status: r.status }, r.status);
  let list = await r.json();
  list = Array.isArray(list) ? list.filter(allowedListing) : [];

  const headers = { 'X-SimplyRETS-Last-Update': lastUpdate(r) };
  if (wantCount && r.headers.get('X-Total-Count') != null) {
    let total = Number(r.headers.get('X-Total-Count')) || 0;
    // Subtract excluded cities so the count matches what is shown.
    const cityFilter = base.filter(p => p[0] === 'cities').map(p => p[1].toLowerCase());
    const toCheck = EXCLUDED_CITIES.filter(c => !cityFilter.length || cityFilter.includes(c));
    for (const c of toCheck) {
      const q = base.filter(p => !['cities', 'limit', 'offset', 'sort'].includes(p[0]));
      q.push(['cities', c], ['limit', '1']);
      const rc = await upstream(env, '/properties', q);
      if (rc.ok) total -= Number(rc.headers.get('X-Total-Count')) || 0;
    }
    headers['X-Total-Count'] = String(Math.max(0, total));
  }
  return json(pins ? list.map(pin) : list, 200, headers);
}

export default {
  async fetch(request, env, ctx) {
    const origin = request.headers.get('Origin');
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors(origin) });
    if (request.method !== 'GET') return new Response('Method not allowed', { status: 405, headers: cors(origin) });

    const url = new URL(request.url);
    const cache = caches.default;
    const cacheKey = new Request(url.origin + url.pathname + url.search);
    let res = await cache.match(cacheKey);
    if (!res) {
      res = await handle(url, env);
      if (res.status === 200) ctx.waitUntil(cache.put(cacheKey, res.clone()));
    }
    const out = new Response(res.body, res);
    for (const [k, v] of Object.entries(cors(origin))) out.headers.set(k, v);
    return out;
  },
};
