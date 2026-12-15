export interface Script {
  id: string;
  title: string;
  content: string;
  updatedAt: number;
  /** 사용자가 직접 추가한 발표자(출연자) 이름 목록 */
  customSpeakers?: string[];
  /** 사용자가 제외한 오감지 발표자 키 목록 */
  excludedSpeakers?: string[];
  /** 발표자(key)별 사용자 지정 색상 태그 오버라이드 */
  speakerColors?: Record<string, string>;
  /** 자동 발표자 인식 최소 등장 횟수 (기본값 10: 10회 미만은 발표자에서 제외) */
  minSpeakerCount?: number;
}

export type ThemeType = 'dark-white' | 'dark-yellow' | 'dark-green' | 'light';
export type PrompterMode = 'edit' | 'prompt';

export type SttEngineProvider = 'deepgram' | 'soniox' | 'openai' | 'chrome';

export interface SttEngineConfig {
  provider: SttEngineProvider;
  deepgramApiKey: string;
  deepgramModel: 'nova-3' | 'nova-2';
  sonioxApiKey: string;
  sonioxModel: string;
  openaiApiKey: string;
  openaiModel: 'gpt-4o-mini-transcribe' | 'whisper-1';
  openaiProxyUrl: string; // 비어 있으면 내장 로컬 프록시(/api/openai-transcribe) 자동 사용
  enableScriptVocabularyBoost: boolean;
}

export interface PrompterSettings {
  fontSize: number;          // 24 ~ 160 px
  lineHeight: number;        // 1.2 ~ 2.6
  marginHorizontal: number;  // 5% ~ 35%
  theme: ThemeType;
  scrollSpeed: number;       // 5 ~ 100
  mirrorHorizontal: boolean; // 좌우 반전
  mirrorVertical: boolean;   // 상하 반전
  showGuideBar: boolean;     // 가이드라인 바 표시
  showTimer: boolean;        // 타이머 표시
  showProgressBar: boolean;  // 진행률 표시
  voiceTracking: boolean;    // 음성 인식 추적 활성화
  voiceLanguage: string;     // 'ko-KR' 등
  guidePosition: number;     // 상단 기준 가이드라인 위치 % (기본 35%)
}

export interface WordToken {
  index: number;
  word: string;
  cleanWord: string;
  lineIndex: number;
  sentenceIndex: number;
  color?: string;            // 출연자/강조 텍스트 색상 (Hex 코드)
  isParenthetical?: boolean; // 괄호 안에 포함된 지문/참고사항 단어 여부 (발화 스킵 대응)
  isNonSpoken?: boolean;     // 인트로/바디/인써트/자막 등 비발화 삽입 텍스트 여부 (음성 매칭 및 상한선 스킵)
  altCleanWord?: string;     // 괄호 내 부가 영단어/약어 등 보조 매칭 단어
  phoneticWords?: string[];  // 숫자(2026->이천이십육)/영문약어(AI->에이아이) 한글 발음 보조 매칭 목록
}

export interface ScriptLine {
  lineIndex: number;
  sentenceIndex: number;     // 실제 읽는 문장 인덱스 (빈 줄이나 챕터 제목은 -1)
  tokens: WordToken[];
  rawText: string;
  isChapterHeading?: boolean;
  chapterTitle?: string;
  isNonSpokenInsert?: boolean; // 인트로/바디/인써트/자료화면/자막 등 비발화 삽입 텍스트 여부 (색상 미적용)
  color?: string;            // 줄 기본 폰트 색상
  speakerLabel?: string;     // 토크형 촬영 화자 표시 (예: [진행자], [출연자A])
}

export interface ChapterMarker {
  id: string;
  title: string;
  lineIndex: number;
  tokenIndex: number;
}

export interface SpeechRecognitionState {
  isListening: boolean;
  transcript: string;
  lastSpokenIndex: number;
  error: string | null;
  isSupported: boolean;
}

export interface CloudSyncConfig {
  token: string;
  gistId: string | null;
  username: string | null;
  autoSync: boolean;
  lastSyncedAt: number | null;
}

export interface PrompterBackupPayload {
  version: number;
  exportedAt: number;
  scripts: Script[];
  settings?: PrompterSettings;
}
