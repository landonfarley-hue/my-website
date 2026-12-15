/**
 * SimplyRETS proxy for discoversiouxfallshomes.com (Cloudflare Worker)
 *
 * Why this exists: the website is a public static site on GitHub Pages, so the
 * SimplyRETS API key and secret can't live in its code. This small Worker holds
 * them as encrypted secrets and forwards only read-only listing requests.
 *
 * Secrets to set in Cloudflare (Settings > Variables and Secrets, type "Secret"):
 *   SR_KEY     your SimplyRETS API key
 *   SR_SECRET  your SimplyRETS API secret
 */

const ALLOWED_ORIGINS = [
  'https://discoversiouxfallshomes.com',
  'https://www.discoversiouxfallshomes.com',
  'https://landonfarley-hue.github.io',
];

// Only these query parameters are passed through to SimplyRETS.
// "idx" is deliberately left out, so the MLS's IDX opt-out rules always apply.
const ALLOWED_PARAMS = new Set([
  'q', 'status', 'type', 'subtype', 'cities', 'postalCodes', 'neighborhoods',
  'minprice', 'maxprice', 'minbeds', 'maxbeds', 'minbaths', 'maxbaths',
  'minarea', 'maxarea', 'minyear', 'maxyear', 'maxdom', 'sort', 'limit', 'offset',
  'lastId', 'include', 'agent', 'brokers',
]);

const EXPOSED = 'X-Total-Count, X-SimplyRETS-Last-Update, Link';

function cors(origin) {
  const ok = ALLOWED_ORIGINS.includes(origin) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin || '');
  return {
    'Access-Control-Allow-Origin': ok ? origin : ALLOWED_ORIGINS[0],
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
    'Access-Control-Expose-Headers': EXPOSED,
    'Vary': 'Origin',
  };
}

export default {
  async fetch(request, env, ctx) {
    const origin = request.headers.get('Origin');
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors(origin) });
    if (request.method !== 'GET') return new Response('Method not allowed', { status: 405, headers: cors(origin) });

    const url = new URL(request.url);
    // Allowed paths: /properties and /properties/{mlsId}
    const m = url.pathname.match(/^\/properties(?:\/(\d{1,20}))?\/?$/);
    if (!m) return new Response('Not found', { status: 404, headers: cors(origin) });

    const target = new URL('https://api.simplyrets.com/properties' + (m[1] ? '/' + m[1] : ''));
    for (const [k, v] of url.searchParams) if (ALLOWED_PARAMS.has(k)) target.searchParams.append(k, v);
    const limit = Number(target.searchParams.get('limit'));
    if (limit > 50) target.searchParams.set('limit', '50');

    const cache = caches.default;
    const cacheKey = new Request(target.toString());
    let res = await cache.match(cacheKey);
    if (!res) {
      const upstream = await fetch(target.toString(), {
        headers: {
          Authorization: 'Basic ' + btoa(env.SR_KEY + ':' + env.SR_SECRET),
          Accept: 'application/json',
        },
      });
      const headers = new Headers({ 'Content-Type': 'application/json', 'Cache-Control': upstream.ok ? 'public, max-age=300' : 'no-store' });
      for (const h of ['X-Total-Count', 'X-SimplyRETS-Last-Update', 'Link']) {
        const v = upstream.headers.get(h);
        if (v) headers.set(h, h === 'Link' ? v.replaceAll('https://api.simplyrets.com', url.origin) : v);
      }
      res = new Response(upstream.body, { status: upstream.status, headers });
      if (upstream.ok) ctx.waitUntil(cache.put(cacheKey, res.clone()));
    }
    const out = new Response(res.body, res);
    for (const [k, v] of Object.entries(cors(origin))) out.headers.set(k, v);
    return out;
  },
};
