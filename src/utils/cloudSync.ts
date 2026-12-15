import { CloudSyncConfig, PrompterBackupPayload, PrompterSettings, Script } from '../types';

export const CLOUD_GIST_FILENAME = 'smart-teleprompter-backup.json';
export const CLOUD_GIST_DESCRIPTION = '[Smart Teleprompter] 클라우드 대본 보관함';
const CLOUD_CONFIG_STORAGE_KEY = 'prompter_pro_cloud_sync_config';

export const DEFAULT_CLOUD_CONFIG: CloudSyncConfig = {
  token: '',
  gistId: null,
  username: null,
  autoSync: false,
  lastSyncedAt: null,
};

export function loadCloudSyncConfig(): CloudSyncConfig {
  try {
    const raw = localStorage.getItem(CLOUD_CONFIG_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      return {
        ...DEFAULT_CLOUD_CONFIG,
        ...parsed,
      };
    }
  } catch (e) {}
  return { ...DEFAULT_CLOUD_CONFIG };
}

export function saveCloudSyncConfig(config: CloudSyncConfig): void {
  try {
    localStorage.setItem(CLOUD_CONFIG_STORAGE_KEY, JSON.stringify(config));
  } catch (e) {
    console.warn('Failed to save cloud sync config:', e);
  }
}

export function clearCloudSyncConfig(): void {
  try {
    localStorage.removeItem(CLOUD_CONFIG_STORAGE_KEY);
  } catch (e) {}
  saveCachedCloudLibraryGistId(null);
}

/**
 * 두 대본 목록을 지능적으로 병합합니다.
 * - 동일한 ID가 있으면 updatedAt이 더 최신인 버전을 선택
 * - ID가 달라도 제목과 내용이 완전히 같으면 중복 생성 방지
 */
export function mergeScripts(localScripts: Script[], incomingScripts: Script[]): {
  merged: Script[];
  addedCount: number;
  updatedCount: number;
  primaryId: string;
} {
  const byId = new Map<string, Script>();
  const contentSignatures = new Map<string, string>();

  localScripts.forEach((s) => {
    byId.set(s.id, s);
    contentSignatures.set(`${(s.title || '').trim()}::${s.content}`, s.id);
  });

  let addedCount = 0;
  let updatedCount = 0;
  let firstResolvedId = '';

  incomingScripts.forEach((incoming, idx) => {
    if (!incoming || typeof incoming.content !== 'string') return;
    const normalized: Script = {
      id: incoming.id || `script-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      title: typeof incoming.title === 'string' && incoming.title.trim() ? incoming.title : '제목 없음',
      content: incoming.content,
      updatedAt: typeof incoming.updatedAt === 'number' ? incoming.updatedAt : Date.now(),
      ...(Array.isArray(incoming.customSpeakers) ? { customSpeakers: incoming.customSpeakers } : {}),
      ...(Array.isArray(incoming.excludedSpeakers) ? { excludedSpeakers: incoming.excludedSpeakers } : {}),
      ...(incoming.speakerColors && typeof incoming.speakerColors === 'object'
        ? { speakerColors: incoming.speakerColors }
        : {}),
      ...(typeof incoming.minSpeakerCount === 'number'
        ? { minSpeakerCount: incoming.minSpeakerCount }
        : {}),
    };

    const existing = byId.get(normalized.id);
    if (existing) {
      if (normalized.updatedAt > existing.updatedAt && normalized.content !== existing.content) {
        byId.set(normalized.id, normalized);
        updatedCount++;
      } else if (normalized.updatedAt > existing.updatedAt && normalized.title !== existing.title) {
        byId.set(normalized.id, normalized);
        updatedCount++;
      }
      if (idx === 0) {
        firstResolvedId = normalized.id;
      }
      return;
    }

    const sig = `${normalized.title.trim()}::${normalized.content}`;
    const existingDupId = contentSignatures.get(sig);
    if (existingDupId) {
      const dup = byId.get(existingDupId);
      if (dup) {
        byId.set(existingDupId, {
          ...dup,
          updatedAt: Math.max(dup.updatedAt || 0, normalized.updatedAt),
          ...(normalized.customSpeakers && !dup.customSpeakers
            ? { customSpeakers: normalized.customSpeakers }
            : {}),
          ...(normalized.excludedSpeakers && !dup.excludedSpeakers
            ? { excludedSpeakers: normalized.excludedSpeakers }
            : {}),
          ...(normalized.speakerColors && !dup.speakerColors
            ? { speakerColors: normalized.speakerColors }
            : {}),
          ...(typeof normalized.minSpeakerCount === 'number' && typeof dup.minSpeakerCount !== 'number'
            ? { minSpeakerCount: normalized.minSpeakerCount }
            : {}),
        });
      }
      if (idx === 0) {
        firstResolvedId = existingDupId;
      }
      return;
    }

    byId.set(normalized.id, normalized);
    contentSignatures.set(sig, normalized.id);
    addedCount++;
    if (idx === 0) {
      firstResolvedId = normalized.id;
    }
  });

  const merged = Array.from(byId.values()).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  const primaryId = firstResolvedId || merged[0]?.id || '';
  return { merged, addedCount, updatedCount, primaryId };
}

/**
 * 전체 대본 + 설정 백업 객체 생성
 */
export function createBackupPayload(
  scripts: Script[],
  settings?: PrompterSettings
): PrompterBackupPayload {
  return {
    version: 1,
    exportedAt: Date.now(),
    scripts,
    settings,
  };
}

/**
 * JSON 문자열에서 백업 페이로드 파싱 및 유효성 검증
 */
export function parseBackupJson(jsonText: string): PrompterBackupPayload {
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    throw new Error('올바른 JSON 백업 파일 형식이 아닙니다.');
  }

  // 배열 단독 형식도 호환 지원
  if (Array.isArray(parsed)) {
    const validScripts = sanitizeScriptArray(parsed);
    if (validScripts.length === 0) {
      throw new Error('백업 파일에 유효한 대본 데이터가 없습니다.');
    }
    return {
      version: 1,
      exportedAt: Date.now(),
      scripts: validScripts,
    };
  }

  if (parsed && typeof parsed === 'object' && Array.isArray((parsed as PrompterBackupPayload).scripts)) {
    const obj = parsed as PrompterBackupPayload;
    const validScripts = sanitizeScriptArray(obj.scripts);
    if (validScripts.length === 0) {
      throw new Error('백업 파일에 유효한 대본 데이터가 없습니다.');
    }
    return {
      version: typeof obj.version === 'number' ? obj.version : 1,
      exportedAt: typeof obj.exportedAt === 'number' ? obj.exportedAt : Date.now(),
      scripts: validScripts,
      settings: obj.settings && typeof obj.settings === 'object' ? obj.settings : undefined,
    };
  }

  throw new Error('스마트 프롬프터 백업 파일 형식이 아닙니다.');
}

function sanitizeScriptArray(items: unknown[]): Script[] {
  const result: Script[] = [];
  items.forEach((item, idx) => {
    if (!item || typeof item !== 'object') return;
    const s = item as Partial<Script>;
    if (typeof s.content !== 'string') return;
    result.push({
      id: typeof s.id === 'string' && s.id.trim() ? s.id : `imported-${Date.now()}-${idx}`,
      title: typeof s.title === 'string' && s.title.trim() ? s.title : `불러온 대본 ${idx + 1}`,
      content: s.content,
      updatedAt: typeof s.updatedAt === 'number' ? s.updatedAt : Date.now(),
      ...(Array.isArray(s.customSpeakers) ? { customSpeakers: s.customSpeakers.filter((x): x is string => typeof x === 'string') } : {}),
      ...(Array.isArray(s.excludedSpeakers) ? { excludedSpeakers: s.excludedSpeakers.filter((x): x is string => typeof x === 'string') } : {}),
      ...(s.speakerColors && typeof s.speakerColors === 'object' ? { speakerColors: s.speakerColors } : {}),
      ...(typeof s.minSpeakerCount === 'number' ? { minSpeakerCount: s.minSpeakerCount } : {}),
    });
  });
  return result;
}

/**
 * 전체 대본 + 설정을 .json 백업 파일로 다운로드
 */
export function downloadBackupFile(scripts: Script[], settings?: PrompterSettings): void {
  const payload = createBackupPayload(scripts, settings);
  const now = new Date();
  const ymd = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(
    now.getDate()
  ).padStart(2, '0')}`;
  const blob = new Blob([JSON.stringify(payload, null, 2)], {
    type: 'application/json;charset=utf-8',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `스마트프롬프터_전체백업_${ymd}.json`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// =========================================================================
// GitHub Private Gist 클라우드 동기화 API
// =========================================================================

function githubHeaders(token: string): Record<string, string> {
  return {
    Authorization: `Bearer ${token.trim()}`,
    Accept: 'application/vnd.github+json',
    'Content-Type': 'application/json',
  };
}

/**
 * GitHub Personal Access Token 유효성 검증 및 사용자 정보 조회
 */
export async function verifyGitHubToken(token: string): Promise<{ username: string }> {
  const cleanToken = token.trim();
  if (!cleanToken) {
    throw new Error('GitHub 토큰을 입력해 주세요.');
  }

  const res = await fetch('https://api.github.com/user', {
    method: 'GET',
    headers: githubHeaders(cleanToken),
    cache: 'no-store',
  });

  if (res.status === 401) {
    throw new Error('토큰이 유효하지 않거나 만료되었습니다. 새 토큰을 발급받아 입력해 주세요.');
  }
  if (res.status === 403) {
    throw new Error('GitHub API 접근이 거부되었습니다. 토큰 권한(gist)을 확인해 주세요.');
  }
  if (!res.ok) {
    throw new Error(`GitHub 인증 확인 실패 (HTTP ${res.status})`);
  }

  const data = await res.json();
  return {
    username: data.login || 'GitHub 사용자',
  };
}

/**
 * 사용자의 GitHub 계정에서 기존 스마트 프롬프터 클라우드 보관함 Gist를 자동 탐색
 */
export async function findExistingPrompterGist(token: string): Promise<string | null> {
  const res = await fetch('https://api.github.com/gists?per_page=100', {
    method: 'GET',
    headers: githubHeaders(token),
    cache: 'no-store',
  });

  if (!res.ok) {
    if (res.status === 401) {
      throw new Error('토큰이 유효하지 않거나 만료되었습니다.');
    }
    throw new Error(`클라우드 보관함 목록 조회 실패 (HTTP ${res.status})`);
  }

  const gists: Array<{
    id: string;
    description?: string;
    files?: Record<string, { filename?: string }>;
  }> = await res.json();

  const found = gists.find(
    (g) =>
      g.files &&
      Object.prototype.hasOwnProperty.call(g.files, CLOUD_GIST_FILENAME)
  );

  return found ? found.id : null;
}

/**
 * 현재 대본 및 설정을 GitHub 비공개(Private) Gist에 저장/업데이트
 */
export async function uploadToGitHubGist(
  token: string,
  gistId: string | null,
  payload: PrompterBackupPayload
): Promise<{ gistId: string; syncedAt: number }> {
  const cleanToken = token.trim();
  const body = JSON.stringify({
    description: CLOUD_GIST_DESCRIPTION,
    public: false,
    files: {
      [CLOUD_GIST_FILENAME]: {
        content: JSON.stringify(payload, null, 2),
      },
    },
  });

  // 기존 Gist가 있으면 PATCH 시도, 없으면 생성(POST)
  let targetGistId = gistId;
  if (!targetGistId) {
    targetGistId = await findExistingPrompterGist(cleanToken);
  }

  if (targetGistId) {
    const patchRes = await fetch(`https://api.github.com/gists/${targetGistId}`, {
      method: 'PATCH',
      headers: githubHeaders(cleanToken),
      body,
    });

    if (patchRes.ok) {
      return { gistId: targetGistId, syncedAt: Date.now() };
    }
    // 삭제된 Gist(404)인 경우 새로 생성하도록 폴백
    if (patchRes.status !== 404) {
      if (patchRes.status === 401 || patchRes.status === 403) {
        throw new Error('GitHub 토큰에 gist 쓰기 권한이 없습니다. 토큰 생성 시 [gist] 항목을 체크해 주세요.');
      }
      throw new Error(`클라우드 저장 실패 (HTTP ${patchRes.status})`);
    }
  }

  const createRes = await fetch('https://api.github.com/gists', {
    method: 'POST',
    headers: githubHeaders(cleanToken),
    body,
  });

  if (!createRes.ok) {
    if (createRes.status === 401 || createRes.status === 403) {
      throw new Error('GitHub 토큰에 gist 생성 권한이 없습니다. 토큰 생성 시 [gist] 항목을 체크해 주세요.');
    }
    throw new Error(`클라우드 보관함 생성 실패 (HTTP ${createRes.status})`);
  }

  const created = await createRes.json();
  return {
    gistId: created.id,
    syncedAt: Date.now(),
  };
}

/**
 * GitHub 비공개 Gist에서 저장된 대본 및 설정 불러오기
 */
export async function downloadFromGitHubGist(
  token: string,
  gistId: string | null
): Promise<{ gistId: string; payload: PrompterBackupPayload }> {
  const cleanToken = token.trim();
  let targetGistId = gistId;

  if (!targetGistId) {
    targetGistId = await findExistingPrompterGist(cleanToken);
  }

  if (!targetGistId) {
    throw new Error('아직 클라우드에 저장된 대본 보관함이 없습니다. 먼저 [클라우드에 저장]을 눌러 백업해 주세요.');
  }

  let res = await fetch(`https://api.github.com/gists/${targetGistId}`, {
    method: 'GET',
    headers: githubHeaders(cleanToken),
    cache: 'no-store',
  });

  if (res.status === 404 && gistId) {
    const rediscovered = await findExistingPrompterGist(cleanToken);
    if (rediscovered && rediscovered !== targetGistId) {
      targetGistId = rediscovered;
      res = await fetch(`https://api.github.com/gists/${targetGistId}`, {
        method: 'GET',
        headers: githubHeaders(cleanToken),
        cache: 'no-store',
      });
    }
  }

  if (res.status === 404) {
    throw new Error('연결된 클라우드 보관함을 찾을 수 없습니다. 다시 연결하거나 새로 저장해 주세요.');
  }
  if (res.status === 401 || res.status === 403) {
    throw new Error('GitHub 토큰 인증에 실패했습니다. 토큰을 다시 확인해 주세요.');
  }
  if (!res.ok) {
    throw new Error(`클라우드 불러오기 실패 (HTTP ${res.status})`);
  }

  const gist = await res.json();
  const file = gist.files?.[CLOUD_GIST_FILENAME];
  if (!file) {
    throw new Error('클라우드 보관함에 대본 파일이 존재하지 않습니다.');
  }

  let contentText: string = file.content || '';
  if (file.truncated && file.raw_url) {
    const rawRes = await fetch(file.raw_url, { cache: 'no-store' });
    if (!rawRes.ok) {
      throw new Error('대용량 클라우드 대본 파일 다운로드에 실패했습니다.');
    }
    contentText = await rawRes.text();
  }

  const payload = parseBackupJson(contentText);
  return {
    gistId: targetGistId,
    payload,
  };
}

// =========================================================================
// 로그인 없는 URL 공유 링크 인코딩 / 디코딩 (CompressionStream + Base64URL)
// =========================================================================

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlToBytes(base64url: string): Uint8Array {
  const base64 = base64url.replace(/-/g, '+').replace(/_/g, '/');
  const pad = base64.length % 4 === 0 ? '' : '='.repeat(4 - (base64.length % 4));
  const binary = atob(base64 + pad);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

async function compressBytes(input: Uint8Array): Promise<Uint8Array> {
  const cs = new CompressionStream('deflate-raw');
  const writer = cs.writable.getWriter();
  const safeCopy = new Uint8Array(input.byteLength);
  safeCopy.set(input);

  // Chromium Web Streams 백프레셔 데드락 방지를 위해 읽기(Response)를 먼저 시작한 뒤 쓰기/닫기 실행
  const readPromise = new Response(cs.readable).arrayBuffer();
  await writer.write(safeCopy);
  await writer.close();

  const buffer = await readPromise;
  return new Uint8Array(buffer);
}

async function decompressBytes(input: Uint8Array): Promise<Uint8Array> {
  const ds = new DecompressionStream('deflate-raw');
  const writer = ds.writable.getWriter();
  const safeCopy = new Uint8Array(input.byteLength);
  safeCopy.set(input);

  const readPromise = new Response(ds.readable).arrayBuffer();
  await writer.write(safeCopy);
  await writer.close();

  const buffer = await readPromise;
  return new Uint8Array(buffer);
}

/**
 * 단일 대본을 압축된 URL 해시 공유 링크(#share=...)로 변환
 */
export async function encodeScriptToShareUrl(
  script: Pick<
    Script,
    'title' | 'content' | 'customSpeakers' | 'excludedSpeakers' | 'speakerColors' | 'minSpeakerCount'
  >,
  baseUrl?: string
): Promise<{ url: string; tooLongWarning: boolean }> {
  const compactPayload: Record<string, unknown> = {
    t: script.title,
    c: script.content,
  };
  if (Array.isArray(script.customSpeakers) && script.customSpeakers.length > 0) {
    compactPayload.cs = script.customSpeakers;
  }
  if (Array.isArray(script.excludedSpeakers) && script.excludedSpeakers.length > 0) {
    compactPayload.es = script.excludedSpeakers;
  }
  if (script.speakerColors && Object.keys(script.speakerColors).length > 0) {
    compactPayload.sc = script.speakerColors;
  }
  if (typeof script.minSpeakerCount === 'number') {
    compactPayload.mc = script.minSpeakerCount;
  }

  const json = JSON.stringify(compactPayload);
  const rawBytes = new TextEncoder().encode(json);

  let prefix = 'u.';
  let payloadBytes: Uint8Array = rawBytes;

  if (typeof CompressionStream !== 'undefined') {
    try {
      const compressed = await compressBytes(rawBytes);
      if (compressed.length < rawBytes.length) {
        prefix = 'z.';
        payloadBytes = compressed;
      }
    } catch {
      // Fallback to uncompressed UTF-8
    }
  }

  const encoded = prefix + bytesToBase64Url(payloadBytes);
  const originBase =
    baseUrl ||
    (typeof window !== 'undefined'
      ? `${window.location.origin}${window.location.pathname}`
      : 'https://jwlee5499-netizen.github.io/smart-teleprompter/');

  const url = `${originBase}#share=${encoded}`;
  return {
    url,
    tooLongWarning: url.length > 24000,
  };
}

/**
 * URL 해시(#share=...)에서 공유된 대본 복원
 */
export async function decodeScriptFromShareHash(
  hash: string
): Promise<
  Pick<
    Script,
    'title' | 'content' | 'customSpeakers' | 'excludedSpeakers' | 'speakerColors' | 'minSpeakerCount'
  > | null
> {
  if (!hash || !hash.includes('share=')) return null;
  const match = hash.match(/share=([a-zA-Z0-9._-]+)/);
  if (!match || !match[1]) return null;

  const token = match[1];
  let bytes: Uint8Array;

  if (token.startsWith('z.')) {
    if (typeof DecompressionStream === 'undefined') {
      throw new Error('현재 브라우저에서는 압축된 공유 링크를 열 수 없습니다. 최신 Chrome 또는 Edge를 사용해 주세요.');
    }
    const compressed = base64UrlToBytes(token.slice(2));
    bytes = await decompressBytes(compressed);
  } else if (token.startsWith('u.')) {
    bytes = base64UrlToBytes(token.slice(2));
  } else {
    return null;
  }

  const json = new TextDecoder().decode(bytes);
  const parsed = JSON.parse(json);
  if (!parsed || typeof parsed.c !== 'string') {
    throw new Error('공유 링크의 대본 형식이 올바르지 않습니다.');
  }

  return {
    title: typeof parsed.t === 'string' && parsed.t.trim() ? parsed.t : '공유받은 대본',
    content: parsed.c,
    ...(Array.isArray(parsed.cs)
      ? { customSpeakers: parsed.cs.filter((x: unknown): x is string => typeof x === 'string') }
      : {}),
    ...(Array.isArray(parsed.es)
      ? { excludedSpeakers: parsed.es.filter((x: unknown): x is string => typeof x === 'string') }
      : {}),
    ...(parsed.sc && typeof parsed.sc === 'object' && !Array.isArray(parsed.sc)
      ? { speakerColors: parsed.sc as Record<string, string> }
      : {}),
    ...(typeof parsed.mc === 'number' && Number.isFinite(parsed.mc)
      ? { minSpeakerCount: parsed.mc }
      : {}),
  };
}

// =========================================================================
// GitHub Private Gist 개별 파일 보관함 API (전체 동기화와 완전히 독립된 개별 업로드 · 선택 불러오기)
// =========================================================================

export const CLOUD_LIBRARY_INDEX_FILENAME = '_prompter_file_library_index.json';
export const CLOUD_LIBRARY_GIST_DESCRIPTION = '[Smart Teleprompter] 클라우드 개별 파일함';
const CLOUD_LIBRARY_GIST_ID_KEY = 'prompter_pro_cloud_library_gist_id';
const BACKUP_FILE_KEY_PREFIX = 'backup::';

export interface CloudLibraryFileMeta {
  id: string;
  fileKey: string;
  title: string;
  originalFileName: string;
  uploadedAt: number;
  charCount: number;
  source?: 'library' | 'backup';
}

export interface CloudLibraryUploadInput {
  title: string;
  content: string;
  originalFileName?: string;
  customSpeakers?: string[];
  excludedSpeakers?: string[];
  speakerColors?: Record<string, string>;
  minSpeakerCount?: number;
}

export function loadCachedCloudLibraryGistId(): string | null {
  try {
    return localStorage.getItem(CLOUD_LIBRARY_GIST_ID_KEY) || null;
  } catch {
    return null;
  }
}

export function saveCachedCloudLibraryGistId(gistId: string | null): void {
  try {
    if (gistId) {
      localStorage.setItem(CLOUD_LIBRARY_GIST_ID_KEY, gistId);
    } else {
      localStorage.removeItem(CLOUD_LIBRARY_GIST_ID_KEY);
    }
  } catch {}
}

async function readGistFileContent(
  fileObj: { content?: string; truncated?: boolean; raw_url?: string } | undefined
): Promise<string> {
  if (!fileObj) return '';
  if (fileObj.truncated && fileObj.raw_url) {
    const rawRes = await fetch(fileObj.raw_url, { cache: 'no-store' });
    if (!rawRes.ok) {
      throw new Error(`클라우드 파일 내용 읽기 실패 (HTTP ${rawRes.status})`);
    }
    return await rawRes.text();
  }
  return fileObj.content || '';
}

function parseLibraryIndex(
  indexRaw: string,
  gistFiles: Record<string, { filename?: string; size?: number }>
): CloudLibraryFileMeta[] {
  const existingKeys = new Set(
    Object.keys(gistFiles).filter((k) => k !== CLOUD_LIBRARY_INDEX_FILENAME && k.startsWith('script_'))
  );

  const byKey = new Map<string, CloudLibraryFileMeta>();
  if (indexRaw) {
    try {
      const parsed = JSON.parse(indexRaw);
      if (Array.isArray(parsed?.files)) {
        for (const item of parsed.files) {
          if (item && typeof item.fileKey === 'string' && existingKeys.has(item.fileKey)) {
            byKey.set(item.fileKey, {
              id: typeof item.id === 'string' ? item.id : item.fileKey,
              fileKey: item.fileKey,
              title: typeof item.title === 'string' && item.title.trim() ? item.title : item.fileKey,
              originalFileName:
                typeof item.originalFileName === 'string' ? item.originalFileName : `${item.title || '대본'}.txt`,
              uploadedAt: typeof item.uploadedAt === 'number' ? item.uploadedAt : Date.now(),
              charCount: typeof item.charCount === 'number' ? item.charCount : 0,
              source: 'library',
            });
          }
        }
      }
    } catch {}
  }

  // 인덱스에 누락된 script_*.json 파일이 있으면 자동 복구 목록에 포함
  existingKeys.forEach((key) => {
    if (!byKey.has(key)) {
      byKey.set(key, {
        id: key.replace(/^script_|\.json$/g, ''),
        fileKey: key,
        title: key.replace(/^script_|\.json$/g, ''),
        originalFileName: key,
        uploadedAt: Date.now(),
        charCount: 0,
        source: 'library',
      });
    }
  });

  return Array.from(byKey.values()).sort((a, b) => b.uploadedAt - a.uploadedAt);
}

function mergeLibraryAndBackupMetas(
  libraryFiles: CloudLibraryFileMeta[],
  backupFiles: CloudLibraryFileMeta[]
): CloudLibraryFileMeta[] {
  const libraryFingerprints = new Set(
    libraryFiles.map((f) => `${f.title.trim()}::${f.charCount}`)
  );
  const merged = [...libraryFiles];
  for (const bf of backupFiles) {
    const fp = `${bf.title.trim()}::${bf.charCount}`;
    if (!libraryFingerprints.has(fp)) {
      merged.push(bf);
    }
  }
  return merged.sort((a, b) => b.uploadedAt - a.uploadedAt);
}

/**
 * 사용자의 GitHub 계정에서 [클라우드 파일함 Gist]와 [동기화 백업 Gist]를 한 번의 조회로 모두 탐색
 */
export async function findAllPrompterGists(
  token: string
): Promise<{ libraryGistId: string | null; backupGistId: string | null }> {
  const res = await fetch('https://api.github.com/gists?per_page=100', {
    method: 'GET',
    headers: githubHeaders(token),
    cache: 'no-store',
  });

  if (!res.ok) {
    if (res.status === 401) {
      throw new Error('GitHub 토큰이 유효하지 않거나 만료되었습니다.');
    }
    throw new Error(`클라우드 파일함 조회 실패 (HTTP ${res.status})`);
  }

  const gists: Array<{
    id: string;
    files?: Record<string, { filename?: string }>;
  }> = await res.json();

  let libraryGistId: string | null = null;
  let backupGistId: string | null = null;
  for (const g of gists) {
    if (!g.files) continue;
    if (!libraryGistId && Object.prototype.hasOwnProperty.call(g.files, CLOUD_LIBRARY_INDEX_FILENAME)) {
      libraryGistId = g.id;
    }
    if (!backupGistId && Object.prototype.hasOwnProperty.call(g.files, CLOUD_GIST_FILENAME)) {
      backupGistId = g.id;
    }
    if (libraryGistId && backupGistId) break;
  }

  if (libraryGistId) {
    saveCachedCloudLibraryGistId(libraryGistId);
  }
  return { libraryGistId, backupGistId };
}

export async function findExistingCloudLibraryGist(token: string): Promise<string | null> {
  const { libraryGistId } = await findAllPrompterGists(token);
  return libraryGistId;
}

async function fetchBackupScriptsAsLibraryMetas(
  token: string,
  backupGistId: string
): Promise<CloudLibraryFileMeta[]> {
  const res = await fetch(`https://api.github.com/gists/${backupGistId}`, {
    method: 'GET',
    headers: githubHeaders(token),
    cache: 'no-store',
  });
  if (res.status === 401) {
    throw new Error('GitHub 토큰이 유효하지 않거나 만료되었습니다.');
  }
  if (!res.ok) return [];

  const gist = await res.json();
  const file = gist.files?.[CLOUD_GIST_FILENAME];
  if (!file) return [];

  try {
    const contentText = await readGistFileContent(file);
    const payload = parseBackupJson(contentText);
    return payload.scripts
      .filter((s) => s.content.trim().length > 0)
      .map((s) => ({
        id: s.id,
        fileKey: `${BACKUP_FILE_KEY_PREFIX}${s.id}`,
        title: s.title || '제목 없음',
        originalFileName: '동기화 저장본',
        uploadedAt: s.updatedAt || Date.now(),
        charCount: s.content.replace(/\s+/g, ' ').trim().length,
        source: 'backup' as const,
      }));
  } catch {
    return [];
  }
}

/**
 * 클라우드 개별 파일함 + 동기화 저장본에 올라가 있는 모든 대본 목록을 통합 조회 (로컬 대본은 전혀 건드리지 않음)
 */
export async function listCloudLibraryFiles(
  token: string,
  knownGistId?: string | null,
  knownBackupGistId?: string | null
): Promise<{ gistId: string | null; backupGistId: string | null; files: CloudLibraryFileMeta[] }> {
  const cleanToken = token.trim();
  let targetLibraryId = knownGistId || loadCachedCloudLibraryGistId();
  let targetBackupId = knownBackupGistId || null;
  let libraryFiles: CloudLibraryFileMeta[] = [];

  // 알려진 Gist가 하나라도 비어 있으면 1회 목록 조회로 둘 다 탐색
  if (!targetLibraryId || !targetBackupId) {
    const discovered = await findAllPrompterGists(cleanToken);
    if (!targetLibraryId) targetLibraryId = discovered.libraryGistId;
    if (!targetBackupId) targetBackupId = discovered.backupGistId;
  }

  if (targetLibraryId) {
    const res = await fetch(`https://api.github.com/gists/${targetLibraryId}`, {
      method: 'GET',
      headers: githubHeaders(cleanToken),
      cache: 'no-store',
    });
    if (res.ok) {
      const data = await res.json();
      const indexRaw = await readGistFileContent(data.files?.[CLOUD_LIBRARY_INDEX_FILENAME]);
      saveCachedCloudLibraryGistId(targetLibraryId);
      libraryFiles = parseLibraryIndex(indexRaw, data.files || {});
    } else if (res.status === 401) {
      throw new Error('GitHub 토큰이 유효하지 않거나 만료되었습니다.');
    } else {
      // 404 등인 경우 캐시 초기화 후 재탐색
      saveCachedCloudLibraryGistId(null);
      const rediscovered = await findAllPrompterGists(cleanToken);
      targetLibraryId = rediscovered.libraryGistId;
      if (!targetBackupId) targetBackupId = rediscovered.backupGistId;
      if (targetLibraryId) {
        const retryRes = await fetch(`https://api.github.com/gists/${targetLibraryId}`, {
          method: 'GET',
          headers: githubHeaders(cleanToken),
          cache: 'no-store',
        });
        if (!retryRes.ok) {
          throw new Error(`클라우드 파일함 읽기 실패 (HTTP ${retryRes.status})`);
        }
        const retryData = await retryRes.json();
        const indexRaw = await readGistFileContent(retryData.files?.[CLOUD_LIBRARY_INDEX_FILENAME]);
        libraryFiles = parseLibraryIndex(indexRaw, retryData.files || {});
      }
    }
  }

  let backupFiles: CloudLibraryFileMeta[] = [];
  if (targetBackupId) {
    backupFiles = await fetchBackupScriptsAsLibraryMetas(cleanToken, targetBackupId);
  }

  return {
    gistId: targetLibraryId,
    backupGistId: targetBackupId,
    files: mergeLibraryAndBackupMetas(libraryFiles, backupFiles),
  };
}

/**
 * 원하는 파일 1개 또는 여러 개를 클라우드 개별 파일함에 추가 업로드 (기존 파일 보존)
 */
export async function uploadFilesToCloudLibrary(
  token: string,
  items: CloudLibraryUploadInput[],
  knownGistId?: string | null,
  knownBackupGistId?: string | null
): Promise<{
  gistId: string;
  backupGistId: string | null;
  files: CloudLibraryFileMeta[];
  uploadedCount: number;
}> {
  const cleanToken = token.trim();
  const current = await listCloudLibraryFiles(cleanToken, knownGistId, knownBackupGistId);
  if (items.length === 0) {
    return {
      gistId: current.gistId || '',
      backupGistId: current.backupGistId,
      files: current.files,
      uploadedCount: 0,
    };
  }

  const now = Date.now();
  const nextLibraryMetaList = current.files.filter((f) => f.source !== 'backup');
  const backupMetaList = current.files.filter((f) => f.source === 'backup');
  const gistFilesPayload: Record<string, { content: string }> = {};

  items.forEach((item, idx) => {
    const cleanTitle = (item.title || '제목 없음').trim();
    const originalFileName = item.originalFileName || `${cleanTitle}.txt`;
    const existingIdx = nextLibraryMetaList.findIndex(
      (f) => f.title === cleanTitle && f.originalFileName === originalFileName
    );
    const existingMeta = existingIdx !== -1 ? nextLibraryMetaList[existingIdx] : null;
    if (existingIdx !== -1) {
      nextLibraryMetaList.splice(existingIdx, 1);
    }

    const safeId = existingMeta
      ? existingMeta.id
      : `${now}_${idx}_${Math.random().toString(36).slice(2, 6)}`;
    const fileKey = existingMeta ? existingMeta.fileKey : `script_${safeId}.json`;
    const charCount = item.content.replace(/\s+/g, ' ').trim().length;

    const meta: CloudLibraryFileMeta = {
      id: safeId,
      fileKey,
      title: cleanTitle,
      originalFileName,
      uploadedAt: now + idx,
      charCount,
      source: 'library',
    };
    nextLibraryMetaList.unshift(meta);

    const fileBody = {
      version: 1,
      id: safeId,
      title: cleanTitle,
      originalFileName,
      uploadedAt: now + idx,
      content: item.content,
      ...(Array.isArray(item.customSpeakers) ? { customSpeakers: item.customSpeakers } : {}),
      ...(Array.isArray(item.excludedSpeakers) ? { excludedSpeakers: item.excludedSpeakers } : {}),
      ...(item.speakerColors ? { speakerColors: item.speakerColors } : {}),
      ...(typeof item.minSpeakerCount === 'number' ? { minSpeakerCount: item.minSpeakerCount } : {}),
    };

    gistFilesPayload[fileKey] = {
      content: JSON.stringify(fileBody, null, 2),
    };
  });

  const sortedLibraryMeta = nextLibraryMetaList.sort((a, b) => b.uploadedAt - a.uploadedAt);
  gistFilesPayload[CLOUD_LIBRARY_INDEX_FILENAME] = {
    content: JSON.stringify({ version: 1, updatedAt: Date.now(), files: sortedLibraryMeta }, null, 2),
  };

  const mergedFiles = mergeLibraryAndBackupMetas(sortedLibraryMeta, backupMetaList);

  if (current.gistId) {
    const patchRes = await fetch(`https://api.github.com/gists/${current.gistId}`, {
      method: 'PATCH',
      headers: githubHeaders(cleanToken),
      body: JSON.stringify({
        description: CLOUD_LIBRARY_GIST_DESCRIPTION,
        files: gistFilesPayload,
      }),
    });

    if (!patchRes.ok) {
      if (patchRes.status === 401 || patchRes.status === 403) {
        throw new Error('GitHub 토큰에 gist 쓰기 권한이 없습니다. 토큰 발급 시 [gist] 권한을 체크해 주세요.');
      }
      throw new Error(`클라우드 파일 업로드 실패 (HTTP ${patchRes.status})`);
    }

    saveCachedCloudLibraryGistId(current.gistId);
    return {
      gistId: current.gistId,
      backupGistId: current.backupGistId,
      files: mergedFiles,
      uploadedCount: items.length,
    };
  }

  const createRes = await fetch('https://api.github.com/gists', {
    method: 'POST',
    headers: githubHeaders(cleanToken),
    body: JSON.stringify({
      description: CLOUD_LIBRARY_GIST_DESCRIPTION,
      public: false,
      files: gistFilesPayload,
    }),
  });

  if (!createRes.ok) {
    if (createRes.status === 401 || createRes.status === 403) {
      throw new Error('GitHub 토큰에 gist 생성 권한이 없습니다. 토큰 발급 시 [gist] 권한을 체크해 주세요.');
    }
    throw new Error(`클라우드 파일함 생성 실패 (HTTP ${createRes.status})`);
  }

  const created = await createRes.json();
  saveCachedCloudLibraryGistId(created.id);
  return {
    gistId: created.id,
    backupGistId: current.backupGistId,
    files: mergedFiles,
    uploadedCount: items.length,
  };
}

/**
 * 클라우드 개별 파일함 또는 동기화 저장본에서 사용자가 선택한 특정 파일(들)만 다운로드해 Script 객체로 반환
 */
export async function downloadCloudLibraryFiles(
  token: string,
  gistId: string | null,
  fileKeys: string[],
  backupGistId?: string | null
): Promise<Script[]> {
  if (fileKeys.length === 0) return [];
  const cleanToken = token.trim();
  const libraryKeys = fileKeys.filter((k) => !k.startsWith(BACKUP_FILE_KEY_PREFIX));
  const backupIds = fileKeys
    .filter((k) => k.startsWith(BACKUP_FILE_KEY_PREFIX))
    .map((k) => k.slice(BACKUP_FILE_KEY_PREFIX.length));

  const results: Script[] = [];
  const now = Date.now();

  if (libraryKeys.length > 0 && gistId) {
    const res = await fetch(`https://api.github.com/gists/${gistId}`, {
      method: 'GET',
      headers: githubHeaders(cleanToken),
      cache: 'no-store',
    });

    if (!res.ok) {
      throw new Error(`선택한 파일 불러오기 실패 (HTTP ${res.status})`);
    }

    const data = await res.json();

    for (let i = 0; i < libraryKeys.length; i++) {
      const key = libraryKeys[i];
      const fileObj = data.files?.[key];
      if (!fileObj) continue;
      const rawText = await readGistFileContent(fileObj);
      try {
        const parsed = JSON.parse(rawText);
        if (parsed && typeof parsed.content === 'string') {
          results.push({
            id: `cloud-${parsed.id || key}-${now}-${i}`,
            title: typeof parsed.title === 'string' && parsed.title.trim() ? parsed.title : '불러온 대본',
            content: parsed.content,
            updatedAt: now + i,
            ...(Array.isArray(parsed.customSpeakers) ? { customSpeakers: parsed.customSpeakers } : {}),
            ...(Array.isArray(parsed.excludedSpeakers) ? { excludedSpeakers: parsed.excludedSpeakers } : {}),
            ...(parsed.speakerColors && typeof parsed.speakerColors === 'object'
              ? { speakerColors: parsed.speakerColors }
              : {}),
            ...(typeof parsed.minSpeakerCount === 'number'
              ? { minSpeakerCount: parsed.minSpeakerCount }
              : {}),
          });
        }
      } catch {
        if (rawText.trim()) {
          results.push({
            id: `cloud-${key}-${now}-${i}`,
            title: key.replace(/^script_|\.json$/g, ''),
            content: rawText,
            updatedAt: now + i,
          });
        }
      }
    }
  }

  if (backupIds.length > 0) {
    const { payload } = await downloadFromGitHubGist(cleanToken, backupGistId || null);
    const wantedIds = new Set(backupIds);
    payload.scripts.forEach((s, idx) => {
      if (!wantedIds.has(s.id)) return;
      results.push({
        ...s,
        id: `cloud-backup-${s.id}-${now}-${idx}`,
        updatedAt: now + results.length,
      });
    });
  }

  if (results.length === 0) {
    throw new Error('선택한 파일의 내용을 찾을 수 없습니다.');
  }

  return results;
}

/**
 * 클라우드 개별 파일함에서 특정 파일 1개만 삭제
 */
export async function deleteCloudLibraryFile(
  token: string,
  gistId: string,
  fileKey: string,
  currentFiles: CloudLibraryFileMeta[]
): Promise<CloudLibraryFileMeta[]> {
  const nextAllFiles = currentFiles.filter((f) => f.fileKey !== fileKey);
  const nextLibraryFiles = nextAllFiles.filter((f) => f.source !== 'backup');
  const res = await fetch(`https://api.github.com/gists/${gistId}`, {
    method: 'PATCH',
    headers: githubHeaders(token),
    body: JSON.stringify({
      files: {
        [fileKey]: null,
        [CLOUD_LIBRARY_INDEX_FILENAME]: {
          content: JSON.stringify({ version: 1, updatedAt: Date.now(), files: nextLibraryFiles }, null, 2),
        },
      },
    }),
  });

  if (!res.ok) {
    throw new Error(`클라우드 파일 삭제 실패 (HTTP ${res.status})`);
  }

  return nextAllFiles;
}
