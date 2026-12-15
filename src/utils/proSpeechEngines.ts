import { SttEngineConfig, SttEngineProvider } from '../types';
import {
  SpeechTracker,
  globalAudioState,
  pushVoiceDebugLog,
} from './speechRecognition';

const PRO_STT_CONFIG_STORAGE_KEY = 'prompter_pro_stt_config';

export const DEFAULT_STT_CONFIG: SttEngineConfig = {
  provider: 'deepgram',
  deepgramApiKey: '',
  deepgramModel: 'nova-3',
  sonioxApiKey: '',
  sonioxModel: 'stt-rt-v6',
  openaiApiKey: '',
  openaiModel: 'gpt-4o-mini-transcribe',
  openaiProxyUrl: '',
  enableScriptVocabularyBoost: true,
};

export function loadSttEngineConfig(): SttEngineConfig {
  try {
    const raw = localStorage.getItem(PRO_STT_CONFIG_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_STT_CONFIG };
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return { ...DEFAULT_STT_CONFIG };
    const validProviders: SttEngineProvider[] = ['deepgram', 'soniox', 'openai', 'chrome'];
    const provider: SttEngineProvider = validProviders.includes(parsed.provider)
      ? parsed.provider
      : DEFAULT_STT_CONFIG.provider;
    return {
      provider,
      deepgramApiKey: typeof parsed.deepgramApiKey === 'string' ? parsed.deepgramApiKey : '',
      deepgramModel: parsed.deepgramModel === 'nova-2' ? 'nova-2' : 'nova-3',
      sonioxApiKey: typeof parsed.sonioxApiKey === 'string' ? parsed.sonioxApiKey : '',
      sonioxModel:
        typeof parsed.sonioxModel === 'string' && parsed.sonioxModel.trim()
          ? parsed.sonioxModel.trim()
          : DEFAULT_STT_CONFIG.sonioxModel,
      openaiApiKey: typeof parsed.openaiApiKey === 'string' ? parsed.openaiApiKey : '',
      openaiModel: parsed.openaiModel === 'whisper-1' ? 'whisper-1' : 'gpt-4o-mini-transcribe',
      openaiProxyUrl: typeof parsed.openaiProxyUrl === 'string' ? parsed.openaiProxyUrl : '',
      enableScriptVocabularyBoost:
        typeof parsed.enableScriptVocabularyBoost === 'boolean'
          ? parsed.enableScriptVocabularyBoost
          : true,
    };
  } catch {
    return { ...DEFAULT_STT_CONFIG };
  }
}

export function saveSttEngineConfig(config: SttEngineConfig): void {
  try {
    localStorage.setItem(PRO_STT_CONFIG_STORAGE_KEY, JSON.stringify(config));
  } catch {}
}

export function getActiveEngineLabel(config: SttEngineConfig): string {
  switch (config.provider) {
    case 'deepgram':
      return `Deepgram ${config.deepgramModel === 'nova-2' ? 'Nova-2' : 'Nova-3'}`;
    case 'soniox':
      return `Soniox (${config.sonioxModel || 'stt-rt-v6'})`;
    case 'openai':
      return config.openaiModel === 'whisper-1' ? 'OpenAI Whisper' : 'OpenAI 4o-mini';
    case 'chrome':
    default:
      return 'Chrome 기본';
  }
}

export function isSttEngineConfigured(config: SttEngineConfig): boolean {
  switch (config.provider) {
    case 'deepgram':
      return config.deepgramApiKey.trim().length > 0;
    case 'soniox':
      return config.sonioxApiKey.trim().length > 0;
    case 'openai':
      return config.openaiApiKey.trim().length > 0;
    case 'chrome':
      return true;
  }
}

const VOCAB_STOPWORDS = new Set([
  '그리고', '하지만', '그러나', '그래서', '그런데', '그러면', '이렇게', '그렇게', '저렇게',
  '입니다', '습니다', '합니다', '됩니다', '있습니다', '없습니다', '했습니다', '하겠습니다',
  '여러분', '안녕하세요', '반갑습니다', '감사합니다', '고맙습니다', '오늘', '지금', '여기',
  '정말', '진짜', '가장', '매우', '아주', '너무', '조금', '많이', '모든', '다른', '같은',
  '때문에', '위해서', '통해서', '대해서', '사실', '결국', '먼저', '다음', '마지막', '바로',
]);

/**
 * 현재 열려 있는 대본에서 고유명사, 영문/한영 혼용어, 따옴표/꺾쇠 강조어, 빈출 핵심 용어를 자동 추출합니다.
 * Deepgram keyterm / Soniox context.terms / OpenAI prompt에 자동 주입해 한국어·고유명사 인식률을 극대화합니다!
 */
export function extractScriptVocabulary(
  scriptText: string,
  maxTerms: number = 45
): { terms: string[]; contextExcerpt: string } {
  if (!scriptText || !scriptText.trim()) {
    return { terms: [], contextExcerpt: '' };
  }

  // 색상 태그({노랑}...{/}) 및 챕터(# ...) 제거
  const cleanedText = scriptText
    .replace(/\{[^}]*\}/g, ' ')
    .replace(/^#{1,3}\s+.*$/gm, ' ')
    .replace(/^※.*$/gm, ' ');

  const scoreMap = new Map<string, number>();
  const addTerm = (raw: string, weight: number) => {
    const cleaned = raw
      .replace(/^[^가-힣a-zA-Z0-9]+|[^가-힣a-zA-Z0-9]+$/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (cleaned.length < 2 || cleaned.length > 24) return;
    if (/^\d+$/.test(cleaned)) return;
    if (VOCAB_STOPWORDS.has(cleaned)) return;
    scoreMap.set(cleaned, (scoreMap.get(cleaned) || 0) + weight);
  };

  // 1) 따옴표·꺾쇠·겹화살괄호 속 핵심 고유명사/작품명 (예: ‘정무늬’, 《손자병법》, <리얼 톡앤톡>)
  const quotedMatches = cleanedText.matchAll(/[‘'“"<《「『]([^’'"”">》」』\r\n]{2,18})[’'"”">》」』]/g);
  for (const m of quotedMatches) {
    addTerm(m[1], 6);
  }

  // 2) 영문 고유명사 및 한영 혼합어 (예: MC훈, Bill Campbell, Eric Schmidt, Novell, Intuit, CEO)
  const engPhraseMatches = cleanedText.matchAll(/\b[A-Z][A-Za-z0-9&.\-]*(?:\s+(?:of\s+)?[A-Z][A-Za-z0-9&.\-]*){0,3}\b/g);
  for (const m of engPhraseMatches) {
    const w = m[0].trim();
    if (w.length >= 2 && !/^(the|and|for|of|in|to|at|on|by|is|are|was|were|pm|am|ver)$/i.test(w)) {
      addTerm(w, 5);
    }
  }
  const mixedMatches = cleanedText.matchAll(/[A-Za-z]{1,6}[가-힣]{1,6}|[가-힣]{1,6}[A-Za-z]{1,6}/g);
  for (const m of mixedMatches) {
    const stripped = m[0].replace(/(?:입니다|습니다|에서|으로|에게|은|는|이|가|을|를|의|에|로|과|와|도|만)$/, '');
    if (stripped.length >= 2 && /[가-힣]/.test(stripped) && /[A-Za-z]/.test(stripped)) {
      addTerm(stripped, 5);
    }
  }

  // 3) 본문에서 2회 이상 등장하는 2~6글자 한국어 핵심 명사(조사 제거)
  const koFreq = new Map<string, number>();
  const koTokens = cleanedText.match(/[가-힣]{2,8}/g) || [];
  for (const tok of koTokens) {
    const stem = tok.replace(/(?:입니다|습니다|에서|으로|에게|한테|부터|까지|처럼|보다|라는|이라고|은|는|이|가|을|를|의|에|로|과|와|도|만)$/, '');
    if (stem.length >= 2 && stem.length <= 6 && !VOCAB_STOPWORDS.has(stem)) {
      koFreq.set(stem, (koFreq.get(stem) || 0) + 1);
    }
  }
  koFreq.forEach((cnt, stem) => {
    if (cnt >= 2) {
      addTerm(stem, Math.min(5, cnt));
    }
  });

  const terms = Array.from(scoreMap.entries())
    .sort((a, b) => b[1] - a[1] || b[0].length - a[0].length)
    .slice(0, maxTerms)
    .map(([term]) => term);

  // 문맥 요약 (Soniox context.text 및 OpenAI prompt용 — 첫 750자)
  const contextExcerpt = cleanedText.replace(/\s+/g, ' ').trim().slice(0, 750);

  return { terms, contextExcerpt };
}

/**
 * 48kHz(또는 임의 브라우저 샘플레이트) Float32 오디오를 16kHz Linear16 PCM(Int16Array)으로 다운샘플링
 */
export function downsampleToPcm16(
  input: Float32Array,
  inputSampleRate: number,
  targetSampleRate: number = 16000
): Int16Array {
  if (inputSampleRate === targetSampleRate) {
    const out = new Int16Array(input.length);
    for (let i = 0; i < input.length; i++) {
      const s = Math.max(-1, Math.min(1, input[i]));
      out[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
    }
    return out;
  }

  const ratio = inputSampleRate / targetSampleRate;
  const outLength = Math.max(1, Math.floor(input.length / ratio));
  const out = new Int16Array(outLength);

  for (let i = 0; i < outLength; i++) {
    const pos = i * ratio;
    const idx = Math.floor(pos);
    const frac = pos - idx;
    const s0 = input[idx] || 0;
    const s1 = input[Math.min(input.length - 1, idx + 1)] || s0;
    const sample = Math.max(-1, Math.min(1, s0 + (s1 - s0) * frac));
    out[i] = sample < 0 ? sample * 0x8000 : sample * 0x7fff;
  }

  return out;
}

/**
 * Int16Array PCM 청크 배열을 표준 16kHz Mono WAV Blob으로 인코딩 (OpenAI Transcriptions API용)
 */
export function encodePcm16ChunksToWav(chunks: Int16Array[], sampleRate: number = 16000): Blob {
  let totalSamples = 0;
  for (const c of chunks) totalSamples += c.length;

  const dataByteLength = totalSamples * 2;
  const buffer = new ArrayBuffer(44 + dataByteLength);
  const view = new DataView(buffer);

  const writeStr = (offset: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(offset + i, s.charCodeAt(i));
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataByteLength, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true); // byte rate
  view.setUint16(32, 2, true); // block align
  view.setUint16(34, 16, true); // bits per sample
  writeStr(36, 'data');
  view.setUint32(40, dataByteLength, true);

  let offset = 44;
  for (const c of chunks) {
    for (let i = 0; i < c.length; i++) {
      view.setInt16(offset, c[i], true);
      offset += 2;
    }
  }

  return new Blob([buffer], { type: 'audio/wav' });
}

function buildDeepgramWsUrl(
  config: SttEngineConfig,
  language: string,
  vocabTerms: string[]
): string {
  const langCode = (language || 'ko-KR').split('-')[0].toLowerCase();
  const model = config.deepgramModel === 'nova-2' ? 'nova-2' : 'nova-3';
  const params = new URLSearchParams({
    model,
    language: langCode,
    encoding: 'linear16',
    sample_rate: '16000',
    channels: '1',
    interim_results: 'true',
    smart_format: 'false',
    punctuate: 'false',
    endpointing: '300',
  });

  if (config.enableScriptVocabularyBoost && vocabTerms.length > 0) {
    // URL 길이 제한(약 1900자) 이내로 핵심 고유명사/전문용어 자동 부스팅
    const paramName = model === 'nova-3' ? 'keyterm' : 'keywords';
    for (const term of vocabTerms) {
      const value = model === 'nova-3' ? term : `${term}:2`;
      const candidateLen = params.toString().length + encodeURIComponent(value).length + 12;
      if (candidateLen > 1850) break;
      params.append(paramName, value);
    }
  }

  return `wss://api.deepgram.com/v1/listen?${params.toString()}`;
}

/**
 * 각 AI 음성인식 엔진의 API 키 및 연결 상태를 즉시 검증합니다.
 */
export async function testSttEngineConnection(
  config: SttEngineConfig
): Promise<{ ok: boolean; message: string }> {
  if (config.provider === 'chrome') {
    const win = window as any;
    const supported = !!(win.SpeechRecognition || win.webkitSpeechRecognition);
    return supported
      ? { ok: true, message: 'Chrome 브라우저 내장 음성인식을 사용할 수 있습니다.' }
      : { ok: false, message: '이 브라우저는 Web Speech API를 지원하지 않습니다. Chrome 또는 Edge를 사용해 주세요.' };
  }

  if (config.provider === 'deepgram') {
    const key = config.deepgramApiKey.trim();
    if (!key) return { ok: false, message: 'Deepgram API 키를 입력해 주세요.' };
    const url = buildDeepgramWsUrl(config, 'ko-KR', []);
    return new Promise((resolve) => {
      let settled = false;
      const done = (ok: boolean, message: string) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve({ ok, message });
      };
      const ws = new WebSocket(url, ['token', key]);
      const timer = setTimeout(() => {
        try { ws.close(); } catch {}
        done(false, 'Deepgram 서버 응답 시간이 초과되었습니다. 인터넷 연결을 확인해 주세요.');
      }, 6500);
      ws.onopen = () => {
        try {
          ws.send(JSON.stringify({ type: 'CloseStream' }));
          ws.close();
        } catch {}
        done(true, `Deepgram ${config.deepgramModel === 'nova-2' ? 'Nova-2' : 'Nova-3'} 실시간 연결 성공!`);
      };
      ws.onerror = () => {
        done(false, 'Deepgram 연결 실패: API 키가 유효하지 않거나 만료되었습니다.');
      };
      ws.onclose = (ev) => {
        if (!settled) {
          done(false, `Deepgram 연결 거부 (코드 ${ev.code}): API 키 권한 또는 잔액을 확인해 주세요.`);
        }
      };
    });
  }

  if (config.provider === 'soniox') {
    const key = config.sonioxApiKey.trim();
    if (!key) return { ok: false, message: 'Soniox API 키를 입력해 주세요.' };
    return new Promise((resolve) => {
      let settled = false;
      const done = (ok: boolean, message: string) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        try { ws.close(); } catch {}
        resolve({ ok, message });
      };
      const ws = new WebSocket('wss://stt-rt.soniox.com/transcribe-websocket', [
        'soniox-api-key',
        key,
      ]);
      const timer = setTimeout(() => {
        done(false, 'Soniox 서버 응답 시간이 초과되었습니다. 인터넷 연결을 확인해 주세요.');
      }, 6500);
      ws.onopen = () => {
        ws.send(
          JSON.stringify({
            model: config.sonioxModel || 'stt-rt-v6',
            audio_format: 'pcm_s16le',
            sample_rate: 16000,
            num_channels: 1,
            language_hints: ['ko', 'en'],
          })
        );
        // 오류 응답이 없으면 900ms 후 정상 연결로 확정
        setTimeout(() => {
          if (!settled) {
            done(true, `Soniox (${config.sonioxModel || 'stt-rt-v6'}) 실시간 연결 성공!`);
          }
        }, 900);
      };
      ws.onmessage = (ev) => {
        try {
          const data = JSON.parse(String(ev.data));
          if (data?.error_code || data?.error_message) {
            done(false, `Soniox 오류: ${data.error_message || data.error_code}`);
          } else {
            done(true, `Soniox (${config.sonioxModel || 'stt-rt-v6'}) 실시간 연결 성공!`);
          }
        } catch {}
      };
      ws.onerror = () => {
        done(false, 'Soniox 연결 실패: API 키가 유효하지 않거나 임시 키가 만료되었습니다.');
      };
      ws.onclose = (ev) => {
        if (!settled && ev.code !== 1000) {
          done(false, `Soniox 연결 거부 (코드 ${ev.code}): API 키를 확인해 주세요.`);
        }
      };
    });
  }

  // OpenAI (브라우저 직접 호출 지원 — GitHub Pages 및 로컬 모두 별도 서버 없이 동작!)
  const key = config.openaiApiKey.trim();
  if (!key) return { ok: false, message: 'OpenAI API 키를 입력해 주세요.' };
  const customProxy = config.openaiProxyUrl.trim();
  const testEndpoint = customProxy
    ? customProxy.replace(/\/openai-transcribe\/?$/, '/openai-test')
    : 'https://api.openai.com/v1/models';
  const testHeaders: Record<string, string> = customProxy
    ? { 'X-OpenAI-Api-Key': key }
    : { Authorization: `Bearer ${key}` };

  try {
    const res = await fetch(testEndpoint, {
      method: 'GET',
      headers: testHeaders,
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok && data?.ok !== false) {
      return {
        ok: true,
        message: `OpenAI (${config.openaiModel || 'gpt-4o-mini-transcribe'}) 연결 성공!`,
      };
    }
    if (res.status === 401) {
      return {
        ok: false,
        message: 'OpenAI API 키가 유효하지 않습니다. (sk-... 키가 정확한지 확인해 주세요)',
      };
    }
    if (res.status === 429) {
      return {
        ok: false,
        message: 'OpenAI 크레딧(결제 잔액)이 부족하거나 한도를 초과했습니다. OpenAI Billing에서 잔액을 확인해 주세요.',
      };
    }
    if (res.status === 403) {
      return {
        ok: false,
        message: '이 OpenAI API 키에 모델 접근 권한이 없습니다. 키 권한 설정을 확인해 주세요.',
      };
    }
    return {
      ok: false,
      message: data?.message || data?.error?.message || `OpenAI 인증 실패 (HTTP ${res.status})`,
    };
  } catch (err: any) {
    return {
      ok: false,
      message: `OpenAI 서버 연결 실패: 네트워크 상태 또는 광고 차단/보안 프로그램을 확인해 주세요. (${err?.message || ''})`,
    };
  }
}

// Inline AudioWorklet source (외부 정적 파일 의존성 없이 base './' 및 모든 호스팅에서 동작!)
const PCM_WORKLET_CODE = `
class PcmCaptureProcessor extends AudioWorkletProcessor {
  process(inputs) {
    const input = inputs[0];
    if (input && input[0] && input[0].length > 0) {
      this.port.postMessage(input[0].slice(0));
    }
    return true;
  }
}
registerProcessor('pcm-capture-processor', PcmCaptureProcessor);
`;

/**
 * 고성능 멀티 AI 음성인식 통합 트래커 (Deepgram Nova-3/2 · Soniox v6 · OpenAI Transcribe · Chrome 폴백)
 */
export class ProSpeechTracker {
  private chromeFallback = new SpeechTracker();
  private config: SttEngineConfig = { ...DEFAULT_STT_CONFIG };
  private scriptContextText: string = '';
  private language: string = 'ko-KR';

  private isListeningRequested = false;
  private sessionId = 0;

  // Audio capture resources (단일 getUserMedia 스트림으로 PCM 스트리밍 + 볼륨 LED 동시 처리 -> Windows 충돌 0%!)
  private micStream: MediaStream | null = null;
  private audioCtx: AudioContext | null = null;
  private workletNode: AudioWorkletNode | null = null;
  private scriptProcessor: ScriptProcessorNode | null = null;
  private analyser: AnalyserNode | null = null;
  private volumeIntervalId: ReturnType<typeof setInterval> | null = null;
  private workletBlobUrl: string | null = null;

  // WebSocket / streaming state (Deepgram & Soniox)
  private ws: WebSocket | null = null;
  private keepAliveTimerId: ReturnType<typeof setInterval> | null = null;
  private reconnectTimerId: ReturnType<typeof setTimeout> | null = null;
  private reconnectAttempts = 0;
  private pcmSendQueue: Int16Array[] = [];
  private pcmAccumSamples = 0;

  // Soniox rolling final buffer (원본 공백/서브워드 경계 보존)
  private sonioxFinalText: string = '';

  // Deepgram / common rolling tail
  private lastFinalTailWords: string[] = [];
  private lastFinalTime = 0;
  private lastInterimTranscript = '';

  // OpenAI chunked PCM state
  private openaiChunks: Int16Array[] = [];
  private openaiOverlapChunk: Int16Array | null = null;
  private openaiChunkTimerId: ReturnType<typeof setInterval> | null = null;
  private openaiInFlight = false;
  private openaiRecentWords: string[] = [];

  // Adaptive noise floor
  private noiseFloor = 10;
  private hasNoiseFloorSample = false;

  // Callbacks
  private onResultCallback?: (transcript: string, isFinal: boolean) => void;
  private onErrorCallback?: (err: string) => void;
  private onStateChangeCallback?: (isListening: boolean) => void;

  private logPro(tag: string, detail: string = '') {
    const tsShort = typeof performance !== 'undefined' ? Math.round(performance.now() % 100000) : 0;
    pushVoiceDebugLog(`[${tsShort}][PRO:${tag}]${detail ? ' ' + detail : ''}`);
  }

  public setConfig(config: SttEngineConfig) {
    this.config = { ...config };
  }

  public setScriptContext(scriptText: string) {
    this.scriptContextText = scriptText || '';
  }

  public setLanguage(lang: string) {
    this.language = lang;
    this.chromeFallback.setLanguage(lang);
  }

  public clearContextTail() {
    this.lastFinalTailWords = [];
    this.lastFinalTime = 0;
    this.sonioxFinalText = '';
    this.openaiRecentWords = [];
    this.chromeFallback.clearContextTail();
  }

  private emitTranscript(rawText: string, isFinal: boolean, isCumulativeBuffer: boolean = false) {
    const cleaned = rawText.replace(/\s+/g, ' ').trim();
    if (!cleaned) return;
    const now = performance.now();

    const rawWords = cleaned.split(/\s+/).filter(Boolean);
    let effectiveWords = rawWords;
    if (
      !isCumulativeBuffer &&
      rawWords.length <= 2 &&
      this.lastFinalTailWords.length > 0 &&
      now - this.lastFinalTime < 1800
    ) {
      effectiveWords = [...this.lastFinalTailWords, ...rawWords];
    }
    const transcript =
      effectiveWords.length > 14 ? effectiveWords.slice(-14).join(' ') : effectiveWords.join(' ');

    if (!isFinal) {
      if (transcript === this.lastInterimTranscript) return;
      this.lastInterimTranscript = transcript;
    } else {
      this.lastInterimTranscript = '';
      if (!isCumulativeBuffer) {
        this.lastFinalTailWords = rawWords.slice(-2);
        this.lastFinalTime = now;
      }
    }

    globalAudioState.lastTranscript =
      cleaned.length > 34 ? '…' + cleaned.slice(-33) : cleaned;
    globalAudioState.lastTranscriptTime = now;
    globalAudioState.lastVoiceTime = now;
    globalAudioState.lastLoudVoiceTime = now;

    if (this.onResultCallback) {
      this.onResultCallback(transcript, isFinal);
    }
  }

  private async setupUnifiedMicPipeline(
    mySessionId: number,
    onPcmChunk: (pcm16: Int16Array) => void
  ): Promise<boolean> {
    this.cleanupAudioPipeline();

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      this.onErrorCallback?.('이 브라우저는 마이크 입력(getUserMedia)을 지원하지 않습니다.');
      return false;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          channelCount: 1,
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
        video: false,
      });

      if (!this.isListeningRequested || mySessionId !== this.sessionId) {
        stream.getTracks().forEach((t) => t.stop());
        return false;
      }

      this.micStream = stream;
      const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
      const ctx: AudioContext = new AudioCtx();
      this.audioCtx = ctx;
      if (ctx.state === 'suspended') {
        await ctx.resume().catch(() => {});
      }

      const source = ctx.createMediaStreamSource(stream);
      const nativeSampleRate = ctx.sampleRate || 48000;

      // 1) 실시간 볼륨 LED 분석기 (동일 스트림 공유 -> 마이크 경합 0%)
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 128;
      this.analyser = analyser;
      source.connect(analyser);

      const dataArray = new Uint8Array(analyser.frequencyBinCount);
      this.volumeIntervalId = setInterval(() => {
        if (!this.analyser || !this.isListeningRequested) return;
        this.analyser.getByteFrequencyData(dataArray);
        const binStart = Math.min(2, dataArray.length - 1);
        const binEnd = Math.min(22, dataArray.length);
        let sum = 0;
        for (let i = binStart; i < binEnd; i++) sum += dataArray[i];
        const avg = sum / Math.max(1, binEnd - binStart);
        const vol = Math.min(100, Math.round((avg / 128) * 100));

        if (!this.hasNoiseFloorSample) {
          this.noiseFloor = Math.min(40, vol);
          this.hasNoiseFloorSample = true;
        } else if (vol < this.noiseFloor) {
          this.noiseFloor = this.noiseFloor * 0.88 + vol * 0.12;
        } else if (vol <= this.noiseFloor + 10) {
          this.noiseFloor = Math.min(40, this.noiseFloor * 0.98 + vol * 0.02);
        }

        globalAudioState.noiseFloor = this.noiseFloor;
        globalAudioState.volume = vol;
        if (vol >= Math.max(14, this.noiseFloor + 8)) {
          const loudNow = performance.now();
          globalAudioState.lastVoiceTime = loudNow;
          globalAudioState.lastLoudVoiceTime = loudNow;
        }
      }, 80);

      // 2) 16kHz PCM 캡처 (AudioWorklet 우선 + ScriptProcessorNode 자동 폴백)
      let workletReady = false;
      if (ctx.audioWorklet && typeof AudioWorkletNode !== 'undefined') {
        try {
          const blob = new Blob([PCM_WORKLET_CODE], { type: 'application/javascript' });
          this.workletBlobUrl = URL.createObjectURL(blob);
          await ctx.audioWorklet.addModule(this.workletBlobUrl);
          if (!this.isListeningRequested || mySessionId !== this.sessionId) {
            this.cleanupAudioPipeline();
            return false;
          }
          const node = new AudioWorkletNode(ctx, 'pcm-capture-processor');
          node.port.onmessage = (ev: MessageEvent) => {
            if (!this.isListeningRequested || mySessionId !== this.sessionId) return;
            const floatBuf = ev.data as Float32Array;
            if (floatBuf && floatBuf.length > 0) {
              onPcmChunk(downsampleToPcm16(floatBuf, nativeSampleRate, 16000));
            }
          };
          source.connect(node);
          // 0볼륨 싱크에 연결해 AudioWorklet 클럭 구동 보장 (하울링 0%)
          const silentGain = ctx.createGain();
          silentGain.gain.value = 0;
          node.connect(silentGain);
          silentGain.connect(ctx.destination);
          this.workletNode = node;
          workletReady = true;
        } catch (err) {
          console.warn('AudioWorklet fallback to ScriptProcessorNode:', err);
        }
      }

      if (!workletReady) {
        const sp = ctx.createScriptProcessor(4096, 1, 1);
        sp.onaudioprocess = (ev) => {
          if (!this.isListeningRequested || mySessionId !== this.sessionId) return;
          const floatBuf = ev.inputBuffer.getChannelData(0);
          if (floatBuf && floatBuf.length > 0) {
            onPcmChunk(downsampleToPcm16(floatBuf, nativeSampleRate, 16000));
          }
        };
        const silentGain = ctx.createGain();
        silentGain.gain.value = 0;
        source.connect(sp);
        sp.connect(silentGain);
        silentGain.connect(ctx.destination);
        this.scriptProcessor = sp;
      }

      return true;
    } catch (err: any) {
      if (mySessionId !== this.sessionId) return false;
      const msg =
        err?.name === 'NotAllowedError' || err?.name === 'PermissionDeniedError'
          ? '마이크 권한이 차단되었습니다. 브라우저 주소창 좌측 아이콘에서 [마이크 허용]을 선택해 주세요.'
          : err?.name === 'NotFoundError'
          ? '연결된 마이크 장치를 찾을 수 없습니다.'
          : `마이크 초기화 실패: ${err?.message || '알 수 없는 오류'}`;
      this.onErrorCallback?.(msg);
      return false;
    }
  }

  private flushPcmQueueToWs(targetBatchSamples: number = 1600) {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    if (this.pcmAccumSamples < targetBatchSamples) return;

    const merged = new Int16Array(this.pcmAccumSamples);
    let offset = 0;
    for (const q of this.pcmSendQueue) {
      merged.set(q, offset);
      offset += q.length;
    }
    this.pcmSendQueue = [];
    this.pcmAccumSamples = 0;
    try {
      this.ws.send(merged.buffer);
    } catch {}
  }

  private async startDeepgram(mySessionId: number) {
    const apiKey = this.config.deepgramApiKey.trim();
    if (!apiKey) {
      this.onErrorCallback?.('Deepgram API 키가 설정되지 않았습니다. 상단 [AI 엔진 설정]에서 키를 입력해 주세요.');
      this.onStateChangeCallback?.(false);
      return;
    }

    const { terms } = extractScriptVocabulary(this.scriptContextText, 38);
    const url = buildDeepgramWsUrl(this.config, this.language, terms);
    this.logPro('DG_CONNECT', `model=${this.config.deepgramModel}, terms=${terms.length}`);

    const micOk = await this.setupUnifiedMicPipeline(mySessionId, (pcm16) => {
      this.pcmSendQueue.push(pcm16);
      this.pcmAccumSamples += pcm16.length;
      if (this.pcmAccumSamples > 16000 * 3) {
        // 연결 대기 중 과도한 버퍼 누적 방지 (최대 3초)
        this.pcmSendQueue.shift();
        this.pcmAccumSamples = this.pcmSendQueue.reduce((a, b) => a + b.length, 0);
      }
      this.flushPcmQueueToWs(1600); // ~100ms 초저지연 전송
    });
    if (!micOk || !this.isListeningRequested || mySessionId !== this.sessionId) return;

    const connectWs = () => {
      if (!this.isListeningRequested || mySessionId !== this.sessionId) return;
      this.cleanupWebSocket();

      const ws = new WebSocket(url, ['token', apiKey]);
      ws.binaryType = 'arraybuffer';
      this.ws = ws;

      ws.onopen = () => {
        if (mySessionId !== this.sessionId || !this.isListeningRequested) {
          ws.close();
          return;
        }
        this.reconnectAttempts = 0;
        globalAudioState.srRunning = true;
        this.logPro('DG_OPEN');
        this.onStateChangeCallback?.(true);

        this.keepAliveTimerId = setInterval(() => {
          if (this.ws && this.ws.readyState === WebSocket.OPEN) {
            try {
              this.ws.send(JSON.stringify({ type: 'KeepAlive' }));
            } catch {}
          }
        }, 5000);
      };

      ws.onmessage = (ev) => {
        if (mySessionId !== this.sessionId || !this.isListeningRequested) return;
        try {
          const data = JSON.parse(String(ev.data));
          const alt = data?.channel?.alternatives?.[0];
          const text = (alt?.transcript || '').trim();
          if (!text) return;
          const isFinal = Boolean(data.is_final || data.speech_final);
          this.emitTranscript(text, isFinal);
        } catch {}
      };

      ws.onerror = () => {
        if (mySessionId !== this.sessionId) return;
        this.logPro('DG_ERR');
      };

      ws.onclose = (ev) => {
        if (mySessionId !== this.sessionId) return;
        globalAudioState.srRunning = false;
        this.logPro('DG_CLOSE', `code=${ev.code}`);
        if (this.keepAliveTimerId) {
          clearInterval(this.keepAliveTimerId);
          this.keepAliveTimerId = null;
        }
        if (!this.isListeningRequested) return;

        if (ev.code === 1008 || ev.code === 4001 || ev.code === 4003) {
          this.onErrorCallback?.('Deepgram API 키 인증이 거부되었습니다. [AI 엔진 설정]에서 API 키를 확인해 주세요.');
          this.onStateChangeCallback?.(false);
          return;
        }

        if (this.reconnectAttempts < 5) {
          this.reconnectAttempts++;
          const wait = Math.min(3000, 400 * this.reconnectAttempts);
          this.reconnectTimerId = setTimeout(connectWs, wait);
        } else {
          this.onErrorCallback?.('Deepgram 서버 연결이 끊어졌습니다. API 키 또는 인터넷 연결을 확인해 주세요.');
          this.onStateChangeCallback?.(false);
        }
      };
    };

    connectWs();
  }

  private async startSoniox(mySessionId: number) {
    const apiKey = this.config.sonioxApiKey.trim();
    if (!apiKey) {
      this.onErrorCallback?.('Soniox API 키가 설정되지 않았습니다. 상단 [AI 엔진 설정]에서 키를 입력해 주세요.');
      this.onStateChangeCallback?.(false);
      return;
    }

    const { terms, contextExcerpt } = extractScriptVocabulary(this.scriptContextText, 80);
    const langCode = (this.language || 'ko-KR').split('-')[0].toLowerCase();
    const languageHints = langCode === 'en' ? ['en'] : [langCode, 'en'];
    this.logPro('SONIOX_CONNECT', `model=${this.config.sonioxModel}, terms=${terms.length}`);

    const micOk = await this.setupUnifiedMicPipeline(mySessionId, (pcm16) => {
      this.pcmSendQueue.push(pcm16);
      this.pcmAccumSamples += pcm16.length;
      if (this.pcmAccumSamples > 16000 * 3) {
        this.pcmSendQueue.shift();
        this.pcmAccumSamples = this.pcmSendQueue.reduce((a, b) => a + b.length, 0);
      }
      this.flushPcmQueueToWs(1600); // ~100ms 초저지연 전송
    });
    if (!micOk || !this.isListeningRequested || mySessionId !== this.sessionId) return;

    const connectWs = () => {
      if (!this.isListeningRequested || mySessionId !== this.sessionId) return;
      this.cleanupWebSocket();
      this.sonioxFinalText = '';

      const ws = new WebSocket('wss://stt-rt.soniox.com/transcribe-websocket', [
        'soniox-api-key',
        apiKey,
      ]);
      ws.binaryType = 'arraybuffer';
      this.ws = ws;

      ws.onopen = () => {
        if (mySessionId !== this.sessionId || !this.isListeningRequested) {
          ws.close();
          return;
        }
        const startPayload: Record<string, unknown> = {
          model: this.config.sonioxModel || 'stt-rt-v6',
          audio_format: 'pcm_s16le',
          sample_rate: 16000,
          num_channels: 1,
          language_hints: languageHints,
        };
        if (this.config.enableScriptVocabularyBoost && (terms.length > 0 || contextExcerpt)) {
          startPayload.context = {
            ...(contextExcerpt ? { text: contextExcerpt } : {}),
            ...(terms.length > 0 ? { terms } : {}),
          };
        }
        ws.send(JSON.stringify(startPayload));
        this.reconnectAttempts = 0;
        globalAudioState.srRunning = true;
        this.logPro('SONIOX_OPEN');
        this.onStateChangeCallback?.(true);
      };

      ws.onmessage = (ev) => {
        if (mySessionId !== this.sessionId || !this.isListeningRequested) return;
        try {
          const data = JSON.parse(String(ev.data));
          if (data?.error_code || data?.error_message) {
            this.logPro('SONIOX_ERR', String(data.error_message || data.error_code));
            this.onErrorCallback?.(`Soniox 오류: ${data.error_message || data.error_code}`);
            return;
          }
          if (!Array.isArray(data?.tokens) || data.tokens.length === 0) return;

          let newFinalText = '';
          let provisionalText = '';
          for (const tk of data.tokens) {
            const txt = typeof tk?.text === 'string' ? tk.text : '';
            if (!txt || txt === '<end>') continue;
            if (tk.is_final) {
              newFinalText += txt;
            } else {
              provisionalText += txt;
            }
          }

          if (newFinalText) {
            this.sonioxFinalText = (this.sonioxFinalText + newFinalText).replace(/\s+/g, ' ');
            const words = this.sonioxFinalText.trim().split(' ');
            if (words.length > 14) {
              this.sonioxFinalText = words.slice(-14).join(' ');
            }
          }

          const combined = (this.sonioxFinalText + provisionalText).replace(/\s+/g, ' ').trim();
          if (combined) {
            const isFinalOnly = Boolean(newFinalText.trim()) && !provisionalText.trim();
            this.emitTranscript(combined, isFinalOnly, true);
          }
        } catch {}
      };

      ws.onerror = () => {
        if (mySessionId !== this.sessionId) return;
        this.logPro('SONIOX_WS_ERR');
      };

      ws.onclose = (ev) => {
        if (mySessionId !== this.sessionId) return;
        globalAudioState.srRunning = false;
        this.logPro('SONIOX_CLOSE', `code=${ev.code}`);
        if (!this.isListeningRequested) return;

        if (this.reconnectAttempts < 5) {
          this.reconnectAttempts++;
          this.reconnectTimerId = setTimeout(connectWs, Math.min(3000, 450 * this.reconnectAttempts));
        } else {
          this.onErrorCallback?.('Soniox 연결이 끊어졌습니다. API 키 또는 네트워크를 확인해 주세요.');
          this.onStateChangeCallback?.(false);
        }
      };
    };

    connectWs();
  }

  private async startOpenAI(mySessionId: number) {
    const apiKey = this.config.openaiApiKey.trim();
    if (!apiKey) {
      this.onErrorCallback?.('OpenAI API 키가 설정되지 않았습니다. 상단 [AI 엔진 설정]에서 키를 입력해 주세요.');
      this.onStateChangeCallback?.(false);
      return;
    }

    const customProxy = this.config.openaiProxyUrl.trim();
    const endpoint = customProxy || 'https://api.openai.com/v1/audio/transcriptions';
    const requestHeaders: Record<string, string> = customProxy
      ? { 'X-OpenAI-Api-Key': apiKey }
      : { Authorization: `Bearer ${apiKey}` };
    const langCode = (this.language || 'ko-KR').split('-')[0].toLowerCase();
    const { terms } = extractScriptVocabulary(this.scriptContextText, 35);
    const vocabPromptBase = this.config.enableScriptVocabularyBoost && terms.length > 0
      ? terms.join(', ')
      : '';

    this.openaiChunks = [];
    this.openaiOverlapChunk = null;
    this.openaiInFlight = false;
    this.openaiRecentWords = [];
    this.logPro('OPENAI_START', `model=${this.config.openaiModel}, terms=${terms.length}`);

    const micOk = await this.setupUnifiedMicPipeline(mySessionId, (pcm16) => {
      this.openaiChunks.push(pcm16);
    });
    if (!micOk || !this.isListeningRequested || mySessionId !== this.sessionId) return;

    globalAudioState.srRunning = true;
    this.onStateChangeCallback?.(true);

    // 1.45초 간격으로 음성이 감지된 청크만 WAV로 압축 전송 (침묵 구간 비용 0원!)
    this.openaiChunkTimerId = setInterval(async () => {
      if (!this.isListeningRequested || mySessionId !== this.sessionId) return;
      if (this.openaiInFlight || this.openaiChunks.length === 0) return;

      const freshChunks = this.openaiChunks;
      this.openaiChunks = [];

      // 무음 청크 필터링 (RMS 기반 -> 침묵 시 API 호출 생략)
      let sumSq = 0;
      let count = 0;
      for (const ch of freshChunks) {
        for (let i = 0; i < ch.length; i += 4) {
          const n = ch[i] / 32768;
          sumSq += n * n;
          count++;
        }
      }
      const rms = count > 0 ? Math.sqrt(sumSq / count) : 0;
      if (rms < 0.008) {
        this.openaiOverlapChunk = null;
        return;
      }

      // 앞쪽 0.4초(6400 샘플 @ 16kHz) 오버랩을 여러 프레임에서 정확히 추출해 단어 절단 방지
      const sendChunks = this.openaiOverlapChunk ? [this.openaiOverlapChunk, ...freshChunks] : freshChunks;
      let totalFresh = 0;
      for (const ch of freshChunks) totalFresh += ch.length;
      const overlapLen = Math.min(totalFresh, 6400);
      const overlapBuf = new Int16Array(overlapLen);
      let writePos = overlapLen;
      for (let idx = freshChunks.length - 1; idx >= 0 && writePos > 0; idx--) {
        const ch = freshChunks[idx];
        const take = Math.min(ch.length, writePos);
        writePos -= take;
        overlapBuf.set(ch.subarray(ch.length - take), writePos);
      }
      this.openaiOverlapChunk = overlapBuf;

      const wavBlob = encodePcm16ChunksToWav(sendChunks, 16000);
      const form = new FormData();
      form.append('file', wavBlob, 'chunk.wav');
      form.append('model', this.config.openaiModel || 'gpt-4o-mini-transcribe');
      form.append('language', langCode);

      const recentContext = this.openaiRecentWords.slice(-8).join(' ');
      const prompt = [vocabPromptBase, recentContext].filter(Boolean).join(' | ').slice(0, 420);
      if (prompt) {
        form.append('prompt', prompt);
      }

      this.openaiInFlight = true;
      try {
        const res = await fetch(endpoint, {
          method: 'POST',
          headers: requestHeaders,
          body: form,
        });
        if (!this.isListeningRequested || mySessionId !== this.sessionId) return;
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          const errMsg =
            res.status === 401
              ? 'OpenAI API 키가 유효하지 않습니다. [AI 엔진 설정]에서 키를 확인해 주세요.'
              : res.status === 429
              ? 'OpenAI 크레딧(결제 잔액)이 부족하거나 호출 한도를 초과했습니다.'
              : data?.error?.message || `OpenAI 음성인식 오류 (HTTP ${res.status})`;
          this.logPro('OPENAI_ERR', errMsg);
          this.onErrorCallback?.(errMsg);
          return;
        }
        const text = typeof data?.text === 'string' ? data.text.trim() : '';
        if (text) {
          const words = text.split(/\s+/).filter(Boolean);
          this.openaiRecentWords = [...this.openaiRecentWords, ...words].slice(-14);
          this.emitTranscript(this.openaiRecentWords.join(' '), true, true);
        }
      } catch (err: any) {
        if (mySessionId === this.sessionId) {
          this.logPro('OPENAI_NET_ERR', err?.message || 'network');
          this.onErrorCallback?.('OpenAI 서버 연결 실패: 인터넷 연결 또는 방화벽을 확인해 주세요.');
        }
      } finally {
        this.openaiInFlight = false;
      }
    }, 1450);
  }

  public async start(
    onResult: (transcript: string, isFinal: boolean) => void,
    onError?: (err: string) => void,
    onStateChange?: (isListening: boolean) => void
  ) {
    this.stop();

    const mySessionId = ++this.sessionId;
    this.isListeningRequested = true;
    this.onResultCallback = onResult;
    this.onErrorCallback = onError;
    this.onStateChangeCallback = onStateChange;
    this.lastFinalTailWords = [];
    this.lastFinalTime = 0;
    this.lastInterimTranscript = '';
    this.reconnectAttempts = 0;
    this.hasNoiseFloorSample = false;
    globalAudioState.lastTranscript = '';
    globalAudioState.matchStatus = 'idle';

    if (this.config.provider === 'chrome') {
      this.chromeFallback.setLanguage(this.language);
      await this.chromeFallback.start(onResult, onError, onStateChange);
      return;
    }

    if (this.config.provider === 'deepgram') {
      await this.startDeepgram(mySessionId);
    } else if (this.config.provider === 'soniox') {
      await this.startSoniox(mySessionId);
    } else if (this.config.provider === 'openai') {
      await this.startOpenAI(mySessionId);
    }
  }

  private cleanupWebSocket() {
    if (this.keepAliveTimerId) {
      clearInterval(this.keepAliveTimerId);
      this.keepAliveTimerId = null;
    }
    if (this.reconnectTimerId) {
      clearTimeout(this.reconnectTimerId);
      this.reconnectTimerId = null;
    }
    if (this.ws) {
      const old = this.ws;
      this.ws = null;
      try {
        old.onopen = null;
        old.onmessage = null;
        old.onerror = null;
        old.onclose = null;
        if (old.readyState === WebSocket.OPEN && this.config.provider === 'deepgram') {
          old.send(JSON.stringify({ type: 'CloseStream' }));
        }
        old.close();
      } catch {}
    }
    this.pcmSendQueue = [];
    this.pcmAccumSamples = 0;
  }

  private cleanupAudioPipeline() {
    globalAudioState.volume = 0;
    if (this.volumeIntervalId) {
      clearInterval(this.volumeIntervalId);
      this.volumeIntervalId = null;
    }
    if (this.openaiChunkTimerId) {
      clearInterval(this.openaiChunkTimerId);
      this.openaiChunkTimerId = null;
    }
    if (this.workletNode) {
      try { this.workletNode.disconnect(); } catch {}
      this.workletNode = null;
    }
    if (this.scriptProcessor) {
      try { this.scriptProcessor.disconnect(); } catch {}
      this.scriptProcessor = null;
    }
    if (this.micStream) {
      this.micStream.getTracks().forEach((t) => t.stop());
      this.micStream = null;
    }
    if (this.audioCtx) {
      try { this.audioCtx.close(); } catch {}
      this.audioCtx = null;
    }
    if (this.workletBlobUrl) {
      try { URL.revokeObjectURL(this.workletBlobUrl); } catch {}
      this.workletBlobUrl = null;
    }
    this.analyser = null;
  }

  public stop() {
    this.sessionId++;
    this.isListeningRequested = false;
    globalAudioState.srRunning = false;
    globalAudioState.lastTranscript = '';
    globalAudioState.matchStatus = 'idle';

    this.chromeFallback.stop();
    this.cleanupWebSocket();
    this.cleanupAudioPipeline();
    this.openaiChunks = [];
    this.openaiOverlapChunk = null;
    this.openaiInFlight = false;
    this.sonioxFinalText = '';

    if (this.onStateChangeCallback) {
      this.onStateChangeCallback(false);
    }
  }
}
