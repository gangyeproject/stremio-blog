import assert from 'node:assert/strict';
import handler, { isPublicAddress, parseManifestUrl, isValidSlug, inspectAddon } from '../api/addon-status.js';

for (const url of [
  'https://addon.example.com/manifest.json',
  'https://addon.example.com/key/manifest.json?token=abc',
  'http://addon.example.com/manifest.json',
]) assert.ok(parseManifestUrl(url), `${url} should be accepted`);

for (const url of [
  'file:///etc/passwd',
  'https://user:pass@addon.example.com/manifest.json',
  'https://localhost/manifest.json',
  'https://127.0.0.1/manifest.json',
  'https://addon.example.com/not-manifest.json',
]) assert.equal(parseManifestUrl(url), null, `${url} should be rejected`);

for (const address of ['8.8.8.8', '1.1.1.1', '2606:4700:4700::1111']) assert.ok(isPublicAddress(address));
for (const address of ['127.0.0.1', '10.0.0.1', '192.168.1.2', '169.254.1.1', '::1', 'fc00::1', 'fe80::1']) {
  assert.equal(isPublicAddress(address), false, `${address} must be blocked`);
}

for (const slug of ['cinema-sample', 'ororo.tv', 'mot9-xtream.iptv.addon.for.stremio']) assert.ok(isValidSlug(slug));
for (const slug of ['', '../secret', 'https://example.com', ['addon'], 'a?x=1']) assert.equal(isValidSlug(slug), false);

const manifestUrl = 'https://addon.example.com/manifest.json';
const validManifest = JSON.stringify({ id: 'test.addon', name: 'Test addon', version: '1.0.0' });
const metadata = await inspectAddon(manifestUrl, async () => ({ status: 200, body: JSON.stringify({ id: 'test.addon', name: 'Test addon', version: '2', resources: ['catalog', { name: 'stream' }], languages: ['es'], behaviorHints: { configurationRequired: true } }) }));
assert.deepEqual(metadata.metadata.resources, ['catalog', 'stream']);
assert.deepEqual(metadata.metadata.languages, ['es']);
assert.equal(metadata.metadata.configurationRequired, true);
assert.deepEqual((await inspectAddon(manifestUrl, async () => ({ status: 200, body: validManifest }))).metadata.languages, []);
for (const [result, expected] of [
  [{ status: 200, body: validManifest }, 'active'],
  [{ status: 404 }, 'inactive'],
  [{ status: 410 }, 'inactive'],
  [{ status: 503 }, 'unknown'],
  [{ status: 403 }, 'unknown'],
  [{ status: 200, body: '<html>Not an addon</html>' }, 'invalid'],
  [{ status: 200, body: '{}' }, 'invalid'],
]) assert.equal((await inspectAddon(manifestUrl, async () => result)).status, expected);

let redirectCalls = 0;
assert.equal((await inspectAddon(manifestUrl, async () => {
  redirectCalls++;
  return { status: 302, location: manifestUrl };
})).status, 'unknown');
assert.equal(redirectCalls, 4, 'redirects must be bounded');
assert.equal((await inspectAddon(manifestUrl, async () => ({ status: 302, location: 'https://127.0.0.1/manifest.json' }))).status, 'invalid');
await assert.rejects(inspectAddon(manifestUrl, async () => { throw new Error('timeout'); }));

const originalFetch = globalThis.fetch;
try {
  globalThis.fetch = async () => { throw new Error('timeout'); };
  const response = { setHeader() {}, status(code) { this.code = code; return this; }, json(value) { this.body = value; } };
  await handler({ method: 'GET', query: { slug: 'ororo.tv' } }, response);
  assert.equal(response.code, 200);
  assert.equal(response.body.status, 'unknown', 'network errors must not claim the addon is inactive');
} finally {
  globalThis.fetch = originalFetch;
}

console.log('Addon status URL, SSRF, availability, redirect and failure checks passed.');
