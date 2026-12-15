import { getFirebaseBrowserAuthClient, signInWithGoogle } from './firebase-auth-client.mjs';
import { createUc7LiveClient } from './uc7-a2ui-presets.mjs';
import { createFirebasePartnerTransport } from './uc7-partner-transport.mjs';
import {
  renderSafeMarkdown,
  needsSurfaceRecreateForUpdate,
  splitA2uiMessagesIntoWaves,
  createProgressiveReplayScheduler,
  formatUserFacingSource,
  sanitizeStatusBannerText,
  mountUc7Studio,
} from './uc7-studio-app.mjs';

export {
  renderSafeMarkdown,
  needsSurfaceRecreateForUpdate,
  splitA2uiMessagesIntoWaves,
  createProgressiveReplayScheduler,
  formatUserFacingSource,
  sanitizeStatusBannerText,
};

const ADMIN_FOLD_KEY = 'uc7-admin-folded';

function readInitialAdminFolded() {
  try {
    const saved = window.localStorage?.getItem(ADMIN_FOLD_KEY);
    if (saved === '0') return false;
    if (saved === '1') return true;
  } catch (_) {}
  return true;
}

function saveAdminFoldedPref(folded) {
  try {
    window.localStorage?.setItem(ADMIN_FOLD_KEY, folded ? '1' : '0');
  } catch (_) {}
}

/**
 * Thin Web host wrapper for UC7 LG North America B2B A2UI Studio.
 * All shared Studio UI & partner workflows live in ./uc7-studio-app.mjs.
 */
export function initUc7A2uiDemo({ section, apiBaseUrl }) {
  if (!section) return null;

  const normalizedBaseUrl = String(apiBaseUrl || '').replace(/\/$/, '');
  const authState = {
    mode: 'preset',
    authClient: null,
    user: null,
    authPromise: null,
  };

  let controls = {
    authBadge: null,
    authBtn: null,
    authPill: null,
    modePresetBtn: null,
    modeLiveBtn: null,
    liveToggleWrap: null,
    liveSkulyticsCheck: null,
  };
  let actionsRef = null;

  async function ensureAuthClient() {
    if (authState.authClient) return authState.authClient;
    if (authState.authPromise) return authState.authPromise;
    authState.authPromise = (async () => {
      try {
        const client = await getFirebaseBrowserAuthClient();
        authState.authClient = client;
        if (typeof client.auth?.authStateReady === 'function') {
          await client.auth.authStateReady();
        }
        authState.user = client.auth.currentUser || null;
        client.authMod.onAuthStateChanged(client.auth, (user) => {
          authState.user = user || null;
          syncHeaderControls();
        });
        syncHeaderControls();
        return client;
      } catch (err) {
        actionsRef?.setStatus(`Firebase Auth unavailable: ${err?.message || err}`, true);
        return null;
      } finally {
        authState.authPromise = null;
      }
    })();
    return authState.authPromise;
  }

  async function getIdToken() {
    const client = await ensureAuthClient();
    const activeUser = client?.auth?.currentUser || authState.user;
    if (!activeUser) return '';
    return activeUser.getIdToken();
  }

  function updateAuthUi() {
    const { authBadge, authBtn, authPill } = controls;
    if (!authBadge || !authBtn) return;
    if (authState.mode !== 'live') {
      authBadge.textContent = 'Local Preset · Curated LG Catalog';
      authBadge.classList.remove('is-signed-in');
      authPill?.classList.remove('is-warning');
      authBtn.hidden = true;
      authBtn.disabled = true;
      return;
    }
    if (authState.user) {
      authBadge.textContent = `Signed in · ${authState.user.email || 'LG Partner Account'}`;
      authBadge.classList.add('is-signed-in');
      authPill?.classList.remove('is-warning');
      authBtn.hidden = true;
      authBtn.disabled = true;
    } else {
      authBadge.textContent = 'Sign in for Partner Portal';
      authBadge.classList.remove('is-signed-in');
      authPill?.classList.add('is-warning');
      authBtn.hidden = false;
      authBtn.textContent = 'Sign in';
      authBtn.disabled = false;
    }
  }

  function syncHeaderControls() {
    const isLive = authState.mode === 'live';
    controls.modePresetBtn?.classList.toggle('is-active', !isLive);
    controls.modeLiveBtn?.classList.toggle('is-active', isLive);
    if (controls.liveSkulyticsCheck) {
      controls.liveSkulyticsCheck.disabled = !isLive;
      if (!isLive) {
        controls.liveSkulyticsCheck.checked = false;
        actionsRef?.setAllowLiveSkulytics(false);
      }
    }
    if (controls.liveToggleWrap) {
      controls.liveToggleWrap.hidden = !isLive;
    }
    updateAuthUi();

    if (!actionsRef) return;
    if (isLive && authState.user) {
      actionsRef.activatePartnerPortal();
    } else {
      actionsRef.deactivatePartnerPortal();
    }
  }

  const partnerTransport = createFirebasePartnerTransport({
    baseUrl: normalizedBaseUrl,
    getAuthToken: getIdToken,
  });

  const liveClient = createUc7LiveClient({
    apiBaseUrl: normalizedBaseUrl,
    getIdToken,
  });

  const turnClient = {
    sendTurn(payload, onEvent) {
      return liveClient.sendTurn({
        ...payload,
        onEvent,
      });
    },
    async deleteSession(sessionId) {
      if (!sessionId) return;
      const headers = {};
      try {
        const tok = await getIdToken();
        if (tok) headers.Authorization = `Bearer ${tok}`;
      } catch (_) {}
      await fetch(`${normalizedBaseUrl}/uc7/a2ui/sessions/${encodeURIComponent(sessionId)}`, {
        method: 'DELETE',
        headers,
      });
    },
  };

  const healthClient = {
    async getHealth() {
      const resp = await fetch(`${normalizedBaseUrl}/uc7/a2ui/health`, {
        method: 'GET',
        headers: { Accept: 'application/json' },
        cache: 'no-store',
      });
      if (!resp.ok) return null;
      return resp.json();
    },
  };

  const studio = mountUc7Studio({
    rootEl: section,
    partnerTransport,
    turnClient,
    healthClient,
    title: 'LG North America B2B A2UI Studio',
    initialMode: 'preset',
    initialStatusText: 'Ready · Custom A2UI v1.0 Catalog',
    initialAdminFolded: readInitialAdminFolded(),
    renderHeaderExtra: (slotEl, studioActions) => {
      actionsRef = studioActions;
      const sigOpts = studioActions.signal ? { signal: studioActions.signal } : undefined;

      slotEl.innerHTML = `
        <div class="uc7-auth-strip" id="uc7-authStrip">
          <span class="uc7-auth-pill">
            <span class="uc7-auth-dot" aria-hidden="true"></span>
            <span class="uc7-auth-badge" id="uc7-authBadge">Local Preset</span>
          </span>
          <button type="button" class="uc7-auth-btn" id="uc7-signInBtn" hidden>Sign in</button>
        </div>
        <div class="uc7-mode-switch" role="group" aria-label="Execution Mode">
          <button type="button" class="uc7-mode-btn is-active" id="uc7-modePresetBtn">Local Preset</button>
          <button type="button" class="uc7-mode-btn" id="uc7-modeLiveBtn">Partner Portal (Live)</button>
        </div>
        <label class="uc7-live-skulytics-toggle" hidden title="Check live manufacturer catalog for unlisted LG or competitor SKUs.">
          <input type="checkbox" id="uc7-liveSkulyticsCheck" />
          <span>Live Catalog Sync</span>
        </label>
        <button type="button" class="uc7-admin-fold-btn" id="uc7-adminFoldBtn" title="Fold Studio Controls for clean demo presentation" aria-label="Fold Studio Controls">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="18 15 12 9 6 15"></polyline></svg>
        </button>
      `;

      controls = {
        authBadge: slotEl.querySelector('#uc7-authBadge'),
        authBtn: slotEl.querySelector('#uc7-signInBtn'),
        authPill: slotEl.querySelector('.uc7-auth-pill'),
        modePresetBtn: slotEl.querySelector('#uc7-modePresetBtn'),
        modeLiveBtn: slotEl.querySelector('#uc7-modeLiveBtn'),
        liveToggleWrap: slotEl.querySelector('.uc7-live-skulytics-toggle'),
        liveSkulyticsCheck: slotEl.querySelector('#uc7-liveSkulyticsCheck'),
      };
      const foldBtn = slotEl.querySelector('#uc7-adminFoldBtn');
      const unfoldBtn = section.querySelector('#uc7-adminUnfoldBtn');

      controls.modePresetBtn?.addEventListener('click', () => {
        authState.mode = 'preset';
        studioActions.setExecutionMode('preset', {
          clearChat: false,
          statusText: 'Switched to Local Preset mode (no login required).',
        });
        syncHeaderControls();
      }, sigOpts);

      controls.modeLiveBtn?.addEventListener('click', async () => {
        authState.mode = 'live';
        studioActions.setExecutionMode('live', { clearChat: false });
        syncHeaderControls();
        await ensureAuthClient();
        const payload = await studioActions.refreshLiveHealth();
        const counts = payload?.counts || studioActions.getState().liveHealthCounts;
        const liveStatus = counts && Number(counts.lg_products) > 0
          ? `Connected to LG Partner Portal (${counts.lg_products} LG / ${counts.competitor_refs} Comp SKUs).`
          : 'Connected to LG Partner Portal (Live Catalog).';
        if (studioActions.getState().stage === 'concierge' && counts) {
          studioActions.renderConciergeHome({ clearChat: false, statusText: liveStatus });
        } else {
          studioActions.setStatus(liveStatus);
        }
      }, sigOpts);

      controls.liveSkulyticsCheck?.addEventListener('change', (ev) => {
        studioActions.setAllowLiveSkulytics(Boolean(ev.target?.checked));
      }, sigOpts);

      controls.authBtn?.addEventListener('click', async () => {
        const client = await ensureAuthClient();
        if (!client) return;
        try {
          await signInWithGoogle(client);
        } catch (err) {
          studioActions.setStatus(`Google Sign-In failed: ${err?.message || err}`, true);
        }
      }, sigOpts);

      foldBtn?.addEventListener('click', () => {
        studioActions.setAdminFolded(true);
        saveAdminFoldedPref(true);
      }, sigOpts);

      unfoldBtn?.addEventListener('click', () => {
        saveAdminFoldedPref(false);
      }, sigOpts);

      syncHeaderControls();

      return () => {
        actionsRef = null;
        slotEl.replaceChildren();
      };
    },
  });

  // Web-only isolated 64px host sidebar rail controller (no interference with UC1-UC6)
  const hostSidebar = typeof document !== 'undefined' ? document.getElementById('sidebar') : null;
  const hostSidebarToggleBtn = typeof document !== 'undefined' ? document.getElementById('sidebarToggleBtn') : null;
  if (hostSidebar && typeof document !== 'undefined' && document.body && studio) {
    const railSig = studio.actions.signal ? { signal: studio.actions.signal } : undefined;
    const syncUc7RailOnBodyChange = () => {
      const uc7Active = document.body.classList.contains('uc7-active');
      if (uc7Active) {
        hostSidebar.classList.remove('uc7-rail-pinned');
        hostSidebar.classList.add('uc7-rail-dismissed');
        if (document.activeElement && hostSidebar.contains(document.activeElement)) {
          document.activeElement.blur();
        }
      } else {
        hostSidebar.classList.remove('uc7-rail-dismissed', 'uc7-rail-pinned');
      }
    };

    const dismissResetHandler = () => {
      if (document.body.classList.contains('uc7-active')) {
        hostSidebar.classList.remove('uc7-rail-dismissed');
      }
    };
    hostSidebar.addEventListener('pointerleave', dismissResetHandler, railSig);
    hostSidebar.addEventListener('mouseleave', dismissResetHandler, railSig);

    hostSidebarToggleBtn?.addEventListener('click', () => {
      if (!document.body.classList.contains('uc7-active')) return;
      const expanded = hostSidebar.getBoundingClientRect().width > 100;
      if (expanded) {
        hostSidebar.classList.remove('uc7-rail-pinned');
        hostSidebar.classList.add('uc7-rail-dismissed');
        hostSidebarToggleBtn.blur();
      } else {
        hostSidebar.classList.remove('uc7-rail-dismissed');
        hostSidebar.classList.add('uc7-rail-pinned');
      }
    }, railSig);

    let bodyObserver = null;
    if (typeof MutationObserver === 'function') {
      bodyObserver = new MutationObserver(syncUc7RailOnBodyChange);
      bodyObserver.observe(document.body, { attributes: true, attributeFilter: ['class'] });
      studio.actions.signal?.addEventListener('abort', () => {
        bodyObserver?.disconnect();
        bodyObserver = null;
      }, { once: true });
    }
    syncUc7RailOnBodyChange();
  }

  return studio;
}
