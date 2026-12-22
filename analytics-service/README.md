# Public visitor analytics · Vercel + Neon

This independent service collects page views for the static GitHub Pages website and returns **public aggregates**. It does not share the Waline API or change the Time Machine backend.

## Deploy

1. Push `analytics-service/` together with the frontend changes to GitHub.
2. In Vercel, import the same GitHub repository as a **new project**, e.g. `harrison-analytics`. Set **Root Directory** to `analytics-service`, Framework Preset to **Other**, and Node to 24. The included `vercel.json` serves `public/` and the two functions under `api/`; no Astro build runs here.
3. Create a Neon database/branch for analytics, or use an existing database with a dedicated role. In Neon's SQL Editor, run [schema.sql](schema.sql). This adds only `analytics_*` tables; it does not modify Waline tables. Alternatively, set `DATABASE_URL` locally and run `npm ci && npm run db:setup` in this directory. `node --env-file=.env scripts/setup.mjs` supports an ignored local env file.
4. Add these **server-only** environment variables in the new Vercel project:

   | Variable | Value |
   | --- | --- |
   | `DATABASE_URL` | Neon PostgreSQL connection string, with TLS; keep it private. |
   | `ANALYTICS_SECRET` | A random stable secret of at least 32 characters. Generate locally with `openssl rand -hex 32`. |
   | `SITE_ORIGIN` | `https://chino520.xyz` (no trailing slash). |

5. Deploy and make this production API accessible to website visitors. Vercel Deployment Protection must not block the production `/api/collect` and `/api/stats` endpoints.
6. Set the GitHub repository **Actions variable** `PUBLIC_ANALYTICS_API_URL` to the new production origin, e.g. `https://harrison-analytics.vercel.app` (use the actual assigned URL). Rebuild/redeploy GitHub Pages. Do **not** put the database string or HMAC secret in any `PUBLIC_*` variable.
7. Open `/stats/`, visit a few public pages, then reload statistics after about a minute. Check Vercel function status without publishing request headers or secrets. Test a second network/IP, not just a second tab, to verify IP deduplication.

Without a configured API, the website shows an explicit disconnected state rather than sample numbers. The repository does not contain a working production API URL or credentials. Creating these files does not provision Vercel or Neon automatically.

## What is counted

- One page view for an initial page load, a move to a different pathname through Astro navigation, or a restored bfcache document. The initial Astro page-load event does not double count. Ordinary refreshes count again. Query/hash-only changes do not count as another page.
- New event UUIDs distinguish real loads; resubmission of an existing event UUID is idempotent.
- A lifetime unique IP is a normalized IPv4/IPv6 address HMAC-SHA256 with `ANALYTICS_SECRET`. IPv4-mapped IPv6 is normalized to IPv4. This is a **pseudonymous persistent identifier**, not an anonymous person count. Raw IPs, full user-agents, query strings, referrers, and page contents are not stored in these tables.
- Vercel supplies client IP and country headers. The collector refuses collection outside Vercel; do not place another proxy in front without reviewing its trust/IP behavior. Vercel and Neon may keep their own operational logs independently of this application.
- Country counts are all-time and assign each IP to the country of its **first recorded visit**. Missing locations use `ZZ`; the unknown bucket is included in total IPs but excluded from the countries KPI. Countries plus unknown sum to total IPs. Some tiny territories are in the ranking but not the low-resolution map.
- Daily boundaries, weekdays, and hours are UTC. Date/page filters affect daily trends, page ranking, device share, and the heatmap. The four overview cards and world map always show all-time/site-wide values (except the explicitly labeled UTC today card).
- No account, cookie, or browser fingerprint is needed. Account routes send only `/account/`, never callback tokens. `/time-machine/`, errors, assets, and API paths are not collected; old redirect pages lead to their canonical public routes.
- DNT/GPC requests and common bot user-agents are ignored. These filters and ad blockers mean totals are **recorded traffic**, not complete server access logs. Shared IPs undercount people; dynamic IPs and VPNs can overcount them.
- This cannot recover historical visits. Existing GoatCounter totals are not merged because its session definition differs from persistent IP deduplication.

## API and storage

- `POST /api/collect`: `{ "id": "UUIDv4", "path": "/about/" }`; requires the configured Origin and JSON. Returns 204 on success/ignored bot, 400 for invalid inputs, 403 for an invalid Origin, 413 for bodies over 2 KB, 429 over 120 events/IP/minute, and 503 when unconfigured/unavailable.
- `GET /api/stats?days=30&path=/about/`: public totals, daily rows, paths, country counts, device categories, and weekday/hour counts. `days` is 7, 30, or 90; omit `path` for all pages. No hashes or per-visitor records are returned. Responses can be cached for up to 60 seconds at the edge.
- Tables retain pseudonymous events and IP identifiers indefinitely to provide all-time metrics. Changing the secret resets identity matching and inflates lifetime counts; keep it stable and backed up with the database. Decide on a retention/aggregation policy before expanding beyond personal-site traffic.
- The database enforces event deduplication and per-minute rate limits atomically. Origin validation and rate limits are basic abuse controls, not proof of a human visit; forged traffic from non-browser clients can still inflate analytics. Vercel Firewall can add stronger controls.
- Rate-limit rows older than one hour are removed on subsequent collection. Indexes cover date, page/date and visitor/date queries. This implementation is intended for a small personal site; review aggregation and query costs if event volume grows substantially.

## Verification

```bash
npm ci
npm test
# From repository root:
node --test tests/visitor-tracker.test.mjs
npm run build
```

Backend tests execute the schema and SQL against a local PGlite PostgreSQL engine; they do not contact Neon or send live traffic. Coverage includes IPv4/IPv6 deduplication, event retries, country assignment, UTC/date/page filters, zero-filled days, public response fields, privacy preferences, origin validation, unavailable service, and persisted rate limits.

For a clearly labeled **local-only** chart fixture, run `node scripts/preview.mjs` in this directory, build Astro with `PUBLIC_ANALYTICS_API_URL=http://localhost:8789`, and preview the build. The fixture uses an in-memory test database and never writes production data. Stop it with Ctrl+C. Rebuild without the temporary URL before deploying.

## References

- [Vercel request headers](https://vercel.com/docs/headers/request-headers)
- [Neon serverless driver](https://github.com/neondatabase/serverless)
- [Natural Earth terms](https://www.naturalearthdata.com/about/terms-of-use/) — public-domain 1:110m country boundaries. `src/data/world-countries.json` is a reduced copy of [the upstream GeoJSON](https://github.com/nvkelso/natural-earth-vector/blob/master/geojson/ne_110m_admin_0_countries.geojson), retaining geometry, `NAME_EN`, and `ISO_A2_EH`. Country boundaries are a visualization, not a political statement.
