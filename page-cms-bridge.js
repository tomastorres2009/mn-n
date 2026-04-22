(() => {
  const endpoints = ['/api/remote-activation', '/.netlify/functions/remote-activation'];
  const localKey = 'romanticCmsFallbackStateV3';
  const defaultConfig = JSON.parse(JSON.stringify(window.DEFAULT_CONFIG || {}));
  let cmsState = window.__REMOTE_BOOT_STATE__ || { activated: false, config: defaultConfig };
  let cfg = cmsState.config || defaultConfig;
  let remotePoller = null;
  let currentRemoteToken = 0;
  let backgroundSyncPoller = null;
  let lastRemoteSignature = '';

  const remoteWaitOverlay = document.getElementById('remoteWaitOverlay');
  const remoteFinalOverlay = document.getElementById('remoteFinalOverlay');
  const remoteWaitStatus = document.getElementById('remoteWaitStatus');
  const remoteFinalBody = document.getElementById('remoteFinalBody');
  const remoteFinalContinueBtn = document.getElementById('remoteFinalContinueBtn');

  const customStyle = document.createElement('style');
  customStyle.id = 'cmsRuntimeStyle';
  document.head.appendChild(customStyle);

  async function fetchJsonFromEndpoints(options = {}) {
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
  }

  const originalShowBirthdayFinalMessage = typeof showBirthdayFinalMessage === 'function' ? showBirthdayFinalMessage : null;
  const originalHidePostYSiSequence = typeof hidePostYSiSequence === 'function' ? hidePostYSiSequence : null;
  const originalUpdateVoiceUi = typeof updateVoiceUi === 'function' ? updateVoiceUi : null;
  const originalBuildUtterance = typeof buildUtterance === 'function' ? buildUtterance : null;
  const originalScheduleLetterSpeech = typeof scheduleLetterSpeech === 'function' ? scheduleLetterSpeech : null;

  function clone(obj) { return JSON.parse(JSON.stringify(obj)); }
  function deepMerge(base, extra) {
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
  }
  function clamp(n, min, max) {
    const num = Number(n);
    if (!Number.isFinite(num)) return min;
    return Math.min(max, Math.max(min, num));
  }
  function ensureCardLocks(config = cfg) {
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
  function getEffectiveCardLock(cardId, config = cfg) {
    ensureCardLocks(config);
    const current = config.cardLocks.states?.[cardId] || {};
    if (current.remote) return { blocked: true, type: 'remote', message: config.cardLocks.messages.remote || 'Carta bloqueada remoto' };
    if (current.local) return { blocked: true, type: 'local', message: config.cardLocks.messages.local || 'Carta bloqueada por aquí' };
    return { blocked: false, type: 'none', message: '' };
  }
  function getStateSignature(data) {
    return JSON.stringify({ activated: !!data?.activated, updatedAt: data?.updatedAt || '', cardLocks: data?.config?.cardLocks || {}, cards: (data?.config?.cards || []).map((card) => card.id) });
  }
  function escapeHtml(value) {
    return String(value || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function renderBlockedCardHtml(lockInfo) {
    const stateLabel = lockInfo.type === 'remote' ? 'Bloqueo remoto' : 'Bloqueo local';
    const message = String(lockInfo.message || '').trim() || (lockInfo.type === 'remote' ? 'Carta bloqueada remoto' : 'Carta bloqueada por aquí');
    return `<div class="card-lock-box" data-lock-kind="${lockInfo.type}"><div class="card-lock-kicker">${escapeHtml(stateLabel)}</div><p class="card-lock-message">${escapeHtml(message)}</p></div>`;
  }
  function fallbackState() {
    try {
      const raw = localStorage.getItem(localKey);
      if (!raw) return { activated: false, config: clone(defaultConfig) };
      const parsed = JSON.parse(raw);
      return { activated: !!parsed.activated, activatedAt: parsed.activatedAt || '', updatedAt: parsed.updatedAt || '', config: deepMerge(defaultConfig, parsed.config || {}) };
    } catch {
      return { activated: false, config: clone(defaultConfig) };
    }
  }
  function formatUnlockDate(value) {
    const d = new Date(value);
    if (Number.isNaN(d.getTime())) return 'la fecha indicada';
    return d.toLocaleString('es-CO', { dateStyle: 'long', timeStyle: 'short', timeZone: 'America/Bogota' });
  }
  function setSource(mediaEl, url, typeGuess = '') {
    if (!mediaEl) return;
    let source = mediaEl.querySelector('source');
    if (!source) {
      source = document.createElement('source');
      mediaEl.appendChild(source);
    }
    source.src = url || '';
    if (typeGuess) source.type = typeGuess;
    mediaEl.src = url || '';
    try { mediaEl.load(); } catch {}
  }
  function textToParagraphHtml(text) {
    return String(text || '').split(/\n{2,}/).map((chunk) => `<p>${chunk.trim()}</p>`).join('');
  }
  function ensureCountdownVideo(url) {
    const shell = document.querySelector('.countdown-shell');
    if (!shell) return;
    let video = document.getElementById('cmsCountdownVideo');
    if (!url) {
      if (video) video.remove();
      return;
    }
    if (!video) {
      video = document.createElement('video');
      video.id = 'cmsCountdownVideo';
      video.className = 'cms-countdown-video';
      video.autoplay = true;
      video.muted = true;
      video.loop = true;
      video.playsInline = true;
      video.setAttribute('playsinline', '');
      shell.prepend(video);
    }
    setSource(video, url, 'video/mp4');
    video.play().catch(() => {});
  }
  function rebuildHearts() {
    const top = document.querySelector('.hearts-layer');
    const under = document.querySelector('.under-hearts');
    if (!top || !under) return;
    const layout = cfg.layout || {};
    if (!layout.heartsEnabled) {
      top.innerHTML = '';
      under.innerHTML = '';
      return;
    }
    const count = Math.max(0, Number(layout.heartsCount || 0));
    const minSize = Number(layout.heartsMinSize || 14);
    const maxSize = Number(layout.heartsMaxSize || 30);
    const minDur = Number(layout.heartsMinDuration || 10);
    const maxDur = Number(layout.heartsMaxDuration || 18);
    top.innerHTML = '';
    under.innerHTML = '';
    for (let i = 0; i < count; i += 1) {
      const left = `${(100 / Math.max(1, count)) * i + Math.random() * 3}%`;
      const size = `${minSize + Math.random() * Math.max(1, maxSize - minSize)}px`;
      const dur = `${minDur + Math.random() * Math.max(1, maxDur - minDur)}s`;
      const delay = `${Math.random() * -12}s`;

      const spanTop = document.createElement('span');
      spanTop.className = 'heart';
      spanTop.textContent = Math.random() > 0.45 ? '♥' : '♡';
      spanTop.style.left = left;
      spanTop.style.setProperty('--size', size);
      spanTop.style.setProperty('--dur', dur);
      spanTop.style.setProperty('--delay', delay);
      top.appendChild(spanTop);

      const spanUnder = document.createElement('span');
      spanUnder.className = 'under-heart';
      spanUnder.textContent = '💜';
      spanUnder.style.left = left;
      spanUnder.style.setProperty('--size', size);
      spanUnder.style.setProperty('--dur', dur);
      spanUnder.style.setProperty('--delay', delay);
      under.appendChild(spanUnder);
    }
  }
  function ensureCardButton(card) {
    const nav = document.querySelector('.letter-nav');
    let btn = document.querySelector(`.letter-nav-btn[data-target="${card.id}"]`);
    if (!btn) {
      btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'letter-nav-btn';
      btn.dataset.target = card.id;
      nav.appendChild(btn);
      if (Array.isArray(letterButtons) && !letterButtons.includes(btn)) {
        letterButtons.push(btn);
      }
      btn.addEventListener('click', () => {
        if (typeof showLetterPanel === 'function') showLetterPanel(card.id);
      });
    }
    btn.textContent = card.navLabel || card.id;
    nav.appendChild(btn);
    return btn;
  }
  function ensureCardPanel(card) {
    const wrap = document.querySelector('.letters-wrap');
    let panel = document.querySelector(`.letter-panel[data-panel="${card.id}"]`);
    if (!panel) {
      panel = document.createElement('section');
      panel.className = 'letter-panel';
      panel.dataset.panel = card.id;
      panel.innerHTML = `
        <section class="letter-block loading-letter preload-letter">
          <div class="letter-text">
            <div class="letter-tag">${card.tag || ''}</div>
            <h3 class="loading-title">Cargando...</h3>
            <div class="loading-dots" aria-hidden="true"><span></span><span></span><span></span></div>
            <p class="loading-subtext">Entraste antes de tiempo. Esta carta aparecerá completa cuando termine el contador.</p>
          </div>
        </section>
        <section class="letter-block real-letter">
          <div class="letter-tag">${card.tag || ''}</div>
          <h3 class="letter-title" style="font-size: clamp(26px, 4vw, 38px);">${card.title || ''}</h3>
          <div class="letter-text"></div>
        </section>
      `;
      wrap.appendChild(panel);
      if (Array.isArray(letterPanels) && !letterPanels.includes(panel)) {
        letterPanels.push(panel);
      }
    }
    wrap.appendChild(panel);
    return panel;
  }
  function updateCard(card) {
    const btn = ensureCardButton(card);
    const panel = ensureCardPanel(card);
    const lockInfo = getEffectiveCardLock(card.id);
    panel.style.display = '';
    btn.style.display = '';
    panel.dataset.lockState = lockInfo.type || 'none';
    panel.querySelectorAll('.letter-tag').forEach((el) => { el.textContent = card.tag || ''; });
    const titleEl = panel.querySelector('.real-letter .letter-title');
    if (titleEl) titleEl.textContent = card.title || '';
    panel.className = `letter-panel ${card.extraClass || ''}`.trim();
    const textEl = panel.querySelector('.real-letter .letter-text');
    const ysiButton = !lockInfo.blocked && card.id === 'y-si' ? '<button id="openAfterYSiBtn" class="primary post-letter-open-btn" type="button" hidden>Siguiente: abrir tu detalle</button>' : '';
    if (textEl) textEl.innerHTML = lockInfo.blocked ? renderBlockedCardHtml(lockInfo) : `${card.html || ''}${ysiButton}`;
    let styleEl = panel.querySelector('style[data-card-style="true"]');
    if (!styleEl) {
      styleEl = document.createElement('style');
      styleEl.dataset.cardStyle = 'true';
      panel.appendChild(styleEl);
    }
    styleEl.textContent = card.customCss || '';

    const label = card.navLabel || card.title || card.id;
    const src = card.audioUrl || '';
    if (lockInfo.blocked && currentSongTarget === card.id) {
      try { if (window.speechSynthesis) window.speechSynthesis.cancel(); } catch {}
      if (songPlayers[card.id]) songPlayers[card.id].pause();
      if (typeof updateVoiceUi === 'function') updateVoiceUi();
    }
    if (!songMap[card.id]) {
      songMap[card.id] = { src, label };
    } else {
      songMap[card.id].src = src;
      songMap[card.id].label = label;
    }
    if (!songPlayers[card.id]) {
      const player = new Audio(src);
      player.preload = 'auto';
      player.loop = true;
      player.playsInline = true;
      player.setAttribute('playsinline', '');
      songPlayers[card.id] = player;
    }
    const player = songPlayers[card.id];
    if (player.src !== src && src) {
      player.pause();
      player.src = src;
      try { player.load(); } catch {}
    }
    const baseVol = clamp((cfg.media?.cardAudioVolume ?? 0.82), 0, 1);
    SONG_BASE_VOLUMES[card.id] = baseVol;
    SONG_DUCKED_VOLUMES[card.id] = Math.max(0, Math.min(baseVol, baseVol - 0.18));
    player.volume = baseVol;

    if (card.id === 'y-si' || card.id === cfg.sequence?.remoteTriggerCardId) {
      songMap['after-y-si'] = { src: src || songMap['after-y-si']?.src || '', label: 'Tu detalle' };
      if (songPlayers['after-y-si']) {
        songPlayers['after-y-si'].pause();
        songPlayers['after-y-si'].src = src || songPlayers['after-y-si'].src;
        try { songPlayers['after-y-si'].load(); } catch {}
        songPlayers['after-y-si'].volume = baseVol;
      }
      SONG_BASE_VOLUMES['after-y-si'] = baseVol;
      SONG_DUCKED_VOLUMES['after-y-si'] = Math.max(0, Math.min(baseVol, baseVol - 0.18));
    }
  }
  function syncCards() {
    const wanted = (cfg.cards || []).map((card) => card.id);
    document.querySelectorAll('.letter-nav-btn').forEach((btn) => {
      if (!wanted.includes(btn.dataset.target)) btn.style.display = 'none';
    });
    document.querySelectorAll('.letter-panel').forEach((panel) => {
      if (!wanted.includes(panel.dataset.panel)) panel.style.display = 'none';
    });
    (cfg.cards || []).forEach(updateCard);
    const firstId = cfg.cards?.[0]?.id;
    if (firstId && !wanted.includes(currentSongTarget)) {
      try { showLetterPanel(firstId, { skipHistory: true }); } catch {}
    }
  }
  function applyTextAndMedia() {
    ensureCardLocks(cfg);
    document.title = cfg.pageTitle || document.title;
    const title = document.getElementById('title');
    if (title) title.textContent = cfg.countdownHeading || cfg.siteTitle || title.textContent;

    const description = document.getElementById('description');
    if (description) {
      description.innerHTML = `Esta página se desbloqueará el <strong>${formatUnlockDate(cfg.unlockAt)}</strong> en horario de Colombia (America/Bogota).`;
    }
    const kicker = document.querySelector('.countdown-kicker');
    if (kicker) kicker.textContent = cfg.countdownBadge || kicker.textContent;
    const romance = document.querySelector('.countdown-romance');
    if (romance) romance.textContent = cfg.countdownSubtext || romance.textContent;
    const note = document.querySelector('.unlock-time-note');
    if (note) note.textContent = cfg.unlockNote || note.textContent;
    const extraHtmlHost = document.querySelector('.countdown-ambience-copy');
    if (extraHtmlHost) extraHtmlHost.innerHTML = cfg.staticPages?.countdownExtraHtml || '';

    setSource(document.getElementById('countdownAmbience'), cfg.media?.countdownAudioUrl || 'countdown-ambient-romantica.m4a', 'audio/mp4');
    setSource(document.getElementById('introSong'), cfg.media?.introVideoUrl || 'rose-effects.mp4', 'video/mp4');
    setSource(document.getElementById('unlockSong'), cfg.cards?.find((c) => c.id === 'feliz-cumple')?.audioUrl || 'cancion-feliz-cumple.m4a', 'audio/mp4');
    ensureCountdownVideo(cfg.media?.countdownVideoUrl || '');

    const countdownAmbienceEl = document.getElementById('countdownAmbience');
    if (countdownAmbienceEl) countdownAmbienceEl.volume = clamp(cfg.media?.countdownAudioVolume ?? 0.34, 0, 1);
    const introSongEl = document.getElementById('introSong');
    if (introSongEl) introSongEl.volume = clamp(cfg.media?.introAudioVolume ?? 0.18, 0, 1);

    if (toggleVoiceBtn) toggleVoiceBtn.style.display = cfg.ui?.showVoiceButton === false ? 'none' : '';
    if (audioRescueWrap) audioRescueWrap.style.display = cfg.ui?.showAudioRetryButton === false ? 'none' : '';
    if (audioRescueBtn) audioRescueBtn.textContent = cfg.ui?.audioRetryLabel || '▶ Activar sonido';

    const postYSiText = document.getElementById('afterYSiText');
    if (postYSiText && cfg.staticPages?.postYSiHtml) {
      postYSiText.innerHTML = cfg.staticPages.postYSiHtml;
      if (Array.isArray(postYSiChunks)) {
        const chunkTexts = Array.from(postYSiText.querySelectorAll('p')).map((p) => p.textContent.replace(/\s+/g, ' ').trim()).filter(Boolean);
        postYSiChunks.splice(0, postYSiChunks.length, ...chunkTexts);
      }
    }

    const birthdayFinalCard = document.querySelector('.birthday-final-card');
    if (birthdayFinalCard && cfg.staticPages?.birthdayFinalHtml) {
      birthdayFinalCard.innerHTML = cfg.staticPages.birthdayFinalHtml;
    }

    if (remoteWaitStatus) remoteWaitStatus.textContent = cfg.sequence?.waitingStatusText || 'Esperando activación remota segura…';
    if (remoteFinalBody) remoteFinalBody.innerHTML = cfg.staticPages?.remoteFinalHtml || '';
    if (remoteFinalContinueBtn) remoteFinalContinueBtn.textContent = cfg.ui?.continueToClosingLabel || 'Seguir';

    if (afterYSiNextBtn) {
      afterYSiNextBtn.textContent = cfg.sequence?.remoteEnabled ? (cfg.ui?.continueToRemoteLabel || 'Continuar') : 'Siguiente: ir a los fuegos artificiales';
    }

    syncCards();
    rebuildHearts();
  }
  function applyTheme() {
    const t = cfg.theme || {};
    customStyle.textContent = `
      body{
        background:
          radial-gradient(circle at top, ${t.bg3 || '#5e2d88'} 0%, transparent 42%),
          linear-gradient(180deg, ${t.bg1 || '#1a0824'} 0%, ${t.bg2 || '#2f1046'} 58%, ${t.bg3 || '#5e2d88'} 100%) !important;
        color:${t.text || '#fff8ff'};
      }
      .card,.final-entry-card,.post-letter-card,.birthday-final-card,.letter-block,.countdown-shell{
        background:${t.panel || 'rgba(46, 16, 70, 0.78)'} !important;
        color:${t.text || '#fff8ff'} !important;
        box-shadow:0 24px 60px rgba(0,0,0,.30);
      }
      .badge,.letter-tag,.countdown-kicker,.final-entry-kicker{ color:${t.accent2 || '#ffb9ef'} !important; }
      .countdown-romance,.unlock-time-note,.loading-subtext,.music-text,.voice-pill,.voice-status,#description{ color:${t.muted || '#f3dfff'} !important; }
      .primary{ background:linear-gradient(135deg, ${t.accent || '#c78ef7'}, ${t.accent2 || '#ffb9ef'}) !important; color:#240d35 !important; border:none !important; }
      .secondary,.letter-nav-btn{ border-color:${t.accent || '#c78ef7'} !important; color:${t.text || '#fff8ff'} !important; }
      .letter-nav-btn.active,.secondary.active{ background:${t.accent || '#c78ef7'} !important; color:#240d35 !important; }
      .heart,.under-heart{ color:${t.heart || 'rgba(240, 204, 255, 0.30)'} !important; }
      .page-shell .wrap{ max-width:${Number(cfg.layout?.shellMaxWidth || 980)}px !important; }
      .letters-wrap,.post-letter-card,.birthday-final-card{ max-width:${Number(cfg.layout?.cardMaxWidth || 760)}px !important; }
      .cms-countdown-video{
        position:absolute; inset:0; width:100%; height:100%; object-fit:cover;
        opacity:.16; border-radius:30px; pointer-events:none; z-index:0;
      }
      .countdown-shell > *{ position:relative; z-index:1; }
      #remoteWaitOverlay,#remoteFinalOverlay{
        position:fixed; inset:0; display:none; place-items:center; padding:24px;
        background:rgba(11,5,18,.76); backdrop-filter:blur(10px); z-index:99999;
      }
      #remoteWaitOverlay.show,#remoteFinalOverlay.show{ display:grid; }
      .remote-stage-card{
        width:min(92vw, 760px);
        background:${t.panel || 'rgba(46, 16, 70, 0.88)'};
        color:${t.text || '#fff8ff'};
        border:1px solid rgba(255,255,255,.12);
        border-radius:28px;
        padding:28px;
        box-shadow:0 26px 60px rgba(0,0,0,.35);
      }
      .remote-stage-kicker{ color:${t.accent2 || '#ffb9ef'}; font-weight:700; letter-spacing:.08em; text-transform:uppercase; font-size:.8rem; }
      .remote-stage-title{ margin:.35rem 0 1rem; font-size:clamp(28px,4vw,42px); }
      .remote-stage-copy,.remote-stage-status{ color:${t.muted || '#f3dfff'}; }
      .remote-stage-actions{ display:flex; gap:12px; justify-content:flex-end; margin-top:20px; }
      .card-lock-box{ border:1px solid rgba(255,255,255,.14); border-radius:22px; padding:20px; background:rgba(255,255,255,.05); }
      .card-lock-kicker{ color:${t.accent2 || '#ffb9ef'}; font-weight:700; letter-spacing:.08em; text-transform:uppercase; font-size:.78rem; margin-bottom:10px; }
      .card-lock-message{ margin:0; color:${t.text || '#fff8ff'}; font-size:1rem; line-height:1.7; }
      ${cfg.staticPages?.customCss || ''}
    `;
  }
  function refreshVoiceLabels() {
    if (!toggleVoiceBtn || !voicePill || !voiceStatus) return;
    toggleVoiceBtn.textContent = speechEnabled ? (cfg.ui?.voiceLabelOn || '🎙️ Voz') : (cfg.ui?.voiceLabelOff || '🔇 Voz');
  }
  function applyConfig() {
    cfg = deepMerge(defaultConfig, cmsState.config || {});
    ensureCardLocks(cfg);
    applyTextAndMedia();
    applyTheme();
    refreshVoiceLabels();
    lastRemoteSignature = getStateSignature(cmsState);
  }

  if (originalUpdateVoiceUi) {
    updateVoiceUi = function patchedUpdateVoiceUi() {
      originalUpdateVoiceUi();
      refreshVoiceLabels();
    };
  }

  if (originalBuildUtterance) {
    buildUtterance = function patchedBuildUtterance(text, index) {
      const utterance = originalBuildUtterance(text, index);
      utterance.lang = cfg.voice?.lang || utterance.lang || 'es-CO';
      const prefName = (cfg.voice?.preferredVoiceName || '').trim().toLowerCase();
      if (prefName && window.speechSynthesis) {
        const voices = window.speechSynthesis.getVoices();
        const found = voices.find((voice) => (voice.name || '').toLowerCase().includes(prefName));
        if (found) {
          utterance.voice = found;
          utterance.lang = found.lang || utterance.lang;
        }
      }
      utterance.rate = clamp(cfg.voice?.rate ?? utterance.rate ?? 1, 0.5, 2);
      utterance.pitch = clamp(cfg.voice?.pitch ?? utterance.pitch ?? 1, 0, 2);
      utterance.volume = clamp(cfg.voice?.volume ?? utterance.volume ?? 1, 0, 1);
      return utterance;
    };
  }

  if (originalScheduleLetterSpeech) {
    scheduleLetterSpeech = function patchedScheduleLetterSpeech(target = currentSongTarget, reason = 'auto') {
      const cardCfg = (cfg.cards || []).find((card) => card.id === target);
      if (reason === 'auto' && cardCfg && cardCfg.autoRead === false) {
        updateVoiceUi();
        return;
      }
      return originalScheduleLetterSpeech(target, reason);
    };
  }

  function hideRemoteOverlays() {
    if (remoteWaitOverlay) remoteWaitOverlay.classList.remove('show');
    if (remoteFinalOverlay) remoteFinalOverlay.classList.remove('show');
    currentRemoteToken += 1;
    if (remotePoller) {
      clearInterval(remotePoller);
      remotePoller = null;
    }
  }

  if (originalHidePostYSiSequence) {
    hidePostYSiSequence = function patchedHidePostYSiSequence() {
      hideRemoteOverlays();
      return originalHidePostYSiSequence();
    };
  }

  async function fetchRemoteStateFresh() {
    try {
      const data = await fetchJsonFromEndpoints({ cache: 'no-store' });
      cmsState = { activated: !!data.activated, activatedAt: data.activatedAt || '', updatedAt: data.updatedAt || '', config: deepMerge(defaultConfig, data.config || {}) };
      ensureCardLocks(cmsState.config);
      return cmsState;
    } catch {
      cmsState = fallbackState();
      ensureCardLocks(cmsState.config);
      return cmsState;
    }
  }

  function showRemoteFinalThenContinue(token) {
    if (token !== currentRemoteToken) return;
    if (remoteWaitOverlay) remoteWaitOverlay.classList.remove('show');
    if (!remoteFinalOverlay) {
      if (originalShowBirthdayFinalMessage) originalShowBirthdayFinalMessage({ skipHistory: true });
      return;
    }
    remoteFinalBody.innerHTML = cfg.staticPages?.remoteFinalHtml || '';
    remoteFinalOverlay.classList.add('show');
  }

  function openRemoteGate() {
    if (!remoteWaitOverlay) {
      if (originalShowBirthdayFinalMessage) originalShowBirthdayFinalMessage({ skipHistory: true });
      return;
    }
    currentRemoteToken += 1;
    const token = currentRemoteToken;
    remoteWaitOverlay.classList.add('show');
    remoteFinalOverlay.classList.remove('show');
    remoteWaitStatus.textContent = cfg.sequence?.waitingStatusText || 'Esperando activación remota segura…';
    if (remotePoller) clearInterval(remotePoller);

    const check = async () => {
      const data = await fetchRemoteStateFresh();
      cfg = data.config;
      applyConfig();
      if (token !== currentRemoteToken) return;
      if (data.activated) {
        remoteWaitStatus.textContent = cfg.sequence?.readyStatusText || 'Activación remota recibida.';
        if (remotePoller) {
          clearInterval(remotePoller);
          remotePoller = null;
        }
        setTimeout(() => showRemoteFinalThenContinue(token), Math.max(0, Number(cfg.sequence?.autoAdvanceAfterRemoteMs || 1200)));
      }
    };
    check();
    remotePoller = setInterval(check, 2500);
  }

  if (originalShowBirthdayFinalMessage) {
    showBirthdayFinalMessage = function patchedShowBirthdayFinalMessage(options = {}) {
      if (!(cfg.sequence?.remoteEnabled)) {
        return originalShowBirthdayFinalMessage(options);
      }
      afterYSiOverlay.classList.remove('show');
      afterYSiOverlay.setAttribute('aria-hidden', 'true');
      birthdayFinalOverlay.classList.remove('show');
      birthdayFinalOverlay.setAttribute('aria-hidden', 'true');
      postYSiSequenceRunning = true;
      openRemoteGate();
    };
  }

  if (remoteFinalContinueBtn) {
    remoteFinalContinueBtn.addEventListener('click', (event) => {
      event.preventDefault();
      hideRemoteOverlays();
      if (originalShowBirthdayFinalMessage) {
        originalShowBirthdayFinalMessage({ skipHistory: true });
      }
    });
  }

  function startBackgroundSync() {
    if (backgroundSyncPoller) clearInterval(backgroundSyncPoller);
    const sync = async () => {
      const data = await fetchRemoteStateFresh();
      const nextSignature = getStateSignature(data);
      if (nextSignature !== lastRemoteSignature) {
        cfg = data.config;
        applyConfig();
      }
    };
    sync();
    backgroundSyncPoller = setInterval(sync, 2500);
  }

  applyConfig();
  startBackgroundSync();
})();
