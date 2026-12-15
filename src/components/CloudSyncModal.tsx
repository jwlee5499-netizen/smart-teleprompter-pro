import React, { useState, useRef, useEffect } from 'react';
import { CloudSyncConfig, PrompterBackupPayload, PrompterSettings, Script } from '../types';
import {
  verifyGitHubToken,
  findExistingPrompterGist,
  uploadToGitHubGist,
  downloadFromGitHubGist,
  createBackupPayload,
  downloadBackupFile,
  parseBackupJson,
  encodeScriptToShareUrl,
} from '../utils/cloudSync';
import {
  X,
  Cloud,
  CloudUpload,
  CloudDownload,
  HardDriveDownload,
  HardDriveUpload,
  Link2,
  Copy,
  Check,
  ExternalLink,
  KeyRound,
  LogOut,
  AlertCircle,
  CheckCircle2,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';

export type CloudModalTab = 'cloud' | 'backup' | 'share';

interface CloudSyncModalProps {
  isOpen: boolean;
  initialTab?: CloudModalTab;
  onClose: () => void;
  scripts: Script[];
  activeScript: Script | undefined;
  settings: PrompterSettings;
  cloudConfig: CloudSyncConfig;
  onUpdateCloudConfig: (updates: Partial<CloudSyncConfig>) => void;
  onDisconnectCloud: () => void;
  onApplyImportedScripts: (
    payload: PrompterBackupPayload,
    mode: 'merge' | 'replace',
    includeSettings: boolean
  ) => { addedCount: number; updatedCount: number; totalCount: number };
}

export const CloudSyncModal: React.FC<CloudSyncModalProps> = ({
  isOpen,
  initialTab = 'cloud',
  onClose,
  scripts,
  activeScript,
  settings,
  cloudConfig,
  onUpdateCloudConfig,
  onDisconnectCloud,
  onApplyImportedScripts,
}) => {
  const [activeTab, setActiveTab] = useState<CloudModalTab>(initialTab);
  const [tokenInput, setTokenInput] = useState('');
  const [isBusy, setIsBusy] = useState(false);
  const [statusMessage, setStatusMessage] = useState<{
    type: 'success' | 'error' | 'info';
    text: string;
  } | null>(null);

  // Backup import options
  const [importMode, setImportMode] = useState<'merge' | 'replace'>('merge');
  const [includeSettingsOnImport, setIncludeSettingsOnImport] = useState(false);
  const backupFileInputRef = useRef<HTMLInputElement>(null);

  // Share link state
  const [shareUrl, setShareUrl] = useState('');
  const [shareTooLong, setShareTooLong] = useState(false);
  const [copiedShare, setCopiedShare] = useState(false);

  useEffect(() => {
    if (isOpen) {
      setActiveTab(initialTab);
      setStatusMessage(null);
      setCopiedShare(false);
      setShareUrl('');
      setShareTooLong(false);
    }
  }, [isOpen, initialTab]);

  useEffect(() => {
    if (!isOpen || activeTab !== 'share' || !activeScript) return;
    let cancelled = false;
    encodeScriptToShareUrl(activeScript)
      .then(({ url, tooLongWarning }) => {
        if (!cancelled) {
          setShareUrl(url);
          setShareTooLong(tooLongWarning);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setShareUrl('');
        }
      });
    return () => {
      cancelled = true;
    };
  }, [isOpen, activeTab, activeScript]);

  if (!isOpen) return null;

  const isConnected = !!cloudConfig.token;

  const formatDateTime = (ts: number | null) => {
    if (!ts) return '기록 없음';
    try {
      return new Intl.DateTimeFormat('ko-KR', {
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
      }).format(new Date(ts));
    } catch {
      return new Date(ts).toLocaleString();
    }
  };

  const handleConnectGitHub = async () => {
    const trimmed = tokenInput.trim();
    if (!trimmed) {
      setStatusMessage({ type: 'error', text: 'GitHub 토큰을 입력해 주세요.' });
      return;
    }

    setIsBusy(true);
    setStatusMessage(null);
    try {
      const { username } = await verifyGitHubToken(trimmed);
      const existingGistId = await findExistingPrompterGist(trimmed);

      onUpdateCloudConfig({
        token: trimmed,
        username,
        gistId: existingGistId,
      });
      setTokenInput('');

      if (existingGistId) {
        setStatusMessage({
          type: 'success',
          text: `${username} 계정에 연결되었고 기존 클라우드 보관함을 찾았습니다! 아래 [불러오기]로 저장된 대본을 가져오세요.`,
        });
      } else {
        setStatusMessage({
          type: 'info',
          text: `${username} 계정에 연결되었습니다. [클라우드에 저장]을 누르면 비공개 보관함이 자동 생성됩니다.`,
        });
      }
    } catch (err: any) {
      setStatusMessage({
        type: 'error',
        text: err?.message || 'GitHub 연결 중 오류가 발생했습니다.',
      });
    } finally {
      setIsBusy(false);
    }
  };

  const handleUploadCloud = async () => {
    if (!cloudConfig.token) return;
    setIsBusy(true);
    setStatusMessage(null);
    try {
      const payload = createBackupPayload(scripts, settings);
      const { gistId, syncedAt } = await uploadToGitHubGist(
        cloudConfig.token,
        cloudConfig.gistId,
        payload
      );
      onUpdateCloudConfig({ gistId, lastSyncedAt: syncedAt });
      setStatusMessage({
        type: 'success',
        text: `총 ${scripts.length}개 대본을 비공개 클라우드에 안전하게 저장했습니다.`,
      });
    } catch (err: any) {
      setStatusMessage({
        type: 'error',
        text: err?.message || '클라우드 저장에 실패했습니다.',
      });
    } finally {
      setIsBusy(false);
    }
  };

  const handleDownloadCloud = async (mode: 'merge' | 'replace') => {
    if (!cloudConfig.token) return;
    if (
      mode === 'replace' &&
      !window.confirm(
        '현재 이 PC에 있는 대본 목록을 클라우드에 저장된 대본 목록으로 완전히 덮어쓰시겠습니까?'
      )
    ) {
      return;
    }

    setIsBusy(true);
    setStatusMessage(null);
    try {
      const { gistId, payload } = await downloadFromGitHubGist(
        cloudConfig.token,
        cloudConfig.gistId
      );
      const result = onApplyImportedScripts(payload, mode, false);
      onUpdateCloudConfig({ gistId, lastSyncedAt: Date.now() });

      if (mode === 'replace') {
        setStatusMessage({
          type: 'success',
          text: `클라우드에서 총 ${result.totalCount}개 대본을 불러와 적용했습니다.`,
        });
      } else {
        setStatusMessage({
          type: 'success',
          text: `클라우드 병합 완료! (새 대본 ${result.addedCount}개 추가, ${result.updatedCount}개 업데이트 / 전체 ${result.totalCount}개)`,
        });
      }
    } catch (err: any) {
      setStatusMessage({
        type: 'error',
        text: err?.message || '클라우드 불러오기에 실패했습니다.',
      });
    } finally {
      setIsBusy(false);
    }
  };

  const handleBackupFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = (event) => {
      try {
        const text = event.target?.result;
        if (typeof text !== 'string') {
          throw new Error('파일을 읽을 수 없습니다.');
        }
        const payload = parseBackupJson(text);
        if (
          importMode === 'replace' &&
          !window.confirm(
            `현재 대본 목록을 모두 지우고 백업 파일의 ${payload.scripts.length}개 대본으로 덮어쓰시겠습니까?`
          )
        ) {
          return;
        }
        const result = onApplyImportedScripts(payload, importMode, includeSettingsOnImport);
        setStatusMessage({
          type: 'success',
          text:
            importMode === 'replace'
              ? `백업 파일에서 ${result.totalCount}개 대본을 복원했습니다.`
              : `백업 병합 완료! (새 대본 ${result.addedCount}개 추가, ${result.updatedCount}개 업데이트 / 전체 ${result.totalCount}개)`,
        });
      } catch (err: any) {
        setStatusMessage({
          type: 'error',
          text: err?.message || '백업 파일을 불러오지 못했습니다.',
        });
      }
    };
    reader.readAsText(file);
    if (backupFileInputRef.current) backupFileInputRef.current.value = '';
  };

  const handleCopyShareUrl = async () => {
    if (!shareUrl) return;
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopiedShare(true);
      setStatusMessage({
        type: 'success',
        text: '공유 링크가 복사되었습니다! 다른 PC 브라우저 주소창에 붙여넣기 하세요.',
      });
      setTimeout(() => setCopiedShare(false), 2500);
    } catch {
      setStatusMessage({
        type: 'info',
        text: '자동 복사에 실패했습니다. 아래 링크 박스를 직접 선택해 복사해 주세요.',
      });
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="bg-[#14151b] border border-gray-800 rounded-2xl w-full max-w-2xl max-h-[90vh] overflow-y-auto shadow-2xl text-gray-200 flex flex-col">
        {/* Header */}
        <div className="p-5 pb-4 border-b border-gray-800 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-blue-600/20 border border-blue-500/40 flex items-center justify-center">
              <Cloud className="w-5 h-5 text-blue-400" />
            </div>
            <div>
              <h2 className="text-lg font-bold text-white">대본 클라우드 동기화 · 백업 · 공유</h2>
              <p className="text-xs text-gray-400">
                미리 받아둔 대본을 안전하게 보관하고 다른 PC에서도 바로 불러오세요
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            aria-label="닫기"
            className="p-1.5 rounded-lg text-gray-400 hover:text-white hover:bg-gray-800 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Tabs */}
        <div className="px-5 pt-4 flex gap-2 border-b border-gray-800/80">
          <button
            type="button"
            onClick={() => {
              setActiveTab('cloud');
              setStatusMessage(null);
            }}
            className={`flex items-center gap-1.5 px-4 py-2.5 text-xs font-semibold border-b-2 transition-colors ${
              activeTab === 'cloud'
                ? 'border-blue-500 text-blue-400'
                : 'border-transparent text-gray-400 hover:text-gray-200'
            }`}
          >
            <Cloud className="w-4 h-4" />
            <span>GitHub 클라우드 동기화</span>
            {isConnected && (
              <span className="w-2 h-2 rounded-full bg-emerald-400" title="연결됨" />
            )}
          </button>

          <button
            type="button"
            onClick={() => {
              setActiveTab('backup');
              setStatusMessage(null);
            }}
            className={`flex items-center gap-1.5 px-4 py-2.5 text-xs font-semibold border-b-2 transition-colors ${
              activeTab === 'backup'
                ? 'border-blue-500 text-blue-400'
                : 'border-transparent text-gray-400 hover:text-gray-200'
            }`}
          >
            <HardDriveDownload className="w-4 h-4" />
            <span>전체 백업 파일 (.json)</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setActiveTab('share');
              setStatusMessage(null);
            }}
            className={`flex items-center gap-1.5 px-4 py-2.5 text-xs font-semibold border-b-2 transition-colors ${
              activeTab === 'share'
                ? 'border-blue-500 text-blue-400'
                : 'border-transparent text-gray-400 hover:text-gray-200'
            }`}
          >
            <Link2 className="w-4 h-4" />
            <span>대본 공유 링크 (무로그인)</span>
          </button>
        </div>

        {/* Body */}
        <div className="p-5 space-y-4">
          {/* Status Banner */}
          {statusMessage && (
            <div
              className={`flex items-start gap-2.5 p-3.5 rounded-xl border text-xs leading-relaxed ${
                statusMessage.type === 'success'
                  ? 'bg-emerald-950/40 border-emerald-500/40 text-emerald-200'
                  : statusMessage.type === 'error'
                  ? 'bg-red-950/40 border-red-500/40 text-red-200'
                  : 'bg-blue-950/40 border-blue-500/40 text-blue-200'
              }`}
            >
              {statusMessage.type === 'error' ? (
                <AlertCircle className="w-4 h-4 text-red-400 flex-shrink-0 mt-0.5" />
              ) : (
                <CheckCircle2
                  className={`w-4 h-4 flex-shrink-0 mt-0.5 ${
                    statusMessage.type === 'success' ? 'text-emerald-400' : 'text-blue-400'
                  }`}
                />
              )}
              <span>{statusMessage.text}</span>
            </div>
          )}

          {/* TAB 1: GitHub Private Gist Cloud Sync */}
          {activeTab === 'cloud' && (
            <div className="space-y-4">
              {!isConnected ? (
                <div className="space-y-4">
                  <div className="bg-blue-950/25 border border-blue-800/40 rounded-xl p-4 space-y-2.5">
                    <div className="flex items-center gap-2 text-sm font-semibold text-blue-300">
                      <ShieldCheck className="w-4 h-4" />
                      <span>내 GitHub 비공개 클라우드(Private Gist)로 여러 PC 동기화</span>
                    </div>
                    <p className="text-xs text-gray-300 leading-relaxed">
                      별도 서버 가입 없이 본인 GitHub 계정의 <strong>비공개 Gist</strong>에 모든 대본을 저장합니다.
                      다른 PC(촬영 스튜디오 등)에서도 같은 토큰만 입력하면 기존 클라우드 보관함을 자동으로 찾아 대본을 불러옵니다.
                    </p>
                    <a
                      href="https://github.com/settings/tokens/new?scopes=gist&description=SmartTeleprompterSync"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-600/25 hover:bg-blue-600/40 border border-blue-500/40 text-xs font-semibold text-blue-200 transition-colors"
                    >
                      <KeyRound className="w-3.5 h-3.5" />
                      <span>1단계: GitHub 동기화 토큰 발급받기 (gist 권한 자동 체크)</span>
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  </div>

                  <div className="space-y-2">
                    <label className="text-xs font-semibold text-gray-300 block">
                      2단계: 발급받은 GitHub 토큰 (ghp_...) 입력
                    </label>
                    <div className="flex gap-2">
                      <input
                        type="password"
                        value={tokenInput}
                        onChange={(e) => setTokenInput(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') handleConnectGitHub();
                        }}
                        placeholder="ghp_xxxxxxxxxxxxxxxxxxxx"
                        className="flex-1 px-3.5 py-2.5 bg-[#0e0f13] border border-gray-700 rounded-xl text-sm text-white placeholder-gray-600 focus:outline-none focus:border-blue-500 select-text"
                      />
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={handleConnectGitHub}
                        className="px-5 py-2.5 bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white rounded-xl text-sm font-semibold transition-colors whitespace-nowrap flex items-center gap-1.5"
                      >
                        {isBusy && <RefreshCw className="w-4 h-4 animate-spin" />}
                        <span>연결하기</span>
                      </button>
                    </div>
                    <p className="text-[11px] text-gray-500">
                      토큰은 이 브라우저에만 저장되며, 공용 PC에서 사용 후에는 [연결 해제]로 즉시 삭제할 수 있습니다.
                    </p>
                  </div>
                </div>
              ) : (
                <div className="space-y-4">
                  {/* Connected Account Summary */}
                  <div className="bg-emerald-950/20 border border-emerald-700/40 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
                    <div className="space-y-1">
                      <div className="flex items-center gap-2">
                        <span className="w-2.5 h-2.5 rounded-full bg-emerald-400" />
                        <span className="text-sm font-bold text-white">
                          {cloudConfig.username || 'GitHub'} 클라우드 연결됨
                        </span>
                        <span className="text-[11px] px-2 py-0.5 rounded-full bg-gray-800 text-gray-300 border border-gray-700">
                          비공개 보관함
                        </span>
                      </div>
                      <p className="text-xs text-gray-400">
                        마지막 동기화: <span className="text-gray-200">{formatDateTime(cloudConfig.lastSyncedAt)}</span>
                        {' · '}현재 이 PC 대본: <span className="text-blue-300 font-semibold">{scripts.length}개</span>
                      </p>
                    </div>

                    <button
                      type="button"
                      onClick={() => {
                        if (window.confirm('이 PC에서 클라우드 연결(저장된 토큰)을 해제하시겠습니까? (클라우드에 저장된 대본은 삭제되지 않습니다)')) {
                          onDisconnectCloud();
                          setStatusMessage({ type: 'info', text: '이 PC의 클라우드 연결이 해제되었습니다.' });
                        }
                      }}
                      className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-gray-800 hover:bg-red-950/60 border border-gray-700 hover:border-red-500/50 text-xs text-gray-300 hover:text-red-300 transition-colors"
                    >
                      <LogOut className="w-3.5 h-3.5" />
                      <span>연결 해제</span>
                    </button>
                  </div>

                  {/* Primary Sync Actions */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={handleUploadCloud}
                      className="flex flex-col items-start gap-1.5 p-4 rounded-xl bg-blue-600/20 hover:bg-blue-600/30 border border-blue-500/50 text-left transition-all disabled:opacity-50"
                    >
                      <div className="flex items-center gap-2 text-sm font-bold text-blue-300">
                        <CloudUpload className="w-5 h-5" />
                        <span>클라우드에 저장 (업로드)</span>
                      </div>
                      <p className="text-xs text-gray-300">
                        현재 이 PC의 모든 대본({scripts.length}개)을 비공개 클라우드에 백업합니다.
                      </p>
                    </button>

                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => handleDownloadCloud('merge')}
                      className="flex flex-col items-start gap-1.5 p-4 rounded-xl bg-emerald-600/20 hover:bg-emerald-600/30 border border-emerald-500/50 text-left transition-all disabled:opacity-50"
                    >
                      <div className="flex items-center gap-2 text-sm font-bold text-emerald-300">
                        <CloudDownload className="w-5 h-5" />
                        <span>클라우드에서 불러오기 (병합)</span>
                      </div>
                      <p className="text-xs text-gray-300">
                        이 PC 대본을 유지하면서 클라우드의 새 대본과 최신 내용을 합칩니다.
                      </p>
                    </button>
                  </div>

                  {/* Auto-sync & Overwrite options */}
                  <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-gray-800">
                    <label className="flex items-center gap-2.5 text-xs text-gray-300 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={cloudConfig.autoSync}
                        onChange={(e) => onUpdateCloudConfig({ autoSync: e.target.checked })}
                        className="w-4 h-4 accent-blue-500 rounded cursor-pointer"
                      />
                      <span>대본 수정 시 3초 후 자동으로 클라우드에 백업</span>
                    </label>

                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => handleDownloadCloud('replace')}
                      className="text-xs text-amber-400 hover:text-amber-300 underline underline-offset-2 disabled:opacity-50"
                    >
                      클라우드 목록으로 전체 덮어쓰기
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* TAB 2: Full JSON Backup File */}
          {activeTab === 'backup' && (
            <div className="space-y-4">
              <div className="bg-gray-900/60 border border-gray-800 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
                <div className="space-y-1">
                  <h3 className="text-sm font-bold text-white">전체 대본 백업 파일 내보내기</h3>
                  <p className="text-xs text-gray-400">
                    현재 보관함의 모든 대본 <strong>{scripts.length}개</strong>와 프롬프터 설정을 하나의{' '}
                    <code className="text-blue-300">.json</code> 파일로 저장합니다. USB·메일·카톡으로 다른 PC에 옮길 때 유용합니다.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    downloadBackupFile(scripts, settings);
                    setStatusMessage({
                      type: 'success',
                      text: `전체 대본 ${scripts.length}개가 포함된 백업 파일(.json)을 저장했습니다.`,
                    });
                  }}
                  className="flex items-center gap-2 px-4 py-2.5 bg-blue-600 hover:bg-blue-500 text-white rounded-xl text-xs font-bold transition-colors whitespace-nowrap"
                >
                  <HardDriveDownload className="w-4 h-4" />
                  <span>전체 백업 저장 (.json)</span>
                </button>
              </div>

              <div className="bg-gray-900/60 border border-gray-800 rounded-xl p-4 space-y-3">
                <div>
                  <h3 className="text-sm font-bold text-white">백업 파일에서 대본 불러오기</h3>
                  <p className="text-xs text-gray-400 mt-0.5">
                    다른 PC에서 저장한 <code className="text-blue-300">.json</code> 전체 백업 파일을 선택해 복원합니다.
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-4 text-xs text-gray-300">
                  <label className="flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="radio"
                      name="importMode"
                      checked={importMode === 'merge'}
                      onChange={() => setImportMode('merge')}
                      className="accent-blue-500"
                    />
                    <span>기존 대본 유지 + 병합 (추천)</span>
                  </label>
                  <label className="flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="radio"
                      name="importMode"
                      checked={importMode === 'replace'}
                      onChange={() => setImportMode('replace')}
                      className="accent-blue-500"
                    />
                    <span>기존 목록 전체 덮어쓰기</span>
                  </label>
                  <label className="flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={includeSettingsOnImport}
                      onChange={(e) => setIncludeSettingsOnImport(e.target.checked)}
                      className="accent-blue-500 rounded"
                    />
                    <span>폰트/속도 환경설정도 함께 복원</span>
                  </label>
                </div>

                <input
                  ref={backupFileInputRef}
                  type="file"
                  accept=".json"
                  onChange={handleBackupFileSelect}
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={() => backupFileInputRef.current?.click()}
                  className="flex items-center gap-2 px-4 py-2.5 bg-emerald-600/20 hover:bg-emerald-600/30 border border-emerald-500/50 text-emerald-300 rounded-xl text-xs font-bold transition-colors"
                >
                  <HardDriveUpload className="w-4 h-4" />
                  <span>백업 파일 (.json) 선택하여 불러오기</span>
                </button>
              </div>
            </div>
          )}

          {/* TAB 3: URL Share Link */}
          {activeTab === 'share' && (
            <div className="space-y-4">
              <div className="bg-gray-900/60 border border-gray-800 rounded-xl p-4 space-y-3">
                <div>
                  <h3 className="text-sm font-bold text-white">현재 대본 전용 공유 링크</h3>
                  <p className="text-xs text-gray-400 mt-0.5">
                    선택된 대본(
                    <strong className="text-blue-300">{activeScript?.title || '제목 없음'}</strong>)을 압축된 링크로 변환합니다.
                    다른 PC에서 이 링크를 열면 <strong>로그인 없이</strong> 즉시 대본 보관함에 자동 저장됩니다.
                  </p>
                </div>

                {shareTooLong && (
                  <div className="p-3 rounded-lg bg-amber-950/40 border border-amber-500/40 text-xs text-amber-200">
                    대본 분량이 매우 길어 일부 메신저에서 링크가 잘릴 수 있습니다. 긴 대본은{' '}
                    <strong>GitHub 클라우드 동기화</strong> 또는 <strong>전체 백업 파일(.json)</strong>을 권장합니다.
                  </div>
                )}

                <div className="flex gap-2">
                  <input
                    type="text"
                    readOnly
                    value={shareUrl || '링크 생성 중...'}
                    onFocus={(e) => e.currentTarget.select()}
                    className="flex-1 px-3 py-2 bg-[#0b0c10] border border-gray-700 rounded-xl text-xs font-mono text-gray-300 focus:outline-none focus:border-blue-500 select-text"
                  />
                  <button
                    type="button"
                    disabled={!shareUrl}
                    onClick={handleCopyShareUrl}
                    className="flex items-center gap-1.5 px-4 py-2 bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white rounded-xl text-xs font-bold transition-colors whitespace-nowrap"
                  >
                    {copiedShare ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                    <span>{copiedShare ? '복사됨!' : '링크 복사'}</span>
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 border-t border-gray-800 flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="px-5 py-2 bg-gray-800 hover:bg-gray-700 text-white rounded-xl text-xs font-semibold transition-colors"
          >
            닫기
          </button>
        </div>
      </div>
    </div>
  );
};
