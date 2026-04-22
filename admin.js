(() => {
  const endpoints = ['/api/remote-activation', '/.netlify/functions/remote-activation'];
  const localKey = 'romanticCmsFallbackStateV3';
  const statusEl = document.getElementById('status');
  const activationPill = document.getElementById('activationPill');
  const importFile = document.getElementById('importFile');

  const ids = [
    'secret','note','pageTitle','siteTitle','introBadge','introCopy','unlockAt','unlockNote','countdownBadge','countdownHeading','countdownSubtext','homeBadge','homeHeading','homeSubtext',
    'bg1','bg2','bg3','textColor','mutedColor','accentColor','accent2Color','panelColor','heartColor',
    'heartsEnabled','heartsCount','shellMaxWidth','cardMaxWidth','heartsMinSize','heartsMaxSize','heartsMinDuration','heartsMaxDuration',
    'introVideoUrl','introAudioUrl','countdownVideoUrl','countdownAudioUrl','introDurationMs','introAudioVolume','countdownAudioVolume','cardAudioVolume',
    'showVoiceButton','showAudioRetryButton','voiceLabelOn','voiceLabelOff','audioRetryLabel','continueToRemoteLabel','continueToClosingLabel',
    'voiceEnabled','voiceAutoRead','voiceLang','voiceName','voiceRate','voicePitch','voiceVolume',
    'remoteEnabled','remoteTriggerCardId','remoteBadge','remoteWaitTitle','remoteWaitCopy','waitingStatusText','readyStatusText','autoAdvanceAfterRemoteMs',
    'cardId','cardNavLabel','cardTag','cardTitle','cardAudioUrl','cardAutoRead','cardExtraClass','cardCustomCss','cardHtml','cardPreview',
    'lockMessageLocal','lockMessageRemote','cardLockList',
    'customCss','countdownExtraHtml','remoteWaitHtml','remoteFinalHtml','closingHtml','cardList','builderTarget','visualPreview','rawConfig'
  ];
  const fields = Object.fromEntries(ids.map((id) => [id, document.getElementById(id)]));
  const buttons = {
    load: document.getElementById('loadBtn'), save: document.getElementById('saveBtn'), saveActivate: document.getElementById('saveActivateBtn'), activate: document.getElementById('activateBtn'), deactivate: document.getElementById('deactivateBtn'), export: document.getElementById('exportBtn'), importBtn: document.getElementById('importBtn'), newCard: document.getElementById('newCardBtn'), syncBuilder: document.getElementById('syncBuilderBtn'), reloadPreview: document.getElementById('reloadPreviewBtn'), resetBuilder: document.getElementById('resetBuilderBtn'), copyPublicConfig: document.getElementById('copyPublicConfigBtn'), loadBuilderTarget: document.getElementById('loadBuilderTargetBtn'), openPublic: document.getElementById('openPublicBtn'), refreshJson: document.getElementById('refreshJsonBtn'), applyJson: document.getElementById('applyJsonBtn'), saveLockMessages: document.getElementById('saveLockMessagesBtn')
  };

  let state = { activated: false, config: clone(window.DEFAULT_CONFIG) };
  let selectedCardIndex = 0;
  let builderKey = '';
  let editor = null;

  function clone(obj) { return JSON.parse(JSON.stringify(obj)); }
  function deepMerge(base, extra) {
    const output = Array.isArray(base) ? base.slice() : { ...base };
    if (!extra || typeof extra !== 'object') return output;
    Object.keys(extra).forEach((key) => {
      const value = extra[key];
      if (Array.isArray(value)) output[key] = clone(value);
      else if (value && typeof value === 'object') output[key] = deepMerge(base?.[key] || {}, value);
      else output[key] = value;
    });
    return output;
  }
  function normalizeLoadedState(raw) {
    const normalized = { activated: !!raw.activated, activatedAt: raw.activatedAt || '', updatedAt: raw.updatedAt || '', note: raw.note || '', config: deepMerge(window.DEFAULT_CONFIG, raw.config || {}) };
    ensureCardLocks(normalized.config);
    return normalized;
  }
  function setStatus(text, type = '') { statusEl.textContent = text; statusEl.className = `status ${type}`; }
  function updateActivationPill() { activationPill.textContent = `Estado remoto: ${state.activated ? 'activada' : 'bloqueada'}`; }
  function ensureCardLocks(config = state.config) {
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
    return config.cardLocks;
  }
  function getCardLockState(cardId) {
    ensureCardLocks();
    const current = state.config.cardLocks.states?.[cardId] || {};
    return { local: !!current.local, remote: !!current.remote };
  }
  function getCardLockLabel(cardId) {
    const current = getCardLockState(cardId);
    if (current.remote) return { state: 'remote', text: 'Bloqueada remoto' };
    if (current.local) return { state: 'local', text: 'Bloqueada por aquí' };
    return { state: 'none', text: 'Desbloqueada' };
  }
  function readLockMessagesIntoState() {
    ensureCardLocks();
    state.config.cardLocks.messages.local = fields.lockMessageLocal.value.trim() || 'Carta bloqueada por aquí';
    state.config.cardLocks.messages.remote = fields.lockMessageRemote.value.trim() || 'Carta bloqueada remoto';
  }
  function fallbackState() {
    const raw = localStorage.getItem(localKey);
    if (!raw) return normalizeLoadedState({ activated: false, config: window.DEFAULT_CONFIG });
    try { return normalizeLoadedState(JSON.parse(raw)); } catch { return normalizeLoadedState({ activated: false, config: window.DEFAULT_CONFIG }); }
  }
  function saveLocal() { localStorage.setItem(localKey, JSON.stringify(state)); }

  async function fetchJsonFromEndpoints(options = {}) {
    let lastError = null;
    for (const endpoint of endpoints) {
      try {
        const res = await fetch(endpoint, options);
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
        return data;
      } catch (error) {
        lastError = new Error(`${endpoint}: ${error.message}`);
      }
    }
    throw lastError || new Error('No respondió la API remota.');
  }

  async function remotePost(body) {
    const secret = fields.secret.value.trim();
    return fetchJsonFromEndpoints({ method: 'POST', headers: { 'content-type': 'application/json', 'x-remote-admin-key': secret }, body: JSON.stringify({ ...body, secret }) });
  }

  async function loadState() {
    try {
      const data = await remotePost({ mode: 'inspect' });
      state = normalizeLoadedState(data);
      saveLocal();
      setStatus('Editor cargado desde Netlify.', 'ok');
    } catch (error) {
      state = fallbackState();
      setStatus(`Netlify no respondió. Se cargó la copia local para pruebas.\n${error.message}`, 'err');
    }
    afterStateLoaded();
  }

  function afterStateLoaded() {
    updateActivationPill();
    fillForm();
    renderCards();
    renderCardLocks();
    refreshBuilderTargets();
    loadBuilderTarget();
    syncRawJsonFromState();
  }

  function fillForm() {
    const cfg = state.config;
    fields.pageTitle.value = cfg.pageTitle || '';
    fields.siteTitle.value = cfg.siteTitle || '';
    fields.introBadge.value = cfg.introBadge || '';
    fields.introCopy.value = cfg.introCopy || '';
    fields.unlockAt.value = toDatetimeLocal(cfg.unlockAt);
    fields.unlockNote.value = cfg.unlockNote || '';
    fields.countdownBadge.value = cfg.countdownBadge || '';
    fields.countdownHeading.value = cfg.countdownHeading || '';
    fields.countdownSubtext.value = cfg.countdownSubtext || '';
    fields.homeBadge.value = cfg.homeBadge || '';
    fields.homeHeading.value = cfg.homeHeading || '';
    fields.homeSubtext.value = cfg.homeSubtext || '';

    fields.bg1.value = cfg.theme.bg1 || '';
    fields.bg2.value = cfg.theme.bg2 || '';
    fields.bg3.value = cfg.theme.bg3 || '';
    fields.textColor.value = cfg.theme.text || '';
    fields.mutedColor.value = cfg.theme.muted || '';
    fields.accentColor.value = cfg.theme.accent || '';
    fields.accent2Color.value = cfg.theme.accent2 || '';
    fields.panelColor.value = cfg.theme.panel || '';
    fields.heartColor.value = cfg.theme.heart || '';

    fields.heartsEnabled.value = String(!!cfg.layout.heartsEnabled);
    fields.heartsCount.value = cfg.layout.heartsCount ?? '';
    fields.shellMaxWidth.value = cfg.layout.shellMaxWidth ?? '';
    fields.cardMaxWidth.value = cfg.layout.cardMaxWidth ?? '';
    fields.heartsMinSize.value = cfg.layout.heartsMinSize ?? '';
    fields.heartsMaxSize.value = cfg.layout.heartsMaxSize ?? '';
    fields.heartsMinDuration.value = cfg.layout.heartsMinDuration ?? '';
    fields.heartsMaxDuration.value = cfg.layout.heartsMaxDuration ?? '';

    fields.introVideoUrl.value = cfg.media.introVideoUrl || '';
    fields.introAudioUrl.value = cfg.media.introAudioUrl || '';
    fields.countdownVideoUrl.value = cfg.media.countdownVideoUrl || '';
    fields.countdownAudioUrl.value = cfg.media.countdownAudioUrl || '';
    fields.introDurationMs.value = cfg.media.introDurationMs ?? '';
    fields.introAudioVolume.value = cfg.media.introAudioVolume ?? '';
    fields.countdownAudioVolume.value = cfg.media.countdownAudioVolume ?? '';
    fields.cardAudioVolume.value = cfg.media.cardAudioVolume ?? '';

    fields.showVoiceButton.value = String(!!cfg.ui.showVoiceButton);
    fields.showAudioRetryButton.value = String(!!cfg.ui.showAudioRetryButton);
    fields.voiceLabelOn.value = cfg.ui.voiceLabelOn || '';
    fields.voiceLabelOff.value = cfg.ui.voiceLabelOff || '';
    fields.audioRetryLabel.value = cfg.ui.audioRetryLabel || '';
    fields.continueToRemoteLabel.value = cfg.ui.continueToRemoteLabel || '';
    fields.continueToClosingLabel.value = cfg.ui.continueToClosingLabel || '';

    fields.voiceEnabled.value = String(!!cfg.voice.enabled);
    fields.voiceAutoRead.value = String(!!cfg.voice.autoRead);
    fields.voiceLang.value = cfg.voice.lang || '';
    fields.voiceName.value = cfg.voice.preferredVoiceName || '';
    fields.voiceRate.value = cfg.voice.rate ?? '';
    fields.voicePitch.value = cfg.voice.pitch ?? '';
    fields.voiceVolume.value = cfg.voice.volume ?? '';

    fields.remoteEnabled.value = String(!!cfg.sequence.remoteEnabled);
    fields.remoteBadge.value = cfg.ui.remoteBadge || '';
    fields.remoteWaitTitle.value = cfg.sequence.remoteWaitTitle || '';
    fields.remoteWaitCopy.value = cfg.sequence.remoteWaitCopy || '';
    fields.waitingStatusText.value = cfg.sequence.waitingStatusText || '';
    fields.readyStatusText.value = cfg.sequence.readyStatusText || '';
    fields.autoAdvanceAfterRemoteMs.value = cfg.sequence.autoAdvanceAfterRemoteMs ?? '';

    ensureCardLocks(cfg);
    fields.lockMessageLocal.value = cfg.cardLocks.messages.local || 'Carta bloqueada por aquí';
    fields.lockMessageRemote.value = cfg.cardLocks.messages.remote || 'Carta bloqueada remoto';

    fields.customCss.value = cfg.staticPages.customCss || '';
    fields.countdownExtraHtml.value = cfg.staticPages.countdownExtraHtml || '';
    fields.remoteWaitHtml.value = cfg.staticPages.remoteWaitHtml || '';
    fields.remoteFinalHtml.value = cfg.staticPages.remoteFinalHtml || '';
    fields.closingHtml.value = cfg.staticPages.closingHtml || '';

    fillRemoteTriggerOptions();
    fillSelectedCardEditor();
    refreshCardPreview();
  }

  function toDatetimeLocal(value) {
    const d = new Date(value);
    if (Number.isNaN(d.getTime())) return '';
    const offset = d.getTimezoneOffset();
    const adjusted = new Date(d.getTime() - offset * 60000);
    return adjusted.toISOString().slice(0, 16);
  }
  function fromDatetimeLocal(value) {
    if (!value) return state.config.unlockAt || window.DEFAULT_CONFIG.unlockAt;
    const d = new Date(value);
    if (Number.isNaN(d.getTime())) return state.config.unlockAt || window.DEFAULT_CONFIG.unlockAt;
    return d.toISOString();
  }

  function fillRemoteTriggerOptions() {
    const current = state.config.sequence.remoteTriggerCardId;
    fields.remoteTriggerCardId.innerHTML = state.config.cards.map((card) => `<option value="${escapeHtml(card.id)}">${escapeHtml(card.navLabel)} (${escapeHtml(card.id)})</option>`).join('');
    fields.remoteTriggerCardId.value = current || state.config.cards[state.config.cards.length - 1]?.id || '';
  }

  function num(value, fallback) { const n = Number(value); return Number.isFinite(n) ? n : fallback; }
  function readFormIntoState() {
    const cfg = state.config;
    cfg.pageTitle = fields.pageTitle.value.trim();
    cfg.siteTitle = fields.siteTitle.value.trim();
    cfg.introBadge = fields.introBadge.value.trim();
    cfg.introCopy = fields.introCopy.value.trim();
    cfg.unlockAt = fromDatetimeLocal(fields.unlockAt.value);
    cfg.unlockNote = fields.unlockNote.value.trim();
    cfg.countdownBadge = fields.countdownBadge.value.trim();
    cfg.countdownHeading = fields.countdownHeading.value.trim();
    cfg.countdownSubtext = fields.countdownSubtext.value.trim();
    cfg.homeBadge = fields.homeBadge.value.trim();
    cfg.homeHeading = fields.homeHeading.value.trim();
    cfg.homeSubtext = fields.homeSubtext.value.trim();

    cfg.theme.bg1 = fields.bg1.value.trim();
    cfg.theme.bg2 = fields.bg2.value.trim();
    cfg.theme.bg3 = fields.bg3.value.trim();
    cfg.theme.text = fields.textColor.value.trim();
    cfg.theme.muted = fields.mutedColor.value.trim();
    cfg.theme.accent = fields.accentColor.value.trim();
    cfg.theme.accent2 = fields.accent2Color.value.trim();
    cfg.theme.panel = fields.panelColor.value.trim();
    cfg.theme.heart = fields.heartColor.value.trim();

    cfg.layout.heartsEnabled = fields.heartsEnabled.value === 'true';
    cfg.layout.heartsCount = num(fields.heartsCount.value, 22);
    cfg.layout.shellMaxWidth = num(fields.shellMaxWidth.value, 980);
    cfg.layout.cardMaxWidth = num(fields.cardMaxWidth.value, 760);
    cfg.layout.heartsMinSize = num(fields.heartsMinSize.value, 14);
    cfg.layout.heartsMaxSize = num(fields.heartsMaxSize.value, 38);
    cfg.layout.heartsMinDuration = num(fields.heartsMinDuration.value, 12);
    cfg.layout.heartsMaxDuration = num(fields.heartsMaxDuration.value, 26);

    cfg.media.introVideoUrl = fields.introVideoUrl.value.trim();
    cfg.media.introAudioUrl = fields.introAudioUrl.value.trim();
    cfg.media.countdownVideoUrl = fields.countdownVideoUrl.value.trim();
    cfg.media.countdownAudioUrl = fields.countdownAudioUrl.value.trim();
    cfg.media.introDurationMs = num(fields.introDurationMs.value, 0);
    cfg.media.introAudioVolume = num(fields.introAudioVolume.value, 0.35);
    cfg.media.countdownAudioVolume = num(fields.countdownAudioVolume.value, 0.35);
    cfg.media.cardAudioVolume = num(fields.cardAudioVolume.value, 0.7);

    cfg.ui.showVoiceButton = fields.showVoiceButton.value === 'true';
    cfg.ui.showAudioRetryButton = fields.showAudioRetryButton.value === 'true';
    cfg.ui.voiceLabelOn = fields.voiceLabelOn.value.trim();
    cfg.ui.voiceLabelOff = fields.voiceLabelOff.value.trim();
    cfg.ui.audioRetryLabel = fields.audioRetryLabel.value.trim();
    cfg.ui.continueToRemoteLabel = fields.continueToRemoteLabel.value.trim();
    cfg.ui.continueToClosingLabel = fields.continueToClosingLabel.value.trim();
    cfg.ui.remoteBadge = fields.remoteBadge.value.trim();

    cfg.voice.enabled = fields.voiceEnabled.value === 'true';
    cfg.voice.autoRead = fields.voiceAutoRead.value === 'true';
    cfg.voice.lang = fields.voiceLang.value.trim();
    cfg.voice.preferredVoiceName = fields.voiceName.value.trim();
    cfg.voice.rate = num(fields.voiceRate.value, 1);
    cfg.voice.pitch = num(fields.voicePitch.value, 1);
    cfg.voice.volume = num(fields.voiceVolume.value, 1);

    cfg.sequence.remoteEnabled = fields.remoteEnabled.value === 'true';
    cfg.sequence.remoteTriggerCardId = fields.remoteTriggerCardId.value;
    cfg.sequence.remoteWaitTitle = fields.remoteWaitTitle.value.trim();
    cfg.sequence.remoteWaitCopy = fields.remoteWaitCopy.value.trim();
    cfg.sequence.waitingStatusText = fields.waitingStatusText.value.trim();
    cfg.sequence.readyStatusText = fields.readyStatusText.value.trim();
    cfg.sequence.autoAdvanceAfterRemoteMs = num(fields.autoAdvanceAfterRemoteMs.value, 0);

    readLockMessagesIntoState();

    cfg.staticPages.customCss = fields.customCss.value;
    cfg.staticPages.countdownExtraHtml = fields.countdownExtraHtml.value;
    cfg.staticPages.remoteWaitHtml = fields.remoteWaitHtml.value;
    cfg.staticPages.remoteFinalHtml = fields.remoteFinalHtml.value;
    cfg.staticPages.closingHtml = fields.closingHtml.value;

    readSelectedCardEditor();
    syncRawJsonFromState();
  }

  function renderCards() {
    fields.cardList.innerHTML = '';
    state.config.cards.forEach((card, idx) => {
      const el = document.createElement('div');
      el.className = `card-item ${idx === selectedCardIndex ? 'active' : ''}`;
      el.innerHTML = `
        <div><strong>${escapeHtml(card.navLabel || card.id)}</strong><div class="hint">${escapeHtml(card.id)}</div></div>
        <div class="mini-actions">
          <button type="button" data-action="select" data-index="${idx}">Editar</button>
          <button type="button" class="secondary" data-action="up" data-index="${idx}">↑</button>
          <button type="button" class="secondary" data-action="down" data-index="${idx}">↓</button>
          <button type="button" class="secondary" data-action="duplicate" data-index="${idx}">Duplicar</button>
          <button type="button" class="ghost" data-action="remove" data-index="${idx}">Borrar</button>
        </div>`;
      fields.cardList.appendChild(el);
    });
  }

  function renderCardLocks() {
    ensureCardLocks();
    fields.cardLockList.innerHTML = '';
    state.config.cards.forEach((card) => {
      const current = getCardLockState(card.id);
      const label = getCardLockLabel(card.id);
      const el = document.createElement('div');
      el.className = 'card-item';
      el.innerHTML = `
        <div><strong>${escapeHtml(card.navLabel || card.id)}</strong><div class="hint">${escapeHtml(card.id)}</div></div>
        <div class="lock-grid">
          <div class="row">
            <label>Bloqueo local manual</label>
            <select data-lock-field="local" data-card-id="${escapeHtml(card.id)}">
              <option value="false" ${current.local ? '' : 'selected'}>Desactivado</option>
              <option value="true" ${current.local ? 'selected' : ''}>Activado</option>
            </select>
          </div>
          <div class="row">
            <label>Bloqueo remoto</label>
            <select data-lock-field="remote" data-card-id="${escapeHtml(card.id)}">
              <option value="false" ${current.remote ? '' : 'selected'}>Desactivado</option>
              <option value="true" ${current.remote ? 'selected' : ''}>Activado</option>
            </select>
          </div>
          <div class="row">
            <label>Estado actual visible</label>
            <div class="lock-status" data-state="${label.state}">${label.text}</div>
          </div>
          <div class="row">
            <label>&nbsp;</label>
            <button type="button" data-lock-action="apply" data-card-id="${escapeHtml(card.id)}">Guardar/aplicar</button>
          </div>
        </div>`;
      fields.cardLockList.appendChild(el);
    });
  }

  function fillSelectedCardEditor() {
    const card = state.config.cards[selectedCardIndex];
    if (!card) return;
    fields.cardId.value = card.id || '';
    fields.cardNavLabel.value = card.navLabel || '';
    fields.cardTag.value = card.tag || '';
    fields.cardTitle.value = card.title || '';
    fields.cardAudioUrl.value = card.audioUrl || '';
    fields.cardAutoRead.value = String(!!card.autoRead);
    fields.cardExtraClass.value = card.extraClass || '';
    fields.cardCustomCss.value = card.customCss || '';
    fields.cardHtml.value = card.html || '';
  }
  function readSelectedCardEditor() {
    const card = state.config.cards[selectedCardIndex];
    if (!card) return;
    card.id = fields.cardId.value.trim() || `card-${selectedCardIndex + 1}`;
    card.navLabel = fields.cardNavLabel.value.trim() || card.id;
    card.tag = fields.cardTag.value.trim();
    card.title = fields.cardTitle.value.trim();
    card.audioUrl = fields.cardAudioUrl.value.trim();
    card.autoRead = fields.cardAutoRead.value === 'true';
    card.extraClass = fields.cardExtraClass.value.trim();
    card.customCss = fields.cardCustomCss.value;
    card.html = fields.cardHtml.value;
  }

  function refreshCardPreview() {
    readSelectedCardEditor();
    const card = state.config.cards[selectedCardIndex];
    if (!card) return;
    fields.cardPreview.innerHTML = `${card.customCss ? `<style>${card.customCss}</style>` : ''}<div class="pill">${escapeHtml(card.tag || '')}</div><h2>${escapeHtml(card.title || '')}</h2><div class="cms-html ${escapeHtml(card.extraClass || '')}">${card.html || ''}</div>`;
  }

  function newCard() {
    state.config.cards.push({ id: `nuevo-${state.config.cards.length + 1}`, navLabel: `Nuevo espacio ${state.config.cards.length + 1}`, tag: '💜 Nuevo espacio', title: 'Nuevo bloque', audioUrl: '', autoRead: false, extraClass: '', customCss: '', html: '<p>Escribe aquí el nuevo contenido.</p>' });
    ensureCardLocks();
    selectedCardIndex = state.config.cards.length - 1;
    renderCards(); renderCardLocks(); fillSelectedCardEditor(); fillRemoteTriggerOptions(); refreshBuilderTargets(); refreshCardPreview(); syncRawJsonFromState();
  }
  function moveCard(index, delta) {
    const to = index + delta; if (to < 0 || to >= state.config.cards.length) return;
    const arr = state.config.cards; [arr[index], arr[to]] = [arr[to], arr[index]]; ensureCardLocks(); selectedCardIndex = to; renderCards(); renderCardLocks(); fillSelectedCardEditor(); fillRemoteTriggerOptions(); refreshBuilderTargets(); syncRawJsonFromState();
  }
  function duplicateCard(index) {
    const card = state.config.cards[index]; if (!card) return;
    const copy = clone(card); copy.id = `${copy.id}-copia`; copy.navLabel = `${copy.navLabel} copia`; state.config.cards.splice(index + 1, 0, copy); ensureCardLocks(); selectedCardIndex = index + 1; renderCards(); renderCardLocks(); fillSelectedCardEditor(); fillRemoteTriggerOptions(); refreshBuilderTargets(); syncRawJsonFromState();
  }
  function removeCard(index) {
    if (state.config.cards.length <= 1) { setStatus('Debe existir al menos una carta.', 'err'); return; }
    state.config.cards.splice(index, 1); ensureCardLocks(); selectedCardIndex = Math.max(0, Math.min(selectedCardIndex, state.config.cards.length - 1)); renderCards(); renderCardLocks(); fillSelectedCardEditor(); fillRemoteTriggerOptions(); refreshBuilderTargets(); refreshCardPreview(); syncRawJsonFromState();
  }

  function initTabs() {
    const btns = Array.from(document.querySelectorAll('[data-tab]')); const panels = Array.from(document.querySelectorAll('[data-tab-panel]'));
    btns.forEach((btn) => btn.addEventListener('click', () => { btns.forEach((b) => b.classList.toggle('active', b === btn)); panels.forEach((panel) => panel.classList.toggle('show', panel.dataset.tabPanel === btn.dataset.tab)); }));
  }
  function initCardListEvents() {
    fields.cardList.addEventListener('click', (event) => {
      const button = event.target.closest('button[data-action]'); if (!button) return;
      const index = Number(button.dataset.index); const action = button.dataset.action;
      readSelectedCardEditor();
      if (action === 'select') { selectedCardIndex = index; renderCards(); fillSelectedCardEditor(); }
      else if (action === 'up') moveCard(index, -1);
      else if (action === 'down') moveCard(index, 1);
      else if (action === 'duplicate') duplicateCard(index);
      else if (action === 'remove') removeCard(index);
    });
  }

  function initBuilder() {
    editor = grapesjs.init({
      container: '#gjs', fromElement: false, height: '620px', storageManager: false, noticeOnUnload: false,
      blockManager: { appendTo: '#gjsBlocks', blocks: [
        { id: 'heading', label: 'Título', content: '<h2>Título</h2>' },
        { id: 'text', label: 'Texto', content: '<p>Texto bonito aquí.</p>' },
        { id: 'button', label: 'Botón', content: '<div style="text-align:center"><a href="#" style="display:inline-block;padding:12px 18px;border-radius:14px;background:#c78ef7;color:white;text-decoration:none">Botón</a></div>' },
        { id: 'image', label: 'Imagen', content: '<img src="https://images.unsplash.com/photo-1518621012420-8f9f2fdd6d8d?auto=format&fit=crop&w=900&q=60" alt="Imagen">' },
        { id: 'video', label: 'Video', content: '<video controls style="width:100%;border-radius:18px"><source src="rose-effects.mp4" type="video/mp4"></video>' },
        { id: 'spacer', label: 'Espacio', content: '<div style="height:32px"></div>' },
        { id: 'quote', label: 'Cita', content: '<blockquote style="font-style:italic;padding:18px;border-left:4px solid #c78ef7;background:rgba(255,255,255,.06);border-radius:14px">Una frase especial.</blockquote>' },
        { id: 'glass', label: 'Tarjeta', content: '<div style="padding:20px;border:1px solid rgba(255,255,255,.14);border-radius:24px;background:rgba(255,255,255,.06)"><h3>Bloque</h3><p>Contenido editable.</p></div>' },
        { id: 'cols', label: '2 columnas', content: '<div class="gjs-row" style="display:flex;gap:16px;flex-wrap:wrap"><div class="gjs-cell" style="flex:1 1 240px;padding:12px;border:1px dashed rgba(255,255,255,.2)">Columna 1</div><div class="gjs-cell" style="flex:1 1 240px;padding:12px;border:1px dashed rgba(255,255,255,.2)">Columna 2</div></div>' }
      ] }
    });
    editor.on('update', updateVisualPreview);
  }

  function builderOptions() {
    return [
      { key: 'static:countdownExtraHtml', label: 'Pantalla de espera · HTML extra' },
      { key: 'static:remoteWaitHtml', label: 'Pantalla remota · HTML extra' },
      { key: 'static:remoteFinalHtml', label: 'Última carta remota' },
      { key: 'static:closingHtml', label: 'Cierre final' },
      ...state.config.cards.map((card) => ({ key: `card:${card.id}`, label: `Carta · ${card.navLabel}` }))
    ];
  }
  function refreshBuilderTargets() {
    const options = builderOptions();
    const current = fields.builderTarget.value || builderKey || options[0]?.key || '';
    fields.builderTarget.innerHTML = options.map((opt) => `<option value="${escapeHtml(opt.key)}">${escapeHtml(opt.label)}</option>`).join('');
    fields.builderTarget.value = options.some((opt) => opt.key === current) ? current : options[0]?.key || '';
    builderKey = fields.builderTarget.value;
  }
  function getBuilderContent(key) {
    if (key.startsWith('card:')) { const id = key.slice(5); return state.config.cards.find((card) => card.id === id)?.html || ''; }
    if (key === 'static:countdownExtraHtml') return state.config.staticPages.countdownExtraHtml || '';
    if (key === 'static:remoteWaitHtml') return state.config.staticPages.remoteWaitHtml || '';
    if (key === 'static:remoteFinalHtml') return state.config.staticPages.remoteFinalHtml || '';
    if (key === 'static:closingHtml') return state.config.staticPages.closingHtml || '';
    return '';
  }
  function setBuilderContent(key, value) {
    if (key.startsWith('card:')) {
      const id = key.slice(5); const card = state.config.cards.find((item) => item.id === id);
      if (card) { card.html = value; if (selectedCardIndex >= 0 && state.config.cards[selectedCardIndex]?.id === id) fields.cardHtml.value = value; }
      return;
    }
    if (key === 'static:countdownExtraHtml') fields.countdownExtraHtml.value = value;
    if (key === 'static:remoteWaitHtml') fields.remoteWaitHtml.value = value;
    if (key === 'static:remoteFinalHtml') fields.remoteFinalHtml.value = value;
    if (key === 'static:closingHtml') fields.closingHtml.value = value;
    state.config.staticPages.countdownExtraHtml = fields.countdownExtraHtml.value;
    state.config.staticPages.remoteWaitHtml = fields.remoteWaitHtml.value;
    state.config.staticPages.remoteFinalHtml = fields.remoteFinalHtml.value;
    state.config.staticPages.closingHtml = fields.closingHtml.value;
  }
  function loadBuilderTarget() {
    if (!editor) return;
    readFormIntoState(); builderKey = fields.builderTarget.value; const raw = getBuilderContent(builderKey);
    editor.setComponents(raw || '<p>Empieza a arrastrar bloques aquí.</p>'); updateVisualPreview();
  }
  function syncBuilderToState() {
    if (!editor) return;
    const html = editor.getHtml(); const css = editor.getCss(); const value = css ? `<style>${css}</style>${html}` : html;
    setBuilderContent(builderKey, value); readFormIntoState(); fillSelectedCardEditor(); updateVisualPreview(); setStatus('El editor visual se guardó en memoria. Pulsa Guardar para enviarlo a Netlify.', 'ok');
  }
  function updateVisualPreview() {
    if (!editor) return; const html = editor.getHtml(); const css = editor.getCss(); fields.visualPreview.innerHTML = `${css ? `<style>${css}</style>` : ''}${html}`;
  }

  function syncRawJsonFromState() { fields.rawConfig.value = JSON.stringify(state.config, null, 2); }
  function applyRawJsonToState() {
    try {
      const parsed = JSON.parse(fields.rawConfig.value || '{}');
      state.config = deepMerge(window.DEFAULT_CONFIG, parsed || {});
      fillForm(); renderCards(); renderCardLocks(); fillRemoteTriggerOptions(); refreshBuilderTargets(); loadBuilderTarget(); refreshCardPreview(); setStatus('JSON aplicado al formulario.', 'ok');
    } catch (error) {
      setStatus(`El JSON no es válido.\n${error.message}`, 'err');
    }
  }

  async function saveCardLocks(noteText = '') {
    readLockMessagesIntoState();
    ensureCardLocks();
    syncRawJsonFromState();
    try {
      const data = await remotePost({ mode: 'updateCardLocks', note: noteText || fields.note.value.trim(), cardLocks: state.config.cardLocks });
      state = normalizeLoadedState(data);
      saveLocal();
      afterStateLoaded();
      setStatus('Bloqueo de cartas actualizado en Netlify.', 'ok');
    } catch (error) {
      saveLocal();
      renderCardLocks();
      syncRawJsonFromState();
      setStatus(`No se pudo actualizar el bloqueo de cartas en Netlify. Quedó solo local.
${error.message}`, 'err');
    }
  }

  async function saveState(activateMode = null) {
    readFormIntoState(); syncBuilderToState();
    const payload = { mode: activateMode === null ? 'save' : (activateMode ? 'saveActivate' : 'save'), activated: activateMode === null ? state.activated : activateMode, note: fields.note.value.trim(), config: state.config };
    try {
      const data = await remotePost(payload); state = normalizeLoadedState(data); saveLocal(); afterStateLoaded(); setStatus('Cambios guardados en Netlify.', 'ok');
    } catch (error) {
      saveLocal(); syncRawJsonFromState(); setStatus(`No se pudo guardar en Netlify. Se guardó solo localmente.\n${error.message}`, 'err');
    }
  }
  async function activateOnly() {
    readFormIntoState();
    try { const data = await remotePost({ mode: 'activate', activated: true, note: fields.note.value.trim(), config: state.config }); state = normalizeLoadedState(data); saveLocal(); afterStateLoaded(); setStatus('Activación remota enviada.', 'ok'); }
    catch (error) { state.activated = true; saveLocal(); updateActivationPill(); syncRawJsonFromState(); setStatus(`No respondió Netlify. La activación quedó solo local.\n${error.message}`, 'err'); }
  }
  async function deactivateOnly() {
    readFormIntoState();
    try { const data = await remotePost({ mode: 'deactivate', activated: false, note: fields.note.value.trim(), config: state.config }); state = normalizeLoadedState(data); saveLocal(); afterStateLoaded(); setStatus('La última carta volvió a quedar bloqueada.', 'ok'); }
    catch (error) { state.activated = false; saveLocal(); updateActivationPill(); syncRawJsonFromState(); setStatus(`No respondió Netlify. El bloqueo quedó solo local.\n${error.message}`, 'err'); }
  }

  function exportJson() {
    readFormIntoState(); syncBuilderToState();
    const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob); const a = document.createElement('a'); a.href = url; a.download = 'romantic-cms-config.json'; a.click(); URL.revokeObjectURL(url);
  }
  function importJson(file) {
    const reader = new FileReader(); reader.onload = () => {
      try { const parsed = JSON.parse(String(reader.result || '{}')); state = normalizeLoadedState(parsed); saveLocal(); afterStateLoaded(); setStatus('Configuración importada a la memoria local. Ahora pulsa Guardar para subirla.', 'ok'); }
      catch (error) { setStatus(`El JSON no es válido.\n${error.message}`, 'err'); }
    }; reader.readAsText(file);
  }
  function copyPublicConfig() {
    readFormIntoState(); syncBuilderToState(); navigator.clipboard.writeText(JSON.stringify(state.config, null, 2)).then(() => setStatus('Configuración copiada al portapapeles.', 'ok')).catch((error) => setStatus(`No pude copiar la configuración.\n${error.message}`, 'err'));
  }
  function escapeHtml(value) { return String(value || '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#39;'); }

  function bindLiveEditors() {
    [fields.cardId,fields.cardNavLabel,fields.cardTag,fields.cardTitle,fields.cardAudioUrl,fields.cardAutoRead,fields.cardExtraClass,fields.cardCustomCss,fields.cardHtml].forEach((el) => el.addEventListener('input', () => { readSelectedCardEditor(); renderCards(); renderCardLocks(); fillRemoteTriggerOptions(); refreshCardPreview(); refreshBuilderTargets(); syncRawJsonFromState(); }));
    [fields.lockMessageLocal, fields.lockMessageRemote].forEach((el) => el.addEventListener('input', () => { readLockMessagesIntoState(); syncRawJsonFromState(); }));
    fields.builderTarget.addEventListener('change', loadBuilderTarget);
    buttons.loadBuilderTarget.addEventListener('click', loadBuilderTarget);
    buttons.syncBuilder.addEventListener('click', syncBuilderToState);
    buttons.resetBuilder.addEventListener('click', loadBuilderTarget);
    buttons.reloadPreview.addEventListener('click', refreshCardPreview);
  }
  function bindCardLockControls() {
    fields.cardLockList.addEventListener('change', (event) => {
      const target = event.target.closest('[data-lock-field]');
      if (!target) return;
      const cardId = target.dataset.cardId;
      const field = target.dataset.lockField;
      ensureCardLocks();
      const current = state.config.cardLocks.states[cardId] || { local: false, remote: false };
      current[field] = target.value === 'true';
      state.config.cardLocks.states[cardId] = current;
      renderCardLocks();
      syncRawJsonFromState();
    });
    fields.cardLockList.addEventListener('click', (event) => {
      const button = event.target.closest('[data-lock-action="apply"]');
      if (!button) return;
      const cardId = button.dataset.cardId;
      saveCardLocks(`Bloqueo de carta actualizado: ${cardId}`);
    });
  }

  function bindButtons() {
    buttons.load.addEventListener('click', loadState);
    fields.secret.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        loadState();
      }
    });
    buttons.save.addEventListener('click', () => saveState(null));
    buttons.saveActivate.addEventListener('click', async () => { state.activated = true; await saveState(true); });
    buttons.activate.addEventListener('click', activateOnly);
    buttons.deactivate.addEventListener('click', deactivateOnly);
    buttons.export.addEventListener('click', exportJson);
    buttons.importBtn.addEventListener('click', () => importFile.click());
    buttons.newCard.addEventListener('click', newCard);
    if (buttons.saveLockMessages) buttons.saveLockMessages.addEventListener('click', () => saveCardLocks('Mensajes de bloqueo actualizados'));
    buttons.copyPublicConfig.addEventListener('click', copyPublicConfig);
    buttons.openPublic.addEventListener('click', () => window.open('/index.html', '_blank', 'noopener,noreferrer'));
    buttons.refreshJson.addEventListener('click', () => { readFormIntoState(); syncRawJsonFromState(); setStatus('JSON actualizado desde el formulario.', 'ok'); });
    buttons.applyJson.addEventListener('click', applyRawJsonToState);
    importFile.addEventListener('change', () => { const file = importFile.files?.[0]; if (file) importJson(file); importFile.value = ''; });
  }

  initTabs(); initCardListEvents(); initBuilder(); bindLiveEditors(); bindCardLockControls(); bindButtons();
  state = fallbackState(); afterStateLoaded();
})();
