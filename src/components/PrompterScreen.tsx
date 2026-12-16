import React, { useEffect, useRef, useState, useCallback } from 'react';
import { PrompterSettings, WordToken, ScriptLine, ChapterMarker } from '../types';
import { ChevronUp, ChevronDown, Bookmark, List, X, RotateCcw, FastForward, MousePointerClick } from 'lucide-react';
import { globalAudioState, isSkippableToken } from '../utils/speechRecognition';

interface PrompterScreenProps {
  lines: ScriptLine[];
  tokens: WordToken[];
  chapters?: ChapterMarker[];
  currentSpokenTokenIndex: number;
  manualJumpRevision: number;
  resetRevision: number;
  isSettingsOpen?: boolean;
  hasSpokenStarted: boolean;
  isPlaying: boolean;
  settings: PrompterSettings;
  speechMatchHandlerRef?: React.MutableRefObject<((tokenIdx: number) => void) | null>;
  onUpdateProgress: (percent: number) => void;
  onSelectTokenIndex: (index: number, startPlaying?: boolean) => void;
  onSyncGuideTokenIndex?: (index: number, isManualSeek?: boolean) => void;
  onHoverTokenIndex?: (index: number | null) => void;
  onUpdateSettings?: (newSettings: Partial<PrompterSettings>) => void;
  onRewindLine?: () => void;
  onAdvanceLine?: () => void;
}

const PrompterScreenComponent: React.FC<PrompterScreenProps> = ({
  lines,
  tokens,
  chapters = [],
  currentSpokenTokenIndex,
  manualJumpRevision,
  resetRevision,
  isSettingsOpen = false,
  hasSpokenStarted,
  isPlaying,
  settings,
  speechMatchHandlerRef,
  onUpdateProgress,
  onSelectTokenIndex,
  onSyncGuideTokenIndex,
  onHoverTokenIndex,
  onUpdateSettings,
  onRewindLine,
  onAdvanceLine,
}) => {
  const viewportRef = useRef<HTMLDivElement>(null);
  const contentTrackRef = useRef<HTMLDivElement>(null);
  const tokenElementsRef = useRef<(HTMLSpanElement | null)[]>([]);

  // Pre-calculate line height in px for accurate positioning
  const lineHeightPx = Math.round(settings.fontSize * settings.lineHeight);
  const lineHeightPxRef = useRef<number>(lineHeightPx);
  lineHeightPxRef.current = lineHeightPx;
  // 시선을 한눈에 잡아주는 넉넉한 방송국형 포커스 가이드라인 높이 (약 1.65줄 + 여유 패딩)
  const shadedBandHeight = Math.round(lineHeightPx * 1.65 + 24);

  // Broadcast Predictive Continuous Scroll Engine Refs
  const scrollYRef = useRef<number>(0);
  const lastAppliedScrollYRef = useRef<number>(-1);
  const velocityRef = useRef<number>(0);
  const confirmedTargetYRef = useRef<number>(0);
  const predictedTargetYRef = useRef<number>(0);
  const maxSafeCeilingYRef = useRef<number>(0);
  const isSentenceTransitionRef = useRef<boolean>(false);
  const manualTargetYRef = useRef<number>(0);
  const isGlidingManualRef = useRef<boolean>(false);
  const shouldSyncGuideOnGlideEndRef = useRef<boolean>(false);

  // Zero-Layout-Thrashing Pre-computed Layout Cache Refs
  const maxScrollYRef = useRef<number>(0);
  const tokenYCacheRef = useRef<Float32Array>(new Float32Array(0));
  const layoutCacheValidRef = useRef<boolean>(false);

  // Stable refs for scrollLoop so rAF never tears down/restarts mid-playback
  const isPlayingRef = useRef<boolean>(isPlaying);
  isPlayingRef.current = isPlaying;
  const hasSpokenStartedRef = useRef<boolean>(hasSpokenStarted);
  hasSpokenStartedRef.current = hasSpokenStarted;
  const voiceTrackingRef = useRef<boolean>(settings.voiceTracking);
  voiceTrackingRef.current = settings.voiceTracking;
  const scrollSpeedRef = useRef<number>(settings.scrollSpeed);
  scrollSpeedRef.current = settings.scrollSpeed;
  const onUpdateProgressRef = useRef(onUpdateProgress);
  onUpdateProgressRef.current = onUpdateProgress;
  const onSyncGuideTokenIndexRef = useRef(onSyncGuideTokenIndex);
  onSyncGuideTokenIndexRef.current = onSyncGuideTokenIndex;

  // Real-time Speaker Pace Prediction Refs (px/sec)
  const predictedSpeedRef = useRef<number>(Math.max(28, lineHeightPx * 0.40));
  const lastMatchTimeRef = useRef<number>(0);
  const lastActiveVoiceTimeRef = useRef<number>(0);
  const lastConfirmedYRef = useRef<number>(0);

  const lastSyncedSentenceRef = useRef<number>(0);
  const animFrameRef = useRef<number | null>(null);
  const lastReportedProgressRef = useRef<number>(-1);
  const currentTokenIdxRef = useRef<number>(currentSpokenTokenIndex);
  const manualSyncTimerRef = useRef<NodeJS.Timeout | null>(null);

  // Trim stale DOM element refs when script changes
  useEffect(() => {
    tokenElementsRef.current.length = tokens.length;
    layoutCacheValidRef.current = false;
  }, [tokens]);

  // Clean up debounce timer on unmount
  useEffect(() => {
    return () => {
      if (manualSyncTimerRef.current) clearTimeout(manualSyncTimerRef.current);
    };
  }, []);

  // UI state (스크롤 중 리렌더링을 유발하던 hoveredSentenceIdx 상태를 완전히 제거하여 스크롤 중 React 리렌더링 0회 보장)
  const [isChapterDrawerOpen, setIsChapterDrawerOpen] = useState(false);
  const isActivelyScrolling = isPlaying && (!settings.voiceTracking || hasSpokenStarted);

  // 문장별 마지막 발화 토큰 및 다음 문장 첫 발화 토큰 인덱스 O(N) 사전 계산 캐시
  const sentenceNavCache = React.useMemo(() => {
    const len = tokens.length;
    const lastSpokenInSentence = new Int32Array(len);
    const nextSentenceFirstSpoken = new Int32Array(len);
    nextSentenceFirstSpoken.fill(-1);

    let i = 0;
    while (i < len) {
      const sIdx = tokens[i].sentenceIndex;
      let end = i;
      while (end + 1 < len && tokens[end + 1].sentenceIndex === sIdx) {
        end++;
      }
      let lastNonParen = end;
      while (lastNonParen > i && isSkippableToken(tokens[lastNonParen])) {
        lastNonParen--;
      }
      let nextSpoken = -1;
      for (let k = end + 1; k < len; k++) {
        if (tokens[k].sentenceIndex > sIdx && !isSkippableToken(tokens[k])) {
          nextSpoken = k;
          break;
        }
      }
      for (let j = i; j <= end; j++) {
        lastSpokenInSentence[j] = lastNonParen;
        nextSentenceFirstSpoken[j] = nextSpoken;
      }
      i = end + 1;
    }

    return { lastSpokenInSentence, nextSentenceFirstSpoken };
  }, [tokens]);

  // Clear hovered token ref once playback starts and speaker begins
  useEffect(() => {
    if (isPlaying && hasSpokenStarted && onHoverTokenIndex) {
      onHoverTokenIndex(null);
    }
  }, [isPlaying, hasSpokenStarted, onHoverTokenIndex]);

  /**
   * 전체 대본의 DOM 좌표 및 최대 스크롤 높이를 단 한 번의 일괄 패스로 사전 계산해 Float32Array 캐시에 저장합니다.
   * 이후 음성인식 매칭·스크롤 루프·가이드라인 역탐색 중에는 getBoundingClientRect() / scrollHeight 호출이 0회 발생하여
   * 장시간·장문 대본 진행 시에도 강제 동기 레이아웃(Layout Thrashing) 버벅임이 완전히 사라집니다.
   */
  const rebuildLayoutCache = useCallback(() => {
    const viewport = viewportRef.current;
    const track = contentTrackRef.current;
    if (!viewport || !track) return;

    const viewportHeight = viewport.clientHeight;
    const trackHeight = track.scrollHeight;
    maxScrollYRef.current = Math.max(0, trackHeight - viewportHeight);

    const len = tokens.length;
    if (len === 0) {
      tokenYCacheRef.current = new Float32Array(0);
      layoutCacheValidRef.current = true;
      return;
    }

    const guideY = viewportHeight * (settings.guidePosition / 100);
    const trackRect = track.getBoundingClientRect();

    const cache =
      tokenYCacheRef.current.length === len ? tokenYCacheRef.current : new Float32Array(len);

    let lastValidY = 0;
    for (let i = 0; i < len; i++) {
      const el = tokenElementsRef.current[i];
      if (el) {
        const rect = el.getBoundingClientRect();
        const centerY = rect.top + rect.height / 2;
        const offsetFromTrackTop = settings.mirrorVertical
          ? trackRect.bottom - centerY
          : centerY - trackRect.top;
        const y = Math.max(0, offsetFromTrackTop - guideY);
        cache[i] = y;
        lastValidY = y;
      } else {
        cache[i] = lastValidY;
      }
    }

    tokenYCacheRef.current = cache;
    layoutCacheValidRef.current = true;
  }, [tokens, settings.guidePosition, settings.mirrorVertical, settings.mirrorHorizontal]);

  /**
   * Compute continuous target scrollY and strict unread-text ceiling for a token (O(1) cached lookup, 0 DOM reads):
   * - confirmedY: 현재 읽고 있는 문장/줄이 가이드라인 안에 안정적으로 머물도록 진행률을 계산하며,
   *   문장(또는 줄)을 다 읽는 순간 다음 읽어야 할 문장(nextSentenceY)이 정확히 가이드라인 중앙에 오도록 전환합니다.
   * - safeCeilingY: 아직 읽지 않은 다음 줄/다음 문장(hardBoundaryY)을 절대 넘지 않도록 엄격히 잠가서,
   *   읽지 않은 문장이 가이드라인 위로 먼저 지나가 버리는 현상을 100% 차단합니다.
   */
  const computeTargetBoundsForToken = useCallback(
    (
      tokenIdx: number,
      includeIntraLineProgress: boolean
    ): { confirmedY: number; safeCeilingY: number; isTransition: boolean } | null => {
      if (tokens.length === 0) return null;

      if (!layoutCacheValidRef.current || tokenYCacheRef.current.length !== tokens.length) {
        rebuildLayoutCache();
      }
      const yCache = tokenYCacheRef.current;
      if (yCache.length !== tokens.length) return null;

      const clampedIdx = Math.max(0, Math.min(tokens.length - 1, tokenIdx));
      const currentRowY = yCache[clampedIdx];

      if (!includeIntraLineProgress) {
        return {
          confirmedY: currentRowY,
          safeCeilingY: currentRowY,
          isTransition: false,
        };
      }

      // Find the start of the current visual row and the start of the next visual row (pure Float32Array scan)
      let rowStartIdx = clampedIdx;
      while (rowStartIdx > 0 && Math.abs(yCache[rowStartIdx - 1] - currentRowY) <= 10) {
        rowStartIdx--;
      }

      let nextRowStartIdx = -1;
      let nextRowY = currentRowY + lineHeightPx;
      const scanLimit = Math.min(tokens.length, clampedIdx + 30);
      for (let i = clampedIdx + 1; i < scanLimit; i++) {
        const y = yCache[i];
        if (y > currentRowY + 10) {
          nextRowStartIdx = i;
          nextRowY = y;
          break;
        }
      }

      const rowEndIdx = nextRowStartIdx !== -1 ? nextRowStartIdx : tokens.length;
      const tokensInRow = Math.max(1, rowEndIdx - rowStartIdx);
      const wordOrderInRow = clampedIdx - rowStartIdx; // 0-indexed within current row

      // 1. 사전 계산된 Int32Array에서 현재 문장 마지막 발화 어절 및 다음 문장 첫 발화 어절 O(1) 조회
      const lastNonParenSentenceTokenIdx = sentenceNavCache.lastSpokenInSentence[clampedIdx];
      const nextSpokenIdx = sentenceNavCache.nextSentenceFirstSpoken[clampedIdx];
      const nextSentenceY = nextSpokenIdx !== -1 ? yCache[nextSpokenIdx] : -1;

      const isAtSentenceEnd = clampedIdx >= lastNonParenSentenceTokenIdx;
      const isLastRowOfSentence = rowEndIdx > lastNonParenSentenceTokenIdx;
      const hasNextRow = nextRowStartIdx !== -1 && nextRowY > currentRowY;
      const hasNextSentence = nextSentenceY > currentRowY;

      // [핵심 1: 지금 말하는 문장이 끝나면, 다음에 읽어야 할 문장(nextSentenceY)을 빠르고 부드럽게 가이드라인 중앙에 배치하고
      //  아직 읽지 않은 다음 문장이 가이드라인을 1px도 넘어가지 않도록 safeCeilingY === nextSentenceY로 엄격 잠금!]
      if (isAtSentenceEnd) {
        if (hasNextSentence) {
          return {
            confirmedY: nextSentenceY,
            safeCeilingY: nextSentenceY,
            isTransition: true,
          };
        }
        return {
          confirmedY: currentRowY,
          safeCeilingY: currentRowY,
          isTransition: false,
        };
      }

      // [핵심 2: 긴 문장 내에서 한 줄이 끝나면, 다음에 읽어야 할 줄(nextRowY)을 신속하게 가이드라인 중앙에 안착시키고 절대 넘지 않음]
      const isAtRowEnd = clampedIdx >= rowEndIdx - 1;
      if (isAtRowEnd && hasNextRow) {
        return {
          confirmedY: nextRowY,
          safeCeilingY: nextRowY,
          isTransition: true,
        };
      }

      // [핵심 3: 현재 줄 내부를 읽고 있는 동안]
      // - 현재 읽고 있는 줄이 가이드라인 안에 머물도록 진행률을 보간합니다.
      // - safeCeilingY는 반드시 Math.min(hardBoundaryY, ...)로 제한하여
      //   아직 읽지 않은 다음 줄/다음 문장(hardBoundaryY)이 가이드라인 위로 먼저 넘어가 버리는 현상을 100% 원천 차단합니다!
      const hardBoundaryY = isLastRowOfSentence
        ? hasNextSentence
          ? nextSentenceY
          : currentRowY
        : hasNextRow
        ? nextRowY
        : currentRowY;

      const rawBoundarySpan = Math.max(0, hardBoundaryY - currentRowY);
      const intraRowSpan = Math.min(rawBoundarySpan, lineHeightPx * 0.78);
      const progressFraction = Math.min(0.90, (wordOrderInRow + 0.55) / Math.max(1, tokensInRow));
      const confirmedY = currentRowY + progressFraction * intraRowSpan;
      const cruiseLeadPx = Math.min(intraRowSpan * 0.30, lineHeightPx * 0.22);
      const safeCeilingY = Math.min(hardBoundaryY, confirmedY + cruiseLeadPx);

      return { confirmedY, safeCeilingY, isTransition: false };
    },
    [tokens, lineHeightPx, rebuildLayoutCache, sentenceNavCache]
  );

  // Helper: O(log N) binary search on pre-computed tokenYCacheRef (0 DOM reads!)
  const findTokenAtGuideLine = useCallback((): { sentenceIndex: number; tokenIndex: number } | null => {
    if (tokens.length === 0) return null;

    if (!layoutCacheValidRef.current || tokenYCacheRef.current.length !== tokens.length) {
      rebuildLayoutCache();
    }
    const yCache = tokenYCacheRef.current;
    if (yCache.length !== tokens.length) return null;

    const targetY = scrollYRef.current;
    let lo = 0;
    let hi = yCache.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (yCache[mid] < targetY) {
        lo = mid + 1;
      } else {
        hi = mid;
      }
    }

    let bestIdx = lo;
    if (lo > 0 && Math.abs(yCache[lo - 1] - targetY) < Math.abs(yCache[lo] - targetY)) {
      bestIdx = lo - 1;
    }

    // 같은 시각적 줄(y 차이 10px 이내)의 가장 앞쪽 어절로 정규화
    const bestRowY = yCache[bestIdx];
    while (bestIdx > 0 && Math.abs(yCache[bestIdx - 1] - bestRowY) <= 10) {
      bestIdx--;
    }

    const tok = tokens[bestIdx];
    if (!tok) return null;
    return {
      sentenceIndex: tok.sentenceIndex,
      tokenIndex: bestIdx,
    };
  }, [tokens, rebuildLayoutCache]);

  const findTokenAtGuideLineRef = useRef(findTokenAtGuideLine);
  findTokenAtGuideLineRef.current = findTokenAtGuideLine;

  // 1-A. Handle explicit Reset (R key, Reset button, Start Prompter, Script change)
  useEffect(() => {
    const lh = lineHeightPxRef.current;
    scrollYRef.current = 0;
    lastAppliedScrollYRef.current = 0;
    confirmedTargetYRef.current = 0;
    predictedTargetYRef.current = 0;
    maxSafeCeilingYRef.current = 0;
    isSentenceTransitionRef.current = false;
    manualTargetYRef.current = 0;
    velocityRef.current = 0;
    lastConfirmedYRef.current = 0;
    lastMatchTimeRef.current = 0;
    lastReportedProgressRef.current = -1;
    lastSyncedSentenceRef.current = 0;
    currentTokenIdxRef.current = 0;
    predictedSpeedRef.current = Math.max(28, lh * 0.40);
    isGlidingManualRef.current = false;
    shouldSyncGuideOnGlideEndRef.current = false;
    layoutCacheValidRef.current = false;
    if (contentTrackRef.current) {
      contentTrackRef.current.style.transform = `translate3d(0, 0px, 0)`;
    }

    // 대본 맨 앞에 챕터 제목(# ...)이나 빈 줄이 있는 경우에도
    // 첫 번째로 읽어야 할 문장(token 0)이 가이드라인 정중앙에 위치하도록 초기 정렬
    const rafId = requestAnimationFrame(() => {
      rebuildLayoutCache();
      if (isGlidingManualRef.current || currentTokenIdxRef.current !== 0) return;
      const bounds = computeTargetBoundsRef.current(0, false);
      const track = contentTrackRef.current;
      if (!bounds || !track) return;

      const initialY = Math.max(0, Math.min(maxScrollYRef.current, bounds.confirmedY));
      scrollYRef.current = initialY;
      lastAppliedScrollYRef.current = initialY;
      confirmedTargetYRef.current = initialY;
      predictedTargetYRef.current = initialY;
      maxSafeCeilingYRef.current = initialY;
      lastConfirmedYRef.current = initialY;
      track.style.transform = `translate3d(0, -${initialY.toFixed(2)}px, 0)`;
    });
    return () => cancelAnimationFrame(rafId);
  }, [resetRevision, rebuildLayoutCache]);

  const computeTargetBoundsRef = useRef(computeTargetBoundsForToken);
  computeTargetBoundsRef.current = computeTargetBoundsForToken;

  // 1-B. Handle explicit manual jumps (Left Arrow 1-sentence rewind, Right Arrow advance, Mouse click start, Chapter jump)
  useEffect(() => {
    if (manualJumpRevision === 0) return;

    currentTokenIdxRef.current = currentSpokenTokenIndex;
    const targetTokenIdx = currentSpokenTokenIndex;
    const bounds = computeTargetBoundsRef.current(targetTokenIdx, false);
    if (bounds !== null) {
      const clampedY = Math.max(0, Math.min(maxScrollYRef.current, bounds.confirmedY));

      manualTargetYRef.current = clampedY;
      confirmedTargetYRef.current = clampedY;
      predictedTargetYRef.current = clampedY;
      maxSafeCeilingYRef.current = clampedY;
      isSentenceTransitionRef.current = false;
      lastConfirmedYRef.current = clampedY;
      lastMatchTimeRef.current = 0;
      shouldSyncGuideOnGlideEndRef.current = false;
      isGlidingManualRef.current = true;
      velocityRef.current = 0;
    }
  }, [manualJumpRevision]);

  // 1-C. Rebuild layout cache & re-anchor scroll position when typography/layout settings or viewport size change
  useEffect(() => {
    const syncLayoutAndReanchor = () => {
      layoutCacheValidRef.current = false;
      rebuildLayoutCache();

      if (isGlidingManualRef.current || currentTokenIdxRef.current <= 0) return;
      const bounds = computeTargetBoundsRef.current(currentTokenIdxRef.current, false);
      const track = contentTrackRef.current;
      if (!bounds || !track) return;

      const clampedY = Math.max(0, Math.min(maxScrollYRef.current, bounds.confirmedY));
      scrollYRef.current = clampedY;
      lastAppliedScrollYRef.current = clampedY;
      confirmedTargetYRef.current = clampedY;
      predictedTargetYRef.current = clampedY;
      maxSafeCeilingYRef.current = clampedY;
      isSentenceTransitionRef.current = false;
      lastConfirmedYRef.current = clampedY;
      track.style.transform = `translate3d(0, -${clampedY.toFixed(2)}px, 0)`;
    };

    const rafId = requestAnimationFrame(syncLayoutAndReanchor);
    let resizeObserver: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver(() => {
        layoutCacheValidRef.current = false;
        rebuildLayoutCache();
      });
      if (viewportRef.current) resizeObserver.observe(viewportRef.current);
      if (contentTrackRef.current) resizeObserver.observe(contentTrackRef.current);
    }
    window.addEventListener('resize', syncLayoutAndReanchor);
    return () => {
      cancelAnimationFrame(rafId);
      if (resizeObserver) resizeObserver.disconnect();
      window.removeEventListener('resize', syncLayoutAndReanchor);
    };
  }, [
    tokens,
    settings.fontSize,
    settings.lineHeight,
    settings.marginHorizontal,
    settings.guidePosition,
    settings.mirrorVertical,
    settings.mirrorHorizontal,
    rebuildLayoutCache,
  ]);

  // 2. Imperative Speech Match Handler: React 리렌더링 0회 + DOM 레이아웃 조회 0회로 즉시 목표 위치/속도 갱신
  useEffect(() => {
    if (!speechMatchHandlerRef) return;

    speechMatchHandlerRef.current = (matchedTokenIdx: number) => {
      if (isGlidingManualRef.current) return;

      const now = performance.now();
      lastActiveVoiceTimeRef.current = now;
      hasSpokenStartedRef.current = true;
      currentTokenIdxRef.current = matchedTokenIdx;

      const bounds = computeTargetBoundsRef.current(matchedTokenIdx, true);
      if (!bounds) return;

      const lh = lineHeightPxRef.current;

      // Forward-only update of confirmed target & safe ceiling
      if (bounds.confirmedY > confirmedTargetYRef.current) {
        const deltaY = bounds.confirmedY - lastConfirmedYRef.current;
        const dtSec = lastMatchTimeRef.current > 0 ? (now - lastMatchTimeRef.current) / 1000 : 0;

        if (dtSec >= 0.10 && dtSec <= 3.5 && deltaY > 1) {
          const clampedDelta = Math.min(deltaY, lh * 1.1);
          const minNaturalSpeed = lh * 0.28;
          const maxNaturalSpeed = lh * 0.65;
          const instantSpeed = Math.min(maxNaturalSpeed, Math.max(minNaturalSpeed, clampedDelta / dtSec));
          predictedSpeedRef.current = predictedSpeedRef.current * 0.85 + instantSpeed * 0.15;
        }

        confirmedTargetYRef.current = bounds.confirmedY;
        lastConfirmedYRef.current = bounds.confirmedY;
        lastMatchTimeRef.current = now;
      }

      if (bounds.safeCeilingY > maxSafeCeilingYRef.current) {
        maxSafeCeilingYRef.current = bounds.safeCeilingY;
      }

      // 현재 문장/줄을 다 읽었을 때는 다음 문장을 가이드라인 중앙에 신속히 배치하도록 전환 가속 활성화
      if (bounds.isTransition && bounds.confirmedY > scrollYRef.current + 1.5) {
        isSentenceTransitionRef.current = true;
      } else if (!bounds.isTransition) {
        isSentenceTransitionRef.current = false;
      }
    };

    return () => {
      speechMatchHandlerRef.current = null;
    };
  }, [speechMatchHandlerRef]);

  // 3. Broadcast Studio Ultra-Fluid Continuous Conveyor Scroll Engine (60/120fps GPU translate3d, 0 DOM reads/frame)
  useEffect(() => {
    let lastTime = performance.now();
    let frameCount = 0;

    const scrollLoop = (now: number) => {
      const dt = Math.min(0.05, (now - lastTime) / 1000);
      lastTime = now;
      frameCount++;

      const track = contentTrackRef.current;

      if (track) {
        const maxScrollY = maxScrollYRef.current;
        const lh = lineHeightPxRef.current;

        if (isGlidingManualRef.current) {
          // Smooth studio camera glide when user presses ← (한 문장 위로), clicks a starting sentence, or uses mouse wheel / PageUp / PageDown
          const clampedManualTarget = Math.max(0, Math.min(maxScrollY, manualTargetYRef.current));
          manualTargetYRef.current = clampedManualTarget;
          const diff = clampedManualTarget - scrollYRef.current;
          if (Math.abs(diff) > 0.6) {
            scrollYRef.current = Math.max(
              0,
              Math.min(maxScrollY, scrollYRef.current + diff * Math.min(1, dt * 18))
            );
            confirmedTargetYRef.current = clampedManualTarget;
            predictedTargetYRef.current = clampedManualTarget;
          } else {
            scrollYRef.current = clampedManualTarget;
            confirmedTargetYRef.current = clampedManualTarget;
            predictedTargetYRef.current = clampedManualTarget;
            maxSafeCeilingYRef.current = clampedManualTarget;
            lastConfirmedYRef.current = clampedManualTarget;
            isGlidingManualRef.current = false;

            if (maxScrollY > 0) {
              const pct = Math.min(100, Math.max(0, (scrollYRef.current / maxScrollY) * 100));
              lastReportedProgressRef.current = pct;
              onUpdateProgressRef.current(pct);
            }

            // 마우스 휠 / PageUp / PageDown 등 자유 수동 스크롤 완료 시에만 가이드라인 위치의 어절과 동기화
            if (shouldSyncGuideOnGlideEndRef.current) {
              shouldSyncGuideOnGlideEndRef.current = false;
              const guideHit = findTokenAtGuideLineRef.current();
              if (guideHit) {
                lastSyncedSentenceRef.current = guideHit.sentenceIndex;
                currentTokenIdxRef.current = guideHit.tokenIndex;
                if (onSyncGuideTokenIndexRef.current) {
                  onSyncGuideTokenIndexRef.current(guideHit.tokenIndex, true);
                }
              }
            }
          }
        } else if (isPlayingRef.current) {
          if (!voiceTrackingRef.current) {
            // [수동 연속 스크롤 모드 (음성 동조 OFF 시)]: 지수 감쇠 보간으로 프레임 드랍에도 흔들림 없는 등속 상승
            const desiredVelocity = scrollSpeedRef.current * 2.0;
            const smoothFactor = 1 - Math.exp(-dt * 6.0);
            velocityRef.current = Math.max(
              0,
              velocityRef.current + (desiredVelocity - velocityRef.current) * smoothFactor
            );
            scrollYRef.current = Math.max(
              0,
              Math.min(maxScrollY, scrollYRef.current + velocityRef.current * dt)
            );
            confirmedTargetYRef.current = scrollYRef.current;
            predictedTargetYRef.current = scrollYRef.current;
            maxSafeCeilingYRef.current = scrollYRef.current;
            lastConfirmedYRef.current = scrollYRef.current;
          } else {
            // [엄격 가이드라인 보호 + 부드러운 유체 보간 엔진]:
            // 읽고 있는 문장을 부드럽게 따라가되, 아직 읽지 않은 다음 문장(maxSafeCeilingYRef)은
            // 절대 가이드라인 위로 넘어가지 않고 가이드라인 정중앙에 딱 멈춰 대기합니다!
            if (!hasSpokenStartedRef.current) {
              velocityRef.current = 0;
            } else {
              const timeSinceTranscript =
                globalAudioState.lastTranscriptTime > 0
                  ? now - globalAudioState.lastTranscriptTime
                  : Infinity;
              const timeSinceLoudVoice =
                globalAudioState.lastLoudVoiceTime > 0
                  ? now - globalAudioState.lastLoudVoiceTime
                  : Infinity;
              const timeSinceLastMatch =
                lastMatchTimeRef.current > 0
                  ? now - lastMatchTimeRef.current
                  : now - lastActiveVoiceTimeRef.current;
              const isVoiceAudiblyActive =
                timeSinceTranscript < 1800 || timeSinceLoudVoice < 1200;

              const userPaceHint = Math.max(lh * 0.24, Math.min(lh * 0.65, scrollSpeedRef.current * 1.1));
              const naturalReadSpeed =
                lastMatchTimeRef.current > 0
                  ? predictedSpeedRef.current * 0.75 + userPaceHint * 0.25
                  : userPaceHint * 0.80;
              const baseCruiseSpeed = Math.max(lh * 0.26, Math.min(lh * 0.56, naturalReadSpeed));

              const posError = confirmedTargetYRef.current - scrollYRef.current;

              // ★ 절대 상한선: 아직 읽지 않은 다음 문장/줄(maxSafeCeilingYRef)을 단 1px도 초과하지 않음!
              //   (읽지 않은 문장이 가이드라인 밖으로 넘어가는 현상을 100% 차단)
              const effectiveCeilingY = Math.min(maxScrollY, maxSafeCeilingYRef.current);
              const headroomToCeiling = Math.max(0, effectiveCeilingY - scrollYRef.current);

              if (headroomToCeiling <= 1.2) {
                isSentenceTransitionRef.current = false;
              }

              const isSnappyTransition = isSentenceTransitionRef.current && posError > 1.2;
              const isCatchingUp = posError > lh * 1.3;
              const maxDecel = isSnappyTransition
                ? lh * 5.6
                : isCatchingUp
                ? lh * 2.2
                : lh * 1.4;
              const maxSafeVelocity = isSnappyTransition
                ? Math.min(lh * 4.0, lh * 2.1 + posError * 2.8)
                : isCatchingUp
                ? Math.min(lh * 2.4, lh * 1.2 + posError * 1.1)
                : lh * 1.35;

              let desiredVelocity = 0;

              if (headroomToCeiling > 0.35) {
                const brakingLimitVelocity = Math.sqrt(2 * maxDecel * headroomToCeiling);

                if (posError > 0.6) {
                  // 문장 완료 전환 시에는 다음 문장을 약 0.35~0.45초 내에 가이드라인 중앙에 신속 안착,
                  // 읽는 중에는 부드럽게 추종 (단, brakingLimitVelocity + effectiveCeilingY로 1px도 초과 불가)
                  const gain = isSnappyTransition ? 4.8 : isCatchingUp ? 1.8 : 1.35;
                  const followSpeed = isSnappyTransition
                    ? Math.max(baseCruiseSpeed * 1.8, posError * gain)
                    : baseCruiseSpeed * 0.9 + posError * gain;
                  desiredVelocity = Math.min(maxSafeVelocity, followSpeed, brakingLimitVelocity);
                } else if (isVoiceAudiblyActive && timeSinceLastMatch < 1400) {
                  // 같은 줄 안에서 다음 단어 패킷이 오는 짧은 사이(0.3~0.5초)만 safeCeilingY 이내에서 미세 순항
                  desiredVelocity = Math.min(
                    maxSafeVelocity,
                    baseCruiseSpeed * 0.55,
                    brakingLimitVelocity
                  );
                } else {
                  desiredVelocity = 0;
                }
              } else {
                desiredVelocity = 0;
              }

              // 부드러운 감속 필터 + 상한선 안전 제동으로 가이드라인 중앙에 딱 안착
              const smoothRate = isSnappyTransition
                ? 18.0
                : desiredVelocity >= velocityRef.current
                ? 8.0
                : 10.5;
              const alpha = 1 - Math.exp(-dt * smoothRate);
              const smoothed = velocityRef.current + (desiredVelocity - velocityRef.current) * alpha;
              const hardCap =
                headroomToCeiling > 0.35 ? Math.sqrt(2 * maxDecel * headroomToCeiling) : 0;
              velocityRef.current = Math.max(0, Math.min(smoothed, Math.max(desiredVelocity, hardCap)));

              if (velocityRef.current > 0.04 && headroomToCeiling > 0.25) {
                const nextY = Math.min(
                  effectiveCeilingY,
                  scrollYRef.current + velocityRef.current * dt
                );
                scrollYRef.current = Math.max(0, Math.min(maxScrollY, nextY));
              } else if (headroomToCeiling <= 0.25) {
                velocityRef.current = 0;
                isSentenceTransitionRef.current = false;
              }
            }
          }
        } else {
          // 일시정지 시 부드럽게 정지
          velocityRef.current *= Math.max(0, 1 - dt * 8);
          if (velocityRef.current > 0.4) {
            scrollYRef.current = Math.max(
              0,
              Math.min(maxScrollY, scrollYRef.current + velocityRef.current * dt)
            );
          } else {
            velocityRef.current = 0;
          }
        }

        // 실제 위치 변화가 있을 때만 GPU transform 스타일 갱신 (불필요한 스타일 재적용 제거)
        if (Math.abs(scrollYRef.current - lastAppliedScrollYRef.current) >= 0.05) {
          lastAppliedScrollYRef.current = scrollYRef.current;
          track.style.transform = `translate3d(0, -${scrollYRef.current.toFixed(2)}px, 0)`;
        }

        // Periodically update progress bar & manual scroll sentence index (0 DOM reads!)
        if (frameCount % 20 === 0) {
          if (maxScrollY > 0) {
            const pct = Math.min(100, Math.max(0, (scrollYRef.current / maxScrollY) * 100));
            if (Math.abs(pct - lastReportedProgressRef.current) >= 0.5) {
              lastReportedProgressRef.current = pct;
              onUpdateProgressRef.current(pct);
            }
          }

          // 수동 스크롤 모드에서만 가이드라인 위치의 문장 인덱스를 자동 동기화
          // (음성 추적 모드에서는 읽지 않은 문장으로 토큰 인덱스가 멋대로 앞서나가는 GLIDE_SYNC 차단)
          if (!voiceTrackingRef.current) {
            const guideHit = findTokenAtGuideLineRef.current();
            if (guideHit && guideHit.sentenceIndex !== lastSyncedSentenceRef.current) {
              lastSyncedSentenceRef.current = guideHit.sentenceIndex;
              currentTokenIdxRef.current = guideHit.tokenIndex;
              if (onSyncGuideTokenIndexRef.current) {
                onSyncGuideTokenIndexRef.current(guideHit.tokenIndex);
              }
            }
          }
        }
      }

      animFrameRef.current = requestAnimationFrame(scrollLoop);
    };

    animFrameRef.current = requestAnimationFrame(scrollLoop);
    return () => {
      if (animFrameRef.current) cancelAnimationFrame(animFrameRef.current);
    };
  }, []);

  // 4. Mouse Wheel and PageUp/PageDown handler: allows manual scrolling anywhere on the screen
  const performManualScrollDelta = useCallback(
    (deltaPixels: number) => {
      if (!layoutCacheValidRef.current) {
        rebuildLayoutCache();
      }
      const maxScrollY = maxScrollYRef.current;
      const currentManualBase = isGlidingManualRef.current ? manualTargetYRef.current : scrollYRef.current;
      const nextY = Math.max(0, Math.min(maxScrollY, currentManualBase + deltaPixels));

      manualTargetYRef.current = nextY;
      confirmedTargetYRef.current = nextY;
      predictedTargetYRef.current = nextY;
      maxSafeCeilingYRef.current = nextY;
      isSentenceTransitionRef.current = false;
      lastConfirmedYRef.current = nextY;
      velocityRef.current = 0;
      shouldSyncGuideOnGlideEndRef.current = true;
      isGlidingManualRef.current = true;

      // Fallback debounce sync in case delta is tiny and glide finishes immediately
      if (manualSyncTimerRef.current) {
        clearTimeout(manualSyncTimerRef.current);
      }
      manualSyncTimerRef.current = setTimeout(() => {
        if (!isGlidingManualRef.current) {
          const guideHit = findTokenAtGuideLineRef.current();
          if (guideHit && onSyncGuideTokenIndexRef.current) {
            lastSyncedSentenceRef.current = guideHit.sentenceIndex;
            currentTokenIdxRef.current = guideHit.tokenIndex;
            onSyncGuideTokenIndexRef.current(guideHit.tokenIndex, true);
          }
        }
      }, 220);
    },
    [rebuildLayoutCache]
  );

  // Global window wheel event listener to ensure mouse wheel works anywhere on screen
  useEffect(() => {
    const handleGlobalWheel = (e: WheelEvent) => {
      if (isSettingsOpen) return;

      // Don't intercept scroll inside drawer or modals if they are scrollable
      const target = e.target as HTMLElement;
      if (target?.closest?.('.overflow-y-auto')) {
        return;
      }

      e.preventDefault();
      // Apply intuitive wheel delta with sensible scaling & mode normalization
      let delta = e.deltaY;
      if (e.deltaMode === 1) {
        delta *= lineHeightPx;
      } else if (e.deltaMode === 2) {
        delta *= (viewportRef.current?.clientHeight || 600);
      }
      performManualScrollDelta(delta * 0.95);
    };

    window.addEventListener('wheel', handleGlobalWheel, { capture: true, passive: false });
    return () => {
      window.removeEventListener('wheel', handleGlobalWheel, { capture: true });
    };
  }, [performManualScrollDelta, lineHeightPx, isSettingsOpen]);

  // PageUp / PageDown keyboard handler
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (isSettingsOpen) return;
      if (['INPUT', 'TEXTAREA', 'SELECT'].includes((e.target as HTMLElement)?.tagName)) return;

      const isPageUp = e.key === 'PageUp' || e.code === 'PageUp' || e.key === 'Prior';
      const isPageDown = e.key === 'PageDown' || e.code === 'PageDown' || e.key === 'Next';

      if (isPageUp || isPageDown) {
        e.preventDefault();
        e.stopPropagation();
        const viewport = viewportRef.current;
        const pageSize = viewport ? viewport.clientHeight * 0.75 : 450;
        const delta = isPageUp ? -pageSize : pageSize;
        performManualScrollDelta(delta);
      }
    };

    window.addEventListener('keydown', handleKeyDown, { capture: true });
    return () => {
      window.removeEventListener('keydown', handleKeyDown, { capture: true });
    };
  }, [performManualScrollDelta, isSettingsOpen]);

  // Theme styles
  const getThemeClass = () => {
    switch (settings.theme) {
      case 'dark-yellow':
        return 'bg-black text-yellow-400';
      case 'dark-green':
        return 'bg-black text-emerald-400';
      case 'light':
        return 'bg-white text-gray-900';
      case 'dark-white':
      default:
        return 'bg-black text-white';
    }
  };

  // Transform for mirror mode
  const mirrorStyle: React.CSSProperties = {
    transform: `scale(${settings.mirrorHorizontal ? -1 : 1}, ${settings.mirrorVertical ? -1 : 1})`,
    transformOrigin: 'center center',
  };

  // Guide line adjustment handlers
  const adjustGuidePosition = (delta: number) => {
    if (!onUpdateSettings) return;
    const newPos = Math.min(65, Math.max(15, settings.guidePosition + delta));
    onUpdateSettings({ guidePosition: newPos });
  };

  // 단일 이벤트 위임 핸들러: 수천 개 문장마다 개별 클로저를 생성하거나 React 상태를 바꾸지 않고 클릭/호버 처리
  const handleTrackClick = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      const lineEl = (e.target as HTMLElement)?.closest?.('[data-first-token]') as HTMLElement | null;
      if (!lineEl) return;
      const tokIdx = parseInt(lineEl.getAttribute('data-first-token') || '', 10);
      if (Number.isFinite(tokIdx) && tokIdx >= 0) {
        onSelectTokenIndex(tokIdx, true);
      }
    },
    [onSelectTokenIndex]
  );

  const handleTrackMouseOver = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      if (isActivelyScrolling || !onHoverTokenIndex) return;
      const lineEl = (e.target as HTMLElement)?.closest?.('[data-first-token]') as HTMLElement | null;
      if (!lineEl) return;
      const tokIdx = parseInt(lineEl.getAttribute('data-first-token') || '', 10);
      if (Number.isFinite(tokIdx) && tokIdx >= 0) {
        onHoverTokenIndex(tokIdx);
      }
    },
    [isActivelyScrolling, onHoverTokenIndex]
  );

  const handleTrackMouseLeave = useCallback(() => {
    if (onHoverTokenIndex) {
      onHoverTokenIndex(null);
    }
  }, [onHoverTokenIndex]);

  return (
    <div
      ref={viewportRef}
      style={{ contain: 'strict' }}
      className={`relative w-full h-screen overflow-hidden select-none ${getThemeClass()}`}
    >
      {/* 강사가 아직 첫 발화를 시작하기 전 안내 배너 (GPU 과부하를 유발하는 backdrop-blur 및 animate-ping 제거) */}
      {isPlaying && settings.voiceTracking && !hasSpokenStarted && (
        <div className="absolute top-16 left-1/2 -translate-x-1/2 z-30 pointer-events-none flex items-center gap-2 px-4 py-1.5 rounded-full bg-[#0c162e]/95 border border-blue-500/60 text-blue-200 text-xs font-medium shadow-lg">
          <span className="w-2 h-2 rounded-full bg-emerald-400" />
          <span>대본을 읽기 시작하시면 그때부터 읽는 속도에 맞춰 스크롤됩니다 (읽지 않은 부분은 절대 먼저 넘어가지 않습니다)</span>
        </div>
      )}

      {/* 1. 읽는 위치의 대형 포커스 가이드라인 영역 (무거운 대형 box-shadow 필터 제거로 합성 속도 극대화) */}
      {settings.showGuideBar && (
        <div
          className="absolute left-0 right-0 z-20 pointer-events-none flex items-center"
          style={{
            top: `${settings.guidePosition}%`,
            transform: 'translateY(-50%)',
            height: `${shadedBandHeight}px`,
            paddingLeft: `${Math.max(2, settings.marginHorizontal - 3)}%`,
            paddingRight: `${Math.max(2, settings.marginHorizontal - 3)}%`,
          }}
        >
          <div
            className={`w-full h-full rounded-2xl border-y-2 border-l-[6px] border-r-[6px] ${
              settings.theme === 'light'
                ? 'bg-blue-500/[0.10] border-y-blue-500/50 border-l-blue-600 border-r-blue-600'
                : 'bg-blue-500/[0.14] border-y-blue-400/55 border-l-blue-500 border-r-blue-500'
            }`}
          />
        </div>
      )}

      {/* 2. 읽는 위치 표시 인디케이터 및 문장 이동 버튼 */}
      {settings.showGuideBar && (
        <div
          className="absolute left-0 right-0 z-30 pointer-events-none flex items-center"
          style={{ top: `${settings.guidePosition}%` }}
        >
          {/* 좌측 대형 시선 앵커 화살표 (SVG drop-shadow 필터 제거) */}
          <div className="absolute left-3 -translate-y-1/2 text-blue-400 font-bold text-2xl leading-none">
            ▶
          </div>

          {/* 좌측 마커 & 위치 조절 버튼 — 스크롤이 시작되면 대본 글씨를 가리지 않도록 자동으로 숨김 */}
          <div
            className={`absolute left-4 flex items-center gap-2 bg-[#14151c]/95 border border-blue-500/50 text-white text-xs px-3 py-1 rounded-full shadow-lg transition-opacity duration-200 ${
              isActivelyScrolling
                ? 'opacity-0 pointer-events-none'
                : 'opacity-100 pointer-events-auto'
            }`}
            style={{
              bottom: `${Math.round(shadedBandHeight / 2 + 10)}px`,
            }}
          >
            <span className="w-2 h-2 rounded-full bg-blue-400"></span>
            <span className="font-semibold text-blue-300">읽는 위치 ({settings.guidePosition}%)</span>
            <div className="flex items-center gap-0.5 ml-1 border-l border-gray-700 pl-1.5">
              <button
                onClick={() => adjustGuidePosition(-5)}
                className="p-0.5 hover:text-blue-400 text-gray-400 transition-colors"
                title="읽는 위치 위로 올리기"
              >
                <ChevronUp className="w-3.5 h-3.5" />
              </button>
              <button
                onClick={() => adjustGuidePosition(5)}
                className="p-0.5 hover:text-blue-400 text-gray-400 transition-colors"
                title="읽는 위치 아래로 내리기"
              >
                <ChevronDown className="w-3.5 h-3.5" />
              </button>
            </div>

            {/* NG 대처 한 문장 위로 / 앞으로 버튼 */}
            {onRewindLine && (
              <button
                onClick={onRewindLine}
                className="ml-2 pl-2 border-l border-gray-700 flex items-center gap-1 text-[11px] text-amber-400 hover:text-amber-300 transition-colors"
                title="NG 발생 시 한 문장 위로 이동 (단축키: ← 왼쪽 화살표)"
              >
                <RotateCcw className="w-3 h-3" />
                <span>한 문장 위로 (←)</span>
              </button>
            )}
            {onAdvanceLine && (
              <button
                onClick={onAdvanceLine}
                className="ml-1.5 pl-1.5 border-l border-gray-700 flex items-center gap-1 text-[11px] text-blue-400 hover:text-blue-300 transition-colors"
                title="한 문장 아래로 이동 (단축키: → 오른쪽 화살표)"
              >
                <FastForward className="w-3 h-3" />
                <span>다음 문장 (→)</span>
              </button>
            )}
          </div>

          {/* 우측 대형 시선 앵커 화살표 */}
          <div className="absolute right-3 -translate-y-1/2 text-blue-400 font-bold text-2xl leading-none">
            ◀
          </div>
        </div>
      )}

      {/* 우측 챕터 목차 버튼 (가이드바 숨김 시에도 항상 접근 가능) */}
      {chapters.length > 0 && (
        <div
          className="absolute right-4 z-30 pointer-events-auto flex items-center gap-1.5"
          style={{
            top: `max(68px, calc(${settings.guidePosition}% - ${Math.round(shadedBandHeight / 2 + 38)}px))`,
          }}
        >
          <button
            onClick={() => setIsChapterDrawerOpen(!isChapterDrawerOpen)}
            className="flex items-center gap-1.5 px-3 py-1 bg-blue-700 hover:bg-blue-600 text-white text-xs font-semibold rounded-full shadow-md transition-colors border border-blue-400/40"
            title="대본 챕터 목차 열기"
          >
            <List className="w-3.5 h-3.5" />
            <span>챕터 ({chapters.length})</span>
          </button>
        </div>
      )}

      {/* 3. 챕터 목차 슬라이드 드로어 (우측 퀵 점프 메뉴) */}
      {isChapterDrawerOpen && chapters.length > 0 && (
        <div className="absolute right-4 top-20 z-50 w-72 max-h-[75vh] bg-[#14151c] border border-blue-500/40 rounded-2xl shadow-2xl p-4 text-white flex flex-col pointer-events-auto">
          <div className="flex items-center justify-between pb-3 border-b border-gray-800">
            <div className="flex items-center gap-2 text-sm font-bold text-blue-400">
              <Bookmark className="w-4 h-4" />
              <span>대본 챕터 목차</span>
            </div>
            <button
              onClick={() => setIsChapterDrawerOpen(false)}
              className="p-1 rounded-lg text-gray-400 hover:text-white hover:bg-gray-800 transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="overflow-y-auto flex-1 mt-2 space-y-1.5 pr-1">
            {chapters.map((chap, idx) => (
              <button
                key={chap.id}
                onClick={() => {
                  onSelectTokenIndex(chap.tokenIndex, false);
                  setIsChapterDrawerOpen(false);
                }}
                className="w-full text-left p-2.5 rounded-xl text-xs font-medium hover:bg-blue-600/20 hover:border-blue-500/40 border border-transparent text-gray-300 hover:text-white transition-colors flex items-center justify-between group"
              >
                <div className="flex items-center gap-2 truncate">
                  <span className="w-5 h-5 rounded-md bg-gray-800 group-hover:bg-blue-600/50 flex items-center justify-center font-mono text-[11px] text-gray-400 group-hover:text-white">
                    {idx + 1}
                  </span>
                  <span className="truncate">{chap.title}</span>
                </div>
                <FastForward className="w-3 h-3 text-gray-500 group-hover:text-blue-400 opacity-0 group-hover:opacity-100 transition-opacity flex-shrink-0" />
              </button>
            ))}
          </div>
        </div>
      )}

      {/* 4. 메인 방송용 서브픽셀(Sub-pixel) 스크롤 트랙 (단일 이벤트 위임 + 단어별 알파 합성 스택 0개) */}
      <div
        style={{
          paddingLeft: `${settings.marginHorizontal}%`,
          paddingRight: `${settings.marginHorizontal}%`,
          ...mirrorStyle,
        }}
        className="w-full h-full"
      >
        <div
          ref={contentTrackRef}
          onClick={handleTrackClick}
          onMouseOver={handleTrackMouseOver}
          onMouseLeave={handleTrackMouseLeave}
          className="relative z-10"
          style={{
            paddingTop: `calc(${settings.guidePosition}vh - ${Math.round(lineHeightPx / 2)}px)`,
            paddingBottom: `calc(${100 - settings.guidePosition + 25}vh)`,
            fontSize: `${settings.fontSize}px`,
            lineHeight: settings.lineHeight,
            fontWeight: 600,
            letterSpacing: '-0.02em',
            wordBreak: 'keep-all',
            backfaceVisibility: 'hidden',
          }}
        >
          {tokens.length === 0 ? (
            <div className="flex flex-col items-center justify-center text-center py-12 text-gray-400">
              <p className="text-2xl font-bold mb-2">대본 내용이 비어 있습니다</p>
              <p className="text-base font-normal">좌측 상단의 &apos;대본으로&apos; 버튼을 눌러 발표 대본을 입력해 주세요.</p>
            </div>
          ) : (
            lines.map((line) => {
              // 1) 챕터 구분 헤더 라인
              if (line.isChapterHeading && line.chapterTitle) {
                return (
                  <div
                    key={`chap-line-${line.lineIndex}`}
                    className="flex items-center gap-2 text-blue-400 font-bold text-base tracking-wide border-b border-blue-500/30 pb-1.5 mb-4 mt-6 select-none"
                  >
                    <Bookmark className="w-4 h-4 text-blue-400 flex-shrink-0" />
                    <span>{line.chapterTitle}</span>
                  </div>
                );
              }

              // 2) 빈 줄
              if (line.tokens.length === 0) {
                return <div key={`empty-${line.lineIndex}`} className="h-[0.55em]" />;
              }

              // 3) 실제 읽는 문장 라인 (스크롤 중 호버 리렌더링/히트테스트 부하 제거)
              return (
                <div
                  key={`line-${line.lineIndex}`}
                  data-first-token={line.tokens[0].index}
                  className={`group relative cursor-pointer rounded-xl px-3 -mx-3 ${
                    !isActivelyScrolling ? 'hover:bg-white/[0.06]' : ''
                  }`}
                  style={{ marginBottom: `${Math.round(settings.fontSize * 0.32)}px` }}
                >
                  {/* 정지/대기 상태에서만 순수 CSS group-hover로 표시되는 시작 위치 배지 (React 리렌더링 0회!) */}
                  {!isActivelyScrolling && (
                    <div className="hidden group-hover:flex absolute -top-6 right-2 z-30 items-center gap-1 px-2.5 py-0.5 rounded-full bg-emerald-600 text-white text-[11px] font-sans font-semibold shadow-md pointer-events-none">
                      <MousePointerClick className="w-3 h-3" />
                      <span>여기서부터 시작 (클릭)</span>
                    </div>
                  )}

                  {/* 토크형 촬영 화자 표시 배지 */}
                  {line.speakerLabel && (
                    <span
                      className="inline-block mr-[0.4em] px-2.5 py-0.5 rounded-lg border font-bold align-middle text-[0.78em] select-none"
                      style={{
                        color: line.color || '#60a5fa',
                        borderColor: line.color ? `${line.color}66` : 'rgba(96,165,250,0.4)',
                        backgroundColor: line.color ? `${line.color}18` : 'rgba(59,130,246,0.15)',
                      }}
                    >
                      {line.speakerLabel}
                    </span>
                  )}

                  {line.tokens.map((tok) => (
                    <span
                      key={`tok-${tok.index}`}
                      ref={(el) => (tokenElementsRef.current[tok.index] = el)}
                      className={`inline-block mr-[0.32em] px-0.5 ${
                        tok.isParenthetical
                          ? 'italic text-gray-500 font-normal'
                          : line.isNonSpokenInsert
                          ? settings.theme === 'light'
                            ? 'text-gray-500 font-normal'
                            : 'text-gray-400 font-normal'
                          : ''
                      }`}
                      style={
                        !tok.isParenthetical && !line.isNonSpokenInsert && tok.color
                          ? { color: tok.color }
                          : undefined
                      }
                    >
                      {tok.word}
                    </span>
                  ))}
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
};

export const PrompterScreen = React.memo(PrompterScreenComponent, (prev, next) => {
  return (
    prev.currentSpokenTokenIndex === next.currentSpokenTokenIndex &&
    prev.manualJumpRevision === next.manualJumpRevision &&
    prev.resetRevision === next.resetRevision &&
    prev.isSettingsOpen === next.isSettingsOpen &&
    prev.hasSpokenStarted === next.hasSpokenStarted &&
    prev.isPlaying === next.isPlaying &&
    prev.settings === next.settings &&
    prev.lines === next.lines &&
    prev.tokens === next.tokens &&
    prev.chapters === next.chapters &&
    prev.speechMatchHandlerRef === next.speechMatchHandlerRef &&
    prev.onUpdateProgress === next.onUpdateProgress &&
    prev.onSelectTokenIndex === next.onSelectTokenIndex &&
    prev.onSyncGuideTokenIndex === next.onSyncGuideTokenIndex &&
    prev.onHoverTokenIndex === next.onHoverTokenIndex &&
    prev.onUpdateSettings === next.onUpdateSettings &&
    prev.onRewindLine === next.onRewindLine &&
    prev.onAdvanceLine === next.onAdvanceLine
  );
});
