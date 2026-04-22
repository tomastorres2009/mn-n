(() => {
  const endpoints = ['/api/remote-activation', '/.netlify/functions/remote-activation'];
  const localKey = 'romanticCmsFallbackStateV3';
  const clone = (obj) => JSON.parse(JSON.stringify(obj));
  const deepMerge = (base, extra) => {
    if (Array.isArray(base)) return Array.isArray(extra) ? clone(extra) : clone(base);
    const out = { ...(base || {}) };
    if (!extra || typeof extra !== 'object') return out;
    Object.keys(extra).forEach((key) => {
      const value = extra[key];
      if (Array.isArray(value)) out[key] = clone(value);
      else if (value && typeof value === 'object') out[key] = deepMerge(base?.[key] || {}, value);
      else out[key] = value;
    });
    return out;
  };
  const fallbackState = () => {
    try {
      const raw = localStorage.getItem(localKey);
      if (!raw) return { activated: false, config: clone(window.DEFAULT_CONFIG || {}) };
      const parsed = JSON.parse(raw);
      return {
        activated: !!parsed.activated,
        activatedAt: parsed.activatedAt || '',
        updatedAt: parsed.updatedAt || '',
        note: parsed.note || '',
        config: deepMerge(window.DEFAULT_CONFIG || {}, parsed.config || {})
      };
    } catch {
      return { activated: false, config: clone(window.DEFAULT_CONFIG || {}) };
    }
  };
  const fetchJsonFromEndpoints = async (options = {}) => {
    let lastError = null;
    for (const endpoint of endpoints) {
      try {
        const res = await fetch(endpoint, options);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return await res.json();
      } catch (error) {
        lastError = new Error(`${endpoint}: ${error.message}`);
      }
    }
    throw lastError || new Error('No respondió la API remota.');
  };

  const loadScript = (src) => new Promise((resolve, reject) => {
    const el = document.createElement('script');
    el.src = src;
    el.onload = () => resolve();
    el.onerror = () => reject(new Error(`No se pudo cargar ${src}`));
    document.body.appendChild(el);
  });

  (async () => {
    let state = fallbackState();
    try {
      const data = await fetchJsonFromEndpoints({ cache: 'no-store' });
      if (data) {
        state = {
          activated: !!data.activated,
          activatedAt: data.activatedAt || '',
          updatedAt: data.updatedAt || '',
          note: data.note || '',
          config: deepMerge(window.DEFAULT_CONFIG || {}, data.config || {})
        };
      }
    } catch {}
    window.__REMOTE_BOOT_STATE__ = state;
    try { await loadScript('original-core.js'); } catch (error) { console.error(error); }
    try { await loadScript('page-cms-bridge.js'); } catch (error) { console.error(error); }
  })();
})();
