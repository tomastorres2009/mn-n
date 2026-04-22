const { getStore } = require('@netlify/blobs');
const { DEFAULT_CONFIG } = require('../../cms-defaults.js');

const STORE_NAME = 'romantic-original-cms';
const KEY = 'site-state';
const FALLBACK_ADMIN_KEY = 'Torres911Panel2026!';

function clone(obj) {
  return JSON.parse(JSON.stringify(obj));
}

function deepMerge(base, extra) {
  const output = Array.isArray(base) ? clone(base) : { ...(base || {}) };
  if (!extra || typeof extra !== 'object') return output;
  Object.keys(extra).forEach((key) => {
    const value = extra[key];
    if (Array.isArray(value)) output[key] = clone(value);
    else if (value && typeof value === 'object') output[key] = deepMerge(base?.[key] || {}, value);
    else output[key] = value;
  });
  return output;
}

function normalizeCardLocks(config) {
  config.cardLocks = config.cardLocks || {};
  config.cardLocks.messages = {
    local: config.cardLocks.messages?.local || 'Carta bloqueada por aquí',
    remote: config.cardLocks.messages?.remote || 'Carta bloqueada remoto'
  };
  config.cardLocks.states = config.cardLocks.states || {};
  (config.cards || []).forEach((card) => {
    const current = config.cardLocks.states[card.id] || {};
    config.cardLocks.states[card.id] = { local: !!current.local, remote: !!current.remote };
  });
  return config;
}

function normalizeState(raw = {}) {
  const config = normalizeCardLocks(deepMerge(DEFAULT_CONFIG, raw.config || {}));
  return {
    activated: !!raw.activated,
    activatedAt: raw.activatedAt || '',
    updatedAt: raw.updatedAt || '',
    note: raw.note || '',
    config
  };
}

function json(statusCode, payload) {
  return {
    statusCode,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      'access-control-allow-origin': '*',
      'access-control-allow-methods': 'GET,POST,OPTIONS',
      'access-control-allow-headers': 'content-type,x-remote-admin-key'
    },
    body: JSON.stringify(payload)
  };
}

async function getState(store) {
  const saved = await store.get(KEY, { type: 'json' }).catch(() => null);
  return normalizeState(saved || { activated: false, config: clone(DEFAULT_CONFIG) });
}

function getIncomingSecret(event, body) {
  return (event.headers['x-remote-admin-key'] || event.headers['X-Remote-Admin-Key'] || body.secret || '').trim();
}

exports.handler = async function handler(event) {
  if (event.httpMethod === 'OPTIONS') return json(204, {});

  const store = getStore(STORE_NAME);

  if (event.httpMethod === 'GET') {
    const state = await getState(store);
    return json(200, state);
  }

  if (event.httpMethod !== 'POST') {
    return json(405, { error: 'Method not allowed' });
  }

  let body = {};
  try {
    body = JSON.parse(event.body || '{}');
  } catch {
    return json(400, { error: 'JSON inválido' });
  }

  const secret = getIncomingSecret(event, body);
  const expected = process.env.REMOTE_ACTIVATION_ADMIN_KEY || FALLBACK_ADMIN_KEY;
  if (!secret || secret !== expected) return json(401, { error: 'Clave incorrecta.' });

  const mode = String(body.mode || 'inspect');
  const state = await getState(store);
  const now = new Date().toISOString();

  if (mode === 'inspect') return json(200, state);

  if (mode === 'save' || mode === 'saveActivate') {
    state.config = normalizeCardLocks(deepMerge(DEFAULT_CONFIG, body.config || {}));
    state.updatedAt = now;
    state.note = typeof body.note === 'string' ? body.note : state.note;
    if (mode === 'saveActivate') {
      state.activated = true;
      state.activatedAt = now;
    }
    await store.setJSON(KEY, state);
    return json(200, state);
  }

  if (mode === 'updateCardLocks') {
    const existingLocks = normalizeCardLocks(deepMerge(DEFAULT_CONFIG, state.config || {})).cardLocks;
    const incomingLocks = body.cardLocks && typeof body.cardLocks === 'object' ? body.cardLocks : {};
    state.config.cardLocks = normalizeCardLocks({ ...state.config, cardLocks: deepMerge(existingLocks, incomingLocks) }).cardLocks;
    state.updatedAt = now;
    state.note = typeof body.note === 'string' ? body.note : state.note;
    await store.setJSON(KEY, state);
    return json(200, state);
  }

  if (mode === 'activate') {
    state.activated = true;
    state.activatedAt = now;
    state.updatedAt = now;
    await store.setJSON(KEY, state);
    return json(200, state);
  }

  if (mode === 'deactivate') {
    state.activated = false;
    state.updatedAt = now;
    await store.setJSON(KEY, state);
    return json(200, state);
  }

  return json(400, { error: 'Modo no soportado.' });
};
