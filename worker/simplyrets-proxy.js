/**
 * SimplyRETS proxy for discoversiouxfallshomes.com (Cloudflare Worker), v3
 *
 * Keeps the SimplyRETS key/secret private and enforces site-wide rules:
 *   - South Dakota listings only (no Minnesota, Iowa, etc.)
 *   - No listings in the cities in EXCLUDED_CITIES (Vermillion)
 *
 * and keeps listings loading when SimplyRETS is slow or down:
 *   - retries failed requests, with a time limit on each
 *   - keeps the last good answer for up to 6 hours as a backup
 *   - a timer (cron) refreshes the main search so no visitor is "first"
 *   - logs the real reason for any failure
 *
 * Secrets (Settings > Variables and Secrets, type "Secret"): SR_KEY, SR_SECRET
 * KV binding (optional, recommended): LISTINGS_KV
 * Cron trigger (optional, recommended): every 10 minutes
 * Setup steps are in worker/README.md.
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

const EXPOSED = 'X-Total-Count, X-SimplyRETS-Last-Update, X-Has-More, X-Listings-Source';

const MIN = 60 * 1000;
const FRESH = 5 * MIN;        // serve the saved copy as is
const SOFT = 60 * MIN;        // serve the saved copy now, refresh it in the background
const KEEP = 6 * 60 * MIN;    // oldest copy ever shown, and only if SimplyRETS fails
const TRY_MS = 8000;          // time limit for one SimplyRETS request
const TRIES = 2;
const PIN_PAGE = 500;

// The search the page runs on a plain visit. Must match idx.js query() and pageSize in idx-config.js.
const MAIN_LIST = [['type', 'residential'], ['status', 'Active'], ['limit', '24'], ['offset', '0'], ['count', 'true'], ['sort', '-listdate']];
const MAIN_PINS = [['type', 'residential'], ['status', 'Active'], ['view', 'pins'], ['limit', String(PIN_PAGE)], ['sort', '-listdate']];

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

const sleep = ms => new Promise(r => setTimeout(r, ms));

// One SimplyRETS request: retried on timeouts, rate limits and server errors.
// Returns { status, data, headers }; throws if no attempt worked.
async function upstream(env, path, params, tries = TRIES, ms = TRY_MS) {
  const target = new URL('https://api.simplyrets.com' + path);
  for (const [k, v] of params) target.searchParams.append(k, v);
  let why = '';
  for (let i = 1; i <= tries; i++) {
    const t0 = Date.now();
    try {
      const r = await fetch(target.toString(), {
        headers: { Authorization: 'Basic ' + btoa(env.SR_KEY + ':' + env.SR_SECRET), Accept: 'application/json' },
        signal: AbortSignal.timeout(ms),
      });
      if (r.ok) return { status: r.status, data: await r.json(), headers: r.headers };
      why = 'HTTP ' + r.status;
      if (r.status === 400 || r.status === 404) return { status: r.status, data: null, headers: r.headers };
      if (r.status === 401 || r.status === 403) { logFail(path, why, i, t0); break; }
    } catch (e) {
      why = (e && e.name) + ': ' + (e && e.message);
    }
    logFail(path, why, i, t0);
    if (i < tries) await sleep(700 + Math.random() * 500);
  }
  throw new Error('SimplyRETS failed: ' + why);
}

function logFail(path, why, attempt, t0) {
  console.error(JSON.stringify({ msg: 'SimplyRETS request failed', path, why, attempt, ms: Date.now() - t0 }));
}

function lastUpdate(r) {
  return r.headers.get('X-SimplyRETS-LastUpdate') || r.headers.get('X-SimplyRETS-Last-Update') || '';
}

function json(body, status) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
}

/* ---------- saved copies: { body, meta: { t, total, updated, more } } ----------
   Three places, fastest first: this Worker's memory, Cloudflare's edge cache, KV.
   KV holds only the main search, to stay inside the free plan's daily writes. */
const memory = new Map();
const edgeUrl = key => 'https://listings-cache.internal/' + encodeURIComponent(key);
const age = c => Date.now() - c.meta.t;

function remember(key, copy) {
  memory.delete(key); memory.set(key, copy);
  if (memory.size > 40) memory.delete(memory.keys().next().value);
}

async function readCopy(env, key, inKv) {
  let best = memory.get(key) || null;
  if (best && age(best) < FRESH) return best;
  const better = c => { if (c && c.meta && c.meta.t && (!best || c.meta.t > best.meta.t)) best = c; };
  try {
    const r = await caches.default.match(edgeUrl(key));
    if (r) better({ body: await r.text(), meta: JSON.parse(r.headers.get('X-Meta')) });
  } catch (e) {}
  if (inKv && env.LISTINGS_KV && !(best && age(best) < FRESH)) {
    try {
      const r = await env.LISTINGS_KV.getWithMetadata(key);
      if (r && r.value) better({ body: r.value, meta: r.metadata });
    } catch (e) { console.error('KV read failed: ' + e.message); }
  }
  if (!best || age(best) > KEEP) return null;
  remember(key, best);
  return best;
}

async function writeCopy(env, key, copy, inKv) {
  remember(key, copy);
  try {
    await caches.default.put(edgeUrl(key), new Response(copy.body, {
      headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=' + KEEP / 1000, 'X-Meta': JSON.stringify(copy.meta) },
    }));
  } catch (e) {}
  if (inKv && env.LISTINGS_KV) {
    try { await env.LISTINGS_KV.put(key, copy.body, { expirationTtl: KEEP / 1000, metadata: copy.meta }); }
    catch (e) { console.error('KV write failed: ' + e.message); }
  }
}

/* ---------- requests ---------- */
// Same search, same key, whatever order the parameters arrive in.
// The sort is stable, so the corner points of a drawn shape keep their order.
function keyOf(path, params) {
  const p = params.slice().sort((x, y) => (x[0] < y[0] ? -1 : x[0] > y[0] ? 1 : 0));
  return path + '?' + new URLSearchParams(p).toString();
}

function pinsAt(offset) { return MAIN_PINS.concat([['offset', String(offset)]]); }

function isMain(path, params) {
  if (path !== '/properties') return false;
  const k = keyOf(path, params);
  if (k === keyOf(path, MAIN_LIST)) return true;
  const off = Number((params.find(p => p[0] === 'offset') || [])[1]);
  return off >= 0 && off <= 5000 && off % PIN_PAGE === 0 && k === keyOf(path, pinsAt(off));
}

// How many homes in the excluded cities match this search. Changes slowly, so it is checked once an hour.
async function excludedCount(env, base, inKv) {
  const cityFilter = base.filter(p => p[0] === 'cities').map(p => p[1].toLowerCase());
  let n = 0;
  for (const c of EXCLUDED_CITIES) {
    if (cityFilter.length && !cityFilter.includes(c)) continue;
    const q = base.filter(p => !['cities', 'limit', 'offset', 'sort'].includes(p[0]));
    q.push(['cities', c], ['limit', '1']);
    const key = 'excluded:' + keyOf('/properties', q);
    const saved = await readCopy(env, key, inKv);
    if (saved && age(saved) < SOFT) { n += Number(saved.body) || 0; continue; }
    try {
      const r = await upstream(env, '/properties', q, 1, 3000);
      const v = Number(r.headers.get('X-Total-Count')) || 0;
      if (r.status === 200) await writeCopy(env, key, { body: String(v), meta: { t: Date.now() } }, inKv);
      n += v;
    } catch (e) {
      // Never lose the listings over the count.
      if (saved) n += Number(saved.body) || 0;
    }
  }
  return n;
}

// Ask SimplyRETS. Returns { status, copy }; throws if it can't be reached.
async function live(env, path, params, inKv) {
  if (path !== '/properties') {
    const r = await upstream(env, path, []);
    if (r.status !== 200) return { status: r.status };
    if (!allowedListing(r.data)) return { status: 404 };
    return { status: 200, copy: { body: JSON.stringify(r.data), meta: { t: Date.now(), updated: lastUpdate(r) } } };
  }
  const pins = params.some(p => p[0] === 'view' && p[1] === 'pins');
  const limit = Number(params.find(p => p[0] === 'limit')[1]);
  const base = params.filter(p => p[0] !== 'view');
  base.push(['state', STATE]);
  const r = await upstream(env, '/properties', base);
  if (r.status !== 200) return { status: r.status };
  const raw = Array.isArray(r.data) ? r.data : [];
  const list = raw.filter(allowedListing);
  const meta = { t: Date.now(), updated: lastUpdate(r), more: raw.length >= limit ? '1' : '0' };
  if (params.some(p => p[0] === 'count' && p[1] === 'true') && r.headers.get('X-Total-Count') != null) {
    const all = Number(r.headers.get('X-Total-Count')) || 0;
    meta.total = String(Math.max(0, all - await excludedCount(env, base, inKv)));
  }
  return { status: 200, copy: { body: JSON.stringify(pins ? list.map(pin) : list), meta } };
}

async function refresh(env, path, params, inKv) {
  const res = await live(env, path, params, inKv);
  if (res.copy) await writeCopy(env, keyOf(path, params), res.copy, inKv);
  return res;
}

function reply(copy, source) {
  const h = {
    'Content-Type': 'application/json',
    'Cache-Control': source === 'backup' ? 'no-store' : 'public, max-age=300',
    'X-SimplyRETS-Last-Update': copy.meta.updated || '',
    'X-Listings-Source': source,
  };
  if (copy.meta.total != null) h['X-Total-Count'] = copy.meta.total;
  if (copy.meta.more != null) h['X-Has-More'] = copy.meta.more;
  return new Response(copy.body, { status: 200, headers: h });
}

async function handle(url, env, ctx) {
  const m = url.pathname.match(/^\/properties(?:\/(\d{1,20}))?\/?$/);
  if (!m) return json({ error: 'Not found' }, 404);

  const path = m[1] ? '/properties/' + m[1] : '/properties';
  let params = [];
  if (!m[1]) {
    for (const [k, v] of url.searchParams) if (ALLOWED_PARAMS.has(k)) params.push([k, v]);
    const pins = url.searchParams.get('view') === 'pins';
    const asked = Math.floor(Number((params.find(p => p[0] === 'limit') || [])[1])) || 20;
    params = params.filter(p => p[0] !== 'limit');
    params.push(['limit', String(Math.max(1, Math.min(asked, pins ? PIN_PAGE : 50)))]);
    if (pins) {
      params.push(['view', 'pins']);
      if (!params.some(p => p[0] === 'offset')) params.push(['offset', '0']);
    }
  }

  const inKv = isMain(path, params);
  const saved = await readCopy(env, keyOf(path, params), inKv);
  if (saved && age(saved) < FRESH) return reply(saved, 'saved');
  if (saved && age(saved) < SOFT) {
    ctx.waitUntil(refresh(env, path, params, inKv).catch(() => {}));
    return reply(saved, 'saved');
  }

  try {
    const res = await live(env, path, params, inKv);
    if (!res.copy) return json({ error: res.status === 404 ? 'Not found' : 'Bad request' }, res.status);
    ctx.waitUntil(writeCopy(env, keyOf(path, params), res.copy, inKv));
    return reply(res.copy, 'live');
  } catch (e) {
    if (saved) return reply(saved, 'backup');
    return json({ error: 'Listings service is not answering', detail: e.message }, 503);
  }
}

export default {
  async fetch(request, env, ctx) {
    const origin = request.headers.get('Origin');
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors(origin) });
    if (request.method !== 'GET') return new Response('Method not allowed', { status: 405, headers: cors(origin) });

    let res;
    try {
      res = await handle(new URL(request.url), env, ctx);
    } catch (e) {
      console.error('Worker error: ' + (e && e.stack));
      res = json({ error: 'Server error' }, 500);
    }
    for (const [k, v] of Object.entries(cors(origin))) res.headers.set(k, v);
    return res;
  },

  // Runs on the cron trigger: refreshes the main search and one page of map pins each time.
  async scheduled(event, env, ctx) {
    let total = 0;
    try {
      const res = await refresh(env, '/properties', MAIN_LIST, true);
      total = Number(res.copy && res.copy.meta.total) || 0;
    } catch (e) { console.error('Scheduled list refresh failed: ' + e.message); }
    const pages = Math.max(1, Math.ceil(total / PIN_PAGE));
    const page = Math.floor(event.scheduledTime / (10 * MIN)) % pages;
    try { await refresh(env, '/properties', pinsAt(page * PIN_PAGE), true); }
    catch (e) { console.error('Scheduled pins refresh failed: ' + e.message); }
  },
};
