import { geoNaturalEarth1, geoPath, type GeoPermissibleObjects } from 'd3-geo';
import world from '../data/world-countries.json';

type Daily = { date: string; views: number; uniqueIPs: number };
type Country = { code: string; uniqueIPs: number };
type Stats = {
  demo?: boolean;
  days: number; path: string; generatedAt: string;
  lifetime: { views: number; todayViews: number; since: string | null };
  totalIPs: number; period: { views: number; uniqueIPs: number };
  daily: Daily[]; countries: Country[]; paths: string[];
  pages: { path: string; views: number; uniqueIPs: number }[];
  devices: { device: string; views: number }[];
  activity: { day: number; hour: number; views: number }[];
};
const format = new Intl.NumberFormat('en');
const names = new Intl.DisplayNames(['en'], { type: 'region' });
const n = (value: number) => format.format(value);
const countryName = (code: string) => !/^[A-Z]{2}$/.test(code) || code === 'ZZ' || code === 'XX' ? 'Unknown location' : names.of(code) || code;
const knownCountry = (code: string) => !['ZZ', 'XX'].includes(code);
const node = (tag: string, text = '', className = '') => {
  const el = document.createElement(tag); el.textContent = text; el.className = className; return el;
};
function svgNode(tag: string, attributes: Record<string, string | number> = {}, text = '') {
  const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [key, value] of Object.entries(attributes)) el.setAttribute(key, String(value));
  el.textContent = text; return el;
}

function setup() {
  const root = document.querySelector<HTMLElement>('[data-visitors]');
  if (!root || root.dataset.ready) return;
  root.dataset.ready = 'true';
  const q = <T extends HTMLElement = HTMLElement>(selector: string) => root.querySelector<T>(selector)!;
  const status = q('[data-status]'), retry = q<HTMLButtonElement>('[data-retry]');
  const select = q<HTMLSelectElement>('[data-page]'), exportButton = q<HTMLButtonElement>('[data-export]');
  let days = 30, current: Stats | null = null, pending: AbortController | null = null, alive = true;
  const endpoint = root.dataset.api;

  function drawMap(countries: Country[], available: boolean) {
    const target = q('[data-map]'); target.replaceChildren();
    const counts = new Map(countries.map(row => [row.code, row.uniqueIPs]));
    const maximum = Math.max(1, ...countries.map(row => row.uniqueIPs));
    const projection = geoNaturalEarth1().fitExtent([[8, 8], [792, 408]], { type: 'Sphere' });
    const path = geoPath(projection);
    const svg = svgNode('svg', { viewBox: '0 0 800 416', role: 'group', 'aria-label': 'World map of all-time unique IP addresses by country' });
    svg.append(svgNode('path', { d: path({ type: 'Sphere' }) || '', class: 'world-ocean' }));
    const paths = new Map<string, SVGElement[]>();
    const choose = (code: string) => {
      svg.querySelectorAll('.selected').forEach(el => el.classList.remove('selected'));
      paths.get(code)?.forEach(el => el.classList.add('selected'));
      q('[data-map-detail]').textContent = available ? `${countryName(code)} · ${n(counts.get(code) || 0)} unique IPs, all time` : 'The map will show country totals once collection is connected.';
    };
    for (const feature of world.features) {
      const code = feature.properties.code, count = counts.get(code) || 0;
      const shape = svgNode('path', { d: path(feature as unknown as GeoPermissibleObjects) || '', class: 'world-country', 'data-country': code });
      if (count) {
        shape.style.fill = `hsl(44 48% ${24 + 39 * Math.log1p(count) / Math.log1p(maximum)}%)`;
        shape.setAttribute('tabindex', '0'); shape.setAttribute('role', 'button');
        shape.setAttribute('aria-label', `${countryName(code)}: ${n(count)} unique IPs`);
      }
      shape.append(svgNode('title', {}, available ? `${feature.properties.name}: ${n(count)} unique IPs` : feature.properties.name));
      shape.addEventListener('click', () => choose(code));
      shape.addEventListener('focus', () => choose(code));
      shape.addEventListener('keydown', event => { if (['Enter',' '].includes((event as KeyboardEvent).key)) { event.preventDefault(); choose(code); } });
      paths.set(code, [...paths.get(code) || [], shape]); svg.append(shape);
    }
    target.append(svg);
    const list = q('[data-country-list]'); list.replaceChildren();
    for (const row of countries.filter(c => knownCountry(c.code))) {
      const li = node('li'), button = document.createElement('button'); button.type = 'button';
      button.append(node('span', countryName(row.code)), node('strong', n(row.uniqueIPs)));
      button.addEventListener('click', () => choose(row.code)); li.append(button); list.append(li);
    }
    if (!list.childElementCount) list.append(node('li', available ? 'No known countries recorded yet.' : 'Waiting for live country data.'));
    const unknown = countries.filter(c => !knownCountry(c.code)).reduce((sum, c) => sum + c.uniqueIPs, 0);
    q('[data-unknown]').textContent = `${available ? n(unknown) : '—'} IPs have an unknown location. Small territories may appear only in the list.`;
  }

  function drawTrend(data: Stats) {
    const container = q('[data-trend]'); container.replaceChildren(); container.classList.remove('chart-placeholder');
    const width = 800, height = 255, left = 48, top = 20, plotWidth = 738, plotHeight = 195;
    const maximum = Math.max(1, Math.ceil(Math.max(0, ...data.daily.map(row => row.views)) / 4)) * 4;
    const step = plotWidth / data.daily.length;
    const y = (value: number) => top + plotHeight * (1 - value / maximum);
    const svg = svgNode('svg', { viewBox: `0 0 ${width} ${height}`, role: 'group', 'aria-label': 'Daily page views and unique IPs; full values in the table below' });
    for (let i = 0; i <= 4; i++) {
      const value = maximum * i / 4, position = y(value);
      svg.append(svgNode('line', { x1: left, x2: width - 14, y1: position, y2: position, class: 'chart-grid' }));
      svg.append(svgNode('text', { x: left - 8, y: position + 4, 'text-anchor': 'end', class: 'chart-axis' }, n(Math.ceil(value))));
    }
    const points: string[] = [];
    data.daily.forEach((row, i) => {
      const x = left + step * i, center = x + step / 2;
      svg.append(svgNode('rect', { x: x + step * .15, y: y(row.views), width: step * .7, height: top + plotHeight - y(row.views), rx: 2, class: 'trend-bar' }));
      points.push(`${center},${y(row.uniqueIPs)}`);
      if (i === 0 || i === data.daily.length - 1 || i % Math.ceil(data.daily.length / 6) === 0) svg.append(svgNode('text', { x: center, y: 242, 'text-anchor': 'middle', class: 'chart-axis' }, row.date.slice(5)));
    });
    svg.append(svgNode('polyline', { points: points.join(' '), class: 'trend-line' }));
    data.daily.forEach((row, i) => {
      const label = `${row.date} · ${n(row.views)} page views · ${n(row.uniqueIPs)} unique IPs`;
      const hit = svgNode('rect', { x: left + step * i, y: top, width: step, height: plotHeight, class: 'trend-hit', tabindex: 0, role: 'img', 'aria-label': label });
      const reveal = () => { q('[data-trend-detail]').textContent = label; };
      hit.addEventListener('focus', reveal); hit.addEventListener('pointerenter', reveal); hit.addEventListener('click', reveal);
      hit.append(svgNode('title', {}, label)); svg.append(hit);
    });
    container.append(svg);
    if (!data.period.views) container.append(node('p', 'No recorded visits in this selection.', 'chart-empty'));
    const tbody = q('[data-daily-table]'); tbody.replaceChildren();
    for (const row of data.daily) { const tr = node('tr'); for (const text of [row.date,n(row.views),n(row.uniqueIPs)]) tr.append(node('td', text)); tbody.append(tr); }
  }

  function drawPages(data: Stats) {
    const container = q('[data-pages]'); container.replaceChildren(); container.classList.remove('chart-placeholder');
    const maximum = Math.max(1, ...data.pages.map(row => row.views));
    for (const row of data.pages) {
      const item = node('div', '', 'page-rank'), label = node('div', '', 'page-rank-label');
      const link = document.createElement('a'); link.textContent = row.path; link.href = encodeURI(row.path);
      label.append(link, node('strong', n(row.views)));
      const track = node('div', '', 'rank-track'), fill = node('span'); fill.style.width = `${100 * row.views / maximum}%`; track.append(fill);
      item.append(label, track, node('small', `${n(row.uniqueIPs)} unique IPs · ${data.period.views ? (100 * row.views / data.period.views).toFixed(1) : 0}% of selected views`)); container.append(item);
    }
    if (!data.pages.length) container.append(node('p', 'No page activity in this selection.'));
  }

  function drawDevices(data: Stats) {
    const container = q('[data-devices]'); container.replaceChildren(); container.classList.remove('chart-placeholder');
    const colors: Record<string, string> = { desktop: '#c4a957', mobile: '#71b5ad', tablet: '#9995bd', other: '#8a939e' };
    const ring = node('div', '', 'device-ring'), center = node('div');
    center.append(node('strong', n(data.period.views)), node('small', 'page views')); ring.append(center);
    let previous = 0;
    const stops = data.devices.map(row => { const next = previous + row.views / Math.max(1, data.period.views) * 100; const stop = `${colors[row.device] || colors.other} ${previous}% ${next}%`; previous = next; return stop; });
    ring.style.background = stops.length ? `conic-gradient(${stops.join(',')})` : 'var(--line)'; ring.setAttribute('aria-hidden', 'true');
    const legend = node('ul', '', 'device-legend');
    for (const row of data.devices) {
      const li = node('li'), swatch = node('i'); swatch.style.background = colors[row.device] || colors.other;
      li.append(swatch, node('span', row.device), node('strong', `${n(row.views)} · ${(100 * row.views / Math.max(1, data.period.views)).toFixed(1)}%`)); legend.append(li);
    }
    if (!data.devices.length) legend.append(node('li', 'No device activity yet.'));
    container.append(ring, legend);
  }

  function drawHeatmap(activity: Stats['activity']) {
    const grid = q('[data-heatmap]'); grid.replaceChildren();
    const counts = new Map(activity.map(row => [`${row.day}:${row.hour}`, row.views]));
    const max = Math.max(1, ...activity.map(row => row.views));
    const weekdays = ['Mon','Tue','Wed','Thu','Fri','Sat','Sun'];
    grid.append(node('span'));
    for (let hour = 0; hour < 24; hour++) grid.append(node('span', hour % 3 === 0 ? String(hour).padStart(2,'0') : '', 'heat-hour'));
    const buttons: HTMLButtonElement[] = [];
    for (let day = 0; day < 7; day++) {
      grid.append(node('span', weekdays[day], 'heat-day'));
      for (let hour = 0; hour < 24; hour++) {
        const count = counts.get(`${day}:${hour}`) || 0, button = document.createElement('button'); button.type = 'button';
        const label = `${weekdays[day]}, ${String(hour).padStart(2,'0')}:00–${String(hour).padStart(2,'0')}:59 UTC · ${n(count)} page views`;
        button.setAttribute('aria-label', label); button.title = label; button.tabIndex = buttons.length ? -1 : 0;
        if (count) button.style.background = `hsl(44 48% ${22 + 40 * count / max}%)`;
        const reveal = () => { q('[data-heatmap-detail]').textContent = label; };
        button.addEventListener('focus', reveal); button.addEventListener('pointerenter', reveal); button.addEventListener('click', reveal);
        const index = buttons.length;
        button.addEventListener('keydown', event => {
          const offsets: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -24, ArrowDown: 24 };
          const delta = offsets[event.key];
          if (!delta) return;
          event.preventDefault(); const next = buttons[Math.max(0,Math.min(167,index + delta))]; button.tabIndex = -1; next.tabIndex = 0; next.focus();
        });
        buttons.push(button); grid.append(button);
      }
    }
  }

  function render(data: Stats) {
    q('[data-today]').textContent = n(data.lifetime.todayViews); q('[data-total]').textContent = n(data.lifetime.views);
    q('[data-ips]').textContent = n(data.totalIPs); q('[data-countries]').textContent = n(data.countries.filter(row => knownCountry(row.code)).length);
    q('[data-since]').textContent = data.lifetime.since ? `Since ${new Date(data.lifetime.since).toISOString().slice(0,10)}` : 'No visits recorded yet';
    q('[data-period]').textContent = `${n(data.period.views)} views · ${n(data.period.uniqueIPs)} unique IPs in ${data.days} days`;
    const selection = select.value;
    select.replaceChildren(new Option('All pages',''), ...data.paths.map(path => new Option(path,path)));
    select.value = selection;
    drawTrend(data); drawMap(data.countries, true); drawPages(data); drawDevices(data); drawHeatmap(data.activity);
    exportButton.disabled = false;
  }

  async function load() {
    if (!endpoint) return;
    pending?.abort(); const controller = new AbortController(); pending = controller;
    root!.setAttribute('aria-busy','true'); retry.hidden = true; status.textContent = 'Updating statistics…';
    exportButton.disabled = true;
    const timeout = setTimeout(() => controller.abort(), 15000);
    try {
      const url = new URL(`${endpoint}/api/stats`); url.searchParams.set('days',String(days)); if (select.value) url.searchParams.set('path',select.value);
      const response = await fetch(url, { signal: controller.signal, credentials: 'omit' });
      if (!response.ok) throw new Error(response.status === 503 ? 'The analytics service is not ready yet.' : 'Statistics could not be loaded.');
      const data = await response.json() as Stats;
      if (!data.lifetime || !data.period || ![data.daily,data.countries,data.pages,data.paths,data.devices,data.activity].every(Array.isArray)) throw new Error('The analytics response was incomplete.');
      if (!alive || pending !== controller) return;
      current = data; render(data); root!.removeAttribute('data-stale');
      status.textContent = data.demo ? 'LOCAL TEST DATA — not live website traffic' : `Updated ${new Date(data.generatedAt).toLocaleTimeString()} · UTC dates · Public aggregate data`;
    } catch (error) {
      if (!alive || pending !== controller) return;
      root!.setAttribute('data-stale','true');
      status.textContent = `${error instanceof Error && error.name !== 'AbortError' ? error.message : 'The analytics request timed out.'}${current ? ' Charts below show the last successful selection.' : ''}`;
      retry.hidden = false;
    } finally { clearTimeout(timeout); if (alive && pending === controller) root!.removeAttribute('aria-busy'); }
  }
  root.querySelectorAll<HTMLButtonElement>('[data-days]').forEach(button => button.addEventListener('click', () => {
    days = Number(button.dataset.days); root.querySelectorAll('[data-days]').forEach(el => el.setAttribute('aria-pressed', String(el === button))); void load();
  }));
  select.addEventListener('change', () => void load()); retry.addEventListener('click', () => void load());
  exportButton.addEventListener('click', () => {
    if (!current) return;
    const csv = ['date_utc,page_views,unique_ips', ...current.daily.map(row => `${row.date},${row.views},${row.uniqueIPs}`)].join('\r\n');
    const url = URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8'}));
    const link = document.createElement('a'); link.href = url; link.download = `visitors-${current.days}-days-${current.daily.at(-1)?.date}.csv`; link.click(); setTimeout(() => URL.revokeObjectURL(url),1000);
  });
  drawMap([],false); drawHeatmap([]); void load();
  document.addEventListener('astro:before-swap', () => { alive = false; pending?.abort(); }, { once:true });
}
setup(); document.addEventListener('astro:page-load',setup);
