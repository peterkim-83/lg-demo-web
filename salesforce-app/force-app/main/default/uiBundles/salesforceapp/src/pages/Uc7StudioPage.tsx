import { useEffect, useRef } from 'react';
import '@/uc7/uc7-studio-core.css';
import '../uc7-sf-host.css';
import {
  mountUc7Studio,
  type Uc7StudioInstance,
} from '@/uc7/uc7-studio-app.mjs';
import {
  checkUc7ProxyHealth,
  clearUc7StreamTokenCache,
  deleteUc7ProxySession,
  executeUc7LiveTurn,
  getUc7SalesforcePartnerTransport,
  type Uc7ProxyTurnRequest,
} from '@/api/uc7ApexProxy';

/**
 * Thin Salesforce host wrapper for UC7 LG North America B2B Partner Portal & Studio.
 * All shared Studio UI, Progressive Replay, and Partner Portal flows come from synced @/uc7/uc7-studio-app.mjs.
 */
export function Uc7StudioPage() {
  const rootRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const rootEl = rootRef.current;
    if (!rootEl) return undefined;

    const syncTopOffset = () => {
      const topOffset = Math.max(0, Math.round(rootEl.getBoundingClientRect().top + window.scrollY));
      rootEl.style.setProperty('--uc7-top-offset', `${topOffset}px`);
    };
    syncTopOffset();
    const rafId = window.requestAnimationFrame(syncTopOffset);
    window.addEventListener('resize', syncTopOffset);

    let cancelled = false;
    const studio: Uc7StudioInstance | null = mountUc7Studio({
      rootEl,
      partnerTransport: getUc7SalesforcePartnerTransport(),
      turnClient: {
        async sendTurn(payload, onEvent) {
          const request: Uc7ProxyTurnRequest = {
            session_id: typeof payload.sessionId === 'string' && payload.sessionId ? payload.sessionId : undefined,
            message: (payload.message as string | null | undefined) ?? null,
            action: (payload.action as Uc7ProxyTurnRequest['action']) ?? null,
            allow_live_skulytics: Boolean(payload.allowLiveSkulytics),
            reasoning_effort: typeof payload.reasoningEffort === 'string' ? payload.reasoningEffort : 'none',
            preferred_template: (payload.preferredTemplate as string | null | undefined) ?? null,
            workspace_context: (payload.workspaceContext as Record<string, unknown> | undefined) || undefined,
          };
          const execution = await executeUc7LiveTurn(request, {
            onStatus: (data) => {
              if (!cancelled) onEvent?.({ event: 'status', data: data as unknown as Record<string, unknown> });
            },
            onStreamProgress: (data) => {
              if (!cancelled) onEvent?.({ event: 'stream_progress', data: data as unknown as Record<string, unknown> });
            },
            onStreamBlock: (data) => {
              if (!cancelled) onEvent?.({ event: 'stream_block', data: data as unknown as Record<string, unknown> });
            },
            onChatDelta: (delta) => {
              if (!cancelled) onEvent?.({ event: 'chat_delta', data: { delta } });
            },
            onReply: (data) => {
              if (!cancelled) onEvent?.({ event: 'reply', data: data as unknown as Record<string, unknown> });
            },
            onA2uiMessage: (data) => {
              if (!cancelled) onEvent?.({ event: 'a2ui_message', data });
            },
          });
          return {
            ...(execution.response as unknown as Record<string, unknown>),
            _transport: execution.transport,
          };
        },
        async deleteSession(sessionId) {
          if (!sessionId) return;
          clearUc7StreamTokenCache();
          await deleteUc7ProxySession(sessionId);
        },
      },
      healthClient: {
        getHealth: () => checkUc7ProxyHealth() as unknown as Promise<Record<string, unknown> | null>,
      },
      title: 'Partner Portal & Spec Studio (A2UI v1.0)',
      eyebrow: 'LG North America B2B',
      initialMode: 'live',
      initialStatusText: 'Connected to LG Commercial Partner Portal',
      initialAdminFolded: false,
      renderHeaderExtra: (slotEl) => {
        const pill = document.createElement('span');
        pill.className = 'uc7-mode-pill';

        const dot = document.createElement('span');
        dot.className = 'uc7-live-dot';
        dot.setAttribute('aria-hidden', 'true');

        const label = document.createElement('span');
        label.textContent = 'LG Commercial Live';

        pill.append(dot, label);
        slotEl.appendChild(pill);

        return () => {
          slotEl.replaceChildren();
        };
      },
    });

    if (studio && !cancelled) {
      studio.actions.activatePartnerPortal();
    }

    return () => {
      cancelled = true;
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('resize', syncTopOffset);
      studio?.destroy();
      clearUc7StreamTokenCache();
    };
  }, []);

  return <section className="view-section uc7-sf-root" id="view-uc7" lang="en-US" ref={rootRef} />;
}

export default Uc7StudioPage;
