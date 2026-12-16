/**
 * 정교한 방송용 대본 낭독 타이머 & NG 타임라인 관리자:
 * - 실제로 대본을 읽고 있을 때만 시간이 정밀하게 누적됩니다 (대기·침묵·일시정지 시 자동 멈춤).
 * - 문장/어절별 도달 시점(초)을 기록해 두고, NG가 발생해 윗부분(← / 문장 클릭 / 휠 위로 / 챕터 이동)으로
 *   되돌아가면 해당 윗부분을 읽던 시간대로 타이머가 즉시 복원되고, 다시 읽기 시작하는 순간 그 시간부터 흐릅니다.
 */
export class ReadingTimeline {
  private elapsedSec: number = 0;
  private firstSpokenTokenIdx: number = 0;
  private tokenTimes: Map<number, number> = new Map();
  private sentenceStartTimes: Map<number, number> = new Map();
  private pendingPruneAfterToken: number | null = null;
  private pendingPruneAfterSentence: number | null = null;

  public reset(firstSpokenTokenIdx: number = 0): void {
    this.elapsedSec = 0;
    this.firstSpokenTokenIdx = Math.max(0, firstSpokenTokenIdx);
    this.tokenTimes.clear();
    this.sentenceStartTimes.clear();
    this.pendingPruneAfterToken = null;
    this.pendingPruneAfterSentence = null;
  }

  public setFirstSpokenTokenIndex(idx: number): void {
    this.firstSpokenTokenIdx = Math.max(0, idx);
  }

  public tick(dtSec: number): number {
    if (Number.isFinite(dtSec) && dtSec > 0) {
      this.elapsedSec += Math.min(dtSec, 0.5);
    }
    return this.getDisplaySeconds();
  }

  public getElapsedSeconds(): number {
    return Math.max(0, this.elapsedSec);
  }

  public getDisplaySeconds(): number {
    return Math.floor(Math.max(0, this.elapsedSec));
  }

  /**
   * 화자가 실제로 대본의 특정 어절/문장에 도달했을 때 타임라인 체크포인트를 기록합니다.
   * 직전에 NG 되감기가 있었다면, 새 테이크 발화가 시작되는 시점에 이전 NG 구간의 미래 체크포인트를 정리합니다.
   */
  public recordProgress(tokenIdx: number, sentenceIdx: number): void {
    if (this.pendingPruneAfterToken !== null) {
      const cutoffTok = this.pendingPruneAfterToken;
      const cutoffSent = this.pendingPruneAfterSentence;
      for (const k of Array.from(this.tokenTimes.keys())) {
        if (k > cutoffTok) {
          this.tokenTimes.delete(k);
        }
      }
      if (cutoffSent !== null) {
        for (const s of Array.from(this.sentenceStartTimes.keys())) {
          if (s > cutoffSent) {
            this.sentenceStartTimes.delete(s);
          }
        }
      }
      this.pendingPruneAfterToken = null;
      this.pendingPruneAfterSentence = null;
    }

    if (tokenIdx >= 0 && !this.tokenTimes.has(tokenIdx)) {
      this.tokenTimes.set(tokenIdx, this.elapsedSec);
    }
    if (sentenceIdx >= 0 && !this.sentenceStartTimes.has(sentenceIdx)) {
      this.sentenceStartTimes.set(sentenceIdx, this.elapsedSec);
    }
  }

  /**
   * NG 되감기(←), 윗 문장 클릭, 마우스 휠 이동, 챕터 점프 등으로 위치가 이동했을 때
   * 해당 위치에 대응하는 낭독 시간대로 타이머를 복원합니다.
   */
  public seekToPosition(targetTokenIdx: number, targetSentenceIdx: number): number {
    const safeTarget = Math.max(0, targetTokenIdx);

    if (safeTarget <= this.firstSpokenTokenIdx) {
      this.elapsedSec = 0;
    } else if (this.tokenTimes.has(safeTarget)) {
      this.elapsedSec = this.tokenTimes.get(safeTarget)!;
    } else if (targetSentenceIdx >= 0 && this.sentenceStartTimes.has(targetSentenceIdx)) {
      this.elapsedSec = this.sentenceStartTimes.get(targetSentenceIdx)!;
    } else {
      // 기록된 체크포인트 사이를 선형 보간해 정확한 시간대 추정
      let prevIdx = -1;
      let prevTime = 0;
      let nextIdx = Infinity;
      let nextTime = 0;

      for (const [k, t] of this.tokenTimes.entries()) {
        if (k <= safeTarget && k > prevIdx) {
          prevIdx = k;
          prevTime = t;
        }
        if (k >= safeTarget && k < nextIdx) {
          nextIdx = k;
          nextTime = t;
        }
      }

      if (prevIdx !== -1 && nextIdx !== Infinity && nextIdx > prevIdx) {
        const ratio = (safeTarget - prevIdx) / (nextIdx - prevIdx);
        this.elapsedSec = Math.max(0, prevTime + (nextTime - prevTime) * ratio);
      } else if (prevIdx === -1 && nextIdx !== Infinity) {
        // 최초 기록 지점보다 앞선 위치로 되감기 -> 시작점(0초)과 최초 기록 지점 사이 보간
        if (nextIdx > this.firstSpokenTokenIdx) {
          const ratio = Math.max(
            0,
            (safeTarget - this.firstSpokenTokenIdx) / (nextIdx - this.firstSpokenTokenIdx)
          );
          this.elapsedSec = Math.max(0, nextTime * ratio);
        } else {
          this.elapsedSec = 0;
        }
      }
      // else (아직 읽지 않은 더 뒤쪽 위치로 수동 점프): 기존 누적 낭독 시간을 그대로 유지
    }

    // 실제 재발화가 시작될 때 미래 NG 체크포인트를 덮어쓰도록 지연 정리 예약
    // (실수로 ←를 눌렀다가 말하기 전에 →로 복귀해도 기존 기록 보존)
    this.pendingPruneAfterToken = safeTarget;
    this.pendingPruneAfterSentence = targetSentenceIdx >= 0 ? targetSentenceIdx : null;

    return this.getDisplaySeconds();
  }
}
