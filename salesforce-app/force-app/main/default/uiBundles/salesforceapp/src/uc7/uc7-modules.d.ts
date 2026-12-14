declare module '@/uc7/vendor/a2ui-v1.mjs' {
  export const A2uiSurface: unknown;
  export class MessageProcessor {
    model: { getSurface: (id: string) => A2uiSurfaceModel | undefined };
    constructor(
      catalogs: unknown[],
      onAction?: (actionPayload: Record<string, unknown>) => Promise<void> | void,
      options?: Record<string, unknown>
    );
    processMessages(messages: unknown[]): void;
    onSurfaceCreated(cb: (surface: A2uiSurfaceModel) => void): void;
    onSurfaceDeleted(cb: (surfaceId: string) => void): void;
  }
  export const STRICT_VALIDATION: unknown;
  export const basicCatalog: unknown;
  export function injectBasicCatalogStyles(): void;

  export interface A2uiSurfaceModel {
    id: string;
    dataModel?: { get: (path: string) => unknown };
    componentsModel?: { get: (id: string) => Record<string, unknown> | undefined };
  }
}

declare module '@/uc7/uc7-a2ui-catalog.mjs' {
  export const UC7_B2B_CATALOG_ID: string;
  export const UC7_CUSTOM_COMPONENT_NAMES: readonly string[];
  export const lgB2bCatalog: unknown;
}

declare module '@/uc7/uc7-a2ui-presets.mjs' {
  export interface Uc7PresetPrompt {
    id: string;
    label: string;
    prompt: string;
  }
  export interface Uc7TurnResult {
    stage: string;
    surfaceType?: string;
    dataSource: string;
    reply: string;
    a2ui_messages: Record<string, unknown>[];
  }
  export interface Uc7LocalEngine {
    getState: () => Record<string, unknown>;
    handlePrompt: (message: string) => Uc7TurnResult;
    handleAction: (action: { name: string; surfaceId?: string; context?: Record<string, unknown> }) => Uc7TurnResult;
    snapshot?: () => unknown;
    restore?: (snap: unknown) => void;
  }
  export interface Uc7SseEvent {
    event: string;
    data: Record<string, unknown>;
  }
  export interface Uc7CopilotPromptGroup {
    label: string;
    indices: readonly number[];
  }
  export interface Uc7CopilotUiConfig {
    headerTitle: string;
    headerMeta: string;
    welcomeMessage: string;
    shortcutsLabel: string;
    shortcutPromptIndices: readonly number[];
    promptsSummary: string;
    inputPlaceholder: string;
    promptGroups: readonly Uc7CopilotPromptGroup[];
  }
  export const UC7_SURFACE_ID: string;
  export const UC7_PRESET_PROMPTS: readonly Uc7PresetPrompt[];
  export const UC7_COPILOT_UI_CONFIG: Uc7CopilotUiConfig;
  export function buildUc7ConciergeSurface(surfaceId?: string, stats?: Record<string, unknown> | null): Record<string, unknown>[];
  export function createUc7LocalEngine(): Uc7LocalEngine;
  export function parseUc7SseBuffer(buffer: string, onEvent: (ev: Uc7SseEvent) => void): string;
  export function createUc7LiveClient(opts: {
    apiBaseUrl: string;
    fetchImpl?: typeof fetch;
    getIdToken: () => Promise<string | null>;
  }): {
    sendTurn: (opts: {
      sessionId?: string;
      message?: string | null;
      action?: { name: string; surfaceId?: string; context?: Record<string, unknown> } | null;
      allowLiveSkulytics?: boolean;
      reasoningEffort?: string;
      onEvent?: (ev: Uc7SseEvent) => void;
    }) => Promise<Record<string, unknown>>;
  };
}

declare module '@/uc7/uc7-a2ui-export.mjs' {
  export interface Uc7SurfaceSnapshot {
    components: Record<string, unknown>[];
    dataModel: unknown;
    stage: string;
    title: string;
  }
  export function compileA2uiSurfaceToEmailHtml(snap: Uc7SurfaceSnapshot): string;
  export function compileA2uiSurfaceToPlainText(snap: Uc7SurfaceSnapshot): string;
  export function buildStandaloneQuickPageHtml(snap: Uc7SurfaceSnapshot): string;
  export function compileDistributorProposal(opts?: Record<string, unknown>): Record<string, unknown>;
  export function buildSubmittalBinderHtml(opts?: Record<string, unknown>): string;
}

declare module '@/uc7/uc7-partner-transport.mjs' {
  export interface PartnerTransport {
    kind: 'firebase' | 'salesforce_apex';
    request: <T = Record<string, unknown>>(
      method: string,
      subPath: string,
      opts?: { body?: unknown; query?: Record<string, unknown> }
    ) => Promise<T>;
  }

  export function createSalesforceApexPartnerTransport(opts?: {
    apexProxyBase?: string;
    fetchImpl?: typeof fetch;
    csrfHeaders?: Record<string, string>;
  }): PartnerTransport;

  export function createPartnerApiClient(opts: {
    transport: PartnerTransport;
    portalRole?: 'buyer' | 'bsr';
    getDemoPersonaKey?: () => string;
  }): {
    portalRole: 'buyer' | 'bsr';
    transportKind: string;
    getMe: () => Promise<Record<string, unknown>>;
    listProjects: () => Promise<Record<string, unknown>>;
    getProject: (projectId: string) => Promise<Record<string, unknown>>;
    getSubmittalAudit: (projectId: string) => Promise<Record<string, unknown>>;
    listRequests: (opts?: { syncScope?: string; projectId?: string }) => Promise<Record<string, unknown>>;
    confirmRequest: (requestId: string, payload: Record<string, unknown>) => Promise<Record<string, unknown>>;
    findEolSubstitutes: (payload: Record<string, unknown>) => Promise<Record<string, unknown>>;
  };
}

declare module '@/uc7/uc7-partner-shell.mjs' {
  import type { PartnerTransport } from '@/uc7/uc7-partner-transport.mjs';

  export interface Uc7PartnerShell {
    portalRole: 'buyer' | 'bsr';
    hostMode: 'web' | 'salesforce';
    isActive: () => boolean;
    getActiveTab: () => string;
    getLastViewBeforeA2ui: () => string;
    getWorkspaceContext: () => Record<string, unknown>;
    activate: () => Promise<void>;
    deactivate: () => void;
    destroy: () => void;
    switchTab: (tabId: string) => Promise<void>;
    promoteFromTier1: (intentPayload: Record<string, unknown>) => Promise<Record<string, unknown> | null>;
    onA2uiTurnResult: (opts?: { isPreserve?: boolean }) => void;
    refresh: () => Promise<void>;
  }

  export function createUc7PartnerShell(opts: {
    rootEl?: HTMLElement | null;
    headerEl?: HTMLElement | null;
    paneEl?: HTMLElement | null;
    canvasStageEl?: HTMLElement | null;
    streamBannerEl?: HTMLElement | null;
    transport?: PartnerTransport;
    portalRole?: 'buyer' | 'bsr';
    hostMode?: 'web' | 'salesforce';
    onStatus?: (msg: string, isErr?: boolean) => void;
    onAskCopilot?: (promptText: string) => void;
    getTier1PromoteIntent?: () => Record<string, unknown> | null;
  }): Uc7PartnerShell;
}
