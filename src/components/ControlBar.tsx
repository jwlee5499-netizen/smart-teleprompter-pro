import React, { useState, useEffect, useRef } from 'react';
import {
  Play,
  Pause,
  RotateCcw,
  Settings as SettingsIcon,
  Maximize,
  Minimize,
  Edit3,
  Mic,
  MicOff,
  FlipHorizontal,
  FlipVertical,
  ChevronUp,
  ChevronDown,
  AlertCircle,
  RefreshCw,
  SkipBack,
  SkipForward,
  Copy,
  Check,
  Cpu,
} from 'lucide-react';
import { PrompterSettings, SttEngineConfig } from '../types';
import { globalAudioState, getVoiceDebugLogText } from '../utils/speechRecognition';
import { getActiveEngineLabel, isSttEngineConfigured } from '../utils/proSpeechEngines';

/**
 * 격리된 경량 마이크 볼륨 LED 컴포넌트:
 * App 전체를 리렌더링하지 않고 5개 LED 바만 독립적으로 갱신하여 스크롤 버벅임을 원천 차단합니다.
 */
const MicVolumeMeter: React.FC<{ active: boolean }> = React.memo(({ active }) => {
  const [vol, setVol] = useState(0);

  useEffect(() => {
    if (!active) {
      setVol(0);
      return;
    }
    const timer = setInterval(() => {
      const current = globalAudioState.volume;
      setVol((prev) => (prev === current ? prev : current));
    }, 120);
    return () => clearInterval(timer);
  }, [active]);

  return (
    <div className="flex items-center gap-0.5 ml-1 h-3" title={`마이크 입력 볼륨: ${vol}%`}>
      {[12, 26, 45, 65, 85].map((threshold, idx) => (
        <div
          key={idx}
          className={`w-1 rounded-sm transition-colors duration-75 ${
            vol >= threshold
              ? 'bg-emerald-400'
              : 'bg-gray-700'
          }`}
          style={{ height: `${(idx + 1) * 2.5 + 4}px` }}
        />
      ))}
    </div>
  );
});

/**
 * 격리된 경량 실시간 음성인식 미니 HUD:
 * App/PrompterScreen을 전혀 리렌더링하지 않고 마이크가 방금 인식한 텍스트와 동조 상태만 표시합니다.
 */
const LiveSpeechHud: React.FC<{ active: boolean }> = React.memo(({ active }) => {
  const [snap, setSnap] = useState<{
    text: string;
    status: 'idle' | 'matched' | 'searching' | 'resyncing';
  }>({ text: '', status: 'idle' });

  useEffect(() => {
    if (!active) {
      setSnap({ text: '', status: 'idle' });
      return;
    }
    const timer = setInterval(() => {
      const nextText = globalAudioState.lastTranscript;
      const nextStatus = globalAudioState.matchStatus;
      setSnap((prev) =>
        prev.text === nextText && prev.status === nextStatus
          ? prev
          : { text: nextText, status: nextStatus }
      );
    }, 160);
    return () => clearInterval(timer);
  }, [active]);

  if (!active) return null;

  const statusDotClass =
    snap.status === 'matched'
      ? 'bg-emerald-400'
      : snap.status === 'resyncing'
      ? 'bg-sky-400'
      : snap.status === 'searching'
      ? 'bg-amber-400'
      : 'bg-gray-500';

  const statusText =
    snap.status === 'matched'
      ? '동조됨'
      : snap.status === 'resyncing'
      ? '문맥 추적'
      : snap.status === 'searching'
      ? '탐색 중'
      : '대기';

  return (
    <div
      className="hidden md:flex items-center gap-2.5 px-4 py-2 rounded-xl bg-[#0d0f17]/95 border border-gray-800 text-sm text-gray-200 max-w-[380px]"
      title="마이크가 실시간으로 인식 중인 텍스트와 대본 매칭 상태입니다"
    >
      <span className={`w-2.5 h-2.5 rounded-full flex-shrink-0 ${statusDotClass}`} />
      <span className="text-xs font-bold text-gray-400 flex-shrink-0">{statusText}</span>
      <span className="truncate font-mono text-gray-100">
        {snap.text ? `"${snap.text}"` : '말씀하시면 인식 텍스트가 표시됩니다'}
      </span>
    </div>
  );
});

interface ControlBarProps {
  isPlaying: boolean;
  isSettingsOpen?: boolean;
  onTogglePlay: () => void;
  onReset: () => void;
  onBackToEdit: () => void;
  onOpenSettings: () => void;
  settings: PrompterSettings;
  onUpdateSettings: (newSettings: Partial<PrompterSettings>) => void;
  elapsedSeconds: number;
  isTimerRunning?: boolean;
  progressPercent: number;
  isListening: boolean;
  onToggleVoiceTracking: () => void;
  speechError?: string | null;
  onRetryMic?: () => void;
  onRewindLine?: () => void;
  onAdvanceLine?: () => void;
  hasSpokenStarted?: boolean;
  sttConfig?: SttEngineConfig;
  onOpenSttModal?: () => void;
}

const ControlBarComponent: React.FC<ControlBarProps> = ({
  isPlaying,
  isSettingsOpen = false,
  onTogglePlay,
  onReset,
  onBackToEdit,
  onOpenSettings,
  settings,
  onUpdateSettings,
  elapsedSeconds,
  isTimerRunning = false,
  progressPercent,
  isListening,
  onToggleVoiceTracking,
  speechError = null,
  onRetryMic,
  onRewindLine,
  onAdvanceLine,
  hasSpokenStarted = false,
  sttConfig,
  onOpenSttModal,
}) => {
  const activeEngineLabel = sttConfig ? getActiveEngineLabel(sttConfig) : 'AI 엔진';
  const engineReady = sttConfig ? isSttEngineConfigured(sttConfig) : true;
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [isVisible, setIsVisible] = useState(true);
  const [isHoveringControls, setIsHoveringControls] = useState(false);
  const [showLiveSpeechHud, setShowLiveSpeechHud] = useState(true);
  const [copiedDebugLog, setCopiedDebugLog] = useState(false);
  const isVisibleRef = useRef(isVisible);

  const handleCopyDebugLog = async () => {
    const text = getVoiceDebugLogText();
    try {
      await navigator.clipboard.writeText(text);
      setCopiedDebugLog(true);
      setTimeout(() => setCopiedDebugLog(false), 2000);
    } catch {
      window.prompt('아래 진단 로그를 전체 복사(Ctrl+C)해 주세요:', text);
    }
  };
  isVisibleRef.current = isVisible;

  // Auto-hide controls when playing and mouse is inactive (200ms 쓰로틀링 + passive 리스너로 스크롤 중 메인 스레드 부하 차단)
  useEffect(() => {
    let timeout: NodeJS.Timeout | undefined;
    let lastMoveTs = 0;

    const scheduleHide = () => {
      if (timeout) clearTimeout(timeout);
      if (isPlaying && !isHoveringControls && !isSettingsOpen) {
        timeout = setTimeout(() => setIsVisible(false), 3500);
      }
    };

    if (!isPlaying || isHoveringControls || isSettingsOpen) {
      setIsVisible(true);
    } else {
      scheduleHide();
    }

    const handleMouseMove = () => {
      const now = performance.now();
      if (isVisibleRef.current && now - lastMoveTs < 250) return;
      lastMoveTs = now;
      if (!isVisibleRef.current) {
        setIsVisible(true);
      }
      scheduleHide();
    };

    window.addEventListener('mousemove', handleMouseMove, { passive: true });
    return () => {
      window.removeEventListener('mousemove', handleMouseMove);
      if (timeout) clearTimeout(timeout);
    };
  }, [isPlaying, isHoveringControls, isSettingsOpen]);

  // Fullscreen change listener
  useEffect(() => {
    const handleFullscreenChange = () => {
      setIsFullscreen(!!document.fullscreenElement);
    };
    document.addEventListener('fullscreenchange', handleFullscreenChange);
    return () => document.removeEventListener('fullscreenchange', handleFullscreenChange);
  }, []);

  const toggleFullscreen = () => {
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen().catch((err) => {
        console.error('Error attempting to enable fullscreen:', err);
      });
    } else {
      if (document.exitFullscreen) {
        document.exitFullscreen();
      }
    }
  };

  // Format timer
  const formatTime = (totalSec: number) => {
    const m = Math.floor(totalSec / 60);
    const s = totalSec % 60;
    return `${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
  };

  const changeSpeed = (delta: number) => {
    const newSpeed = Math.min(100, Math.max(5, settings.scrollSpeed + delta));
    onUpdateSettings({ scrollSpeed: newSpeed });
  };

  return (
    <>
      {/* Top Floating Info Bar (Timer, Progress, Edit button, Mic Status) */}
      <div
        onMouseEnter={() => setIsHoveringControls(true)}
        onMouseLeave={() => setIsHoveringControls(false)}
        className={`fixed top-0 left-0 right-0 z-40 transition-opacity duration-300 ${
          isVisible || !!speechError ? 'opacity-100' : 'opacity-0 hover:opacity-100'
        }`}
      >
        <div className="bg-gradient-to-b from-black/85 via-black/45 to-transparent p-4 flex flex-col gap-2 pointer-events-auto">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3">
              <button
                onClick={onBackToEdit}
                className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#1c1d24] hover:bg-gray-700 text-base font-bold text-white border border-gray-700 transition-colors shadow"
              >
                <Edit3 className="w-5 h-5" />
                <span>대본으로</span>
              </button>

              {settings.showTimer && (
                <div
                  className={`px-4 py-2.5 rounded-xl bg-[#0d0e12]/95 border text-base font-mono font-bold flex items-center gap-2 transition-colors ${
                    isTimerRunning
                      ? 'border-emerald-500/60 text-emerald-400'
                      : 'border-gray-800 text-gray-400'
                  }`}
                  title={
                    isTimerRunning
                      ? '실제 대본 낭독 시간 측정 중 (NG로 위로 이동 시 해당 시점 시간으로 자동 복원)'
                      : '발화 대기 중 (대본을 읽기 시작하면 시간이 흐릅니다)'
                  }
                >
                  <span
                    className={`w-2.5 h-2.5 rounded-full ${
                      isTimerRunning ? 'bg-emerald-400 animate-pulse' : 'bg-amber-400/70'
                    }`}
                  />
                  <span>{formatTime(elapsedSeconds)}</span>
                  {!isTimerRunning && (
                    <span className="text-[11px] font-sans font-semibold text-gray-500">대기</span>
                  )}
                </div>
              )}

              {settings.showProgressBar && (
                <div className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#0d0e12]/95 border border-gray-800 text-sm font-mono font-bold text-gray-300">
                  <span>진행률</span>
                  <span className="text-blue-400 font-extrabold text-base">{Math.round(progressPercent)}%</span>
                </div>
              )}
            </div>

            <div className="flex items-center gap-3">
              {/* 음성 인식 상태 & 실시간 인식 미니바 & 마이크 볼륨 레벨 게이지 */}
              {settings.voiceTracking ? (
                <div className="flex items-center gap-2.5">
                  {showLiveSpeechHud && <LiveSpeechHud active={isListening && settings.voiceTracking} />}
                  <button
                    type="button"
                    onClick={() => setShowLiveSpeechHud((v) => !v)}
                    title={showLiveSpeechHud ? '실시간 음성인식 미니바 숨기기' : '실시간 음성인식 미니바 표시'}
                    className={`flex items-center gap-2 px-4 py-2.5 rounded-xl text-sm font-bold border transition-colors ${
                      isListening
                        ? hasSpokenStarted
                          ? 'bg-[#0a261c]/95 border-emerald-500/70 text-emerald-200 hover:bg-[#0e3426]'
                          : 'bg-[#0c1a36]/95 border-blue-500/70 text-blue-200 hover:bg-[#11244a]'
                        : 'bg-[#282008]/95 border-yellow-600 text-yellow-300'
                    }`}
                  >
                    <Mic
                      className={`w-4 h-4 ${
                        isListening
                          ? hasSpokenStarted
                            ? 'text-emerald-400'
                            : 'text-blue-400'
                          : 'text-yellow-400'
                      }`}
                    />
                    <span>
                      {isListening
                        ? hasSpokenStarted
                          ? '강사 읽기 속도 동조 중'
                          : '첫 발화 대기 중'
                        : '마이크 대기'}
                    </span>

                    {/* 실시간 마이크 볼륨 레벨 바 (격리된 경량 5개 LED) */}
                    <MicVolumeMeter active={isListening && settings.voiceTracking} />
                  </button>
                </div>
              ) : (
                <div className="flex items-center gap-2 px-4 py-2.5 rounded-xl text-sm font-bold bg-[#181920]/95 border border-gray-700 text-gray-300">
                  <span>수동 속도 스크롤 모드</span>
                </div>
              )}

              {/* AI 엔진 1클릭 전환 버튼 */}
              {onOpenSttModal && (
                <button
                  type="button"
                  onClick={onOpenSttModal}
                  title="AI 음성인식 엔진(Deepgram · Soniox · OpenAI · Chrome) 전환 및 키 설정"
                  className={`flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl text-xs sm:text-sm font-bold border transition-colors ${
                    engineReady
                      ? 'bg-[#0c1d18]/95 hover:bg-[#102922] border-emerald-500/60 text-emerald-200'
                      : 'bg-[#2a1d08]/95 hover:bg-[#38270a] border-amber-500/70 text-amber-200'
                  }`}
                >
                  <Cpu className={`w-4 h-4 ${engineReady ? 'text-emerald-400' : 'text-amber-400'}`} />
                  <span>{activeEngineLabel}</span>
                </button>
              )}

              {/* 전체화면 */}
              <button
                onClick={toggleFullscreen}
                className="p-2.5 rounded-xl bg-[#1c1d24] hover:bg-gray-700 text-white border border-gray-700 transition-colors"
                title="전체화면"
              >
                {isFullscreen ? <Minimize className="w-5 h-5" /> : <Maximize className="w-5 h-5" />}
              </button>
            </div>
          </div>

          {/* 마이크/음성인식 에러 경고 배너 */}
          {speechError && (
            <div className="self-center flex items-center gap-3 px-4 py-2 rounded-xl bg-[#2a0a0e]/95 border border-red-500/80 text-xs text-red-200 shadow-lg max-w-2xl">
              <AlertCircle className="w-4 h-4 text-red-400 flex-shrink-0" />
              <span className="flex-1">{speechError}</span>
              {onOpenSttModal && (
                <button
                  type="button"
                  onClick={onOpenSttModal}
                  className="flex items-center gap-1 px-2.5 py-1 bg-blue-600 hover:bg-blue-500 text-white rounded-lg font-semibold transition-colors flex-shrink-0"
                >
                  <Cpu className="w-3 h-3" />
                  <span>AI 엔진 설정</span>
                </button>
              )}
              {onRetryMic && (
                <button
                  onClick={onRetryMic}
                  className="flex items-center gap-1 px-2.5 py-1 bg-red-600 hover:bg-red-500 text-white rounded-lg font-semibold transition-colors flex-shrink-0"
                >
                  <RefreshCw className="w-3 h-3" />
                  <span>마이크 재시도</span>
                </button>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Bottom Main Controls */}
      <div
        onMouseEnter={() => setIsHoveringControls(true)}
        onMouseLeave={() => setIsHoveringControls(false)}
        className={`fixed bottom-6 left-1/2 -translate-x-1/2 z-40 transition-all duration-300 ${
          isVisible ? 'opacity-100 translate-y-0' : 'opacity-0 translate-y-4 hover:opacity-100 hover:translate-y-0'
        }`}
      >
        <div className="bg-[#14151c]/95 border border-gray-700/80 px-6 py-3.5 rounded-2xl shadow-2xl flex items-center gap-4 text-white">
          {/* 음성 추적 토글 버튼 */}
          <button
            onClick={onToggleVoiceTracking}
            className={`flex items-center gap-2 px-4 py-2.5 rounded-xl font-bold text-sm transition-all whitespace-nowrap ${
              settings.voiceTracking
                ? 'bg-blue-600 text-white shadow-lg shadow-blue-500/30'
                : 'bg-gray-800 text-gray-200 hover:bg-gray-700'
            }`}
            title="강사가 처음 말할 때부터 읽는 속도에 맞춰 스크롤합니다"
          >
            {settings.voiceTracking ? <Mic className="w-5 h-5" /> : <MicOff className="w-5 h-5" />}
            <span>음성 동조 {settings.voiceTracking ? 'ON' : 'OFF'}</span>
          </button>

          <div className="w-px h-6 bg-gray-700"></div>

          {/* 한 문장 위로 되감기 (NG 대처: 왼쪽 화살표) */}
          {onRewindLine && (
            <button
              onClick={onRewindLine}
              className="p-2.5 rounded-xl bg-gray-800 hover:bg-gray-700 text-amber-400 hover:text-amber-300 transition-colors"
              title="NG 발생 시 한 문장 위로 올라가기 (단축키: ← 왼쪽 화살표)"
            >
              <SkipBack className="w-5 h-5" />
            </button>
          )}

          {/* 재생 / 일시정지 */}
          <button
            onClick={onTogglePlay}
            className={`w-12 h-12 rounded-xl flex items-center justify-center font-bold transition-transform active:scale-95 shadow-lg ${
              isPlaying
                ? 'bg-amber-500 hover:bg-amber-400 text-black'
                : 'bg-emerald-500 hover:bg-emerald-400 text-black'
            }`}
            title={isPlaying ? '일시정지 (스페이스바)' : '활성화 (스페이스바)'}
          >
            {isPlaying ? <Pause className="w-6 h-6 fill-current" /> : <Play className="w-6 h-6 fill-current ml-0.5" />}
          </button>

          {/* 한 문장 앞으로 건너뛰기 */}
          {onAdvanceLine && (
            <button
              onClick={onAdvanceLine}
              className="p-2.5 rounded-xl bg-gray-800 hover:bg-gray-700 text-gray-300 hover:text-white transition-colors"
              title="다음 문장으로 이동 (단축키: → 오른쪽 화살표)"
            >
              <SkipForward className="w-5 h-5" />
            </button>
          )}

          {/* 처음으로 리셋 */}
          <button
            onClick={onReset}
            className="p-2.5 rounded-xl bg-gray-800 hover:bg-gray-700 text-gray-300 hover:text-white transition-colors"
            title="맨 처음 위치로 (R)"
          >
            <RotateCcw className="w-5 h-5" />
          </button>

          <div className="w-px h-6 bg-gray-700"></div>

          {/* 속도 조절 */}
          <div className="flex items-center gap-2 bg-gray-800/80 rounded-xl px-3.5 py-1.5 border border-gray-700/60">
            <span className="text-sm font-bold text-gray-300">속도</span>
            <span className="font-mono text-base font-bold text-white w-7 text-center">{settings.scrollSpeed}</span>
            <div className="flex flex-col">
              <button
                onClick={() => changeSpeed(5)}
                className="hover:text-blue-400 transition-colors"
                title="속도 증가 (아래 화살표 ↓)"
              >
                <ChevronUp className="w-4 h-4" />
              </button>
              <button
                onClick={() => changeSpeed(-5)}
                className="hover:text-blue-400 transition-colors"
                title="속도 감소 (위 화살표 ↑)"
              >
                <ChevronDown className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* 폰트 크기 빠른 조절 */}
          <div className="flex items-center gap-2 bg-gray-800/80 rounded-xl px-3.5 py-1.5 border border-gray-700/60">
            <span className="text-sm font-bold text-gray-300">폰트</span>
            <span className="font-mono text-base font-bold text-white w-10 text-center">{settings.fontSize}</span>
            <div className="flex flex-col">
              <button
                onClick={() => onUpdateSettings({ fontSize: Math.min(160, settings.fontSize + 4) })}
                className="hover:text-blue-400 transition-colors"
                title="글자 크기 확대"
              >
                <ChevronUp className="w-4 h-4" />
              </button>
              <button
                onClick={() => onUpdateSettings({ fontSize: Math.max(24, settings.fontSize - 4) })}
                className="hover:text-blue-400 transition-colors"
                title="글자 크기 축소"
              >
                <ChevronDown className="w-4 h-4" />
              </button>
            </div>
          </div>

          <div className="w-px h-6 bg-gray-700"></div>

          {/* 거울 반전 토글 */}
          <button
            onClick={() => onUpdateSettings({ mirrorHorizontal: !settings.mirrorHorizontal })}
            className={`p-2.5 rounded-xl transition-colors ${
              settings.mirrorHorizontal
                ? 'bg-purple-600 text-white'
                : 'bg-gray-800 text-gray-400 hover:bg-gray-700 hover:text-white'
            }`}
            title="좌우 반전 (하드웨어 프롬프터 유리용)"
          >
            <FlipHorizontal className="w-5 h-5" />
          </button>

          <button
            onClick={() => onUpdateSettings({ mirrorVertical: !settings.mirrorVertical })}
            className={`p-2.5 rounded-xl transition-colors ${
              settings.mirrorVertical
                ? 'bg-purple-600 text-white'
                : 'bg-gray-800 text-gray-400 hover:bg-gray-700 hover:text-white'
            }`}
            title="상하 반전"
          >
            <FlipVertical className="w-5 h-5" />
          </button>

          {/* 설정 모달 열기 */}
          <button
            onClick={onOpenSettings}
            className="p-2.5 rounded-xl bg-gray-800 hover:bg-gray-700 text-gray-300 hover:text-white transition-colors"
            title="상세 환경 설정"
          >
            <SettingsIcon className="w-5 h-5" />
          </button>
        </div>
      </div>

      {/* 상시 노출 진단 로그 복사 버튼 (재생 중 상단/하단 바가 숨겨져도 우측 하단에 항상 유지) */}
      <button
        type="button"
        onClick={handleCopyDebugLog}
        title="음성인식 및 스크롤 매칭 진단 로그를 클립보드에 복사합니다"
        className={`fixed bottom-6 right-6 z-50 flex items-center gap-2 px-4 py-2.5 rounded-xl text-sm font-bold border shadow-xl transition-all ${
          copiedDebugLog
            ? 'bg-emerald-600 border-emerald-400 text-white scale-105'
            : 'bg-[#14151c]/90 hover:bg-gray-800 border-gray-600/80 text-gray-100'
        }`}
      >
        {copiedDebugLog ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4 text-blue-400" />}
        <span>{copiedDebugLog ? '로그 복사됨!' : '진단 로그 복사'}</span>
      </button>
    </>
  );
};

export const ControlBar = React.memo(ControlBarComponent);
