import dns from 'node:dns/promises';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';

const MAX_BYTES = 128 * 1024;
const TIMEOUT_MS = 7000;
const MAX_REDIRECTS = 3;

export function isPublicAddress(address) {
  const normalized = address.toLowerCase().replace(/^::ffff:/, '');
  if (net.isIPv4(normalized)) {
    const [a, b] = normalized.split('.').map(Number);
    return !(a === 0 || a === 10 || a === 127 || a >= 224 ||
      (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 0) ||
      (a === 192 && b === 168) || (a === 198 && (b === 18 || b === 19)) ||
      (a === 198 && b === 51) || (a === 203 && b === 0));
  }
  if (!net.isIPv6(normalized)) return false;
  return /^[23]/.test(normalized) &&
    !normalized.startsWith('2001:db8:') && !normalized.startsWith('2001:20:');
}

export function parseManifestUrl(value) {
  let url;
  try { url = new URL(value); } catch { return null; }
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password ||
      (url.port && url.port !== (url.protocol === 'https:' ? '443' : '80')) ||
      url.hash || !/\/manifest\.json$/i.test(url.pathname) || url.hostname === 'localhost' ||
      !url.hostname.includes('.') || (net.isIP(url.hostname) && !isPublicAddress(url.hostname))) return null;
  return url;
}

async function fetchPublic(url) {
  const addresses = await dns.lookup(url.hostname, { all: true, verbatim: true });
  if (!addresses.length || addresses.some(({ address }) => !isPublicAddress(address))) {
    throw new Error('unavailable');
  }
  const address = addresses[0].address;
  const client = url.protocol === 'https:' ? https : http;
  return new Promise((resolve, reject) => {
    const request = client.request({
      protocol: url.protocol,
      hostname: address,
      port: url.protocol === 'https:' ? 443 : 80,
      path: `${url.pathname}${url.search}`,
      method: 'GET',
      servername: url.hostname,
      headers: { host: url.host, accept: 'application/json' },
      timeout: TIMEOUT_MS,
      agent: false,
    }, response => {
      if ([301, 302, 303, 307, 308].includes(response.statusCode)) {
        response.resume();
        resolve({ status: response.statusCode, location: response.headers.location });
        return;
      }
      const chunks = [];
      let length = 0;
      response.on('data', chunk => {
        length += chunk.length;
        if (length > MAX_BYTES) request.destroy(new Error('too_large'));
        else chunks.push(chunk);
      });
      response.on('end', () => resolve({ status: response.statusCode, body: Buffer.concat(chunks).toString('utf8') }));
    });
    request.on('timeout', () => request.destroy(new Error('timeout')));
    request.on('error', reject);
    request.end();
  });
}

async function inspectAddon(value) {
  let url = parseManifestUrl(value);
  if (!url) return { status: 'invalid', message: 'The saved manifest address is invalid.' };
  for (let redirects = 0; redirects <= MAX_REDIRECTS; redirects += 1) {
    const result = await fetchPublic(url);
    if ([301, 302, 303, 307, 308].includes(result.status)) {
      if (!result.location || redirects === MAX_REDIRECTS) break;
      url = parseManifestUrl(new URL(result.location, url).href);
      if (!url) return { status: 'invalid', message: 'The manifest redirected to an unsupported address.' };
      continue;
    }
    if ([404, 410].includes(result.status)) return { status: 'inactive', message: 'The manifest is no longer available.' };
    if (result.status < 200 || result.status >= 300) return { status: 'unknown', message: 'The host did not confirm the addon status.' };
    let manifest;
    try { manifest = JSON.parse(result.body); } catch { return { status: 'invalid', message: 'The address did not return a valid addon manifest.' }; }
    if (!manifest || typeof manifest.id !== 'string' || !manifest.id.trim() ||
        typeof manifest.name !== 'string' || !manifest.name.trim() || typeof manifest.version !== 'string') {
      return { status: 'invalid', message: 'The address no longer returns a valid addon manifest.' };
    }
    return { status: 'active', message: 'The addon manifest is responding.' };
  }
  return { status: 'unknown', message: 'The addon status could not be confirmed.' };
}

export default async function handler(request, response) {
  response.setHeader('Cache-Control', 'no-store');
  response.setHeader('Content-Type', 'application/json; charset=utf-8');
  if (request.method !== 'GET') {
    response.setHeader('Allow', 'GET');
    return response.status(405).json({ status: 'unknown', message: 'Use GET to check an addon.' });
  }
  const slug = request.query?.slug;
  if (typeof slug !== 'string' || !/^[a-z0-9][a-z0-9-]{0,199}$/.test(slug)) {
    return response.status(400).json({ status: 'unknown', message: 'A listed addon is required.' });
  }
  try {
    // Resolve only published CMS records: this endpoint is not a public URL proxy.
    const query = new URLSearchParams({ 'filters[sulg][$eq]': slug, status: 'published', 'pagination[pageSize]': '1' });
    const record = await fetch(`https://admin.stremioaddonmanager.org/api/addons?${query}`, { signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!record.ok) throw new Error('cms_unavailable');
    const payload = await record.json();
    const addon = payload?.data?.[0];
    if (!addon) return response.status(404).json({ status: 'unknown', message: 'This addon is not listed.' });
    const url = parseManifestUrl(String(addon.manifestUrl || '').replace(/^stremio:/, 'https:'));
    if (!url) return response.status(200).json({ status: 'unknown', message: 'No public manifest is available for this addon.' });
    return response.status(200).json(await inspectAddon(url.href));
  } catch {
    return response.status(200).json({ status: 'unknown', message: 'The host did not respond in time. Try again later.' });
  }
}
