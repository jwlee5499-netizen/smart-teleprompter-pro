import React, { useState, useMemo } from 'react';
import { SttEngineConfig, SttEngineProvider } from '../types';
import {
  extractScriptVocabulary,
  testSttEngineConnection,
} from '../utils/proSpeechEngines';
import {
  X,
  Cpu,
  KeyRound,
  Sparkles,
  CheckCircle2,
  AlertCircle,
  ExternalLink,
  RefreshCw,
  Eye,
  EyeOff,
  Zap,
} from 'lucide-react';

interface SttEngineModalProps {
  isOpen: boolean;
  onClose: () => void;
  config: SttEngineConfig;
  activeScriptContent?: string;
  onUpdateConfig: (updates: Partial<SttEngineConfig>) => void;
}

const ENGINE_CARDS: Array<{
  id: SttEngineProvider;
  title: string;
  badge: string;
  badgeClass: string;
  desc: string;
  latency: string;
  cost: string;
  keyUrl?: string;
  keyUrlLabel?: string;
}> = [
  {
    id: 'deepgram',
    title: 'Deepgram Nova-3 / Nova-2',
    badge: '추천 · 초저지연',
    badgeClass: 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40',
    desc: '브라우저에서 WebSocket 직결. 가입 시 $200 무료 크레딧 제공(약 460시간). 대본 고유명사 자동 부스팅 지원.',
    latency: '약 0.2초',
    cost: '무료 $200 후 약 360원/시간',
    keyUrl: 'https://console.deepgram.com/',
    keyUrlLabel: 'Deepgram 콘솔에서 무료 API 키 발급 ($200 크레딧)',
  },
  {
    id: 'soniox',
    title: 'Soniox Real-Time v6',
    badge: '한영 혼용 최상급',
    badgeClass: 'bg-sky-500/20 text-sky-300 border-sky-500/40',
    desc: '한국어 + 영어 고유명사(Bill Campbell, CEO 등) 혼용 인식률 최상급. 대본 전체 문맥과 핵심 용어를 실시간 전달.',
    latency: '약 0.2초',
    cost: '사용량 과금 (초저가 실시간)',
    keyUrl: 'https://console.soniox.com/',
    keyUrlLabel: 'Soniox 콘솔에서 API 키 발급',
  },
  {
    id: 'openai',
    title: 'OpenAI Transcribe',
    badge: '문맥 프롬프트',
    badgeClass: 'bg-purple-500/20 text-purple-300 border-purple-500/40',
    desc: 'gpt-4o-mini-transcribe / Whisper 기반. 대본 프롬프트 주입 + 무음 구간 자동 제외. 내장 로컬 프록시로 CORS 없이 즉시 작동.',
    latency: '약 1.5초',
    cost: '약 250~500원/시간 (침묵 0원)',
    keyUrl: 'https://platform.openai.com/api-keys',
    keyUrlLabel: 'OpenAI API 키 발급 페이지 열기',
  },
  {
    id: 'chrome',
    title: 'Chrome 기본 (무료 폴백)',
    badge: '비교 테스트용',
    badgeClass: 'bg-gray-700/60 text-gray-300 border-gray-600',
    desc: 'API 키 없이 브라우저 기본 음성인식으로 작동합니다. 위 AI 엔진들과 인식률을 직접 비교할 때 사용하세요.',
    latency: '가변 (간헐 끊김)',
    cost: '무료',
  },
];

export const SttEngineModal: React.FC<SttEngineModalProps> = ({
  isOpen,
  onClose,
  config,
  activeScriptContent = '',
  onUpdateConfig,
}) => {
  const [showKey, setShowKey] = useState(false);
  const [isTesting, setIsTesting] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; message: string } | null>(null);

  const extractedVocab = useMemo(
    () => extractScriptVocabulary(activeScriptContent, 24).terms,
    [activeScriptContent]
  );

  if (!isOpen) return null;

  const selectedMeta = ENGINE_CARDS.find((c) => c.id === config.provider) || ENGINE_CARDS[0];

  const handleRunTest = async () => {
    setIsTesting(true);
    setTestResult(null);
    try {
      const res = await testSttEngineConnection(config);
      setTestResult(res);
    } finally {
      setIsTesting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="bg-[#12141c] border border-gray-700/90 rounded-3xl w-full max-w-2xl max-h-[90vh] flex flex-col overflow-hidden shadow-2xl text-gray-100 break-keep">
        {/* Header */}
        <div className="px-6 py-5 border-b border-gray-800 flex items-center justify-between bg-[#0f1118] flex-shrink-0">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-gradient-to-br from-emerald-500/20 to-blue-600/25 border border-emerald-500/40 flex items-center justify-center">
              <Cpu className="w-5 h-5 text-emerald-400" />
            </div>
            <div>
              <h2 className="text-xl font-extrabold text-white">AI 음성인식 엔진 설정 (Pro)</h2>
              <p className="text-xs sm:text-sm text-gray-400">
                Deepgram · Soniox · OpenAI 중 원하는 키만 입력하면 즉시 전환해 비교할 수 있습니다
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="AI 엔진 설정 닫기"
            className="p-2 rounded-xl text-gray-400 hover:text-white hover:bg-gray-800 transition-colors"
          >
            <X className="w-6 h-6" />
          </button>
        </div>

        {/* Body */}
        <div className="p-6 overflow-y-auto space-y-5 flex-1">
          {/* 4-Card Engine Selector */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {ENGINE_CARDS.map((card) => {
              const active = config.provider === card.id;
              const hasKey =
                card.id === 'chrome' ||
                (card.id === 'deepgram' && Boolean(config.deepgramApiKey.trim())) ||
                (card.id === 'soniox' && Boolean(config.sonioxApiKey.trim())) ||
                (card.id === 'openai' && Boolean(config.openaiApiKey.trim()));

              return (
                <button
                  key={card.id}
                  type="button"
                  onClick={() => {
                    onUpdateConfig({ provider: card.id });
                    setTestResult(null);
                  }}
                  className={`text-left p-4 rounded-2xl border transition-all flex flex-col gap-2 ${
                    active
                      ? 'bg-blue-600/15 border-blue-500 shadow-lg shadow-blue-900/20'
                      : 'bg-[#171a24] border-gray-800 hover:border-gray-600'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-extrabold text-sm sm:text-base text-white">
                      {card.title}
                    </span>
                    <span className={`px-2 py-0.5 rounded-lg border text-[11px] font-bold whitespace-nowrap ${card.badgeClass}`}>
                      {card.badge}
                    </span>
                  </div>
                  <p className="text-xs text-gray-400 leading-relaxed">{card.desc}</p>
                  <div className="mt-auto pt-1.5 flex items-center justify-between text-[11px] font-semibold">
                    <span className="text-gray-400">
                      지연 {card.latency} · {card.cost}
                    </span>
                    {card.id !== 'chrome' && (
                      <span className={hasKey ? 'text-emerald-400' : 'text-amber-400'}>
                        {hasKey ? '키 입력됨' : '키 필요'}
                      </span>
                    )}
                  </div>
                </button>
              );
            })}
          </div>

          {/* Selected Engine Configuration Panel */}
          <div className="p-5 rounded-2xl bg-[#161923] border border-gray-800 space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 font-bold text-white">
                <KeyRound className="w-4 h-4 text-blue-400" />
                <span>{selectedMeta.title} 상세 설정</span>
              </div>
              {selectedMeta.keyUrl && (
                <a
                  href={selectedMeta.keyUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-xs font-bold text-blue-400 hover:text-blue-300"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  <span>{selectedMeta.keyUrlLabel}</span>
                </a>
              )}
            </div>

            {config.provider === 'deepgram' && (
              <div className="space-y-3">
                <div className="flex items-center gap-2">
                  <div className="relative flex-1">
                    <input
                      type={showKey ? 'text' : 'password'}
                      value={config.deepgramApiKey}
                      onChange={(e) => onUpdateConfig({ deepgramApiKey: e.target.value })}
                      placeholder="Deepgram API Key 입력..."
                      className="w-full px-4 py-2.5 pr-11 rounded-xl bg-[#0c0e14] border border-gray-700 text-sm text-white placeholder-gray-500 focus:outline-none focus:border-blue-500 select-text"
                    />
                    <button
                      type="button"
                      onClick={() => setShowKey((v) => !v)}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 hover:text-white"
                      title={showKey ? '키 숨기기' : '키 보기'}
                    >
                      {showKey ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>
                <div className="flex items-center gap-3 text-xs">
                  <span className="text-gray-400 font-semibold">모델 선택:</span>
                  {(['nova-3', 'nova-2'] as const).map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => onUpdateConfig({ deepgramModel: m })}
                      className={`px-3 py-1.5 rounded-lg border font-bold transition-colors ${
                        config.deepgramModel === m
                          ? 'bg-emerald-600/25 border-emerald-500 text-emerald-200'
                          : 'bg-gray-800 border-gray-700 text-gray-400 hover:text-white'
                      }`}
                    >
                      {m === 'nova-3' ? 'Nova-3 (최신 · 권장)' : 'Nova-2 (안정형)'}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {config.provider === 'soniox' && (
              <div className="space-y-3">
                <div className="relative">
                  <input
                    type={showKey ? 'text' : 'password'}
                    value={config.sonioxApiKey}
                    onChange={(e) => onUpdateConfig({ sonioxApiKey: e.target.value })}
                    placeholder="Soniox API Key (또는 Temporary Key) 입력..."
                    className="w-full px-4 py-2.5 pr-11 rounded-xl bg-[#0c0e14] border border-gray-700 text-sm text-white placeholder-gray-500 focus:outline-none focus:border-blue-500 select-text"
                  />
                  <button
                    type="button"
                    onClick={() => setShowKey((v) => !v)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 hover:text-white"
                  >
                    {showKey ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
                <div className="flex items-center gap-3 text-xs">
                  <span className="text-gray-400 font-semibold whitespace-nowrap">모델 ID:</span>
                  <input
                    type="text"
                    value={config.sonioxModel}
                    onChange={(e) => onUpdateConfig({ sonioxModel: e.target.value })}
                    placeholder="stt-rt-v6"
                    className="w-44 px-3 py-1.5 rounded-lg bg-[#0c0e14] border border-gray-700 text-white font-mono text-xs focus:outline-none focus:border-blue-500 select-text"
                  />
                  <span className="text-gray-500">(기본값: stt-rt-v6)</span>
                </div>
              </div>
            )}

            {config.provider === 'openai' && (
              <div className="space-y-3">
                <div className="relative">
                  <input
                    type={showKey ? 'text' : 'password'}
                    value={config.openaiApiKey}
                    onChange={(e) => onUpdateConfig({ openaiApiKey: e.target.value })}
                    placeholder="sk-... OpenAI API Key 입력"
                    className="w-full px-4 py-2.5 pr-11 rounded-xl bg-[#0c0e14] border border-gray-700 text-sm text-white placeholder-gray-500 focus:outline-none focus:border-blue-500 select-text"
                  />
                  <button
                    type="button"
                    onClick={() => setShowKey((v) => !v)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 hover:text-white"
                  >
                    {showKey ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
                <div className="flex flex-wrap items-center gap-3 text-xs">
                  <span className="text-gray-400 font-semibold">모델 선택:</span>
                  {(['gpt-4o-mini-transcribe', 'whisper-1'] as const).map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => onUpdateConfig({ openaiModel: m })}
                      className={`px-3 py-1.5 rounded-lg border font-bold transition-colors ${
                        config.openaiModel === m
                          ? 'bg-purple-600/25 border-purple-500 text-purple-200'
                          : 'bg-gray-800 border-gray-700 text-gray-400 hover:text-white'
                      }`}
                    >
                      {m === 'gpt-4o-mini-transcribe' ? 'gpt-4o-mini-transcribe (권장)' : 'whisper-1'}
                    </button>
                  ))}
                </div>
                <p className="text-[11px] text-gray-400">
                  ※ OpenAI는 로컬 실행 서버(<code className="text-gray-300">npm run dev</code> 또는 <code className="text-gray-300">npm run preview</code>)의 내장 프록시(<code className="text-gray-300">/api/openai-transcribe</code>)를 통해 CORS 없이 자동 중계됩니다.
                </p>
              </div>
            )}

            {config.provider === 'chrome' && (
              <p className="text-sm text-gray-400">
                API 키 입력 없이 바로 Chrome/Edge 기본 음성인식으로 작동합니다. Deepgram·Soniox·OpenAI와 체감 차이를 비교할 때 유용합니다.
              </p>
            )}

            {/* Connection Test Action + Result */}
            <div className="pt-2 flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={handleRunTest}
                disabled={isTesting}
                className="flex items-center gap-2 px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-sm font-bold transition-colors disabled:opacity-50"
              >
                {isTesting ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Zap className="w-4 h-4" />}
                <span>{isTesting ? '연결 확인 중...' : '연결 테스트'}</span>
              </button>
              <span className="text-xs text-gray-500">
                API 키는 현재 브라우저(로컬)에만 저장되며 외부 서버로 전송되지 않습니다.
              </span>
            </div>

            {testResult && (
              <div
                className={`px-4 py-3 rounded-xl border flex items-center gap-2.5 text-sm font-semibold ${
                  testResult.ok
                    ? 'bg-emerald-950/50 border-emerald-500/50 text-emerald-200'
                    : 'bg-red-950/50 border-red-500/50 text-red-200'
                }`}
              >
                {testResult.ok ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-400 flex-shrink-0" />
                ) : (
                  <AlertCircle className="w-4 h-4 text-red-400 flex-shrink-0" />
                )}
                <span>{testResult.message}</span>
              </div>
            )}
          </div>

          {/* Automatic Script Vocabulary Boosting Preview */}
          <div className="p-4 rounded-2xl bg-emerald-950/20 border border-emerald-800/40 space-y-2.5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-emerald-400" />
                <span className="text-sm font-bold text-emerald-200">
                  대본 고유명사 자동 학습 (키워드 부스팅)
                </span>
              </div>
              <input
                type="checkbox"
                checked={config.enableScriptVocabularyBoost}
                onChange={(e) =>
                  onUpdateConfig({ enableScriptVocabularyBoost: e.target.checked })
                }
                className="w-4 h-4 accent-emerald-500 cursor-pointer"
              />
            </div>
            <p className="text-xs text-gray-400">
              현재 대본에서 인명·작품명·영문 용어를 자동 추출해 AI 엔진에 미리 학습시켜 오인식을 크게 줄입니다.
            </p>
            {config.enableScriptVocabularyBoost && extractedVocab.length > 0 && (
              <div className="flex flex-wrap gap-1.5 pt-1">
                {extractedVocab.slice(0, 18).map((term) => (
                  <span
                    key={term}
                    className="px-2 py-0.5 rounded-lg bg-emerald-900/40 border border-emerald-700/40 text-[11px] font-semibold text-emerald-200"
                  >
                    {term}
                  </span>
                ))}
                {extractedVocab.length > 18 && (
                  <span className="px-2 py-0.5 text-[11px] text-emerald-400/80 font-semibold">
                    +{extractedVocab.length - 18}개 더 학습됨
                  </span>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="px-6 py-4 border-t border-gray-800 bg-[#0f1118] flex justify-end flex-shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="px-6 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white font-bold text-sm transition-colors"
          >
            저장하고 닫기
          </button>
        </div>
      </div>
    </div>
  );
};
