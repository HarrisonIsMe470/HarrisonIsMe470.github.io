import { createHmac } from 'node:crypto';
import ipaddr from 'ipaddr.js';

export const writeEventSQL = `
WITH quota AS (
 INSERT INTO analytics_rate_limits(visitor_hash, minute, hits)
 VALUES ($1, date_trunc('minute', now()), 1)
 ON CONFLICT (visitor_hash, minute) DO UPDATE SET hits = analytics_rate_limits.hits + 1
 RETURNING hits
), accepted AS (
 INSERT INTO analytics_events(event_id, visitor_hash, path, device)
 SELECT $2::uuid, $1, $3, $4 FROM quota WHERE hits <= 120
 ON CONFLICT (event_id) DO NOTHING RETURNING visitor_hash
), visitor AS (
 INSERT INTO analytics_visitors(visitor_hash, country)
 SELECT visitor_hash, $5 FROM accepted
 ON CONFLICT (visitor_hash) DO NOTHING
), cleanup AS (
 DELETE FROM analytics_rate_limits WHERE minute < now() - interval '1 hour'
)
SELECT hits, (SELECT count(*)::int FROM accepted) AS accepted FROM quota`;

export function normalizePath(value) {
  if (typeof value !== 'string' || value.length > 500 || !value.startsWith('/') || value.startsWith('//')) return null;
  let path;
  try { path = decodeURIComponent(new URL(value, 'https://site.invalid').pathname); } catch { return null; }
  if (/[\x00-\x1f\x7f\\?#]/.test(path) || path.includes('//')) return null;
  path = path.replace(/\/+$/, '') + '/';
  // The discovery-only section is intentionally absent from public analytics.
  if (['/','/about/','/blog/','/projects/','/music/','/stats/','/account/'].includes(path)) return path;
  if (/^\/blog\/[^.][^?#]*\/$/.test(path) && !path.includes('/../') && !path.includes('/./')) return path;
  return null;
}

export function identity(ip, secret) {
  if (!ip || !ipaddr.isValid(ip)) return null;
  const canonical = ipaddr.process(ip).toString();
  return createHmac('sha256', secret).update(canonical).digest('hex');
}

export function deviceType(agent) {
  if (/ipad|tablet|android(?!.*mobile)/i.test(agent)) return 'tablet';
  if (/mobi|iphone|ipod/i.test(agent)) return 'mobile';
  if (/windows|macintosh|linux|cros/i.test(agent)) return 'desktop';
  return 'other';
}

export async function summary(query, days, path = '') {
  const end = new Date();
  const start = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth(), end.getUTCDate() - days + 1));
  const startISO = start.toISOString();
  // Repeatable-read snapshot: every chart agrees with the same database snapshot.
  // A single SQL statement also avoids a dozen serverless round trips.
  const rows = await query(`WITH selected AS (
    SELECT * FROM analytics_events WHERE created_at >= $1::timestamptz AND ($2 = '' OR path = $2)
  ) SELECT
  (SELECT json_build_object('views',count(*),'uniqueIPs',count(DISTINCT visitor_hash)) FROM selected) AS period,
  (SELECT json_build_object('views',count(*),'todayViews',count(*) FILTER (WHERE created_at >= date_trunc('day', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'),'since',min(created_at)) FROM analytics_events) AS lifetime,
  (SELECT count(*)::int FROM analytics_visitors) AS "totalIPs",
  COALESCE((SELECT json_agg(s ORDER BY s.date) FROM (
    SELECT to_char(created_at AT TIME ZONE 'UTC','YYYY-MM-DD') AS date, count(*)::int AS views, count(DISTINCT visitor_hash)::int AS "uniqueIPs"
    FROM selected GROUP BY 1) s),'[]') AS daily,
  COALESCE((SELECT json_agg(s ORDER BY s.views DESC,s.path) FROM (
    SELECT path,count(*)::int AS views,count(DISTINCT visitor_hash)::int AS "uniqueIPs" FROM selected GROUP BY path) s),'[]') AS pages,
  COALESCE((SELECT json_agg(s ORDER BY s."uniqueIPs" DESC,s.code) FROM (
    SELECT country AS code,count(*)::int AS "uniqueIPs" FROM analytics_visitors GROUP BY country) s),'[]') AS countries,
  COALESCE((SELECT json_agg(s) FROM (
    SELECT extract(isodow FROM created_at AT TIME ZONE 'UTC')::int-1 AS day,extract(hour FROM created_at AT TIME ZONE 'UTC')::int AS hour,count(*)::int AS views
    FROM selected GROUP BY 1,2) s),'[]') AS activity,
  COALESCE((SELECT json_agg(s ORDER BY s.views DESC) FROM (
    SELECT device,count(*)::int AS views FROM selected GROUP BY device) s),'[]') AS devices,
  COALESCE((SELECT json_agg(path ORDER BY path) FROM (SELECT DISTINCT path FROM analytics_events) p),'[]') AS paths`, [startISO,path]);
  const data = rows[0];
  const actual = new Map(data.daily.map(row => [row.date, row]));
  data.daily = Array.from({ length: days }, (_, i) => {
    const date = new Date(+start + i * 86400000).toISOString().slice(0,10);
    return actual.get(date) || { date, views: 0, uniqueIPs: 0 };
  });
  return { ...data, days, path, timezone: 'UTC', generatedAt: end.toISOString() };
}

export function createHandler({ query, env = process.env }) {
  return async function handle(request) {
    const headers = { 'Content-Type': 'application/json', 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store', Vary: 'Origin' };
    const origin = env.SITE_ORIGIN || 'https://chino520.xyz';
    const caller = request.headers.get('origin');
    if (caller === origin) Object.assign(headers, { 'Access-Control-Allow-Origin': origin });
    const response = (status, data) => new Response(status === 204 ? null : JSON.stringify(data), { status, headers });
    const url = new URL(request.url);
    if (caller && caller !== origin) return response(403, { error: 'Origin not allowed.' });
    if (request.method === 'OPTIONS') {
      Object.assign(headers, { 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type' });
      return response(204);
    }
    if (!env.DATABASE_URL || !env.ANALYTICS_SECRET || env.ANALYTICS_SECRET.length < 32) return response(503, { error: 'Analytics is not configured yet.' });
    try {
      if (url.pathname === '/api/stats' && request.method === 'GET') {
        const days = Number(url.searchParams.get('days') || 30);
        if (![7,30,90].includes(days)) return response(400, { error: 'Choose 7, 30 or 90 days.' });
        const inputPath = url.searchParams.get('path');
        const path = inputPath ? normalizePath(inputPath) : '';
        if (path === null) return response(400, { error: 'Invalid page.' });
        const data = await summary(query, days, path);
        headers['Cache-Control'] = 'public, max-age=30, s-maxage=60';
        return response(200, data);
      }
      if (url.pathname !== '/api/collect' || request.method !== 'POST') return response(405, { error: 'Method not allowed.' });
      if (caller !== origin) return response(403, { error: 'Origin required.' });
      if (request.headers.get('dnt') === '1' || request.headers.get('sec-gpc') === '1') return response(204);
      const agent = request.headers.get('user-agent') || '';
      if (/bot|crawler|spider|headless|preview|curl|wget/i.test(agent)) return response(204);
      if (!request.headers.get('content-type')?.startsWith('application/json')) return response(415, { error: 'JSON required.' });
      if (Number(request.headers.get('content-length')) > 2048) return response(413, { error: 'Request too large.' });
      const reader = request.body?.getReader();
      let raw = '', bytes = 0;
      if (reader) {
        const decoder = new TextDecoder();
        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          bytes += value.byteLength;
          if (bytes > 2048) { await reader.cancel(); return response(413, { error: 'Request too large.' }); }
          raw += decoder.decode(value, { stream: true });
        }
        raw += decoder.decode();
      }
      let body;
      try { body = JSON.parse(raw); } catch { return response(400, { error: 'Invalid JSON.' }); }
      const path = normalizePath(body?.path);
      if (!path || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(body?.id)) return response(400, { error: 'Invalid event.' });
      // Only trust geolocation and client-IP headers injected by the Vercel edge.
      if (env.VERCEL !== '1') return response(503, { error: 'Collection requires the Vercel edge.' });
      const ip = request.headers.get('x-vercel-forwarded-for') || request.headers.get('x-forwarded-for');
      const visitor = identity(ip?.trim(), env.ANALYTICS_SECRET);
      if (!visitor) return response(400, { error: 'Client address unavailable.' });
      const inputCountry = request.headers.get('x-vercel-ip-country') || '';
      const country = /^[A-Z]{2}$/.test(inputCountry) ? inputCountry : 'ZZ';
      const [result] = await query(writeEventSQL, [visitor, body.id, path, deviceType(agent), country]);
      if (result.hits > 120) return response(429, { error: 'Please slow down.' });
      return response(204);
    } catch {
      // No request body, IP, token, or connection string in public errors/logs.
      return response(503, { error: 'Analytics is temporarily unavailable.' });
    }
  };
}
