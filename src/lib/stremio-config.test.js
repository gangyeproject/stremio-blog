import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createSharePayload,
  decodeShare,
  encodeShare,
  mergeAddonCollections,
  parseAddonFile,
  prepareAddonList,
  resolvePersonalAddon,
} from './stremio-config.js';

function descriptor(id, transportUrl = 'https://example.com/manifest.json') {
  return {
    transportUrl,
    manifest: { id, name: id, version: '1.0.0', description: 'Test addon' },
    flags: { installed: true },
  };
}

test('share payload keeps custom addons but strips their private setup URLs', () => {
  const safe = descriptor('safe.addon');
  const result = prepareAddonList([
    safe,
    descriptor('keyed.addon', 'https://example.com/manifest.json?key=secret'),
    descriptor('custom.addon', 'https://example.com/user/config/manifest.json'),
  ]);

  assert.equal(result.included.length, 3);
  assert.equal(result.excluded.length, 0);
  assert.equal(result.included[0].configurationRequired, undefined);
  assert.ok(result.included.slice(1).every(addon => addon.configurationRequired));
  assert.ok(result.included.slice(1).every(addon => addon.transportUrl === 'https://example.com/manifest.json'));
  assert.deepEqual(createSharePayload([safe]).addons[0].flags, {});
  assert.doesNotMatch(JSON.stringify(createSharePayload(result.included)), /secret|user\/config/);
});

test('custom addon identities remain shareable without leaking configured URLs', () => {
  const customAddons = [
    descriptor('easy.catalogs', 'https://catalogs.example.com/user-123/manifest.json?key=private'),
    descriptor('easy.streams', 'https://streams.example.com/configured/manifest.json?secret=private'),
    descriptor('tvvoo.elfhosted', 'https://tvvoo.example.com/u/account/manifest.json'),
  ];
  const result = prepareAddonList(customAddons);
  assert.equal(result.included.length, 3);
  assert.equal(result.excluded.length, 0);
  assert.ok(result.included.every(addon => addon.configurationRequired));
  const serialized = JSON.stringify(createSharePayload(customAddons));
  assert.doesNotMatch(serialized, /user-123|configured|\/u\/account|private/);
  assert.match(serialized, /catalogs\.example\.com/);
});

test('addons with unusual or unavailable setup URLs remain shareable', () => {
  const result = prepareAddonList([
    descriptor('custom.path', 'https://example.com/private/user/manifest.json?key=secret'),
    descriptor('missing.url', ''),
  ]);
  assert.equal(result.included.length, 2);
  assert.equal(result.excluded.length, 0);
  assert.ok(result.included.every(addon => addon.configurationRequired));
  assert.equal(result.included[1].transportUrl, 'https://setup-required.invalid/manifest.json');
  assert.doesNotMatch(JSON.stringify(result.included), /private\/user|secret/);
});

test('personal setup URLs are included only after explicit opt-in', () => {
  const custom = prepareAddonList([
    descriptor('private.addon', 'https://example.com/private/account/manifest.json?key=secret'),
  ]).included;
  const defaultPayload = createSharePayload(custom);
  const optedInPayload = createSharePayload(custom, { includePersonalSettings: true });

  assert.equal(defaultPayload.addons[0].configurationRequired, true);
  assert.doesNotMatch(JSON.stringify(defaultPayload), /private\/account|secret/);
  assert.equal(optedInPayload.addons[0].transportUrl, 'https://example.com/private/account/manifest.json?key=secret');
  assert.equal(optedInPayload.addons[0].personalSetupIncluded, true);
  assert.equal(decodeShare(encodeShare(custom, { includePersonalSettings: true })).included[0].transportUrl, optedInPayload.addons[0].transportUrl);
});

test('recipients can validate their own configured URL on another host', async () => {
  const [pending] = prepareAddonList([
    descriptor('custom.addon', 'https://example.com/my-private-setup/manifest.json?key=private'),
  ]).included;
  const fetchCalls = [];
  const configured = await resolvePersonalAddon(pending, 'https://my-addon-host.example/my-setup/manifest.json?key=mine', async (url, options) => {
    fetchCalls.push({ url, options });
    return new Response(JSON.stringify({ id: 'custom.addon', name: 'custom.addon', version: '1.0.0' }), { status: 200 });
  });
  assert.equal(configured.transportUrl, 'https://my-addon-host.example/my-setup/manifest.json?key=mine');
  assert.deepEqual(fetchCalls[0].options.credentials, 'omit');
  assert.equal(pending.configurationRequired, true);
});

test('original configured URLs survive JSON and link import only with opt-in', () => {
  const original = descriptor('configured.addon', 'https://example.com/user/manifest.json?key=secret');
  const payload = createSharePayload([original], { includePersonalSettings: true });
  const fromJson = parseAddonFile(JSON.stringify(payload)).included;
  const fromLink = decodeShare(encodeShare([original], { includePersonalSettings: true })).included;
  for (const imported of [fromJson, fromLink]) {
    assert.equal(imported[0].transportUrl, original.transportUrl);
    assert.equal(imported[0].personalSetupIncluded, true);
    assert.equal(imported[0].configurationRequired, undefined);
    assert.equal(mergeAddonCollections([], imported).length, 1);
    assert.doesNotMatch(JSON.stringify(createSharePayload(imported)), /key=secret/);
    assert.equal(createSharePayload(imported, { includePersonalSettings: true }).addons[0].transportUrl, original.transportUrl);
  }
});

test('pending addons cannot be imported until configured or skipped', () => {
  const pending = prepareAddonList([descriptor('pending.addon', 'https://example.com/user/manifest.json')]).included;
  assert.throws(() => mergeAddonCollections([], pending), /Configure selected addons/);
  assert.deepEqual(mergeAddonCollections([], []), []);
});

test('share links round-trip through the import parser', () => {
  const source = descriptor('safe.addon');
  const decoded = decodeShare(encodeShare([source]));

  assert.equal(decoded.included.length, 1);
  assert.equal(decoded.included[0].manifest.id, 'safe.addon');
  assert.equal(decoded.included[0].transportUrl, source.transportUrl);
  assert.equal(decoded.included[0].flags && Object.keys(decoded.included[0].flags).length, 0);
});

test('merge preserves existing custom settings and skips duplicate URLs', () => {
  const configured = descriptor('configured.addon', 'https://private.example/manifest.json?token=local');
  const existing = descriptor('already.installed');
  const addition = descriptor('new.addon', 'https://new.example/manifest.json');
  const merged = mergeAddonCollections([configured, existing], [existing, addition]);

  assert.deepEqual(merged, [configured, existing, addition]);
  assert.equal(configured.transportUrl, 'https://private.example/manifest.json?token=local');
});

test('JSON imports retain custom addons without their private setup URLs', () => {
  const payload = {
    schema: 'stremio-addon-share',
    version: 1,
    addons: [descriptor('safe.addon'), descriptor('private.addon', 'https://example.com/manifest.json?token=secret')],
  };
  const parsed = parseAddonFile(JSON.stringify(payload));

  assert.equal(parsed.included.length, 2);
  assert.equal(parsed.included[1].configurationRequired, true);
  assert.equal(parsed.excluded.length, 0);
});

test('invalid share data is rejected', () => {
  assert.throws(() => decodeShare('not-a-share-link'));
  assert.throws(() => parseAddonFile('{invalid json'));
});
