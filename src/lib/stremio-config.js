export const SHARE_SCHEMA = 'stremio-addon-share';
export const SHARE_VERSION = 1;
export const MAX_IMPORT_BYTES = 1024 * 1024;
export const MAX_SHARED_ADDONS = 100;
export const MAX_SHARE_BYTES = 48 * 1024;

const API_BASE = 'https://api.strem.io/api/';
const MANIFEST_PATH = '/manifest.json';
const SETUP_REQUIRED_URL = 'https://setup-required.invalid/manifest.json';

function safeText(value, maxLength) {
  return typeof value === 'string' && value.trim() && value.length <= maxLength
    ? value.trim()
    : '';
}

function safeHttpsUrl(value) {
  if (typeof value !== 'string' || value.length > 2048) return '';
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) return '';
    return url.href;
  } catch {
    return '';
  }
}

function safeStringArray(value, limit = 64) {
  if (!Array.isArray(value)) return [];
  return value.slice(0, limit).filter(item => typeof item === 'string' && item.length <= 256);
}

function cleanResource(resource) {
  if (typeof resource === 'string' && resource.length <= 100) return resource;
  if (!resource || typeof resource !== 'object' || Array.isArray(resource)) return null;
  const name = safeText(resource.name, 100);
  if (!name) return null;
  return {
    name,
    types: safeStringArray(resource.types, 64),
    idPrefixes: safeStringArray(resource.idPrefixes, 64),
  };
}

function cleanCatalog(catalog) {
  if (!catalog || typeof catalog !== 'object' || Array.isArray(catalog)) return null;
  const type = safeText(catalog.type, 100);
  const id = safeText(catalog.id, 200);
  if (!type || !id) return null;
  const result = { type, id };
  const name = safeText(catalog.name, 200);
  if (name) result.name = name;
  if (Array.isArray(catalog.extra)) {
    result.extra = catalog.extra.slice(0, 40).flatMap(item => {
      if (!item || typeof item !== 'object' || Array.isArray(item)) return [];
      const extraName = safeText(item.name, 100);
      if (!extraName) return [];
      const extra = { name: extraName };
      if (typeof item.isRequired === 'boolean') extra.isRequired = item.isRequired;
      if (Array.isArray(item.options)) {
        extra.options = item.options.slice(0, 100).filter(option =>
          typeof option === 'string' || (typeof option === 'number' && Number.isFinite(option))
        );
      }
      return [extra];
    });
  }
  return result;
}

function cleanManifest(manifest) {
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) return null;
  const id = safeText(manifest.id, 255);
  const version = safeText(manifest.version, 64);
  const name = safeText(manifest.name, 200);
  if (!id || !version || !name) return null;

  const result = { id, version, name };
  const description = safeText(manifest.description, 2000);
  if (description) result.description = description;
  for (const key of ['logo', 'background']) {
    const value = safeHttpsUrl(manifest[key]);
    if (value) result[key] = value;
  }
  for (const key of ['types', 'idPrefixes']) {
    const values = safeStringArray(manifest[key]);
    if (values.length) result[key] = values;
  }
  if (Array.isArray(manifest.resources)) {
    result.resources = manifest.resources.slice(0, 100).map(cleanResource).filter(Boolean);
  }
  if (Array.isArray(manifest.catalogs)) {
    result.catalogs = manifest.catalogs.slice(0, 100).map(cleanCatalog).filter(Boolean);
  }
  if (manifest.behaviorHints && typeof manifest.behaviorHints === 'object' && !Array.isArray(manifest.behaviorHints)) {
    const hints = {};
    for (const key of ['configurable', 'configurationRequired', 'adult', 'p2p', 'notWebReady', 'newEpisodeNotifications']) {
      if (typeof manifest.behaviorHints[key] === 'boolean') hints[key] = manifest.behaviorHints[key];
    }
    if (Object.keys(hints).length) result.behaviorHints = hints;
  }
  return result;
}

export function addonDisplayName(descriptor) {
  return safeText(descriptor?.manifest?.name, 200) || safeText(descriptor?.manifest?.id, 255) || 'Unnamed addon';
}

export function addonShareIdentity(descriptor) {
  return descriptor.configurationRequired
    ? descriptor.transportUrl + '#' + descriptor.manifest.id
    : descriptor.transportUrl;
}

export async function resolvePersonalAddon(descriptor, value, fetchImpl = fetch) {
  let url;
  try {
    url = new URL(value.trim().replace(/^stremio:\/\//i, 'https://'));
  } catch {
    throw new Error('Enter your configured manifest.json installation URL.');
  }
  if (url.protocol !== 'https:' || url.username || url.password || url.hash || !url.pathname.endsWith(MANIFEST_PATH)) {
    throw new Error('Use an HTTPS manifest.json installation URL without login credentials.');
  }
  let manifest;
  try {
    const response = await fetchImpl(url.href, { credentials: 'omit', cache: 'no-store', redirect: 'error', referrerPolicy: 'no-referrer' });
    if (!response.ok) throw new Error();
    manifest = cleanManifest(await response.json());
  } catch {
    throw new Error('Could not validate this addon. Check the URL and whether its host allows browser access.');
  }
  if (!manifest || manifest.id !== descriptor.manifest.id || manifest.behaviorHints?.configurationRequired) {
    throw new Error('This URL is not a configured installation of the selected addon.');
  }
  return { manifest, transportUrl: url.href, flags: {} };
}

export function prepareShareDescriptor(descriptor, { includePersonalSettings = false, allowSharedPersonalSettings = false } = {}) {
  const name = addonDisplayName(descriptor);
  if (!descriptor || typeof descriptor !== 'object' || Array.isArray(descriptor)) {
    return { addon: null, name, reason: 'Invalid addon entry' };
  }
  const manifest = cleanManifest(descriptor.manifest);
  if (!manifest) return { addon: null, name, reason: 'Missing valid addon manifest' };

  const sourceTransportUrl = descriptor.localSourceTransportUrl || descriptor.transportUrl;
  let parsed;
  try {
    parsed = new URL(sourceTransportUrl);
  } catch {
    parsed = null;
  }

  const canUsePersonalUrl = parsed
    && parsed.protocol === 'https:'
    && !parsed.username
    && !parsed.password
    && !parsed.hash
    && parsed.pathname.endsWith(MANIFEST_PATH)
    && (includePersonalSettings
      || (allowSharedPersonalSettings && descriptor.personalSetupIncluded));

  if (canUsePersonalUrl) {
    const addon = {
      manifest,
      transportUrl: parsed.href,
      flags: {},
    };
    addon.personalSetupIncluded = true;
    if (manifest.behaviorHints?.configurationRequired) addon.configurationRequired = true;
    return { addon, name, reason: '' };
  }

  const isPublicInstallUrl = parsed
    && parsed.protocol === 'https:'
    && !parsed.username
    && !parsed.password
    && !parsed.search
    && !parsed.hash
    && parsed.pathname === MANIFEST_PATH
    && !descriptor.configurationRequired
    && !manifest.behaviorHints?.configurationRequired;

  if (isPublicInstallUrl) {
    return { addon: { manifest, transportUrl: parsed.href, flags: {} }, name, reason: '' };
  }

  const safeHost = parsed?.hostname ? 'https://' + parsed.host + MANIFEST_PATH : SETUP_REQUIRED_URL;
  const addon = {
    manifest: { id: manifest.id, name: manifest.name, version: manifest.version },
    transportUrl: safeHost,
    configurationRequired: true,
    flags: {},
  };
  Object.defineProperty(addon, 'localSourceTransportUrl', { value: sourceTransportUrl, enumerable: false });
  return { addon, name, reason: '' };
}

export function prepareAddonList(addons, options) {
  if (!Array.isArray(addons)) throw new Error('The file must contain an addon list.');
  if (addons.length > 1000) throw new Error('This configuration has too many addons to import safely.');
  const included = [];
  const excluded = [];
  const seen = new Set();
  for (const descriptor of addons) {
    const prepared = prepareShareDescriptor(descriptor, options);
    if (!prepared.addon) {
      excluded.push({ name: prepared.name, reason: prepared.reason });
      continue;
    }
    const identity = addonShareIdentity(prepared.addon);
    if (seen.has(identity)) continue;
    seen.add(identity);
    included.push(prepared.addon);
  }
  if (included.length > MAX_SHARED_ADDONS) throw new Error('Choose no more than ' + MAX_SHARED_ADDONS + ' safe addons.');
  return { included, excluded };
}

export function createSharePayload(addons, options) {
  const prepared = prepareAddonList(addons, options);
  if (prepared.included.length === 0) throw new Error('No supported addons were found to share.');
  return { schema: SHARE_SCHEMA, version: SHARE_VERSION, addons: prepared.included };
}

export function encodeShare(addons, options) {
  const payload = JSON.stringify(createSharePayload(addons, options));
  const bytes = new TextEncoder().encode(payload);
  if (bytes.length > MAX_SHARE_BYTES) throw new Error('This share link is too large. Download the JSON file instead.');
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

export function mergeAddonCollections(current, incoming) {
  if (!Array.isArray(current) || !Array.isArray(incoming)) {
    throw new Error('Stremio returned an invalid addon collection.');
  }
  const identities = new Set();
  for (const addon of current) {
    try {
      identities.add(new URL(addon?.transportUrl).href);
    } catch {
      continue;
    }
  }
  const additions = [];
  for (const addon of incoming) {
    if (addon?.configurationRequired) throw new Error('Configure selected addons before importing.');
    let identity;
    try {
      identity = new URL(addon?.transportUrl).href;
    } catch {
      continue;
    }
    if (identities.has(identity)) continue;
    identities.add(identity);
    additions.push(addon);
  }
  return [...current, ...additions];
}

export function decodeShare(encoded) {
  if (typeof encoded !== 'string' || encoded.length > MAX_SHARE_BYTES * 2) throw new Error('The share link is invalid or too large.');
  const base64 = encoded.replace(/-/g, '+').replace(/_/g, '/');
  const binary = atob(base64 + '='.repeat((4 - base64.length % 4) % 4));
  const bytes = Uint8Array.from(binary, character => character.charCodeAt(0));
  const payload = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  if (payload?.schema !== SHARE_SCHEMA || payload.version !== SHARE_VERSION) {
    throw new Error('This is not a supported Stremio setup share link.');
  }
  return prepareAddonList(payload.addons, { allowSharedPersonalSettings: true });
}

export function parseAddonFile(text) {
  if (typeof text !== 'string' || new TextEncoder().encode(text).length > MAX_IMPORT_BYTES) {
    throw new Error('Choose a JSON file smaller than 1 MB.');
  }
  let payload;
  try {
    payload = JSON.parse(text);
  } catch {
    throw new Error('This file is not valid JSON.');
  }
  if (payload?.schema === SHARE_SCHEMA && payload.version === SHARE_VERSION) {
    return prepareAddonList(payload.addons, { allowSharedPersonalSettings: true });
  }
  if (Array.isArray(payload)) return prepareAddonList(payload, { allowSharedPersonalSettings: true });
  if (payload && Array.isArray(payload.addons)) return prepareAddonList(payload.addons, { allowSharedPersonalSettings: true });
  throw new Error('The JSON must contain Stremio addon descriptors.');
}

export async function stremioRequest(method, authKey, params = {}, fetchImpl = fetch) {
  if (typeof authKey !== 'string' || authKey.length < 8 || authKey.length > 512) {
    throw new Error('Enter a valid Stremio auth key.');
  }
  if (!['addonCollectionGet', 'addonCollectionSet'].includes(method)) {
    throw new Error('Unsupported Stremio account operation.');
  }
  let response;
  try {
    response = await fetchImpl(API_BASE + method, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ...params, authKey }),
      credentials: 'omit',
      cache: 'no-store',
      redirect: 'error',
      referrerPolicy: 'no-referrer',
    });
  } catch {
    throw new Error('Could not reach Stremio. Check your connection and try again.');
  }
  if (!response.ok) throw new Error('Stremio rejected the request. Check the auth key and try again.');
  let body;
  try {
    body = await response.json();
  } catch {
    throw new Error('Stremio returned an unreadable response.');
  }
  if (body?.error || !body?.result || typeof body.result !== 'object') {
    throw new Error('Stremio did not accept this request. Check the auth key and try again.');
  }
  return body.result;
}

export async function fetchAddonCollection(authKey, fetchImpl = fetch) {
  const result = await stremioRequest('addonCollectionGet', authKey, { update: true, addFromURL: [] }, fetchImpl);
  if (!Array.isArray(result.addons)) throw new Error('Stremio returned an invalid addon collection.');
  return result.addons;
}

export async function saveAddonCollection(authKey, addons, fetchImpl = fetch) {
  return stremioRequest('addonCollectionSet', authKey, { addons }, fetchImpl);
}
