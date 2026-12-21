/* ==========================================================================
   LG Demo Web — Executive Command Theater Controllers (Overdrive Layer)
   Focus: Home (#view-home), Left Panel (#sidebar), and UC 3 (#view-uc3) ONLY
   Pure Vanilla ESM, 0 external deps, full prefers-reduced-motion & fallback.
   ========================================================================== */

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function initUc3OscilloscopeDeck() {
  const viewUc3 = document.getElementById('view-uc3');
  const canvas = document.getElementById('uc3-waveCanvas');
  const pillEl = document.getElementById('uc3-consolePill');
  const agentNameEl = document.getElementById('uc3-consoleAgentName');
  const channelTagEl = document.getElementById('uc3-consoleChannelTag');
  const agentGrid = document.getElementById('uc3-agentGrid');
  const uc3Vis = document.getElementById('uc3-visualizer');
  const uc3End = document.getElementById('uc3-endBtn');
  const uc3Loading = document.getElementById('uc3-loading');
  if (!viewUc3 || !canvas) return;

  const ctx = canvas.getContext('2d');
  const reduceMotion = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  let state = 'standby'; // 'standby' | 'live' | 'processing'
  let rafId = 0;
  let phase = 0;
  let width = 320;
  let height = 54;

  const syncConsoleState = () => {
    const activeCard = agentGrid?.querySelector('.uc3-agent-card.is-active');
    const activeId = activeCard?.dataset?.agentId || '';
    const activeName = activeCard?.querySelector('.uc3-agent-name')?.textContent?.trim() || 'Voice Agent';
    if (agentNameEl) agentNameEl.textContent = activeName;
    if (channelTagEl) {
      channelTagEl.textContent = activeId === 'liam'
        ? 'Dual Avatar · Liam → Sarah'
        : 'WebRTC HD Voice';
    }

    const visActive = uc3Vis && uc3Vis.style.display && uc3Vis.style.display !== 'none';
    const endActive = uc3End && uc3End.style.display && uc3End.style.display !== 'none';
    const loadingActive = uc3Loading && uc3Loading.style.display && uc3Loading.style.display !== 'none';

    if (visActive || endActive) state = 'live';
    else if (loadingActive) state = 'processing';
    else state = 'standby';

    if (pillEl) {
      pillEl.classList.toggle('is-live', state === 'live');
      pillEl.classList.toggle('is-processing', state === 'processing');
      pillEl.textContent = state === 'live' ? 'ON AIR' : state === 'processing' ? 'ANALYZING' : 'STANDBY';
    }
  };

  const resizeCanvas = () => {
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    width = rect.width;
    height = rect.height;
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    if (ctx) ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    drawFrame(true);
  };

  const drawWave = (amp, freq, speed, stroke, lineWidth, alpha, phaseOffset) => {
    if (!ctx) return;
    ctx.save();
    ctx.beginPath();
    const midY = height / 2;
    const step = 3;
    for (let x = 0; x <= width; x += step) {
      const norm = x / width;
      const env = Math.sin(norm * Math.PI); // taper cleanly at edges
      const y = midY + Math.sin(norm * freq * Math.PI * 2 + phase * speed + phaseOffset) * amp * env;
      if (x === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.strokeStyle = stroke;
    ctx.globalAlpha = alpha;
    ctx.lineWidth = lineWidth;
    ctx.lineCap = 'round';
    ctx.stroke();
    ctx.restore();
  };

  const drawFrame = (isStatic = false) => {
    if (!ctx || !width || !height) return;
    ctx.clearRect(0, 0, width, height);

    if (state === 'live') {
      drawWave(isStatic ? 11 : 14, 3.6, 1.8, '#E11D48', 2.0, 0.92, 0);
      drawWave(isStatic ? 8 : 10, 5.2, -1.4, '#34D399', 1.5, 0.72, 1.4);
      drawWave(isStatic ? 5 : 6.5, 2.4, 2.3, '#FB7185', 1.2, 0.55, 2.8);
    } else if (state === 'processing') {
      drawWave(isStatic ? 7 : 8.5, 4.4, 2.0, '#F59E0B', 1.8, 0.85, 0);
      drawWave(isStatic ? 4 : 5, 2.8, -1.2, '#FCD34D', 1.2, 0.5, 1.8);
    } else {
      drawWave(isStatic ? 3.5 : 4.2, 2.8, 0.75, '#E11D48', 1.4, 0.55, 0);
      drawWave(isStatic ? 2.5 : 3.0, 4.0, -0.5, '#64748B', 1.1, 0.45, 1.6);
      drawWave(isStatic ? 1.8 : 2.2, 1.8, 0.4, '#FB7185', 1.0, 0.25, 3.1);
    }
  };

  const stopLoop = () => {
    if (rafId) {
      window.cancelAnimationFrame(rafId);
      rafId = 0;
    }
  };

  const shouldAnimate = () => !reduceMotion && !document.hidden && viewUc3.classList.contains('active');

  const tick = () => {
    if (!shouldAnimate()) {
      rafId = 0;
      return;
    }
    phase += state === 'live' ? 0.08 : state === 'processing' ? 0.065 : 0.025;
    drawFrame(false);
    rafId = window.requestAnimationFrame(tick);
  };

  const syncPlayback = () => {
    syncConsoleState();
    if (shouldAnimate()) {
      resizeCanvas();
      if (!rafId) rafId = window.requestAnimationFrame(tick);
    } else {
      stopLoop();
      drawFrame(true);
    }
  };

  if (typeof ResizeObserver === 'function') {
    const ro = new ResizeObserver(() => resizeCanvas());
    ro.observe(canvas);
  }

  if (typeof MutationObserver === 'function') {
    const mo = new MutationObserver(() => syncPlayback());
    mo.observe(viewUc3, { attributes: true, attributeFilter: ['class'] });
    if (agentGrid) mo.observe(agentGrid, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] });
    if (uc3Vis) mo.observe(uc3Vis, { attributes: true, attributeFilter: ['style'] });
    if (uc3End) mo.observe(uc3End, { attributes: true, attributeFilter: ['style'] });
    if (uc3Loading) mo.observe(uc3Loading, { attributes: true, attributeFilter: ['style'] });
  }

  document.addEventListener('visibilitychange', syncPlayback);
  syncPlayback();
}

export function initDemoOverdrive({ switchView, selectUc3Agent } = {}) {
  // 1. Cursor-tracking Spotlight Engine (Home Flagship Bento & UC3 Agent Cards only)
  let pendingEv = null;
  let rafId = 0;
  let lastClientX = 0;
  let lastClientY = 0;
  const SPOTLIGHT_SEL = '.obs-spotlight, #view-uc3 .uc3-agent-card';

  const flushSpotlight = () => {
    rafId = 0;
    if (!pendingEv) return;
    const card = pendingEv.target?.closest?.(SPOTLIGHT_SEL);
    pendingEv = null;
    if (!card) return;
    const rect = card.getBoundingClientRect();
    card.style.setProperty('--mx', `${Math.round(lastClientX - rect.left)}px`);
    card.style.setProperty('--my', `${Math.round(lastClientY - rect.top)}px`);
  };

  document.addEventListener('pointermove', (ev) => {
    if (ev.pointerType !== 'mouse' && ev.pointerType !== 'pen') return;
    if (!ev.target?.closest?.(SPOTLIGHT_SEL)) return;
    lastClientX = ev.clientX;
    lastClientY = ev.clientY;
    pendingEv = ev;
    if (!rafId) rafId = window.requestAnimationFrame(flushSpotlight);
  }, { passive: true });

  // 2. Architecture Lightbox Modal
  const archDialog = document.getElementById('obs-archLightbox');
  const openArchLightbox = () => {
    if (!archDialog || typeof archDialog.showModal !== 'function') return;
    if (!archDialog.open) archDialog.showModal();
  };
  document.getElementById('obs-archPlateBtn')?.addEventListener('click', openArchLightbox);
  document.getElementById('obs-archZoomBtn')?.addEventListener('click', openArchLightbox);
  document.getElementById('obs-archCloseBtn')?.addEventListener('click', () => archDialog?.close());
  archDialog?.addEventListener('click', (ev) => {
    if (ev.target === archDialog) archDialog.close();
  });

  // 3. Executive Command Palette (Ctrl+K / Cmd+K)
  const palette = document.getElementById('obs-cmdPalette');
  const cmdInput = document.getElementById('obs-cmdInput');
  const cmdList = document.getElementById('obs-cmdList');
  const cmdTriggerBtn = document.getElementById('obs-cmdTriggerBtn');
  const homeCmdBtn = document.getElementById('obs-homeCmdBtn');

  const commands = [
    { group: '워크스페이스 이동', icon: 'home', title: 'Command Theater 홈', sub: '플래그십 쇼케이스 & 아키텍처 허브', badge: 'HOME', keywords: 'home dashboard overview 홈', action: () => switchView?.('view-home') },
    { group: '워크스페이스 이동', icon: 'mic', title: 'UC 3 · Voice & Avatar Callbot', sub: '실시간 WebRTC 음성 및 실사 아바타 상담', badge: 'UC 03', keywords: 'uc3 voice callbot audio avatar 음성 콜봇', action: () => switchView?.('view-uc3') },
    { group: '워크스페이스 이동', icon: 'database', title: 'UC 4 · CRM Text-to-SQL Intelligence', sub: '세션 컨텍스트 기반 자연어 SQL 분석', badge: 'UC 04', keywords: 'uc4 sql text-to-sql crm analytics 쿼리', action: () => switchView?.('view-uc4') },
    { group: '워크스페이스 이동', icon: 'article', title: 'UC 6 · FetchDoc Document Studio', sub: '게시 템플릿 운영·문서 생성 워크플로', badge: 'UC 06', keywords: 'uc6 fetchdoc document studio pdf 문서', action: () => switchView?.('view-uc6') },
    { group: '워크스페이스 이동', icon: 'auto_awesome', title: 'UC 7 · LG B2B A2UI Studio', sub: 'A2UI v1.0 북미 B2B 제품 추천·견적·상담', badge: 'UC 07', keywords: 'uc7 a2ui b2b studio quote lg skulytics', action: () => switchView?.('view-uc7') },

    { group: 'UC 3 에이전트 빠른 시연 점프', icon: 'record_voice_over', title: 'Liam → Sarah 실사 아바타 상담 열기', sub: '첫 발화 맥락 폼과 아바타 핸드오프 엔진 즉시 준비', badge: 'AVATAR', keywords: 'liam sarah avatar handoff 아바타 리암 사라', action: () => { switchView?.('view-uc3'); selectUc3Agent?.('liam'); } },
    { group: 'UC 3 에이전트 빠른 시연 점프', icon: 'support_agent', title: '제품문의 (B2B Inbound 상담)', sub: '키오스크 · LED 사이니지 영어 상담 스크립트', badge: 'I/B', keywords: 'uc3 inbound kiosk led 제품문의', action: () => { switchView?.('view-uc3'); selectUc3Agent?.('aa200fb3-13eb-4526-8cb2-e6337cb0e179'); } },
    { group: 'UC 3 에이전트 빠른 시연 점프', icon: 'hotel', title: '호주 Marriott B2B (디지털 사이니지)', sub: 'Outbound Lead-intake 스크립트 즉시 로드', badge: 'O/B', keywords: 'uc3 marriott australia 호텔 메리어트', action: () => { switchView?.('view-uc3'); selectUc3Agent?.('07b65fb0-3bfd-4ca8-a6c9-09d94ec5b3ca'); } },
    { group: 'UC 3 에이전트 빠른 시연 점프', icon: 'apartment', title: '싱가포르 Pan Pacific (디지털 사이니지)', sub: 'Outbound Lead-intake 스크립트 즉시 로드', badge: 'O/B', keywords: 'uc3 pan pacific singapore 싱가포르', action: () => { switchView?.('view-uc3'); selectUc3Agent?.('eb16c363-d698-4166-814b-9100afcdbb16'); } },
    { group: 'UC 3 에이전트 빠른 시연 점프', icon: 'zoom_in', title: '시스템 아키텍처 다이어그램 확대', sub: 'Azure · n8n · Salesforce 전체 구성도 보기', badge: 'VIEW', keywords: 'architecture diagram zoom 아키텍처 구성도', action: openArchLightbox },

    { group: '보조 / 레거시 데모', icon: 'description', title: 'UC 1 · 지자체 PDF 추출 자동화', sub: '기존 테스트 데모', badge: 'UC 01', keywords: 'uc1 pdf 예산', action: () => switchView?.('view-uc1') },
    { group: '보조 / 레거시 데모', icon: 'bar_chart', title: 'UC 2 · CRM 제안서 초안 생성', sub: '기존 테스트 데모', badge: 'UC 02', keywords: 'uc2 proposal 제안서', action: () => switchView?.('view-uc2') },
    { group: '보조 / 레거시 데모', icon: 'school', title: 'UC 5 · 임직원 교육 자료 생성', sub: '기존 테스트 데모', badge: 'UC 05', keywords: 'uc5 training education 교육', action: () => switchView?.('view-uc5') },
  ];

  let filtered = commands.slice();
  let selectedIdx = 0;

  const renderPalette = () => {
    if (!cmdList) return;
    const q = String(cmdInput?.value || '').trim().toLowerCase();
    filtered = q
      ? commands.filter((c) => `${c.title} ${c.sub} ${c.badge} ${c.keywords}`.toLowerCase().includes(q))
      : commands.slice();
    if (selectedIdx >= filtered.length) selectedIdx = Math.max(0, filtered.length - 1);

    if (!filtered.length) {
      cmdList.innerHTML = '<div class="obs-cmd-empty">일치하는 워크스페이스나 시연 명령이 없습니다.</div>';
      return;
    }

    let lastGroup = '';
    const html = [];
    filtered.forEach((item, idx) => {
      if (item.group !== lastGroup) {
        lastGroup = item.group;
        html.push(`<div class="obs-cmd-group">${escapeHtml(item.group)}</div>`);
      }
      html.push(`
        <button type="button" class="obs-cmd-item${idx === selectedIdx ? ' is-selected' : ''}" role="option" aria-selected="${idx === selectedIdx}" data-cmd-idx="${idx}">
          <span class="obs-cmd-item-icon" aria-hidden="true"><span class="material-symbols-outlined obs-icon obs-icon--sm">${escapeHtml(item.icon)}</span></span>
          <span class="obs-cmd-item-copy">
            <span class="obs-cmd-item-title">${escapeHtml(item.title)}</span>
            <span class="obs-cmd-item-sub">${escapeHtml(item.sub)}</span>
          </span>
          <span class="obs-cmd-item-badge">${escapeHtml(item.badge)}</span>
        </button>
      `);
    });
    cmdList.innerHTML = html.join('');
  };

  const releaseSidebarFocus = () => {
    const sb = document.getElementById('sidebar');
    if (sb && document.activeElement && sb.contains(document.activeElement)) {
      document.activeElement.blur();
      sb.classList.add('rail-dismissed');
    }
  };

  const executeSelected = (idx = selectedIdx) => {
    const item = filtered[idx];
    if (!item) return;
    if (palette?.open) palette.close();
    releaseSidebarFocus();
    window.requestAnimationFrame(() => item.action?.());
  };

  const openPalette = () => {
    if (!palette || typeof palette.showModal !== 'function') return;
    if (cmdInput) cmdInput.value = '';
    selectedIdx = 0;
    renderPalette();
    if (!palette.open) palette.showModal();
    window.requestAnimationFrame(() => cmdInput?.focus());
  };

  palette?.addEventListener('close', releaseSidebarFocus);

  cmdTriggerBtn?.addEventListener('click', openPalette);
  homeCmdBtn?.addEventListener('click', openPalette);
  cmdInput?.addEventListener('input', () => {
    selectedIdx = 0;
    renderPalette();
  });
  cmdList?.addEventListener('click', (ev) => {
    const btn = ev.target?.closest?.('.obs-cmd-item');
    if (!btn) return;
    executeSelected(Number(btn.dataset.cmdIdx));
  });
  palette?.addEventListener('click', (ev) => {
    if (ev.target === palette) palette.close();
  });
  cmdInput?.addEventListener('keydown', (ev) => {
    if (ev.key === 'ArrowDown') {
      ev.preventDefault();
      if (filtered.length) {
        selectedIdx = (selectedIdx + 1) % filtered.length;
        renderPalette();
        cmdList?.querySelector('.obs-cmd-item.is-selected')?.scrollIntoView({ block: 'nearest' });
      }
    } else if (ev.key === 'ArrowUp') {
      ev.preventDefault();
      if (filtered.length) {
        selectedIdx = (selectedIdx - 1 + filtered.length) % filtered.length;
        renderPalette();
        cmdList?.querySelector('.obs-cmd-item.is-selected')?.scrollIntoView({ block: 'nearest' });
      }
    } else if (ev.key === 'Enter') {
      ev.preventDefault();
      executeSelected();
    }
  });

  document.addEventListener('keydown', (ev) => {
    if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'k') {
      ev.preventDefault();
      if (palette?.open) palette.close();
      else openPalette();
    }
  });

  // 4. UC3 Studio Console & Canvas2D Acoustic Oscilloscope
  initUc3OscilloscopeDeck();
}
