// These identifiers are public configuration, never credentials.
const code = import.meta.env.PUBLIC_GOATCOUNTER_CODE?.trim() || '';
if (code && !/^[a-z0-9][a-z0-9-]*$/.test(code)) {
  throw new Error('PUBLIC_GOATCOUNTER_CODE must be your GoatCounter site code, not a URL.');
}
export const analyticsURL = code ? `https://${code}.goatcounter.com` : '';
export const visitorAPI = (import.meta.env.PUBLIC_ANALYTICS_API_URL?.trim() || '').replace(/\/$/, '');
if (visitorAPI) {
  const url = new URL(visitorAPI);
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.search || url.hash || url.pathname !== '/') throw new Error('PUBLIC_ANALYTICS_API_URL must be an API origin, without a path or credentials.');
  if (url.protocol !== 'https:' && !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) throw new Error('The analytics API must use HTTPS.');
}
export const walineURL = (import.meta.env.PUBLIC_WALINE_SERVER_URL?.trim() || 'https://waline-for-astro.vercel.app').replace(/\/$/, '');
