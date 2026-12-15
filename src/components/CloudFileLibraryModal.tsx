import React, { useState, useEffect, useRef, useMemo } from 'react';
import { CloudSyncConfig, Script } from '../types';
import {
  CloudLibraryFileMeta,
  CloudLibraryUploadInput,
  listCloudLibraryFiles,
  uploadFilesToCloudLibrary,
  downloadCloudLibraryFiles,
  deleteCloudLibraryFile,
  verifyGitHubToken,
} from '../utils/cloudSync';
import { extractTextFromDocumentFile } from '../utils/documentParser';
import {
  X,
  CloudUpload,
  CloudDownload,
  FileText,
  Trash2,
  RefreshCw,
  Search,
  CheckCircle2,
  AlertCircle,
  ExternalLink,
  KeyRound,
  Upload,
  CheckSquare,
  Square,
  FileUp,
} from 'lucide-react';

interface CloudFileLibraryModalProps {
  isOpen: boolean;
  onClose: () => void;
  cloudConfig: CloudSyncConfig;
  activeScript?: Script;
  onUpdateCloudConfig: (updates: Partial<CloudSyncConfig>) => void;
  onLoadSelectedScripts: (scripts: Script[]) => void;
  onNotifySuccess: (message: string) => void;
  onNotifyError: (message: string) => void;
}

export const CloudFileLibraryModal: React.FC<CloudFileLibraryModalProps> = ({
  isOpen,
  onClose,
  cloudConfig,
  activeScript,
  onUpdateCloudConfig,
  onLoadSelectedScripts,
  onNotifySuccess,
  onNotifyError,
}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [libraryGistId, setLibraryGistId] = useState<string | null>(null);
  const [backupGistId, setBackupGistId] = useState<string | null>(null);
  const [files, setFiles] = useState<CloudLibraryFileMeta[]>([]);
  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(new Set());
  const [searchQuery, setSearchQuery] = useState('');
  const [isLoadingList, setIsLoadingList] = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  const [loadingFileKey, setLoadingFileKey] = useState<string | null>(null);
  const [deletingFileKey, setDeletingFileKey] = useState<string | null>(null);
  const [isDraggingOver, setIsDraggingOver] = useState(false);
  const [statusBanner, setStatusBanner] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // 미연결 시 토큰 입력 상태
  const [tokenInput, setTokenInput] = useState('');
  const [isConnecting, setIsConnecting] = useState(false);

  const isConnected = Boolean(cloudConfig.token && cloudConfig.token.trim());

  const fetchList = async (tokenToUse?: string, resetGistId: boolean = false) => {
    const tk = (tokenToUse || cloudConfig.token || '').trim();
    if (!tk) return;
    setIsLoadingList(true);
    setStatusBanner(null);
    try {
      const res = await listCloudLibraryFiles(
        tk,
        resetGistId ? null : libraryGistId,
        resetGistId ? null : backupGistId
      );
      setLibraryGistId(res.gistId);
      setBackupGistId(res.backupGistId);
      setFiles(res.files);
      setSelectedKeys((prev) => {
        const valid = new Set(res.files.map((f) => f.fileKey));
        const next = new Set<string>();
        prev.forEach((k) => {
          if (valid.has(k)) next.add(k);
        });
        return next;
      });
    } catch (err: any) {
      setStatusBanner({ type: 'error', text: err?.message || '클라우드 파일 목록을 불러오지 못했습니다.' });
    } finally {
      setIsLoadingList(false);
    }
  };

  useEffect(() => {
    if (!cloudConfig.token || !cloudConfig.token.trim()) {
      setLibraryGistId(null);
      setBackupGistId(null);
      setFiles([]);
      setSelectedKeys(new Set());
    }
  }, [cloudConfig.token]);

  useEffect(() => {
    if (!isOpen) return;
    setSelectedKeys(new Set());
    if (isConnected) {
      // 모달을 열거나 토큰이 새로 연결될 때마다 최신 목록을 서버에서 직접 재탐색
      fetchList(cloudConfig.token, true);
    }
  }, [isOpen, cloudConfig.token]);

  const filteredFiles = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return files;
    return files.filter(
      (f) =>
        f.title.toLowerCase().includes(q) ||
        f.originalFileName.toLowerCase().includes(q)
    );
  }, [files, searchQuery]);

  if (!isOpen) return null;

  const formatDate = (ts: number) => {
    try {
      return new Intl.DateTimeFormat('ko-KR', {
        year: '2-digit',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
      }).format(new Date(ts));
    } catch {
      return '';
    }
  };

  const getFileExtLabel = (fileName: string) => {
    const m = fileName.match(/\.([a-zA-Z0-9]+)$/);
    return m ? `.${m[1].toLowerCase()}` : '.txt';
  };

  const handleConnectToken = async () => {
    const clean = tokenInput.trim();
    if (!clean) {
      setStatusBanner({ type: 'error', text: 'GitHub 토큰을 입력해 주세요.' });
      return;
    }
    setIsConnecting(true);
    setStatusBanner(null);
    try {
      const { username } = await verifyGitHubToken(clean);
      onUpdateCloudConfig({ token: clean, username });
      setTokenInput('');
      setStatusBanner({ type: 'success', text: `GitHub 계정(${username})에 연결되었습니다.` });
    } catch (err: any) {
      setStatusBanner({ type: 'error', text: err?.message || 'GitHub 연결에 실패했습니다.' });
    } finally {
      setIsConnecting(false);
    }
  };

  const handleUploadLocalFiles = async (fileList: FileList | File[]) => {
    const incoming = Array.from(fileList);
    if (incoming.length === 0 || !isConnected) return;

    setIsUploading(true);
    setStatusBanner(null);
    try {
      const uploadInputs: CloudLibraryUploadInput[] = [];
      for (let i = 0; i < incoming.length; i++) {
        const f = incoming[i];
        if (f.name.toLowerCase().endsWith('.doc')) {
          throw new Error(`'${f.name}': 구버전 .doc 파일은 .docx로 저장한 뒤 업로드해 주세요.`);
        }
        const extractedText = await extractTextFromDocumentFile(f);
        const title = f.name.replace(/\.[^/.]+$/, '') || `대본 ${i + 1}`;
        uploadInputs.push({
          title,
          content: extractedText,
          originalFileName: f.name,
        });
      }

      const res = await uploadFilesToCloudLibrary(
        cloudConfig.token,
        uploadInputs,
        libraryGistId,
        backupGistId
      );
      setLibraryGistId(res.gistId);
      setBackupGistId(res.backupGistId);
      setFiles(res.files);
      setStatusBanner({
        type: 'success',
        text: `${res.uploadedCount}개 파일을 클라우드 파일함에 업로드했습니다. 이제 필요한 파일만 골라 불러올 수 있습니다.`,
      });
    } catch (err: any) {
      setStatusBanner({ type: 'error', text: err?.message || '파일 업로드 중 오류가 발생했습니다.' });
    } finally {
      setIsUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleUploadCurrentScript = async () => {
    if (!activeScript || !activeScript.content.trim() || !isConnected) return;
    setIsUploading(true);
    setStatusBanner(null);
    try {
      const res = await uploadFilesToCloudLibrary(
        cloudConfig.token,
        [
          {
            title: activeScript.title || '제목 없음',
            content: activeScript.content,
            originalFileName: `${activeScript.title || '대본'}.txt`,
            customSpeakers: activeScript.customSpeakers,
            excludedSpeakers: activeScript.excludedSpeakers,
            speakerColors: activeScript.speakerColors,
            minSpeakerCount: activeScript.minSpeakerCount,
          },
        ],
        libraryGistId,
        backupGistId
      );
      setLibraryGistId(res.gistId);
      setBackupGistId(res.backupGistId);
      setFiles(res.files);
      setStatusBanner({
        type: 'success',
        text: `현재 대본 '${activeScript.title || '제목 없음'}'을(를) 클라우드 파일함에 업로드했습니다.`,
      });
    } catch (err: any) {
      setStatusBanner({ type: 'error', text: err?.message || '현재 대본 업로드에 실패했습니다.' });
    } finally {
      setIsUploading(false);
    }
  };

  const handleLoadKeys = async (keysToLoad: string[]) => {
    if ((!libraryGistId && !backupGistId) || keysToLoad.length === 0) return;
    setLoadingFileKey(keysToLoad.length === 1 ? keysToLoad[0] : '__multi__');
    setStatusBanner(null);
    try {
      const loadedScripts = await downloadCloudLibraryFiles(
        cloudConfig.token,
        libraryGistId,
        keysToLoad,
        backupGistId
      );
      onLoadSelectedScripts(loadedScripts);
      onNotifySuccess(
        loadedScripts.length === 1
          ? `'${loadedScripts[0].title}' 파일을 불러왔습니다.`
          : `선택한 ${loadedScripts.length}개 파일을 불러왔습니다.`
      );
      onClose();
    } catch (err: any) {
      const msg = err?.message || '파일 불러오기에 실패했습니다.';
      setStatusBanner({ type: 'error', text: msg });
      onNotifyError(msg);
    } finally {
      setLoadingFileKey(null);
    }
  };

  const handleDeleteOne = async (file: CloudLibraryFileMeta) => {
    if (!libraryGistId) return;
    if (!window.confirm(`클라우드 파일함에서 '${file.title}' 파일을 삭제하시겠습니까?`)) return;
    setDeletingFileKey(file.fileKey);
    setStatusBanner(null);
    try {
      const nextFiles = await deleteCloudLibraryFile(
        cloudConfig.token,
        libraryGistId,
        file.fileKey,
        files
      );
      setFiles(nextFiles);
      setSelectedKeys((prev) => {
        const next = new Set(prev);
        next.delete(file.fileKey);
        return next;
      });
      setStatusBanner({ type: 'success', text: `'${file.title}' 파일을 클라우드에서 삭제했습니다.` });
    } catch (err: any) {
      setStatusBanner({ type: 'error', text: err?.message || '파일 삭제에 실패했습니다.' });
    } finally {
      setDeletingFileKey(null);
    }
  };

  const toggleSelect = (fileKey: string) => {
    setSelectedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(fileKey)) {
        next.delete(fileKey);
      } else {
        next.add(fileKey);
      }
      return next;
    });
  };

  const allFilteredSelected =
    filteredFiles.length > 0 && filteredFiles.every((f) => selectedKeys.has(f.fileKey));

  const toggleSelectAll = () => {
    if (allFilteredSelected) {
      setSelectedKeys(new Set());
    } else {
      setSelectedKeys(new Set(filteredFiles.map((f) => f.fileKey)));
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
      onClick={onClose}
    >
      <div
        className="relative w-full max-w-3xl max-h-[88vh] bg-[#13151e] border border-gray-700/90 rounded-3xl shadow-2xl flex flex-col overflow-hidden text-gray-100 break-keep"
        onClick={(e) => e.stopPropagation()}
        onDragOver={(e) => {
          if (!isConnected) return;
          e.preventDefault();
          setIsDraggingOver(true);
        }}
        onDragLeave={(e) => {
          if (e.currentTarget.contains(e.relatedTarget as Node)) return;
          setIsDraggingOver(false);
        }}
        onDrop={(e) => {
          e.preventDefault();
          setIsDraggingOver(false);
          if (isConnected && e.dataTransfer.files && e.dataTransfer.files.length > 0) {
            handleUploadLocalFiles(e.dataTransfer.files);
          }
        }}
      >
        {/* Drag-to-Cloud Overlay */}
        {isDraggingOver && (
          <div className="absolute inset-0 z-30 bg-blue-950/90 border-4 border-dashed border-blue-400 rounded-3xl flex flex-col items-center justify-center pointer-events-none">
            <CloudUpload className="w-16 h-16 text-blue-300 mb-3" />
            <p className="text-2xl font-extrabold text-white">여기에 놓으면 클라우드에 바로 업로드됩니다</p>
            <p className="text-base text-blue-200 mt-2">.hwp · .hwpx · .docx · .txt · .md 지원</p>
          </div>
        )}

        {/* Hidden File Input for Cloud Upload */}
        <input
          type="file"
          ref={fileInputRef}
          onChange={(e) => {
            if (e.target.files && e.target.files.length > 0) {
              handleUploadLocalFiles(e.target.files);
            }
          }}
          accept=".txt,.md,.docx,.hwp,.hwpx"
          multiple
          className="hidden"
        />

        {/* Modal Header */}
        <div className="px-7 py-5 border-b border-gray-800 flex items-center justify-between gap-4 bg-[#101219] flex-shrink-0">
          <div className="flex items-center gap-3.5">
            <div className="w-11 h-11 rounded-2xl bg-blue-600/20 border border-blue-500/40 flex items-center justify-center">
              <CloudDownload className="w-6 h-6 text-blue-400" />
            </div>
            <div>
              <h2 className="text-xl lg:text-2xl font-extrabold text-white">
                파일 불러오기 (클라우드 파일함)
              </h2>
              <p className="text-sm text-gray-400 mt-0.5">
                원하는 파일만 업로드해 두고, 어느 PC에서나 필요한 파일만 골라 불러옵니다
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {isConnected && (
              <button
                type="button"
                onClick={() => fetchList(cloudConfig.token, true)}
                disabled={isLoadingList}
                className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-gray-800 hover:bg-gray-700 text-gray-200 text-sm font-bold transition-colors disabled:opacity-50"
                title="클라우드 파일 목록 새로고침"
              >
                <RefreshCw className={`w-4 h-4 ${isLoadingList ? 'animate-spin' : ''}`} />
                <span className="hidden sm:inline">새로고침</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="p-2.5 rounded-xl text-gray-400 hover:text-white hover:bg-gray-800 transition-colors"
              title="닫기 (ESC)"
            >
              <X className="w-6 h-6" />
            </button>
          </div>
        </div>

        {/* Status Banner */}
        {statusBanner && (
          <div
            className={`mx-7 mt-4 px-4 py-3 rounded-2xl border flex items-center gap-3 text-sm lg:text-base font-semibold flex-shrink-0 ${
              statusBanner.type === 'success'
                ? 'bg-emerald-950/50 border-emerald-500/50 text-emerald-200'
                : 'bg-red-950/50 border-red-500/50 text-red-200'
            }`}
          >
            {statusBanner.type === 'success' ? (
              <CheckCircle2 className="w-5 h-5 text-emerald-400 flex-shrink-0" />
            ) : (
              <AlertCircle className="w-5 h-5 text-red-400 flex-shrink-0" />
            )}
            <span className="flex-1">{statusBanner.text}</span>
          </div>
        )}

        {/* Body */}
        {!isConnected ? (
          /* GitHub 미연결 안내 및 1단계 토큰 연결 */
          <div className="p-8 flex-1 overflow-y-auto flex flex-col items-center justify-center text-center">
            <div className="w-16 h-16 rounded-2xl bg-blue-600/15 border border-blue-500/40 flex items-center justify-center mb-5">
              <KeyRound className="w-8 h-8 text-blue-400" />
            </div>
            <h3 className="text-xl lg:text-2xl font-extrabold text-white">
              다른 PC에서도 쓰려면 GitHub 토큰을 한 번 연결해 주세요
            </h3>
            <p className="text-base text-gray-400 mt-2 max-w-xl leading-relaxed">
              연결하면 비공개 클라우드 파일함이 생성되어, 원하는 대본 파일만 올려두고 필요할 때 골라서 불러올 수 있습니다.
            </p>

            <div className="w-full max-w-lg mt-6 space-y-3">
              <input
                type="password"
                value={tokenInput}
                onChange={(e) => setTokenInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') handleConnectToken();
                }}
                placeholder="ghp_... GitHub Personal Access Token 입력"
                className="w-full px-4 py-3.5 rounded-2xl bg-[#0b0d13] border border-gray-700 text-base text-white placeholder-gray-500 focus:outline-none focus:border-blue-500 select-text"
              />
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={handleConnectToken}
                  disabled={isConnecting}
                  className="flex-1 py-3.5 px-6 rounded-2xl bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-500 hover:to-indigo-500 text-white text-base lg:text-lg font-extrabold shadow-lg transition-all disabled:opacity-50"
                >
                  {isConnecting ? '연결 확인 중...' : '연결하고 내 파일 목록 보기'}
                </button>
              </div>
              <a
                href="https://github.com/settings/tokens/new?scopes=gist&description=Smart%20Teleprompter%20File%20Library"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 text-sm font-semibold text-blue-400 hover:text-blue-300 mt-2"
              >
                <ExternalLink className="w-4 h-4" />
                <span>GitHub 토큰 발급 페이지 열기 (gist 권한 자동 체크)</span>
              </a>
            </div>
          </div>
        ) : (
          /* 연결 완료: 개별 파일 업로드 + 목록 검색 + 선택 불러오기 */
          <div className="flex-1 flex flex-col overflow-hidden p-6 lg:p-7 gap-4">
            {/* Upload Action Bar */}
            <div className="flex flex-wrap items-center justify-between gap-3 p-4 rounded-2xl bg-[#181b26] border border-gray-800 flex-shrink-0">
              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  disabled={isUploading}
                  className="flex items-center gap-2.5 px-5 py-3 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 text-white text-base font-extrabold shadow-lg shadow-emerald-600/20 transition-all disabled:opacity-50"
                >
                  <Upload className="w-5 h-5" />
                  <span>{isUploading ? '업로드 중...' : '원하는 파일 업로드'}</span>
                </button>

                {activeScript && activeScript.content.trim().length > 0 && (
                  <button
                    type="button"
                    onClick={handleUploadCurrentScript}
                    disabled={isUploading}
                    className="flex items-center gap-2 px-4 py-3 rounded-xl bg-gray-800 hover:bg-gray-700 border border-gray-700 text-gray-100 text-base font-bold transition-colors disabled:opacity-50"
                    title="현재 열려 있는 대본 1개만 클라우드 파일함에 올립니다"
                  >
                    <FileUp className="w-5 h-5 text-blue-400" />
                    <span>현재 대본 올리기</span>
                  </button>
                )}
              </div>

              <span className="text-sm text-gray-400 font-medium">
                .hwp · .hwpx · .docx · .txt 드래그 업로드 가능
              </span>
            </div>

            {/* Search + Select All Bar */}
            <div className="flex flex-wrap items-center gap-3 flex-shrink-0">
              <div className="relative flex-1 min-w-[200px]">
                <Search className="w-5 h-5 text-gray-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="업로드된 파일 이름으로 검색..."
                  className="w-full pl-11 pr-4 py-3 bg-[#0d0f16] border border-gray-800 rounded-xl text-base text-gray-100 placeholder-gray-500 focus:outline-none focus:border-blue-500 select-text"
                />
              </div>

              {filteredFiles.length > 0 && (
                <button
                  type="button"
                  onClick={toggleSelectAll}
                  className="flex items-center gap-2 px-4 py-3 rounded-xl bg-gray-800/90 hover:bg-gray-700 border border-gray-700 text-gray-200 text-sm lg:text-base font-bold transition-colors whitespace-nowrap"
                >
                  {allFilteredSelected ? (
                    <CheckSquare className="w-5 h-5 text-blue-400" />
                  ) : (
                    <Square className="w-5 h-5 text-gray-400" />
                  )}
                  <span>{allFilteredSelected ? '선택 해제' : `전체 선택 (${filteredFiles.length})`}</span>
                </button>
              )}
            </div>

            {/* Uploaded Files List */}
            <div className="flex-1 overflow-y-auto space-y-2.5 pr-1">
              {isLoadingList ? (
                <div className="py-16 flex flex-col items-center justify-center text-gray-400 gap-3">
                  <RefreshCw className="w-8 h-8 animate-spin text-blue-400" />
                  <span className="text-base font-semibold">클라우드 파일 목록을 불러오는 중...</span>
                </div>
              ) : filteredFiles.length === 0 ? (
                <div className="py-16 text-center rounded-2xl border border-dashed border-gray-800 bg-[#0f1118] px-6">
                  <CloudUpload className="w-12 h-12 text-gray-600 mx-auto mb-3" />
                  <p className="text-lg font-bold text-gray-300">
                    {files.length === 0
                      ? '아직 업로드된 파일이 없습니다'
                      : '검색어와 일치하는 파일이 없습니다'}
                  </p>
                  <p className="text-sm lg:text-base text-gray-500 mt-1.5 leading-relaxed">
                    {files.length === 0
                      ? '상단의 [원하는 파일 업로드] 버튼을 누르거나 대본 파일을 끌어다 놓아 보세요. 다른 PC에서 [동기화] 또는 [클라우드 파일함]에 저장한 대본도 같은 GitHub 계정 토큰이면 자동으로 표시됩니다.'
                      : '다른 검색어로 다시 찾아보세요.'}
                  </p>
                </div>
              ) : (
                filteredFiles.map((file) => {
                  const isChecked = selectedKeys.has(file.fileKey);
                  const isBusyLoading = loadingFileKey === file.fileKey || loadingFileKey === '__multi__';
                  const isBusyDeleting = deletingFileKey === file.fileKey;
                  return (
                    <div
                      key={file.fileKey}
                      onClick={() => toggleSelect(file.fileKey)}
                      className={`flex items-center justify-between gap-3 p-4 rounded-2xl border cursor-pointer transition-all ${
                        isChecked
                          ? 'bg-blue-600/15 border-blue-500/70'
                          : 'bg-[#171923] hover:bg-[#1c1f2c] border-gray-800'
                      }`}
                    >
                      <div className="flex items-center gap-3.5 min-w-0 flex-1">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            toggleSelect(file.fileKey);
                          }}
                          className="text-blue-400 flex-shrink-0"
                          aria-label={`${file.title} 선택`}
                        >
                          {isChecked ? (
                            <CheckSquare className="w-6 h-6 text-blue-400" />
                          ) : (
                            <Square className="w-6 h-6 text-gray-500" />
                          )}
                        </button>

                        <FileText className="w-6 h-6 text-blue-400/80 flex-shrink-0" />

                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2">
                            <span className="truncate text-base lg:text-lg font-bold text-white">
                              {file.title}
                            </span>
                            {file.source === 'backup' ? (
                              <span className="px-2 py-0.5 rounded-lg bg-emerald-950/70 border border-emerald-500/40 text-xs font-bold text-emerald-300 flex-shrink-0">
                                동기화 저장본
                              </span>
                            ) : (
                              <span className="px-2 py-0.5 rounded-lg bg-gray-800 border border-gray-700 text-xs font-bold text-gray-300 flex-shrink-0">
                                {getFileExtLabel(file.originalFileName)}
                              </span>
                            )}
                          </div>
                          <div className="text-sm text-gray-400 mt-0.5 flex items-center gap-2.5">
                            <span>{formatDate(file.uploadedAt)}</span>
                            {file.charCount > 0 && (
                              <>
                                <span>·</span>
                                <span>{file.charCount.toLocaleString()}자</span>
                              </>
                            )}
                          </div>
                        </div>
                      </div>

                      <div
                        className="flex items-center gap-2 flex-shrink-0"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <button
                          type="button"
                          onClick={() => handleLoadKeys([file.fileKey])}
                          disabled={isBusyLoading || isBusyDeleting}
                          className="flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-sm lg:text-base font-extrabold transition-colors disabled:opacity-50 whitespace-nowrap"
                        >
                          <CloudDownload className="w-4 h-4" />
                          <span>{loadingFileKey === file.fileKey ? '불러오는 중...' : '불러오기'}</span>
                        </button>

                        {file.source !== 'backup' && (
                          <button
                            type="button"
                            onClick={() => handleDeleteOne(file)}
                            disabled={isBusyLoading || isBusyDeleting}
                            className="p-2.5 rounded-xl text-gray-400 hover:text-red-400 hover:bg-red-950/40 transition-colors disabled:opacity-50"
                            title="클라우드에서 이 파일 삭제"
                          >
                            <Trash2 className="w-5 h-5" />
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            {/* Bottom Multi-Select Load Bar */}
            {selectedKeys.size > 0 && (
              <div className="pt-3 border-t border-gray-800 flex items-center justify-between gap-3 flex-shrink-0">
                <span className="text-base font-bold text-blue-300">
                  {selectedKeys.size}개 파일 선택됨
                </span>
                <button
                  type="button"
                  onClick={() => handleLoadKeys(Array.from(selectedKeys))}
                  disabled={loadingFileKey !== null}
                  className="flex items-center gap-2 px-6 py-3 rounded-2xl bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-500 hover:to-indigo-500 text-white text-base lg:text-lg font-extrabold shadow-xl shadow-blue-600/30 transition-all disabled:opacity-50"
                >
                  <CloudDownload className="w-5 h-5" />
                  <span>
                    {loadingFileKey === '__multi__'
                      ? '불러오는 중...'
                      : `선택한 ${selectedKeys.size}개 파일 불러오기`}
                  </span>
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
