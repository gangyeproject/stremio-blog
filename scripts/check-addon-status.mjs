import assert from 'node:assert/strict';
import { isPublicAddress, parseManifestUrl } from '../api/addon-status.js';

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

console.log('Addon status endpoint URL and SSRF checks passed.');
