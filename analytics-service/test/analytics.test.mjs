import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { createHandler, identity, normalizePath } from '../lib/analytics.mjs';

let db, handle;
const env = { DATABASE_URL: 'test', ANALYTICS_SECRET: 'test-secret-that-is-at-least-32-characters', SITE_ORIGIN: 'https://chino520.xyz', VERCEL: '1' };
const agent = 'Mozilla/5.0 (Macintosh; Intel Mac OS X) AppleWebKit Safari/605.1.15';
const collect = (body = {}, extra = {}) => handle(new Request('https://analytics.test/api/collect', {
  method: 'POST', headers: { origin: env.SITE_ORIGIN, 'content-type':'application/json', 'user-agent':agent, 'x-vercel-forwarded-for':'203.0.113.8', 'x-vercel-ip-country':'AU', ...extra },
  body: JSON.stringify({ id:randomUUID(), path:'/', ...body }),
}));
const stats = async (query = '') => { const response = await handle(new Request(`https://analytics.test/api/stats${query}`)); assert.equal(response.status,200); return response.json(); };
before(async () => {
  db = new PGlite(); await db.exec(await readFile(new URL('../schema.sql',import.meta.url),'utf8'));
  handle = createHandler({ query:async (sql, params) => (await db.query(sql,params)).rows, env });
});
after(async () => { await db.close(); });
beforeEach(async () => { await db.exec('TRUNCATE analytics_events,analytics_visitors,analytics_rate_limits'); });

test('IP canonicalization and paths exclude queries, secrets, and private routes', () => {
  assert.equal(identity('203.0.113.8',env.ANALYTICS_SECRET),identity('::ffff:203.0.113.8',env.ANALYTICS_SECRET));
  assert.equal(identity('2001:0db8:0:0:0:0:0:1',env.ANALYTICS_SECRET),identity('2001:db8::1',env.ANALYTICS_SECRET));
  assert.notEqual(identity('203.0.113.8','other'),identity('203.0.113.8',env.ANALYTICS_SECRET));
  assert.equal(identity('not-an-ip',env.ANALYTICS_SECRET),null);
  assert.equal(normalizePath('/about/?token=private#private'),'/about/');
  assert.equal(normalizePath('/blog/Deploying-Hexo-on-GitHub-using-Arch%20Linux/'),'/blog/Deploying-Hexo-on-GitHub-using-Arch Linux/');
  for (const path of ['/time-machine/','//evil.test/','https://evil.test','/api/token','/blog/%00x']) assert.equal(normalizePath(path),null);
});
test('records views, deduplicates IPs and event retries, preserves first country, exposes aggregates only', async () => {
  const id = randomUUID();
  assert.equal((await collect({id})).status,204);
  assert.equal((await collect({id})).status,204);
  assert.equal((await collect({path:'/about/?token=secret',ip:'1.1.1.1',country:'US'},{'x-vercel-forwarded-for':'::ffff:203.0.113.8','x-vercel-ip-country':'NZ'})).status,204);
  assert.equal((await collect({path:'/about/'},{'x-vercel-forwarded-for':'2001:db8::1','x-vercel-ip-country':'US'})).status,204);
  const data = await stats();
  assert.equal(data.lifetime.views,3); assert.equal(data.totalIPs,2); assert.equal(data.period.uniqueIPs,2);
  assert.equal(data.daily.length,30); assert.equal(data.daily.at(-1).views,3);
  assert.deepEqual(data.countries,[{code:'AU',uniqueIPs:1},{code:'US',uniqueIPs:1}]);
  assert.deepEqual(data.paths,['/','/about/']);
  assert.equal(data.devices[0].device,'desktop');
  for (const secret of ['203.0.113','2001:db8','visitor_hash','user-agent','token','secret']) assert(!JSON.stringify(data).includes(secret));
  const filtered = await stats('?days=7&path=%2Fabout%2F');
  assert.equal(filtered.period.views,2);assert.equal(filtered.lifetime.views,3);assert.equal(filtered.totalIPs,2);
});
test('date windows are zero filled and lifetime metrics stay all-time', async () => {
  const id=randomUUID(); await collect({id});
  await db.query("UPDATE analytics_events SET created_at = (date_trunc('day', now() AT TIME ZONE 'UTC') - interval '8 days') AT TIME ZONE 'UTC' WHERE event_id=$1",[id]);
  const data=await stats('?days=7');
  assert.equal(data.lifetime.views,1);assert.equal(data.lifetime.todayViews,0);assert.equal(data.period.views,0);
  assert.equal(data.daily.length,7);assert(data.daily.every(row=>row.views===0 && row.uniqueIPs===0));
  assert.equal((await stats('?days=30')).period.views,1);
});
test('rate limit is stored in PostgreSQL and prevents rejected visitors or events', async () => {
  const hash=identity('203.0.113.8',env.ANALYTICS_SECRET);
  await db.query("INSERT INTO analytics_rate_limits VALUES ($1,date_trunc('minute',now()),120)",[hash]);
  assert.equal((await collect()).status,429);
  const data=await stats();assert.equal(data.totalIPs,0);assert.equal(data.lifetime.views,0);
});
test('unknown geolocation is counted separately and forged body locations are ignored', async () => {
  await collect({country:'US'}, {'x-vercel-ip-country':''});
  assert.deepEqual((await stats()).countries,[{code:'ZZ',uniqueIPs:1}]);
});
test('origin, platform, input, bot and privacy rules fail safely', async () => {
  assert.equal((await collect({}, {origin:'https://evil.test'})).status,403);
  assert.equal((await collect({}, {origin:''})).status,403);
  assert.equal((await collect({}, {'content-type':'text/plain'})).status,415);
  assert.equal((await collect({path:'/time-machine/'})).status,400);
  assert.equal((await collect({path:'/blog/'+'x'.repeat(2100)})).status,413);
  assert.equal((await collect({}, {'x-vercel-forwarded-for':'garbage'})).status,400);
  for (const header of [{dnt:'1'},{'sec-gpc':'1'},{'user-agent':'Googlebot'}]) assert.equal((await collect({},header)).status,204);
  assert.equal((await stats()).lifetime.views,0);
  const noPlatform = createHandler({query:()=>assert.fail('no query expected'),env:{...env,VERCEL:''}});
  assert.equal((await noPlatform(new Request('https://analytics.test/api/collect',{method:'POST',headers:{origin:env.SITE_ORIGIN,'content-type':'application/json'},body:JSON.stringify({id:randomUUID(),path:'/'})}))).status,503);
  const noConfig = createHandler({query:()=>assert.fail('no query expected'),env:{}});
  assert.equal((await noConfig(new Request('https://analytics.test/api/stats'))).status,503);
  assert.equal((await handle(new Request('https://analytics.test/api/stats?days=999'))).status,400);
  const cors=await handle(new Request('https://analytics.test/api/stats',{headers:{origin:env.SITE_ORIGIN}}));
  assert.equal(cors.headers.get('access-control-allow-origin'),env.SITE_ORIGIN);
});
