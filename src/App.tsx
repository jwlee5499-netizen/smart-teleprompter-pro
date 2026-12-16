import { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import {
  Script,
  PrompterSettings,
  PrompterMode,
  CloudSyncConfig,
  PrompterBackupPayload,
  SttEngineConfig,
} from './types';
import {
  tokenizeScript,
  findMatchingTokenIndex,
  isSkippableToken,
  globalAudioState,
  clearVoiceDebugLog,
  pushVoiceDebugLog,
} from './utils/speechRecognition';
import {
  ProSpeechTracker,
  loadSttEngineConfig,
  saveSttEngineConfig,
  getActiveEngineLabel,
} from './utils/proSpeechEngines';
import { ReadingTimeline } from './utils/readingTimeline';
import {
  loadCloudSyncConfig,
  saveCloudSyncConfig,
  clearCloudSyncConfig,
  DEFAULT_CLOUD_CONFIG,
  mergeScripts,
  createBackupPayload,
  uploadToGitHubGist,
  decodeScriptFromShareHash,
} from './utils/cloudSync';
import { EditorView } from './components/EditorView';
import { PrompterScreen } from './components/PrompterScreen';
import { ControlBar } from './components/ControlBar';
import { SettingsModal } from './components/SettingsModal';
import { CloudSyncModal, CloudModalTab } from './components/CloudSyncModal';
import { CloudFileLibraryModal } from './components/CloudFileLibraryModal';
import { SttEngineModal } from './components/SttEngineModal';

const DEFAULT_SAMPLE_SCRIPT = `# 1. 토크형 오프닝 (출연자별 색상 구분)
{노랑} [진행자] 안녕하세요, 반갑습니다! 오늘 스마트 음성 추적 프롬프터 시연에 오신 여러분을 진심으로 환영합니다.
{하늘} [출연자A] 네, 안녕하세요! 이렇게 토크형 촬영에서도 사람마다 글자 색상을 다르게 지정하니 내 차례를 한눈에 알 수 있어 정말 편하네요.
{초록} [출연자B] 맞습니다! 대본 편집 화면에서 줄에 커서를 두고 상단 색상 버튼만 누르면 누구나 쉽게 색을 넣을 수 있습니다.

# 2. 강사 발화 시작 감지 및 속도 동조
프롬프터는 처음부터 혼자 스크롤되지 않고 강사님이 처음 말을 시작할 때까지 기다립니다.
강사님이 말씀을 시작하시면 그때부터 읽는 속도에 맞춰 부드럽게 올라갑니다.
원하시는 시작 위치에 마우스를 올려 클릭하시면 그 문장부터 바로 시작할 수 있습니다.

# 3. NG 한 문장 되감기
만약 읽으시다가 실수로 NG가 발생했을 때는
키보드의 왼쪽 화살표(←) 버튼을 누르시면 정확히 한 문장 위로 부드럽게 올라갑니다.

# 4. 마무리
우측 상단의 챕터 버튼을 누르시면 원하는 파트로 즉시 이동하실 수 있습니다.
감사합니다. 멋진 발표 되시기 바랍니다!`;

const DEFAULT_SETTINGS: PrompterSettings = {
  fontSize: 52,
  lineHeight: 1.8,
  marginHorizontal: 15,
  theme: 'dark-white',
  scrollSpeed: 30,
  mirrorHorizontal: false,
  mirrorVertical: false,
  showGuideBar: true,
  showTimer: true,
  showProgressBar: true,
  voiceTracking: true,
  voiceLanguage: 'ko-KR',
  guidePosition: 35,
};

export function App() {
  // 1. 대본 목록 로드 및 상태 (손상된 localStorage 항목 필터링 포함)
  const [scripts, setScripts] = useState<Script[]>(() => {
    try {
      const saved = localStorage.getItem('prompter_pro_scripts');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) {
          const valid: Script[] = parsed
            .filter((item): item is Partial<Script> & { content: string } =>
              Boolean(item && typeof item === 'object' && typeof item.content === 'string')
            )
            .map((item, idx) => ({
              id:
                typeof item.id === 'string' && item.id.trim()
                  ? item.id
                  : `restored-${Date.now()}-${idx}`,
              title: typeof item.title === 'string' ? item.title : '제목 없음',
              content: item.content,
              updatedAt:
                typeof item.updatedAt === 'number' && Number.isFinite(item.updatedAt)
                  ? item.updatedAt
                  : Date.now(),
              ...(Array.isArray(item.customSpeakers)
                ? { customSpeakers: item.customSpeakers.filter((x): x is string => typeof x === 'string') }
                : {}),
              ...(Array.isArray(item.excludedSpeakers)
                ? {
                    excludedSpeakers: item.excludedSpeakers.filter(
                      (x): x is string => typeof x === 'string'
                    ),
                  }
                : {}),
              ...(item.speakerColors && typeof item.speakerColors === 'object'
                ? { speakerColors: item.speakerColors }
                : {}),
              ...(typeof item.minSpeakerCount === 'number' && Number.isFinite(item.minSpeakerCount)
                ? { minSpeakerCount: item.minSpeakerCount }
                : {}),
            }));
          if (valid.length > 0) {
            return valid;
          }
        }
      }
    } catch (e) {}
    return [
      {
        id: 'default-script',
        title: '스마트 방송 프롬프터 시연 원고',
        content: DEFAULT_SAMPLE_SCRIPT,
        updatedAt: Date.now(),
      },
    ];
  });

  const [currentScriptId, setCurrentScriptId] = useState<string>(() => {
    return scripts[0]?.id || 'default-script';
  });

  // 2. 프롬프터 설정 상태 (범위 검증 포함)
  const [settings, setSettings] = useState<PrompterSettings>(() => {
    try {
      const saved = localStorage.getItem('prompter_pro_settings');
      if (saved) {
        const raw = JSON.parse(saved);
        if (raw && typeof raw === 'object') {
          const merged = { ...DEFAULT_SETTINGS, ...raw };
          const clamp = (val: unknown, min: number, max: number, fallback: number) =>
            typeof val === 'number' && Number.isFinite(val)
              ? Math.min(max, Math.max(min, val))
              : fallback;
          return {
            ...merged,
            fontSize: clamp(merged.fontSize, 24, 160, DEFAULT_SETTINGS.fontSize),
            lineHeight: clamp(merged.lineHeight, 1.2, 2.6, DEFAULT_SETTINGS.lineHeight),
            marginHorizontal: clamp(
              merged.marginHorizontal,
              5,
              35,
              DEFAULT_SETTINGS.marginHorizontal
            ),
            scrollSpeed: clamp(merged.scrollSpeed, 5, 100, DEFAULT_SETTINGS.scrollSpeed),
            guidePosition: clamp(merged.guidePosition, 15, 65, DEFAULT_SETTINGS.guidePosition),
          };
        }
      }
    } catch (e) {}
    return DEFAULT_SETTINGS;
  });

  // 3. 뷰 모드 및 제어 상태
  const [mode, setMode] = useState<PrompterMode>('edit');
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [isListening, setIsListening] = useState<boolean>(false);
  const [hasSpokenStarted, setHasSpokenStarted] = useState<boolean>(false);
  const [speechError, setSpeechError] = useState<string | null>(null);

  const [currentSpokenTokenIndex, setCurrentSpokenTokenIndex] = useState<number>(0);
  const [manualJumpRevision, setManualJumpRevision] = useState<number>(0);
  const [resetRevision, setResetRevision] = useState<number>(0);

  const [elapsedSeconds, setElapsedSeconds] = useState<number>(0);
  const [isTimerRunning, setIsTimerRunning] = useState<boolean>(false);
  const [progressPercent, setProgressPercent] = useState<number>(0);
  const [isSettingsOpen, setIsSettingsOpen] = useState<boolean>(false);
  const [editorStage, setEditorStage] = useState<'home' | 'ready'>('home');

  // 4. 클라우드 동기화 · 백업 · 공유 및 AI 음성인식 엔진 상태
  const [cloudConfig, setCloudConfig] = useState<CloudSyncConfig>(() => loadCloudSyncConfig());
  const [sttConfig, setSttConfig] = useState<SttEngineConfig>(() => loadSttEngineConfig());
  const [isSttModalOpen, setIsSttModalOpen] = useState<boolean>(false);
  const [isCloudModalOpen, setIsCloudModalOpen] = useState<boolean>(false);
  const [isCloudFileLibraryOpen, setIsCloudFileLibraryOpen] = useState<boolean>(false);
  const [cloudModalTab, setCloudModalTab] = useState<CloudModalTab>('cloud');
  const [isAutoSyncing, setIsAutoSyncing] = useState<boolean>(false);
  const [toastNotice, setToastNotice] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const toastTimerRef = useRef<NodeJS.Timeout | null>(null);
  const hasMountedScriptsRef = useRef<boolean>(false);
  const cloudConfigRef = useRef<CloudSyncConfig>(cloudConfig);
  cloudConfigRef.current = cloudConfig;
  const sttConfigRef = useRef<SttEngineConfig>(sttConfig);
  sttConfigRef.current = sttConfig;
  const settingsRef = useRef<PrompterSettings>(settings);
  settingsRef.current = settings;
  const scriptsRef = useRef<Script[]>(scripts);
  scriptsRef.current = scripts;

  const showToast = useCallback((text: string, type: 'success' | 'error' = 'success') => {
    setToastNotice({ type, text });
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => {
      setToastNotice(null);
    }, 4000);
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    };
  }, []);

  // Refs for real-time speech & mouse interaction (Single Source of Truth without triggering App re-renders)
  const speechTrackerRef = useRef<ProSpeechTracker | null>(null);
  const readingTimelineRef = useRef<ReadingTimeline>(new ReadingTimeline());
  const speechMatchHandlerRef = useRef<((tokenIdx: number) => void) | null>(null);
  const tokenIndexRef = useRef<number>(0);
  const hasSpokenStartedRef = useRef<boolean>(hasSpokenStarted);
  hasSpokenStartedRef.current = hasSpokenStarted;
  const hoveredTokenIndexRef = useRef<number | null>(null);
  const lastManualJumpTimeRef = useRef<number>(0);
  const missedMatchStreakRef = useRef<number>(0);
  const lastMatchWallTimeRef = useRef<number>(0);
  const lastMissIncrementTimeRef = useRef<number>(0);
  const lastSentenceAdvanceTimeRef = useRef<number>(0);
  const pendingFarJumpRef = useRef<{
    tokenIdx: number;
    sentenceIdx: number;
    time: number;
  } | null>(null);

  const resetVoiceJumpLocks = useCallback(() => {
    missedMatchStreakRef.current = 0;
    lastMatchWallTimeRef.current = 0;
    lastMissIncrementTimeRef.current = 0;
    lastSentenceAdvanceTimeRef.current = 0;
    pendingFarJumpRef.current = null;
    speechTrackerRef.current?.clearContextTail();
  }, []);

  // Active Script
  const activeScript = scripts.find((s) => s.id === currentScriptId) || scripts[0];

  // Tokenize active script into tokens, lines, chapters, and readable sentenceLines
  const { tokens, lines, chapters, sentenceLines } = useMemo(() => {
    return tokenizeScript(activeScript?.content || '', {
      customSpeakers: activeScript?.customSpeakers,
      excludedSpeakers: activeScript?.excludedSpeakers,
      speakerColors: activeScript?.speakerColors,
      minSpeakerCount: activeScript?.minSpeakerCount,
    });
  }, [
    activeScript?.content,
    activeScript?.customSpeakers,
    activeScript?.excludedSpeakers,
    activeScript?.speakerColors,
    activeScript?.minSpeakerCount,
  ]);

  // Helper: read current active sentence index directly from tokenIndexRef (zero React re-render overhead)
  // 발화 중 직전 문장 마지막 어절에 도달해 화면이 이미 다음 문장으로 넘어간 경우, 가이드라인 위에 실제 표시된 문장 기준으로 계산
  const getCurrentSentenceIndex = useCallback(() => {
    const idx = tokenIndexRef.current;
    const sIdx = tokens[idx]?.sentenceIndex;
    if (typeof sIdx !== 'number' || sIdx < 0) return 0;

    if (hasSpokenStartedRef.current) {
      let sentEnd = idx;
      while (sentEnd + 1 < tokens.length && tokens[sentEnd + 1].sentenceIndex === sIdx) {
        sentEnd++;
      }
      let lastSpokenInSent = idx;
      for (let k = idx; k <= sentEnd; k++) {
        if (!isSkippableToken(tokens[k])) {
          lastSpokenInSent = k;
        }
      }
      if (idx >= lastSpokenInSent) {
        for (let k = sentEnd + 1; k < tokens.length; k++) {
          if (!isSkippableToken(tokens[k]) && tokens[k].sentenceIndex > sIdx) {
            return tokens[k].sentenceIndex;
          }
        }
      }
    }

    return sIdx;
  }, [tokens]);

  // 첫 번째 실제 발화 토큰 인덱스 계산 (표지/비발화 줄을 제외한 실제 대본 시작점)
  const firstSpokenTokenIndex = useMemo(() => {
    const idx = tokens.findIndex((t) => !isSkippableToken(t));
    return idx >= 0 ? idx : 0;
  }, [tokens]);

  useEffect(() => {
    readingTimelineRef.current.setFirstSpokenTokenIndex(firstSpokenTokenIndex);
  }, [firstSpokenTokenIndex]);

  const handleSelectScript = useCallback(
    (id: string) => {
      resetVoiceJumpLocks();
      readingTimelineRef.current.reset(0);
      setCurrentScriptId(id);
      setIsPlaying(false);
      hasSpokenStartedRef.current = false;
      setHasSpokenStarted(false);
      setIsTimerRunning(false);
      tokenIndexRef.current = 0;
      setCurrentSpokenTokenIndex(0);
      setManualJumpRevision(0);
      setResetRevision((r) => r + 1);
      setElapsedSeconds(0);
      setProgressPercent(0);
    },
    [resetVoiceJumpLocks]
  );

  // NG 대처: 왼쪽 화살표(←) 누르면 비발화 삽입글을 건너뛰고 직전 '실제 발화 문장'으로 이동 + 해당 문장 시간대로 타이머 복원
  const handleRewindLine = useCallback(() => {
    if (sentenceLines.length === 0) return;

    const currentSentenceIdx = getCurrentSentenceIndex();
    let targetSentenceIdx = Math.max(0, currentSentenceIdx - 1);
    while (
      targetSentenceIdx > 0 &&
      (sentenceLines[targetSentenceIdx]?.isNonSpokenInsert ||
        sentenceLines[targetSentenceIdx]?.tokens.every((t) => isSkippableToken(t)))
    ) {
      targetSentenceIdx--;
    }
    const targetSentence = sentenceLines[targetSentenceIdx];

    if (targetSentence && targetSentence.tokens.length > 0) {
      const targetTokenIdx = targetSentence.tokens[0].index;
      lastManualJumpTimeRef.current = performance.now();
      resetVoiceJumpLocks();
      tokenIndexRef.current = targetTokenIdx;
      const rewTok = tokens[targetTokenIdx];
      const rewoundSec = readingTimelineRef.current.seekToPosition(
        targetTokenIdx,
        rewTok?.sentenceIndex ?? targetSentenceIdx
      );
      setElapsedSeconds(rewoundSec);
      setIsTimerRunning(false);
      if (rewTok) {
        pushVoiceDebugLog(
          `[${Math.round(performance.now() % 100000)}][MANUAL_REW] -> ${targetTokenIdx}:${rewTok.word}(s${rewTok.sentenceIndex}) timer=${rewoundSec}s`
        );
      }
      hasSpokenStartedRef.current = false;
      setCurrentSpokenTokenIndex(targetTokenIdx);
      setHasSpokenStarted(false);
      setManualJumpRevision((r) => r + 1);
    }
  }, [getCurrentSentenceIndex, sentenceLines, resetVoiceJumpLocks, tokens]);

  // 오른쪽 화살표(→): 비발화 표지/코너/인써트를 건너뛰고 다음 '실제 발화 문장'으로 1번에 이동
  const handleAdvanceLine = useCallback(() => {
    if (sentenceLines.length === 0) return;

    const currentSentenceIdx = getCurrentSentenceIndex();
    let targetSentenceIdx = Math.min(sentenceLines.length - 1, currentSentenceIdx + 1);
    while (
      targetSentenceIdx < sentenceLines.length - 1 &&
      (sentenceLines[targetSentenceIdx]?.isNonSpokenInsert ||
        sentenceLines[targetSentenceIdx]?.tokens.every((t) => isSkippableToken(t)))
    ) {
      targetSentenceIdx++;
    }
    const targetSentence = sentenceLines[targetSentenceIdx];

    if (targetSentence && targetSentence.tokens.length > 0) {
      const targetTokenIdx = targetSentence.tokens[0].index;
      lastManualJumpTimeRef.current = performance.now();
      resetVoiceJumpLocks();
      tokenIndexRef.current = targetTokenIdx;
      const advTok = tokens[targetTokenIdx];
      const seekSec = readingTimelineRef.current.seekToPosition(
        targetTokenIdx,
        advTok?.sentenceIndex ?? targetSentenceIdx
      );
      setElapsedSeconds(seekSec);
      setIsTimerRunning(false);
      if (advTok) {
        pushVoiceDebugLog(
          `[${Math.round(performance.now() % 100000)}][MANUAL_ADV] -> ${targetTokenIdx}:${advTok.word}(s${advTok.sentenceIndex}) timer=${seekSec}s`
        );
      }
      hasSpokenStartedRef.current = false;
      setCurrentSpokenTokenIndex(targetTokenIdx);
      setHasSpokenStarted(false);
      setManualJumpRevision((r) => r + 1);
    }
  }, [getCurrentSentenceIndex, sentenceLines, resetVoiceJumpLocks, tokens]);

  // Save scripts to localStorage safely
  useEffect(() => {
    try {
      localStorage.setItem('prompter_pro_scripts', JSON.stringify(scripts));
    } catch (e) {
      console.warn('Failed to save scripts to localStorage:', e);
    }
  }, [scripts]);

  // Save settings to localStorage safely
  useEffect(() => {
    try {
      localStorage.setItem('prompter_pro_settings', JSON.stringify(settings));
    } catch (e) {
      console.warn('Failed to save settings to localStorage:', e);
    }
  }, [settings]);

  // Save cloud sync config to localStorage safely
  useEffect(() => {
    saveCloudSyncConfig(cloudConfig);
  }, [cloudConfig]);

  // Save Pro AI STT engine config to localStorage safely
  useEffect(() => {
    saveSttEngineConfig(sttConfig);
  }, [sttConfig]);

  // Receive shared script from URL hash (#share=...) when opening a share link on another PC
  useEffect(() => {
    const importFromHash = async () => {
      const hash = window.location.hash;
      if (!hash || !hash.includes('share=')) return;
      try {
        const shared = await decodeScriptFromShareHash(hash);
        if (!shared) return;

        // Clean URL hash immediately so refreshing won't re-import
        window.history.replaceState(null, '', window.location.pathname + window.location.search);

        const now = Date.now();
        const existingDuplicate = scriptsRef.current.find(
          (s) => s.title.trim() === shared.title.trim() && s.content === shared.content
        );

        if (existingDuplicate) {
          handleSelectScript(existingDuplicate.id);
        } else {
          const incomingScript: Script = {
            id: `shared-${now}`,
            title: shared.title,
            content: shared.content,
            updatedAt: now,
            ...(shared.customSpeakers ? { customSpeakers: shared.customSpeakers } : {}),
            ...(shared.excludedSpeakers ? { excludedSpeakers: shared.excludedSpeakers } : {}),
            ...(shared.speakerColors ? { speakerColors: shared.speakerColors } : {}),
            ...(typeof shared.minSpeakerCount === 'number'
              ? { minSpeakerCount: shared.minSpeakerCount }
              : {}),
          };
          setScripts((prev) => [incomingScript, ...prev]);
          handleSelectScript(incomingScript.id);
        }
        setMode('edit');
        setEditorStage('ready');
        showToast(`공유받은 대본 '${shared.title}'을(를) 보관함에 저장했습니다!`);
      } catch (err: any) {
        showToast(err?.message || '공유 링크를 해석하지 못했습니다.', 'error');
      }
    };

    importFromHash();
    window.addEventListener('hashchange', importFromHash);
    return () => window.removeEventListener('hashchange', importFromHash);
  }, [showToast, handleSelectScript]);

  // Auto-sync to GitHub Private Gist (debounced 3 seconds after script edits when enabled)
  useEffect(() => {
    if (!hasMountedScriptsRef.current) {
      hasMountedScriptsRef.current = true;
      return;
    }
    if (!cloudConfig.token || !cloudConfig.autoSync) return;

    const timer = setTimeout(async () => {
      const cfg = cloudConfigRef.current;
      if (!cfg.token || !cfg.autoSync) return;
      setIsAutoSyncing(true);
      try {
        const payload = createBackupPayload(scripts, settingsRef.current);
        const { gistId, syncedAt } = await uploadToGitHubGist(cfg.token, cfg.gistId, payload);
        setCloudConfig((prev) => ({ ...prev, gistId, lastSyncedAt: syncedAt }));
      } catch (err) {
        console.warn('Auto cloud sync failed:', err);
      } finally {
        setIsAutoSyncing(false);
      }
    }, 3000);

    return () => clearTimeout(timer);
  }, [scripts, cloudConfig.token, cloudConfig.autoSync]);

  // 정밀 낭독 타이머 (음성 추적 모드에서는 실제로 대본을 읽고 있을 때만 누적, 침묵/대기 시 자동 일시 정지)
  useEffect(() => {
    if (!isPlaying || mode !== 'prompt') {
      setIsTimerRunning(false);
      return;
    }

    let lastTickWall = performance.now();
    const interval = setInterval(() => {
      const now = performance.now();
      const dtSec = Math.max(0, (now - lastTickWall) / 1000);
      lastTickWall = now;

      let activelyReading = false;
      if (!settings.voiceTracking) {
        activelyReading = true;
      } else if (hasSpokenStartedRef.current) {
        const sinceLastMatch =
          lastMatchWallTimeRef.current > 0 ? now - lastMatchWallTimeRef.current : Infinity;
        const sinceTranscript =
          globalAudioState.lastTranscriptTime > 0
            ? now - globalAudioState.lastTranscriptTime
            : Infinity;
        const sinceLoudVoice =
          globalAudioState.lastLoudVoiceTime > 0
            ? now - globalAudioState.lastLoudVoiceTime
            : Infinity;

        // 최근 1.6초 내 대본 매칭이 있었거나, 매칭 직후(3.0초 이내)에 실제 음성이 이어지고 있을 때만 시간 누적
        activelyReading =
          sinceLastMatch < 1600 ||
          (sinceLastMatch < 3000 && (sinceTranscript < 1000 || sinceLoudVoice < 800));
      }

      if (activelyReading) {
        const nextSec = readingTimelineRef.current.tick(dtSec);
        setElapsedSeconds((prev) => (prev === nextSec ? prev : nextSec));
      }
      setIsTimerRunning((prev) => (prev === activelyReading ? prev : activelyReading));
    }, 100);

    return () => {
      clearInterval(interval);
    };
  }, [isPlaying, mode, settings.voiceTracking]);

  // Initialize ProSpeechTracker (Deepgram Nova-3/2 · Soniox v6 · OpenAI Transcribe · Chrome)
  useEffect(() => {
    const tracker = new ProSpeechTracker();
    tracker.setConfig(sttConfigRef.current);
    tracker.setLanguage(settingsRef.current.voiceLanguage);
    speechTrackerRef.current = tracker;
    return () => {
      tracker.stop();
    };
  }, []);

  // Keep tracker synced with active script content (for automatic proper-noun keyword boosting)
  useEffect(() => {
    if (speechTrackerRef.current) {
      speechTrackerRef.current.setScriptContext(activeScript?.content || '');
    }
  }, [activeScript?.content]);

  // Keep tracker synced with STT config & voice language
  useEffect(() => {
    if (speechTrackerRef.current) {
      speechTrackerRef.current.setConfig(sttConfig);
    }
  }, [sttConfig]);

  useEffect(() => {
    if (speechTrackerRef.current) {
      speechTrackerRef.current.setLanguage(settings.voiceLanguage);
    }
  }, [settings.voiceLanguage]);

  // Function to start speech recognition (발화 중 App/PrompterScreen React 리렌더링 0회!)
  const startListening = useCallback(() => {
    const tracker = speechTrackerRef.current;
    if (!tracker) return;

    tracker.setConfig(sttConfigRef.current);
    tracker.setLanguage(settingsRef.current.voiceLanguage);
    tracker.setScriptContext(activeScript?.content || '');
    setSpeechError(null);
    tracker.start(
      (transcript: string, isFinal: boolean) => {
        const now = performance.now();
        // 자동 복구 등으로 정상 음성인식이 다시 들어오면 일시적 오류 배너를 즉시 해제
        setSpeechError((prev) => (prev ? null : prev));
        // Ignore stale recognition events right after manual sentence jump (← / → / click)
        if (now - lastManualJumpTimeRef.current < 380) {
          return;
        }

        // 실제 경과 시간 기반 유효 미매칭 횟수 계산 (1.6초 이후엔 광역 문맥 재탐색을 신속히 개방)
        let effectiveMissedStreak = missedMatchStreakRef.current;
        if (lastMatchWallTimeRef.current > 0) {
          const sinceLastMatch = now - lastMatchWallTimeRef.current;
          if (sinceLastMatch < 750) {
            effectiveMissedStreak = Math.min(effectiveMissedStreak, 1);
          } else if (sinceLastMatch < 1800) {
            effectiveMissedStreak = Math.min(effectiveMissedStreak, 3);
          }
        }

        const curIdx = tokenIndexRef.current;
        const matchIdx = findMatchingTokenIndex(
          transcript,
          tokens,
          curIdx,
          effectiveMissedStreak
        );
        const tsShort = Math.round(now % 100000);
        const tagIF = isFinal ? 'F' : 'I';
        const curTokLabel = `${curIdx}:${tokens[curIdx]?.word || ''}(s${tokens[curIdx]?.sentenceIndex ?? -1})`;

        if (matchIdx !== null && matchIdx >= curIdx) {
          // 현재 위치에서 매칭 위치 사이에 건너뛴 '실제 발화 문장' 개수(spokenSentDelta) 계산
          // (인써트/자막/챕터 같은 비발화 줄만 사이에 있는 경우는 spokenSentDelta === 1로 정상 처리)
          let curSpokenIdx = curIdx;
          while (curSpokenIdx < tokens.length && isSkippableToken(tokens[curSpokenIdx])) {
            curSpokenIdx++;
          }
          const baseSent =
            tokens[curSpokenIdx]?.sentenceIndex ?? tokens[curIdx]?.sentenceIndex ?? 0;
          const targetSent = tokens[matchIdx]?.sentenceIndex ?? baseSent;

          let spokenSentDelta = 0;
          let skippedIntermediateSpokenTokens = 0;
          if (targetSent > baseSent) {
            let lastCountedSent = baseSent;
            for (let k = curSpokenIdx + 1; k <= matchIdx; k++) {
              const tok = tokens[k];
              if (!tok || isSkippableToken(tok)) continue;
              if (tok.sentenceIndex > baseSent && tok.sentenceIndex < targetSent) {
                skippedIntermediateSpokenTokens++;
              }
              if (tok.sentenceIndex > lastCountedSent) {
                spokenSentDelta++;
                lastCountedSent = tok.sentenceIndex;
              }
            }
          }

          // 현재 문장의 발화 어절 수 계산 (1~2어절 짧은 인사 문장 "안녕하세요! 반갑습니다."는 850ms 잠금 없이 즉시 흐름 유지)
          let baseSentenceSpokenCount = 0;
          for (let k = curSpokenIdx; k >= 0 && tokens[k]?.sentenceIndex === baseSent; k--) {
            if (!isSkippableToken(tokens[k])) baseSentenceSpokenCount++;
          }
          for (let k = curSpokenIdx + 1; k < tokens.length && tokens[k]?.sentenceIndex === baseSent; k++) {
            if (!isSkippableToken(tokens[k])) baseSentenceSpokenCount++;
          }
          const requiredDwellMs = baseSentenceSpokenCount <= 2 ? 0 : 250;

          // [안전장치 A: 초단기 연쇄 점프 방지 (250ms)]
          if (
            spokenSentDelta >= 1 &&
            requiredDwellMs > 0 &&
            lastSentenceAdvanceTimeRef.current > 0 &&
            now - lastSentenceAdvanceTimeRef.current < requiredDwellMs
          ) {
            pushVoiceDebugLog(
              `[${tsShort}][${tagIF}] DWELL_BLOCK cur=${curTokLabel} -> ${matchIdx}:${tokens[matchIdx]?.word}(s${targetSent}) zone=${globalAudioState.lastMatchZone} | "${transcript}"`
            );
            return;
          }

          // [안전장치 B: 3문장 이상 대폭 원거리 점프 2단계 확인]
          // 정상적인 1~2문장 의역·추격 전환은 지연 없이 즉시 통과시키고,
          // 3문장(12어절) 이상 크게 건너뛸 때만 2단계 전진 확인으로 오점프를 방지합니다.
          if (spokenSentDelta >= 3 && skippedIntermediateSpokenTokens >= 12) {
            const pending = pendingFarJumpRef.current;
            const isConfirmedBySecondStep =
              pending !== null &&
              now - pending.time <= 3800 &&
              targetSent >= pending.sentenceIdx &&
              targetSent <= pending.sentenceIdx + 1 &&
              matchIdx > pending.tokenIdx;

            if (!isConfirmedBySecondStep) {
              pendingFarJumpRef.current = {
                tokenIdx: matchIdx,
                sentenceIdx: targetSent,
                time: now,
              };
              globalAudioState.matchStatus = 'resyncing';
              pushVoiceDebugLog(
                `[${tsShort}][${tagIF}] PENDING_FAR cur=${curTokLabel} -> ${matchIdx}:${tokens[matchIdx]?.word}(s${targetSent}) zone=${globalAudioState.lastMatchZone} | "${transcript}"`
              );
              return;
            }
            pendingFarJumpRef.current = null;
          } else {
            pendingFarJumpRef.current = null;
          }

          if (targetSent > baseSent) {
            lastSentenceAdvanceTimeRef.current = now;
            // 이전 문장 끝 어절이 새 문장 짧은 interim 앞에 붙어 오점프를 유발하지 않도록 꼬리 버퍼 초기화
            tracker.clearContextTail();
          }

          pushVoiceDebugLog(
            `[${tsShort}][${tagIF}] MATCH cur=${curTokLabel} -> ${matchIdx}:${tokens[matchIdx]?.word}(s${targetSent}) zone=${globalAudioState.lastMatchZone} dSent=${spokenSentDelta} ms=${effectiveMissedStreak} | "${transcript}"`
          );

          const jumpDist = matchIdx - curIdx;
          tokenIndexRef.current = matchIdx;
          lastMatchWallTimeRef.current = now;
          missedMatchStreakRef.current = 0;
          // 현재 어절/문장 도달 시점을 타임라인에 기록 (NG 시 윗부분 시간대 정밀 복원용)
          readingTimelineRef.current.recordProgress(matchIdx, targetSent);
          globalAudioState.matchStatus =
            spokenSentDelta >= 2 || jumpDist >= 15 ? 'resyncing' : 'matched';

          // 첫 발화 전환 시에만 단 1회 React 상태 갱신, 이후 발화 중에는 리렌더링 0회로 명령형 엔진에 직결!
          if (!hasSpokenStartedRef.current) {
            hasSpokenStartedRef.current = true;
            setHasSpokenStarted(true);
          }
          if (speechMatchHandlerRef.current) {
            speechMatchHandlerRef.current(matchIdx);
          }
        } else {
          pushVoiceDebugLog(
            `[${tsShort}][${tagIF}] MISS cur=${curTokLabel} ms=${effectiveMissedStreak} | "${transcript}"`
          );
          // 50ms 단위로 들어오는 부분 음절 interim마다 카운트가 폭증하지 않도록 350ms 간격(또는 문장 확정 시)으로만 누적
          if (isFinal || now - lastMissIncrementTimeRef.current >= 350) {
            missedMatchStreakRef.current = Math.min(20, missedMatchStreakRef.current + 1);
            lastMissIncrementTimeRef.current = now;
          }
          const sinceLastMatchForHud =
            lastMatchWallTimeRef.current > 0 ? now - lastMatchWallTimeRef.current : Infinity;
          // 짧은 부분 음절 미스마다 HUD가 "탐색 중"으로 깜빡이지 않도록 안정적으로 상태 유지
          if (sinceLastMatchForHud < 2000 && hasSpokenStartedRef.current) {
            globalAudioState.matchStatus = 'matched';
          } else if (effectiveMissedStreak >= 2 || hasSpokenStartedRef.current) {
            globalAudioState.matchStatus = 'resyncing';
          } else {
            globalAudioState.matchStatus = 'searching';
          }
        }
      },
      (error: string) => {
        setSpeechError(error);
      },
      (listening: boolean) => {
        setIsListening(listening);
      }
    );
  }, [tokens, activeScript?.content]);

  // Start / Stop speech recognition based on isPlaying, voiceTracking, and active AI engine config
  const sttRestartSignature = `${sttConfig.provider}|${sttConfig.deepgramModel}|${sttConfig.deepgramApiKey.trim()}|${sttConfig.sonioxModel}|${sttConfig.sonioxApiKey.trim()}|${sttConfig.openaiModel}|${sttConfig.openaiApiKey.trim()}|${sttConfig.enableScriptVocabularyBoost}|${settings.voiceLanguage}`;
  useEffect(() => {
    const tracker = speechTrackerRef.current;
    if (!tracker) return;

    if (mode === 'prompt' && isPlaying && settings.voiceTracking) {
      startListening();
    } else {
      tracker.stop();
      setIsListening(false);
    }
  }, [mode, isPlaying, settings.voiceTracking, sttRestartSignature, startListening]);

  // Handlers
  const handleTogglePlay = useCallback(() => {
    setIsPlaying((prev) => {
      const nextPlaying = !prev;
      if (nextPlaying && hoveredTokenIndexRef.current !== null) {
        const startTokenIdx = hoveredTokenIndexRef.current;
        lastManualJumpTimeRef.current = performance.now();
        resetVoiceJumpLocks();
        tokenIndexRef.current = startTokenIdx;
        const seekSec = readingTimelineRef.current.seekToPosition(
          startTokenIdx,
          tokens[startTokenIdx]?.sentenceIndex ?? -1
        );
        setElapsedSeconds(seekSec);
        setIsTimerRunning(false);
        hasSpokenStartedRef.current = false;
        setCurrentSpokenTokenIndex(startTokenIdx);
        setHasSpokenStarted(false);
        setManualJumpRevision((r) => r + 1);
      }
      return nextPlaying;
    });
  }, [resetVoiceJumpLocks, tokens]);

  const handleReset = useCallback(() => {
    lastManualJumpTimeRef.current = performance.now();
    resetVoiceJumpLocks();
    readingTimelineRef.current.reset(firstSpokenTokenIndex);
    globalAudioState.matchStatus = 'idle';
    setIsPlaying(true);
    hasSpokenStartedRef.current = false;
    setHasSpokenStarted(false);
    setIsTimerRunning(false);
    tokenIndexRef.current = 0;
    setCurrentSpokenTokenIndex(0);
    setManualJumpRevision(0);
    setResetRevision((r) => r + 1);
    setElapsedSeconds(0);
    setProgressPercent(0);
  }, [resetVoiceJumpLocks, firstSpokenTokenIndex]);

  const handleBackToEdit = useCallback(() => {
    setIsPlaying(false);
    hasSpokenStartedRef.current = false;
    setHasSpokenStarted(false);
    setIsTimerRunning(false);
    setMode('edit');
    setEditorStage('ready');
    setSpeechError(null);
  }, []);

  const handleStartPrompter = useCallback(() => {
    lastManualJumpTimeRef.current = performance.now();
    resetVoiceJumpLocks();
    readingTimelineRef.current.reset(firstSpokenTokenIndex);
    globalAudioState.matchStatus = 'idle';
    const header = [
      `=== Smart Teleprompter Pro Voice Debug Log (engine="${getActiveEngineLabel(sttConfigRef.current)}", title="${activeScript?.title || '제목 없음'}", lines=${lines.length}, tokens=${tokens.length}) ===`,
    ];
    clearVoiceDebugLog(header, lines, activeScript?.title || '제목 없음');
    setMode('prompt');
    setIsPlaying(true);
    hasSpokenStartedRef.current = false;
    setHasSpokenStarted(false); // 강사가 처음 말하기 전에는 절대 혼자 스크롤되지 않음!
    setIsTimerRunning(false);
    tokenIndexRef.current = 0;
    setCurrentSpokenTokenIndex(0);
    setManualJumpRevision(0);
    setResetRevision((r) => r + 1);
    setElapsedSeconds(0);
    setProgressPercent(0);
    setSpeechError(null);
  }, [lines, tokens, activeScript?.title, resetVoiceJumpLocks, firstSpokenTokenIndex]);

  const handleUpdateSettings = useCallback((newSettings: Partial<PrompterSettings>) => {
    setSettings((prev) => ({ ...prev, ...newSettings }));
  }, []);

  const handleToggleVoiceTracking = useCallback(() => {
    setSettings((prev) => ({ ...prev, voiceTracking: !prev.voiceTracking }));
  }, []);

  // 마우스로 특정 문장을 클릭하거나 휠로 위치를 지정했을 때 호출 (클릭한 문장을 읽는 위치에 올리고 해당 시간대로 복원 후 대기)
  const handleSelectTokenIndex = useCallback((index: number, startPlaying: boolean = false) => {
    lastManualJumpTimeRef.current = performance.now();
    resetVoiceJumpLocks();
    globalAudioState.matchStatus = 'idle';
    tokenIndexRef.current = index;
    const selTok = tokens[index];
    const seekSec = readingTimelineRef.current.seekToPosition(index, selTok?.sentenceIndex ?? -1);
    setElapsedSeconds(seekSec);
    setIsTimerRunning(false);
    if (selTok) {
      pushVoiceDebugLog(
        `[${Math.round(performance.now() % 100000)}][MANUAL] -> ${index}:${selTok.word}(s${selTok.sentenceIndex}) timer=${seekSec}s`
      );
    }
    hasSpokenStartedRef.current = false;
    setCurrentSpokenTokenIndex(index);
    setHasSpokenStarted(false);
    setManualJumpRevision((r) => r + 1);
    if (startPlaying) {
      setIsPlaying(true);
    }
  }, [resetVoiceJumpLocks, tokens]);

  // 스크롤이 진행됨에 따라 현재 가이드라인에 위치한 문장의 첫 토큰 인덱스를 동기화
  const handleSyncGuideTokenIndex = useCallback((index: number, isManualSeek: boolean = false) => {
    if (isManualSeek) {
      resetVoiceJumpLocks();
      tokenIndexRef.current = index;
      const selTok = tokens[index];
      const seekSec = readingTimelineRef.current.seekToPosition(index, selTok?.sentenceIndex ?? -1);
      setElapsedSeconds(seekSec);
      setIsTimerRunning(false);
      if (selTok) {
        pushVoiceDebugLog(
          `[${Math.round(performance.now() % 100000)}][MANUAL] -> ${index}:${selTok.word}(s${selTok.sentenceIndex}) timer=${seekSec}s`
        );
      }
      hasSpokenStartedRef.current = false;
      setCurrentSpokenTokenIndex(index);
      lastManualJumpTimeRef.current = performance.now();
      setHasSpokenStarted(false); // 수동 스크롤/휠로 위치를 바꾼 경우 화자가 다시 읽을 때까지 대기
    } else if (index > tokenIndexRef.current) {
      // 수동 자동 스크롤 중에는 타임라인 체크포인트와 ref만 조용히 동기화
      const tok = tokens[index];
      readingTimelineRef.current.recordProgress(index, tok?.sentenceIndex ?? -1);
      pushVoiceDebugLog(
        `[${Math.round(performance.now() % 100000)}] GLIDE_SYNC ${tokenIndexRef.current} -> ${index}:${tok?.word || ''}(s${tok?.sentenceIndex ?? -1})`
      );
      tokenIndexRef.current = index;
    }
  }, [resetVoiceJumpLocks, tokens]);

  const handleHoverTokenIndex = useCallback((index: number | null) => {
    hoveredTokenIndexRef.current = index;
  }, []);

  const handleUpdateProgress = useCallback((percent: number) => {
    setProgressPercent((prev) => (Math.abs(prev - percent) >= 0.4 ? Math.round(percent * 10) / 10 : prev));
  }, []);

  // Keyboard Shortcuts (설정/클라우드 모달 ESC 닫기 + 프롬프터 NG 되감기 및 제어)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      // 모달이 열려 있을 때는 ESC로 모달만 닫고 프롬프터 단축키는 차단
      if (isSettingsOpen || isSttModalOpen || isCloudModalOpen || isCloudFileLibraryOpen) {
        if (e.code === 'Escape') {
          e.preventDefault();
          if (isSttModalOpen) setIsSttModalOpen(false);
          if (isCloudFileLibraryOpen) setIsCloudFileLibraryOpen(false);
          if (isCloudModalOpen) setIsCloudModalOpen(false);
          if (isSettingsOpen) setIsSettingsOpen(false);
        }
        return;
      }

      if (mode !== 'prompt') return;
      if (['INPUT', 'TEXTAREA', 'SELECT'].includes((e.target as HTMLElement)?.tagName)) return;

      switch (e.code) {
        case 'Space':
          e.preventDefault();
          handleTogglePlay();
          break;
        case 'ArrowUp':
          e.preventDefault();
          // 위 화살표: 스크롤 속도 느려짐
          setSettings((prev) => ({ ...prev, scrollSpeed: Math.max(5, prev.scrollSpeed - 5) }));
          break;
        case 'ArrowDown':
          e.preventDefault();
          // 아래 화살표: 스크롤 속도 빨라짐
          setSettings((prev) => ({ ...prev, scrollSpeed: Math.min(100, prev.scrollSpeed + 5) }));
          break;
        case 'ArrowLeft':
        case 'Backspace':
        case 'KeyZ':
          // NG 발생 시 한 문장 위로 올라가기!
          e.preventDefault();
          handleRewindLine();
          break;
        case 'ArrowRight':
        case 'KeyX':
          // 한 문장 아래로 건너뛰기
          e.preventDefault();
          handleAdvanceLine();
          break;
        case 'KeyR':
          e.preventDefault();
          handleReset();
          break;
        case 'Escape':
          e.preventDefault();
          handleBackToEdit();
          break;
        default:
          break;
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [mode, isSettingsOpen, isSttModalOpen, isCloudModalOpen, isCloudFileLibraryOpen, handleTogglePlay, handleRewindLine, handleAdvanceLine, handleReset, handleBackToEdit]);

  // AI STT Engine Config Handler
  const handleUpdateSttConfig = useCallback((updates: Partial<SttEngineConfig>) => {
    setSttConfig((prev) => ({ ...prev, ...updates }));
  }, []);

  // Cloud Sync & Backup Handlers
  const handleUpdateCloudConfig = useCallback((updates: Partial<CloudSyncConfig>) => {
    setCloudConfig((prev) => ({ ...prev, ...updates }));
  }, []);

  const handleDisconnectCloud = useCallback(() => {
    clearCloudSyncConfig();
    setCloudConfig({ ...DEFAULT_CLOUD_CONFIG });
  }, []);

  const handleOpenCloudModal = useCallback((tab: CloudModalTab = 'cloud') => {
    setCloudModalTab(tab);
    setIsCloudModalOpen(true);
  }, []);

  const handleApplyImportedScripts = useCallback(
    (payload: PrompterBackupPayload, importMode: 'merge' | 'replace', includeSettings: boolean) => {
      if (includeSettings && payload.settings) {
        setSettings((prev) => ({ ...prev, ...payload.settings }));
      }

      if (importMode === 'replace') {
        setScripts(payload.scripts);
        if (payload.scripts[0]) {
          handleSelectScript(payload.scripts[0].id);
        }
        return {
          addedCount: payload.scripts.length,
          updatedCount: 0,
          totalCount: payload.scripts.length,
        };
      }

      const { merged, addedCount, updatedCount, primaryId } = mergeScripts(scripts, payload.scripts);
      setScripts(merged);
      if (primaryId && (addedCount > 0 || !merged.some((s) => s.id === currentScriptId))) {
        handleSelectScript(primaryId);
      }
      return {
        addedCount,
        updatedCount,
        totalCount: merged.length,
      };
    },
    [scripts, currentScriptId, handleSelectScript]
  );

  // 여러 대본 파일(.txt/.md/.hwp/.hwpx/.docx) 한꺼번에 보관함에 저장 (중복 재업로드 시 해당 대본으로 즉시 전환)
  const handleImportMultipleScripts = useCallback(
    (imported: Script[]) => {
      if (imported.length === 0) return;
      const { merged, addedCount, updatedCount, primaryId } = mergeScripts(scripts, imported);
      setScripts(merged);
      if (primaryId) {
        handleSelectScript(primaryId);
      }
      showToast(
        addedCount > 0
          ? `${addedCount}개의 대본을 보관함에 저장했습니다.`
          : updatedCount > 0
          ? `${updatedCount}개의 대본을 업데이트했습니다.`
          : '동일한 내용의 대본이 이미 보관함에 있어 바로 열었습니다.'
      );
    },
    [scripts, showToast, handleSelectScript]
  );

  const handleUpdateScript = (id: string, updates: Partial<Script>) => {
    setScripts((prev) =>
      prev.map((s) => (s.id === id ? { ...s, ...updates, updatedAt: Date.now() } : s))
    );
  };

  const handleCreateScript = () => {
    const newScript: Script = {
      id: `script-${Date.now()}`,
      title: '새 발표 대본',
      content: '',
      updatedAt: Date.now(),
    };
    setScripts((prev) => [newScript, ...prev]);
    setCurrentScriptId(newScript.id);
  };

  const handleDeleteScript = (id: string) => {
    if (scripts.length <= 1) return;
    const filtered = scripts.filter((s) => s.id !== id);
    setScripts(filtered);
    if (currentScriptId === id) {
      setCurrentScriptId(filtered[0].id);
    }
  };

  const isAnyModalOpen = isSettingsOpen || isSttModalOpen || isCloudModalOpen || isCloudFileLibraryOpen;

  return (
    <div className="w-screen h-screen overflow-hidden select-none">
      {mode === 'edit' ? (
        <EditorView
          scripts={scripts}
          currentScriptId={currentScriptId}
          viewStage={editorStage}
          onChangeViewStage={setEditorStage}
          onSelectScript={handleSelectScript}
          onUpdateScript={handleUpdateScript}
          onCreateScript={handleCreateScript}
          onDeleteScript={handleDeleteScript}
          onImportScripts={handleImportMultipleScripts}
          onImportBackupPayload={(payload) => {
            const res = handleApplyImportedScripts(payload, 'merge', false);
            showToast(
              `백업 병합 완료! (${res.addedCount}개 추가, ${res.updatedCount}개 업데이트 / 전체 ${res.totalCount}개)`
            );
          }}
          onNotifySuccess={(msg) => showToast(msg, 'success')}
          onNotifyError={(msg) => showToast(msg, 'error')}
          onStartPrompter={handleStartPrompter}
          settings={settings}
          onOpenSettings={() => setIsSettingsOpen(true)}
          cloudConfig={cloudConfig}
          isAutoSyncing={isAutoSyncing}
          onOpenCloudSync={handleOpenCloudModal}
          onOpenCloudFileLibrary={() => setIsCloudFileLibraryOpen(true)}
          sttConfig={sttConfig}
          onOpenSttModal={() => setIsSttModalOpen(true)}
        />
      ) : (
        <>
          <PrompterScreen
            lines={lines}
            tokens={tokens}
            chapters={chapters}
            currentSpokenTokenIndex={currentSpokenTokenIndex}
            manualJumpRevision={manualJumpRevision}
            resetRevision={resetRevision}
            isSettingsOpen={isAnyModalOpen}
            hasSpokenStarted={hasSpokenStarted}
            isPlaying={isPlaying}
            settings={settings}
            speechMatchHandlerRef={speechMatchHandlerRef}
            onUpdateProgress={handleUpdateProgress}
            onSelectTokenIndex={handleSelectTokenIndex}
            onSyncGuideTokenIndex={handleSyncGuideTokenIndex}
            onHoverTokenIndex={handleHoverTokenIndex}
            onUpdateSettings={handleUpdateSettings}
            onRewindLine={handleRewindLine}
            onAdvanceLine={handleAdvanceLine}
          />
          <ControlBar
            isPlaying={isPlaying}
            isSettingsOpen={isAnyModalOpen}
            onTogglePlay={handleTogglePlay}
            onReset={handleReset}
            onBackToEdit={handleBackToEdit}
            onOpenSettings={() => setIsSettingsOpen(true)}
            settings={settings}
            onUpdateSettings={handleUpdateSettings}
            elapsedSeconds={elapsedSeconds}
            isTimerRunning={isTimerRunning}
            progressPercent={progressPercent}
            isListening={isListening}
            onToggleVoiceTracking={handleToggleVoiceTracking}
            speechError={speechError}
            onRetryMic={startListening}
            onRewindLine={handleRewindLine}
            onAdvanceLine={handleAdvanceLine}
            hasSpokenStarted={hasSpokenStarted}
            sttConfig={sttConfig}
            onOpenSttModal={() => setIsSttModalOpen(true)}
          />
        </>
      )}

      {/* Settings Modal */}
      <SettingsModal
        isOpen={isSettingsOpen}
        onClose={() => setIsSettingsOpen(false)}
        settings={settings}
        onUpdateSettings={handleUpdateSettings}
        sttConfig={sttConfig}
        onOpenSttModal={() => {
          setIsSettingsOpen(false);
          setIsSttModalOpen(true);
        }}
      />

      {/* Pro Multi-Engine AI STT Modal (Deepgram · Soniox · OpenAI · Chrome) */}
      <SttEngineModal
        isOpen={isSttModalOpen}
        onClose={() => setIsSttModalOpen(false)}
        config={sttConfig}
        activeScriptContent={activeScript?.content || ''}
        onUpdateConfig={handleUpdateSttConfig}
      />

      {/* Cloud Sync / Backup / Share Modal */}
      <CloudSyncModal
        isOpen={isCloudModalOpen}
        initialTab={cloudModalTab}
        onClose={() => setIsCloudModalOpen(false)}
        scripts={scripts}
        activeScript={activeScript}
        settings={settings}
        cloudConfig={cloudConfig}
        onUpdateCloudConfig={handleUpdateCloudConfig}
        onDisconnectCloud={handleDisconnectCloud}
        onApplyImportedScripts={handleApplyImportedScripts}
      />

      {/* Dedicated Per-File Cloud Upload & Selective Load Modal */}
      <CloudFileLibraryModal
        isOpen={isCloudFileLibraryOpen}
        onClose={() => setIsCloudFileLibraryOpen(false)}
        cloudConfig={cloudConfig}
        activeScript={mode === 'prompt' || editorStage === 'ready' ? activeScript : undefined}
        onUpdateCloudConfig={handleUpdateCloudConfig}
        onLoadSelectedScripts={(loaded) => {
          if (loaded.length === 0) return;
          const { merged, primaryId } = mergeScripts(scripts, loaded);
          setScripts(merged);
          if (primaryId) {
            handleSelectScript(primaryId);
          }
          setMode('edit');
          setEditorStage('ready');
        }}
        onNotifySuccess={(msg) => showToast(msg, 'success')}
        onNotifyError={(msg) => showToast(msg, 'error')}
      />

      {/* Floating Toast Notification */}
      {toastNotice && (
        <div
          className={`fixed bottom-6 right-6 z-[60] max-w-md px-4 py-3 rounded-xl border shadow-2xl backdrop-blur-xl text-xs font-medium flex items-center gap-2.5 transition-all ${
            toastNotice.type === 'error'
              ? 'bg-red-950/95 border-red-500/60 text-red-100'
              : 'bg-emerald-950/95 border-emerald-500/60 text-emerald-100'
          }`}
        >
          <span
            className={`w-2 h-2 rounded-full flex-shrink-0 ${
              toastNotice.type === 'error' ? 'bg-red-400' : 'bg-emerald-400'
            }`}
          />
          <span>{toastNotice.text}</span>
        </div>
      )}
    </div>
  );
}
export default App;
