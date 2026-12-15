import { fireEvent, render, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { useEffect, useRef } from 'react';
import { createUc7PartnerShell } from '@/uc7/uc7-partner-shell.mjs';
import { UC7_COPILOT_UI_CONFIG, UC7_SURFACE_ID, buildUc7ConciergeSurface } from '@/uc7/uc7-a2ui-presets.mjs';
import { mountUc7Studio } from '@/uc7/uc7-studio-app.mjs';

function Harness({ transport }: { transport: Parameters<typeof createUc7PartnerShell>[0]['transport'] }) {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const headerRef = useRef<HTMLDivElement | null>(null);
  const paneRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const shell = createUc7PartnerShell({
      rootEl: rootRef.current,
      headerEl: headerRef.current,
      paneEl: paneRef.current,
      canvasStageEl: canvasRef.current,
      transport,
      portalRole: 'buyer',
      hostMode: 'salesforce'
    });
    void shell.activate().then(() => shell.switchTab('bsr_requests'));
    return () => {
      shell.destroy();
    };
  }, [transport]);

  return (
    <div ref={rootRef}>
      <div ref={headerRef} data-uc7-partner-header hidden />
      <div ref={paneRef} data-uc7-partner-pane hidden />
      <div ref={canvasRef} data-uc7-canvas-stage />
    </div>
  );
}

describe('Uc7PartnerShell in Salesforce hostMode', () => {
  it('mounts 5 partner tabs, hides Demo Simulator, displays Sales Cloud links & updates, and cleans up on unmount', async () => {
    const fakeTransport = {
      kind: 'salesforce_apex' as const,
      request: vi.fn(async (_method: string, subPath: string) => {
        if (subPath === '/me') {
          return {
            portalRole: 'buyer',
            demoPersonaSwitchAllowed: true,
            demoBsrSimulatorEnabled: true,
            availablePersonas: [{ demo_persona_key: 'builder_vp', partner_type: 'Multi-Family Builder', company_name: 'Summit Ridge' }],
            partnerAccount: {
              partner_account_id: 'PA-1',
              demo_persona_key: 'builder_vp',
              company_name: 'Summit Ridge',
              partner_type: 'Multi-Family Builder',
              assigned_bsr_name: 'Marcus Vance'
            },
            counts: { projects: 1, openRequests: 1, confirmedRequests: 0 }
          };
        }
        if (subPath === '/projects') {
          return {
            projects: [{ project_id: 'PRJ-1', project_name: 'Austin Tower', status: 'PENDING_BSR', active_revision: { revision_no: 1, reference_total_usd: 150000 } }]
          };
        }
        if (subPath.startsWith('/projects/')) {
          return {
            project_id: 'PRJ-1',
            project_name: 'Austin Tower',
            status: 'PENDING_BSR',
            active_revision: { quote_revision_id: 'REV-1', revision_no: 1, line_items: [], accessories: [], reference_total_usd: 150000 }
          };
        }
        if (subPath === '/requests') {
          return {
            requests: [
              {
                request_id: 'REQ-1',
                project_id: 'PRJ-1',
                quote_revision_id: 'REV-1',
                status: 'CONFIRMED',
                sync_status: 'SYNCED',
                effective_pricing_status: 'BSR_CONFIRMED',
                subject: '[REQ-1][UC7-SPA] Austin Tower',
                sf_opportunity_url: 'https://asset3-dev-ed.develop.my.salesforce.com/lightning/r/Opportunity/0061/view',
                sf_task_url: 'https://asset3-dev-ed.develop.my.salesforce.com/lightning/r/Task/00T1/view',
                sf_task_status: 'Completed',
                sf_sales_cloud_update: {
                  taskStatus: 'Completed',
                  oppStage: 'Negotiation/Review',
                  oppAmount: 141000,
                  taskOwner: 'Marcus Vance',
                  taskDescription: 'Confirmed via Sales Cloud Task'
                }
              }
            ]
          };
        }
        return {};
      })
    };

    const { container, unmount } = render(
      <Harness transport={fakeTransport as unknown as Parameters<typeof createUc7PartnerShell>[0]['transport']} />
    );

    await waitFor(() => {
      expect(container.textContent).toContain('Sales Rep Requests');
      expect(container.textContent).toContain('Sales Cloud Update');
    });

    expect(container.textContent).toContain('Confirmed via Sales Cloud Task');
    expect(container.textContent).toContain('Synced with Salesforce');
    expect(container.textContent).toContain('LG Confirmed');
    expect(container.textContent).not.toContain('Demo Rep Review (Simulator)');
    expect(container.textContent).not.toMatch(
      /REFERENCE_ESTIMATE|BSR_CONFIRMED|PRICE_LOCK_EXPIRED|COUNTER_OFFERED|PENDING_SF|RECONCILE_NEEDED|PENDING_BSR/
    );
    expect(container.querySelector('a[href*="/lightning/r/Opportunity/0061/view"]')).not.toBeNull();
    expect(container.querySelector('a[href*="/lightning/r/Task/00T1/view"]')).not.toBeNull();

    unmount();
    expect(container.innerHTML).toBe('');
  });

  it('mountUc7Studio shares Copilot copy, toggles Stream drawer + backdrop, and cleans up DOM/timers on destroy', async () => {
    function StudioHarness() {
      const ref = useRef<HTMLElement | null>(null);
      useEffect(() => {
        const el = ref.current;
        if (!el) return undefined;
        const studio = mountUc7Studio({
          rootEl: el,
          title: 'Partner Portal & Spec Studio (A2UI v1.0)',
          eyebrow: 'LG North America B2B',
          initialMode: 'live',
          turnClient: {
            sendTurn: vi.fn(async () => ({
              session_id: 's-vitest-1',
              stage: 'discover',
              surfaceType: 'Spec Discovery',
              data_source: 'LG Commercial Catalog',
              reply: 'Buffered Salesforce turn reply.',
              a2ui_messages: buildUc7ConciergeSurface(UC7_SURFACE_ID),
            })),
          },
          healthClient: {
            getHealth: vi.fn(async () => ({ counts: { lg_products: 444, competitor_refs: 781 } })),
          },
        });
        return () => studio?.destroy();
      }, []);
      return <section className="view-section uc7-sf-root" id="view-uc7" ref={ref} />;
    }

    const { container, unmount } = render(<StudioHarness />);
    const rootEl = container.querySelector('#view-uc7') as HTMLElement;
    expect(rootEl).not.toBeNull();
    expect(container.textContent).toContain(UC7_COPILOT_UI_CONFIG.welcomeMessage);
    expect(container.textContent).toContain(UC7_COPILOT_UI_CONFIG.promptsSummary);

    const toggleBtn = container.querySelector('#uc7-inspectorToggleBtn') as HTMLButtonElement;
    const backdrop = container.querySelector('#uc7-drawerBackdrop') as HTMLElement;
    const shimmerOverlay = container.querySelector('#uc7-shimmerOverlay') as HTMLElement;
    expect(backdrop.hidden).toBe(true);
    expect(shimmerOverlay).not.toBeNull();
    expect(shimmerOverlay.hidden).toBe(true);

    fireEvent.click(toggleBtn);
    expect(rootEl.classList.contains('is-inspector-open')).toBe(true);
    expect(backdrop.hidden).toBe(false);

    fireEvent.click(backdrop);
    expect(rootEl.classList.contains('is-inspector-open')).toBe(false);
    expect(backdrop.hidden).toBe(true);

    unmount();
    expect(rootEl.innerHTML).toBe('');
  });
});
