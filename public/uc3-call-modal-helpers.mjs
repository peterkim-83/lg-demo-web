export function formatCallDuration(seconds) {
  if (!Number.isFinite(seconds) || seconds <= 0) return '00:00';
  const total = Math.floor(seconds);
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function extractDiscussedModels(transcriptItems) {
  if (!Array.isArray(transcriptItems) || transcriptItems.length === 0) return [];
  const pattern = /\b(?:49|55|65|75|86|98|110)[A-Z]{2}\d[A-Z0-9]*(?:-[A-Z0-9]+)?\b/gi;
  const seen = new Set();
  const models = [];
  for (const item of transcriptItems) {
    const text = String(item?.text || '');
    const matches = text.match(pattern);
    if (!matches) continue;
    for (const raw of matches) {
      const normalized = raw.toUpperCase();
      if (!seen.has(normalized)) {
        seen.add(normalized);
        models.push(normalized);
      }
    }
  }
  return models;
}

export function buildToolActivityLabel(msg) {
  if (msg?.type !== 'invoking_tool') return null;
  const normalized = String(msg?.toolName || '').replace(/[-_\s]/g, '').toLowerCase();
  if (normalized === 'handoff') {
    return '전문 엔지니어(Sarah) 연결 준비 중...';
  }
  if (normalized === 'querycorpus') {
    return 'LG 상업용 디스플레이 기술 스펙 조회 중...';
  }
  if (normalized === 'hangup') {
    return '상담 마무리 중...';
  }
  return null;
}

export function categorizeCallError(error) {
  const name = String(error?.name || '');
  const message = String(error?.message || error || '');
  const lower = message.toLowerCase();

  if (
    name === 'NotAllowedError' ||
    name === 'NotFoundError' ||
    name === 'NotReadableError' ||
    lower.includes('마이크') ||
    lower.includes('permission') ||
    lower.includes('microphone')
  ) {
    return {
      category: 'mic',
      title: '마이크 권한 또는 입력 장치 확인 필요',
      detail: '브라우저에서 마이크 접근이 허용되지 않았거나 입력 장치를 찾을 수 없습니다.',
      hint: '주소창 왼쪽의 권한 아이콘에서 마이크를 허용한 뒤 다시 연결하세요.',
      canRetry: true,
    };
  }

  if (lower.includes('401') || lower.includes('403') || lower.includes('로그인') || lower.includes('권한이 없습니다')) {
    return {
      category: 'auth',
      title: '계정 인증 또는 데모 권한 확인 필요',
      detail: message || '통화 세션을 시작할 수 있는 계정 권한이 확인되지 않았습니다.',
      hint: 'Google 로그인 상태를 확인한 뒤 다시 시도하세요.',
      canRetry: true,
    };
  }

  if (lower.includes('초과') || lower.includes('timeout') || lower.includes('timed out')) {
    return {
      category: 'timeout',
      title: '연결 응답 시간이 초과되었습니다',
      detail: message || '실시간 음성 또는 아바타 서버 응답이 지연되고 있습니다.',
      hint: '네트워크 상태를 확인한 뒤 다시 연결해 주세요.',
      canRetry: true,
    };
  }

  return {
    category: 'network',
    title: '실시간 통화 연결에 실패했습니다',
    detail: message || '음성 세션 서버와 연결하는 중 예기치 않은 오류가 발생했습니다.',
    hint: '잠시 후 다시 연결하거나, 반복되면 음성 전용 모드로 시도하세요.',
    canRetry: true,
  };
}

export function formatTimelineLogNdjson(entries) {
  if (!Array.isArray(entries) || entries.length === 0) return '';
  return entries.map(entry => JSON.stringify(entry)).join('\n');
}

export async function copyTimelineLog(
  entries,
  { clipboard = globalThis?.navigator?.clipboard, onFallbackDump = null } = {}
) {
  const count = Array.isArray(entries) ? entries.length : 0;
  const text = formatTimelineLogNdjson(entries);
  if (!text) {
    return { ok: false, count: 0, mode: 'empty', text: '' };
  }
  if (typeof clipboard?.writeText === 'function') {
    try {
      await clipboard.writeText(text);
      return { ok: true, count, mode: 'clipboard', text };
    } catch {}
  }
  if (typeof onFallbackDump === 'function') {
    onFallbackDump(text);
  } else {
    console.info('[uc3-timeline-dump]\n' + text);
  }
  return { ok: false, count, mode: 'console', text };
}
