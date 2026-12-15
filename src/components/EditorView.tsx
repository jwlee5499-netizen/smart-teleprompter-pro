import React, { useRef, useState, useMemo, useEffect } from 'react';
import { Script, PrompterSettings, CloudSyncConfig, PrompterBackupPayload, SttEngineConfig } from '../types';
import { getActiveEngineLabel, isSttEngineConfigured } from '../utils/proSpeechEngines';
import {
  FONT_COLOR_PRESETS,
  FONT_COLOR_MAP,
  DEFAULT_MIN_SPEAKER_COUNT,
  tokenizeScript,
  unifySpeakerColorsInScript,
  renameSpeakerInScript,
  normalizeSpeakerKey,
  SpeakerDetectionOptions,
} from '../utils/speechRecognition';
import { parseBackupJson } from '../utils/cloudSync';
import { extractTextFromDocumentFile } from '../utils/documentParser';
import { CloudModalTab } from './CloudSyncModal';
import {
  Play,
  Plus,
  Trash2,
  Download,
  Upload,
  Clock,
  FileText,
  Mic,
  Sliders,
  Sparkles,
  Palette,
  Eraser,
  Eye,
  Bookmark,
  Cloud,
  Search,
  Link2,
  RefreshCw,
  Users,
  UserPlus,
  Pencil,
  X,
  Check,
  RotateCcw,
  ArrowLeft,
  FolderOpen,
  ChevronDown,
  ChevronUp,
  Edit3,
  CloudDownload,
  Cpu,
} from 'lucide-react';

interface EditorViewProps {
  scripts: Script[];
  currentScriptId: string;
  viewStage: 'home' | 'ready';
  onChangeViewStage: (stage: 'home' | 'ready') => void;
  onSelectScript: (id: string) => void;
  onUpdateScript: (id: string, updates: Partial<Script>) => void;
  onCreateScript: () => void;
  onDeleteScript: (id: string) => void;
  onImportScripts: (scripts: Script[]) => void;
  onImportBackupPayload: (payload: PrompterBackupPayload) => void;
  onNotifySuccess?: (message: string) => void;
  onNotifyError: (message: string) => void;
  onStartPrompter: () => void;
  settings: PrompterSettings;
  onOpenSettings: () => void;
  cloudConfig: CloudSyncConfig;
  isAutoSyncing?: boolean;
  onOpenCloudSync: (tab?: CloudModalTab) => void;
  onOpenCloudFileLibrary: () => void;
  sttConfig: SttEngineConfig;
  onOpenSttModal: () => void;
}

export const EditorView: React.FC<EditorViewProps> = ({
  scripts,
  currentScriptId,
  viewStage,
  onChangeViewStage,
  onSelectScript,
  onUpdateScript,
  onCreateScript,
  onDeleteScript,
  onImportScripts,
  onImportBackupPayload,
  onNotifySuccess,
  onNotifyError,
  onStartPrompter,
  settings,
  onOpenSettings,
  cloudConfig,
  isAutoSyncing = false,
  onOpenCloudSync,
  onOpenCloudFileLibrary,
  sttConfig,
  onOpenSttModal,
}) => {
  const activeEngineLabel = getActiveEngineLabel(sttConfig);
  const engineReady = isSttEngineConfigured(sttConfig);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const [isLibraryOpen, setIsLibraryOpen] = useState<boolean>(false);
  const [isEditingText, setIsEditingText] = useState<boolean>(false);
  const [isSpeakerPanelOpen, setIsSpeakerPanelOpen] = useState<boolean>(false);
  const [showColorPreview, setShowColorPreview] = useState<boolean>(true);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [isDraggingFile, setIsDraggingFile] = useState<boolean>(false);

  // ESC 키로 보관함 서랍·출연자 패널·드래그 오버레이 닫기 + OS 드래그 취소 시 오버레이 고착 방지
  useEffect(() => {
    const clearDrag = () => setIsDraggingFile(false);
    window.addEventListener('dragend', clearDrag);
    window.addEventListener('drop', clearDrag);
    return () => {
      window.removeEventListener('dragend', clearDrag);
      window.removeEventListener('drop', clearDrag);
    };
  }, []);

  useEffect(() => {
    if (!isLibraryOpen && !isSpeakerPanelOpen && !isDraggingFile) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (isDraggingFile) {
          setIsDraggingFile(false);
          return;
        }
        // 모달이 위에 열려 있을 때는 App의 모달 ESC 핸들러에 양보
        if (document.querySelector('.fixed.inset-0.z-50')) return;
        if (isLibraryOpen) setIsLibraryOpen(false);
        if (isSpeakerPanelOpen) setIsSpeakerPanelOpen(false);
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [isLibraryOpen, isSpeakerPanelOpen, isDraggingFile]);

  // 출연자(발표자) 추가 / 이름 변경 / 색상 선택 UI 상태
  const [isAddingSpeaker, setIsAddingSpeaker] = useState<boolean>(false);
  const [newSpeakerName, setNewSpeakerName] = useState<string>('');
  const [newSpeakerColorTag, setNewSpeakerColorTag] = useState<string>('노랑');
  const [editingSpeakerKey, setEditingSpeakerKey] = useState<string | null>(null);
  const [editingSpeakerName, setEditingSpeakerName] = useState<string>('');

  const activeScript = scripts.find((s) => s.id === currentScriptId) || scripts[0];

  useEffect(() => {
    setIsAddingSpeaker(false);
    setNewSpeakerName('');
    setEditingSpeakerKey(null);
    setEditingSpeakerName('');
  }, [activeScript?.id]);

  const activeMinSpeakerCount = activeScript?.minSpeakerCount ?? DEFAULT_MIN_SPEAKER_COUNT;

  const speakerOptions: SpeakerDetectionOptions = useMemo(
    () => ({
      customSpeakers: activeScript?.customSpeakers,
      excludedSpeakers: activeScript?.excludedSpeakers,
      speakerColors: activeScript?.speakerColors,
      minSpeakerCount: activeMinSpeakerCount,
    }),
    [
      activeScript?.customSpeakers,
      activeScript?.excludedSpeakers,
      activeScript?.speakerColors,
      activeMinSpeakerCount,
    ]
  );

  const filteredScripts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return scripts;
    return scripts.filter(
      (s) => s.title.toLowerCase().includes(q) || s.content.toLowerCase().includes(q)
    );
  }, [scripts, searchQuery]);

  const formatShortDate = (ts?: number) => {
    if (!ts) return '';
    try {
      return new Intl.DateTimeFormat('ko-KR', {
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
      }).format(new Date(ts));
    } catch {
      return '';
    }
  };

  // 실시간 컬러 미리보기용 파싱 (줄 전체 색상 + 부분 드래그 인라인 색상 + 화자 배지 모두 완벽 반영)
  const parsedPreview = useMemo(() => {
    return tokenizeScript(activeScript?.content || '', speakerOptions);
  }, [activeScript?.content, speakerOptions]);

  // Calculate estimated speaking time (approx. 320 Korean characters per minute, excluding color tags)
  const spokenTextForCount = (activeScript?.content || '')
    .replace(/\{([^/}]+)\}/g, (match, tag) =>
      FONT_COLOR_MAP[tag.trim().toLowerCase()] ? '' : match
    )
    .replace(/\{\/[^}]*\}/g, '');
  const charCount = spokenTextForCount.replace(/\s+/g, ' ').trim().length;
  const wordCount = parsedPreview.tokens.length;
  const estimatedMinutes = wordCount === 0 ? 0 : Math.max(1, Math.ceil(charCount / 320));

  // Apply font color tag to selected text or current line(s)
  const handleApplyColor = (colorTag: string | null) => {
    const textarea = textareaRef.current;
    if (!textarea || !activeScript) return;

    const text = activeScript.content;
    const selStart = textarea.selectionStart;
    const selEnd = textarea.selectionEnd;

    // Find the start of the first line and end of the last line in the selection
    const lineStart = text.lastIndexOf('\n', selStart - 1) + 1;
    const nextNewline = text.indexOf('\n', selEnd);
    const lineEnd = nextNewline === -1 ? text.length : nextNewline;

    const selectedText = text.slice(selStart, selEnd);
    const isSingleLinePartialSelection =
      selStart !== selEnd &&
      !selectedText.includes('\n') &&
      (selStart > lineStart || selEnd < lineEnd) &&
      selectedText.trim().length < text.slice(lineStart, lineEnd).trim().length;

    let newContent = text;
    let newCursorPos = selEnd;

    if (colorTag === null) {
      // 색상 해제: 선택된 줄(또는 현재 줄)에서 색상 태그 {색상} 및 {/} 제거
      const targetBlock = text.slice(lineStart, lineEnd);
      const cleanedBlock = targetBlock
        .replace(/\{([^/}]+)\}\s*/g, (match, tag) =>
          FONT_COLOR_MAP[tag.trim().toLowerCase()] ? '' : match
        )
        .replace(/\{\/[^}]*\}/g, '');

      newContent = text.slice(0, lineStart) + cleanedBlock + text.slice(lineEnd);
      newCursorPos = lineStart + cleanedBlock.length;
    } else if (isSingleLinePartialSelection) {
      // 한 줄 안에서 특정 단어만 드래그한 경우: {색상}선택텍스트{/} 로 감싸기
      const cleanSelected = selectedText
        .replace(/\{([^/}]+)\}/g, '')
        .replace(/\{\/[^}]*\}/g, '');
      const wrapped = `{${colorTag}}${cleanSelected}{/}`;
      newContent = text.slice(0, selStart) + wrapped + text.slice(selEnd);
      newCursorPos = selStart + wrapped.length;
    } else {
      // 커서가 있는 줄 전체 또는 여러 줄을 드래그한 경우: 각 줄 앞에 {색상} 적용
      const targetBlock = text.slice(lineStart, lineEnd);
      const updatedBlock = targetBlock
        .split('\n')
        .map((line) => {
          const trimmed = line.trim();
          if (!trimmed || /^#{1,3}\s+/.test(trimmed)) return line;
          // 기존 줄의 색상 태그 제거 후 새 색상 태그 부여
          const withoutOldColor = line
            .replace(/^\s*\{([^/}]+)\}\s*/, (match, tag) =>
              FONT_COLOR_MAP[tag.trim().toLowerCase()] ? '' : match
            )
            .replace(/\{\/[^}]*\}/g, '');
          return `{${colorTag}} ${withoutOldColor.trimStart()}`;
        })
        .join('\n');

      newContent = text.slice(0, lineStart) + updatedBlock + text.slice(lineEnd);
      newCursorPos = lineStart + updatedBlock.length;
    }

    onUpdateScript(activeScript.id, { content: newContent });

    requestAnimationFrame(() => {
      textarea.focus();
      textarea.setSelectionRange(newCursorPos, newCursorPos);
    });
  };

  // 사용되지 않은 다음 추천 색상 태그 계산
  const pickNextUnusedColorTag = (): string => {
    const used = new Set(parsedPreview.speakers.map((s) => s.colorTag));
    const free = FONT_COLOR_PRESETS.find((p) => !used.has(p.tag));
    return free ? free.tag : FONT_COLOR_PRESETS[parsedPreview.speakers.length % FONT_COLOR_PRESETS.length].tag;
  };

  // 대본 전체에서 출연자 인원을 확인하고 같은 발표자의 색상을 중복 없이 하나로 자동 통일
  const handleUnifyAllSpeakerColors = () => {
    if (!activeScript) return;
    if (parsedPreview.speakers.length === 0) {
      onNotifyError(
        `대본에서 ${activeMinSpeakerCount}회 이상 등장하는 출연자(발표자)를 찾지 못했습니다. 기준 횟수를 낮추거나 아래 [출연자 추가] 버튼으로 직접 등록해 주세요.`
      );
      return;
    }

    // 중복 없는 고유 색상표 재계산
    const nextSpeakerColors: Record<string, string> = {};
    const usedTags = new Set<string>();
    parsedPreview.speakers.forEach((sp) => {
      if (!usedTags.has(sp.colorTag)) {
        nextSpeakerColors[sp.key] = sp.colorTag;
        usedTags.add(sp.colorTag);
      } else {
        const free = FONT_COLOR_PRESETS.find((p) => !usedTags.has(p.tag));
        const tag = free ? free.tag : sp.colorTag;
        nextSpeakerColors[sp.key] = tag;
        usedTags.add(tag);
      }
    });

    const unified = unifySpeakerColorsInScript(
      activeScript.content,
      nextSpeakerColors,
      speakerOptions
    );
    onUpdateScript(activeScript.id, {
      content: unified,
      speakerColors: nextSpeakerColors,
    });
    if (onNotifySuccess) {
      onNotifySuccess(
        `출연자 ${parsedPreview.speakers.length}명(${parsedPreview.speakers
          .map((s) => s.label)
          .join(', ')})을 인식하고 색상을 중복 없이 맞췄습니다!`
      );
    }
  };

  // 출연자 추가 패널 열기
  const handleOpenAddSpeaker = () => {
    setEditingSpeakerKey(null);
    setNewSpeakerName('');
    setNewSpeakerColorTag(pickNextUnusedColorTag());
    setIsAddingSpeaker(true);
  };

  // 새 출연자(발표자) 수동 추가
  const handleConfirmAddSpeaker = () => {
    if (!activeScript) return;
    const cleanName = newSpeakerName.trim().replace(/\s+/g, ' ');
    const key = normalizeSpeakerKey(cleanName);
    if (!cleanName || !key) {
      onNotifyError('추가할 출연자 이름을 입력해 주세요.');
      return;
    }

    const prevCustom = activeScript.customSpeakers || [];
    const nextCustom = prevCustom.some((n) => normalizeSpeakerKey(n) === key)
      ? prevCustom
      : [...prevCustom, cleanName];
    const nextExcluded = (activeScript.excludedSpeakers || []).filter(
      (k) => normalizeSpeakerKey(k) !== key
    );
    const nextColors = {
      ...(activeScript.speakerColors || {}),
      [key]: newSpeakerColorTag,
    };

    const nextOptions: SpeakerDetectionOptions = {
      customSpeakers: nextCustom,
      excludedSpeakers: nextExcluded,
      speakerColors: nextColors,
      minSpeakerCount: activeMinSpeakerCount,
    };
    const unified = unifySpeakerColorsInScript(activeScript.content, nextColors, nextOptions);

    onUpdateScript(activeScript.id, {
      content: unified,
      customSpeakers: nextCustom,
      excludedSpeakers: nextExcluded,
      speakerColors: nextColors,
    });

    setIsAddingSpeaker(false);
    setNewSpeakerName('');
    if (onNotifySuccess) {
      onNotifySuccess(`'${cleanName}' 출연자를 추가하고 '${newSpeakerColorTag}' 색상으로 설정했습니다.`);
    }
  };

  // 출연자 칩 클릭 시 인라인 편집 패널 열기/닫기
  const handleSelectSpeakerForEdit = (speakerKey: string, speakerLabel: string) => {
    setIsAddingSpeaker(false);
    if (editingSpeakerKey === speakerKey) {
      setEditingSpeakerKey(null);
      setEditingSpeakerName('');
    } else {
      setEditingSpeakerKey(speakerKey);
      setEditingSpeakerName(speakerLabel);
    }
  };

  // 선택한 출연자의 색상을 원하는 색상으로 즉시 변경
  const handleSetSpeakerColor = (speakerKey: string, speakerLabel: string, colorTag: string) => {
    if (!activeScript) return;
    const nextColors = {
      ...(activeScript.speakerColors || {}),
      [speakerKey]: colorTag,
    };
    const nextOptions: SpeakerDetectionOptions = {
      ...speakerOptions,
      speakerColors: nextColors,
    };
    const unified = unifySpeakerColorsInScript(activeScript.content, nextColors, nextOptions);
    onUpdateScript(activeScript.id, {
      content: unified,
      speakerColors: nextColors,
    });
    if (onNotifySuccess) {
      onNotifySuccess(`'${speakerLabel}' 출연자의 모든 대사를 '${colorTag}' 색상으로 변경했습니다.`);
    }
  };

  // 선택한 출연자의 이름을 대본 전체와 함께 일괄 변경
  const handleRenameSpeaker = (oldKey: string, oldLabel: string) => {
    if (!activeScript) return;
    const cleanNew = editingSpeakerName.trim().replace(/\s+/g, ' ');
    const newKey = normalizeSpeakerKey(cleanNew);
    if (!cleanNew || !newKey) {
      onNotifyError('변경할 출연자 이름을 입력해 주세요.');
      return;
    }
    if (cleanNew === oldLabel) {
      setEditingSpeakerKey(null);
      return;
    }

    const currentSpeaker = parsedPreview.speakers.find((s) => s.key === oldKey);
    const preservedColorTag =
      activeScript.speakerColors?.[oldKey] || currentSpeaker?.colorTag || pickNextUnusedColorTag();

    const renamedContent = renameSpeakerInScript(activeScript.content, oldKey, cleanNew, speakerOptions);

    const prevCustom = (activeScript.customSpeakers || []).filter(
      (n) => normalizeSpeakerKey(n) !== oldKey && normalizeSpeakerKey(n) !== newKey
    );
    const nextCustom = [...prevCustom, cleanNew];
    const nextExcluded = (activeScript.excludedSpeakers || []).filter(
      (k) => normalizeSpeakerKey(k) !== newKey
    );
    const nextColors: Record<string, string> = { ...(activeScript.speakerColors || {}) };
    delete nextColors[oldKey];
    nextColors[newKey] = preservedColorTag;

    const nextOptions: SpeakerDetectionOptions = {
      customSpeakers: nextCustom,
      excludedSpeakers: nextExcluded,
      speakerColors: nextColors,
      minSpeakerCount: activeMinSpeakerCount,
    };
    const unified = unifySpeakerColorsInScript(renamedContent, nextColors, nextOptions);

    onUpdateScript(activeScript.id, {
      content: unified,
      customSpeakers: nextCustom,
      excludedSpeakers: nextExcluded,
      speakerColors: nextColors,
    });

    setEditingSpeakerKey(newKey);
    setEditingSpeakerName(cleanNew);
    if (onNotifySuccess) {
      onNotifySuccess(`출연자 이름을 '${oldLabel}' → '${cleanNew}'(으)로 변경했습니다.`);
    }
  };

  // 오감지되거나 불필요한 출연자 제외/삭제
  const handleRemoveSpeaker = (speakerKey: string, speakerLabel: string) => {
    if (!activeScript) return;
    const prevCustom = activeScript.customSpeakers || [];
    const target = parsedPreview.speakers.find((s) => s.key === speakerKey);
    const isCustomSpeaker = prevCustom.some((n) => normalizeSpeakerKey(n) === speakerKey);
    const isUnusedCustomOnly = isCustomSpeaker && (target?.lineCount || 0) === 0;

    // 대본에 매칭된 줄이 있는 커스텀 출연자는 customSpeakers를 유지한 채 excludedSpeakers에만 넣어
    // 사용자가 [제외 복원]을 누르면 즉시 원래대로 복원되도록 보장
    const nextCustom = isUnusedCustomOnly
      ? prevCustom.filter((n) => normalizeSpeakerKey(n) !== speakerKey)
      : prevCustom;
    const prevExcluded = activeScript.excludedSpeakers || [];
    const nextExcluded =
      isUnusedCustomOnly || prevExcluded.includes(speakerKey)
        ? prevExcluded
        : [...prevExcluded, speakerKey];
    const nextColors = { ...(activeScript.speakerColors || {}) };
    if (isUnusedCustomOnly) {
      delete nextColors[speakerKey];
    }

    onUpdateScript(activeScript.id, {
      customSpeakers: nextCustom,
      excludedSpeakers: nextExcluded,
      speakerColors: nextColors,
    });
    setEditingSpeakerKey(null);
    setEditingSpeakerName('');
    if (onNotifySuccess) {
      onNotifySuccess(`'${speakerLabel}' 항목을 출연자 목록에서 제외했습니다.`);
    }
  };

  // 제외한 출연자 목록 초기화
  const handleResetExcludedSpeakers = () => {
    if (!activeScript) return;
    onUpdateScript(activeScript.id, { excludedSpeakers: [] });
    if (onNotifySuccess) {
      onNotifySuccess('제외했던 출연자 항목을 다시 복원했습니다.');
    }
  };

  // Process single or multiple uploaded/dropped files (.hwp, .hwpx, .docx, .txt, .md, or .json backup)
  const processIncomingFiles = async (fileList: FileList | File[]) => {
    const files = Array.from(fileList);
    if (files.length === 0) return;

    const textScripts: Script[] = [];
    const now = Date.now();
    let importedBackup = false;

    for (let i = 0; i < files.length; i++) {
      const file = files[i];
      const lowerName = file.name.toLowerCase();
      try {
        if (lowerName.endsWith('.doc')) {
          throw new Error('구버전 .doc 파일은 워드에서 .docx 형식으로 저장한 뒤 불러와 주세요.');
        }

        if (lowerName.endsWith('.json')) {
          const text = await file.text();
          const payload = parseBackupJson(text);
          onImportBackupPayload(payload);
          importedBackup = true;
        } else {
          const extractedText = await extractTextFromDocumentFile(file);
          const title = file.name.replace(/\.[^/.]+$/, '') || `대본 ${i + 1}`;
          textScripts.push({
            id: `script-${now}-${i}-${Math.random().toString(36).slice(2, 6)}`,
            title,
            content: extractedText,
            updatedAt: now + i,
          });
        }
      } catch (err: any) {
        onNotifyError(`'${file.name}' 불러오기 실패: ${err?.message || '파일을 읽을 수 없습니다.'}`);
      }
    }

    if (textScripts.length > 0) {
      onImportScripts(textScripts);
    }
    if (textScripts.length > 0 || importedBackup) {
      setIsLibraryOpen(false);
      setIsEditingText(false);
      setIsSpeakerPanelOpen(false);
      onChangeViewStage('ready');
    }
  };

  // File import (multiple .txt/.md/.json)
  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files.length > 0) {
      await processIncomingFiles(e.target.files);
    }
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDraggingFile(true);
  };

  const handleDragLeave = (e: React.DragEvent) => {
    if (e.currentTarget.contains(e.relatedTarget as Node)) return;
    setIsDraggingFile(false);
  };

  const handleDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    setIsDraggingFile(false);
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      await processIncomingFiles(e.dataTransfer.files);
    }
  };

  // File export (.txt)
  const handleFileDownload = () => {
    if (!activeScript) return;
    const element = document.createElement('a');
    const file = new Blob([activeScript.content], { type: 'text/plain;charset=utf-8' });
    const objectUrl = URL.createObjectURL(file);
    element.href = objectUrl;
    element.download = `${activeScript.title || '대본'}.txt`;
    document.body.appendChild(element);
    element.click();
    document.body.removeChild(element);
    setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
  };

  const handlePickScriptFromLibrary = (id: string) => {
    onSelectScript(id);
    setIsLibraryOpen(false);
    setIsEditingText(false);
    setIsSpeakerPanelOpen(false);
    onChangeViewStage('ready');
  };

  const handleStartBlankScript = () => {
    onCreateScript();
    setIsLibraryOpen(false);
    setIsEditingText(true);
    setIsSpeakerPanelOpen(false);
    onChangeViewStage('ready');
  };

  const handleClickStartPrompter = () => {
    if (wordCount === 0) {
      onNotifyError('대본 내용이 비어 있습니다. 파일을 불러오거나 대본 내용을 입력해 주세요.');
      setIsEditingText(true);
      return;
    }
    onStartPrompter();
  };

  const renderPreviewLines = (largeMode: boolean) => (
    <div className={largeMode ? 'space-y-4' : 'space-y-3'}>
      {parsedPreview.lines.length === 0 ? (
        <div className="py-16 text-center text-gray-500 text-lg">
          대본 내용이 비어 있습니다. 상단의 [대본 편집]을 눌러 내용을 입력하거나 파일을 불러와 주세요.
        </div>
      ) : (
        parsedPreview.lines.map((line) => {
          // 1) 챕터 구분 헤더
          if (line.isChapterHeading && line.chapterTitle) {
            return (
              <div
                key={`prev-chap-${line.lineIndex}`}
                className={`flex items-center gap-2 text-blue-400 font-bold border-b border-blue-500/30 pb-1.5 pt-4 ${
                  largeMode ? 'text-lg' : 'text-base'
                }`}
              >
                <Bookmark className="w-5 h-5 text-blue-400 flex-shrink-0" />
                <span>{line.chapterTitle}</span>
              </div>
            );
          }

          // 2) 빈 줄
          if (line.tokens.length === 0) {
            return <div key={`prev-empty-${line.lineIndex}`} className={largeMode ? 'h-3' : 'h-2.5'} />;
          }

          // 3) 문장 및 단어별 실제 컬러 렌더링
          return (
            <div
              key={`prev-line-${line.lineIndex}`}
              className={
                line.isNonSpokenInsert
                  ? `${largeMode ? 'text-lg lg:text-xl' : 'text-base'} font-normal leading-relaxed text-gray-400`
                  : `${largeMode ? 'text-xl lg:text-2xl' : 'text-lg'} font-semibold leading-relaxed`
              }
            >
              {line.speakerLabel && (
                <span
                  className={`inline-block mr-2.5 rounded-lg border font-bold align-middle ${
                    largeMode ? 'px-3 py-1 text-sm' : 'px-2.5 py-0.5 text-xs'
                  }`}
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
                  key={`prev-tok-${tok.index}`}
                  className={`inline-block mr-2 ${
                    tok.isParenthetical
                      ? 'opacity-60 italic text-gray-400 font-normal'
                      : line.isNonSpokenInsert
                      ? 'text-gray-400 font-normal'
                      : ''
                  }`}
                  style={
                    !tok.isParenthetical && !line.isNonSpokenInsert
                      ? { color: tok.color || '#ffffff' }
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
  );

  return (
    <div
      className="flex flex-col h-screen bg-[#0b0c10] text-gray-100 overflow-hidden font-sans relative break-keep"
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      {/* Hidden Shared File Input */}
      <input
        type="file"
        ref={fileInputRef}
        onChange={handleFileUpload}
        accept=".txt,.md,.docx,.hwp,.hwpx,.json"
        multiple
        className="hidden"
      />

      {/* Fullscreen Drag & Drop Overlay */}
      {isDraggingFile && (
        <div className="fixed inset-0 z-50 bg-blue-950/85 border-4 border-dashed border-blue-400 flex flex-col items-center justify-center pointer-events-none px-6 text-center">
          <div className="w-24 h-24 rounded-3xl bg-blue-500/20 border border-blue-400/50 flex items-center justify-center mb-5">
            <Upload className="w-12 h-12 text-blue-300" />
          </div>
          <p className="text-3xl font-extrabold text-white">대본 파일을 여기에 놓으세요</p>
          <p className="text-lg text-blue-200 mt-3">
            한글(.hwp · .hwpx), 워드(.docx), 텍스트(.txt · .md) 또는 백업(.json)
          </p>
        </div>
      )}

      {/* Slide-Over Library Drawer (보관함 버튼 클릭 시에만 열림) */}
      {isLibraryOpen && (
        <div className="fixed inset-0 z-40 flex">
          <div
            className="fixed inset-0 bg-black/70"
            onClick={() => setIsLibraryOpen(false)}
          />
          <aside className="relative z-10 w-[400px] max-w-[92vw] h-full bg-[#13141b] border-r border-gray-800 flex flex-col shadow-2xl">
            {/* Drawer Header */}
            <div className="px-6 py-5 border-b border-gray-800 flex items-center justify-between">
              <div className="flex items-center gap-3">
                <FolderOpen className="w-6 h-6 text-blue-400" />
                <h2 className="text-xl font-extrabold text-white">
                  대본 보관함 <span className="text-blue-400">({scripts.length})</span>
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setIsLibraryOpen(false)}
                className="p-2 rounded-xl text-gray-400 hover:text-white hover:bg-gray-800 transition-colors"
                title="보관함 닫기"
              >
                <X className="w-6 h-6" />
              </button>
            </div>

            {/* Quick Add Actions */}
            <div className="px-5 pt-4 pb-3 grid grid-cols-2 gap-2.5 border-b border-gray-800/70">
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="flex items-center justify-center gap-2 py-3 px-4 rounded-xl bg-emerald-600/20 hover:bg-emerald-600/35 border border-emerald-500/50 text-emerald-200 text-base font-bold transition-colors"
              >
                <Upload className="w-5 h-5" />
                <span>파일 추가</span>
              </button>
              <button
                type="button"
                onClick={handleStartBlankScript}
                className="flex items-center justify-center gap-2 py-3 px-4 rounded-xl bg-blue-600/20 hover:bg-blue-600/35 border border-blue-500/50 text-blue-200 text-base font-bold transition-colors"
              >
                <Plus className="w-5 h-5" />
                <span>새 대본</span>
              </button>
            </div>

            {/* Search */}
            <div className="px-5 pt-4 pb-2">
              <div className="relative">
                <Search className="w-5 h-5 text-gray-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="저장된 대본 검색..."
                  className="w-full pl-11 pr-4 py-3 bg-[#0c0d12] border border-gray-800 rounded-xl text-base text-gray-100 placeholder-gray-500 focus:outline-none focus:border-blue-500 select-text"
                />
              </div>
            </div>

            {/* Script List */}
            <div className="flex-1 overflow-y-auto px-5 py-3 space-y-2">
              {filteredScripts.length === 0 ? (
                <div className="text-center py-10 text-base text-gray-500">
                  검색 결과가 없습니다
                </div>
              ) : (
                filteredScripts.map((script) => {
                  const isActive = script.id === currentScriptId && viewStage === 'ready';
                  return (
                    <div
                      key={script.id}
                      onClick={() => handlePickScriptFromLibrary(script.id)}
                      className={`group flex items-center justify-between p-4 rounded-2xl cursor-pointer transition-all ${
                        isActive
                          ? 'bg-blue-600/20 border border-blue-500/60 text-white'
                          : 'bg-[#181a23]/60 hover:bg-gray-800/80 text-gray-200 border border-gray-800/70'
                      }`}
                    >
                      <div className="flex items-start gap-3 overflow-hidden">
                        <FileText
                          className={`w-5 h-5 flex-shrink-0 mt-1 ${
                            isActive ? 'text-blue-400' : 'text-gray-400'
                          }`}
                        />
                        <div className="min-w-0">
                          <div className="truncate text-base font-bold">
                            {script.title || '제목 없음'}
                          </div>
                          <div className="text-sm text-gray-400 mt-1">
                            {formatShortDate(script.updatedAt)}
                          </div>
                        </div>
                      </div>

                      {scripts.length > 1 && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            if (
                              window.confirm(`'${script.title || '제목 없음'}' 대본을 삭제하시겠습니까?`)
                            ) {
                              onDeleteScript(script.id);
                            }
                          }}
                          className="p-2 text-gray-500 hover:text-red-400 hover:bg-red-950/40 rounded-lg transition-colors flex-shrink-0"
                          title="삭제"
                        >
                          <Trash2 className="w-5 h-5" />
                        </button>
                      )}
                    </div>
                  );
                })
              )}
            </div>

            {/* Bottom Cloud Sync Card */}
            <div className="p-5 border-t border-gray-800 bg-[#101118]">
              <button
                type="button"
                onClick={() => {
                  setIsLibraryOpen(false);
                  onOpenCloudSync('cloud');
                }}
                className={`w-full flex items-center justify-between px-4 py-3.5 rounded-2xl border text-left transition-all ${
                  cloudConfig.token
                    ? 'bg-emerald-950/35 hover:bg-emerald-950/55 border-emerald-600/50 text-emerald-100'
                    : 'bg-blue-950/35 hover:bg-blue-950/55 border-blue-600/50 text-blue-100'
                }`}
              >
                <div className="flex items-center gap-3 min-w-0">
                  {isAutoSyncing ? (
                    <RefreshCw className="w-5 h-5 text-emerald-400 animate-spin flex-shrink-0" />
                  ) : (
                    <Cloud
                      className={`w-5 h-5 flex-shrink-0 ${
                        cloudConfig.token ? 'text-emerald-400' : 'text-blue-400'
                      }`}
                    />
                  )}
                  <div className="min-w-0">
                    <div className="text-base font-bold truncate">
                      {cloudConfig.token
                        ? isAutoSyncing
                          ? '클라우드 자동 저장 중...'
                          : '클라우드 동기화 연결됨'
                        : '다른 PC 클라우드 동기화'}
                    </div>
                    <div className="text-sm text-gray-400 truncate mt-0.5">
                      {cloudConfig.token
                        ? `${cloudConfig.username || 'GitHub'} · 백업/불러오기`
                        : 'GitHub 저장 · 백업 · 링크공유'}
                    </div>
                  </div>
                </div>
                <span
                  className={`w-2.5 h-2.5 rounded-full flex-shrink-0 ${
                    cloudConfig.token ? 'bg-emerald-400' : 'bg-blue-400/70'
                  }`}
                />
              </button>
            </div>
          </aside>
        </div>
      )}

      {/* ===================================================================== */}
      {/* VIEW 1: 미니멀 초기화면 (파일 불러오기 / 드래그 앤 드롭 전용 + 보관함 버튼) */}
      {/* ===================================================================== */}
      {viewStage === 'home' ? (
        <div className="flex-1 flex flex-col h-full">
          {/* Clean Large Top Navigation */}
          <header className="h-20 lg:h-24 px-6 lg:px-10 border-b border-gray-800/70 bg-[#101117] flex items-center justify-between flex-shrink-0">
            <div className="flex items-center gap-3.5">
              <div className="w-11 h-11 rounded-2xl bg-gradient-to-tr from-blue-600 to-indigo-500 flex items-center justify-center shadow-lg shadow-blue-500/25">
                <Sparkles className="w-6 h-6 text-white" />
              </div>
              <div className="flex items-center gap-2.5">
                <h1 className="text-xl lg:text-2xl font-extrabold text-white tracking-tight">
                  스마트 프롬프터
                </h1>
                <span className="px-2.5 py-0.5 rounded-lg bg-gradient-to-r from-emerald-500/25 to-sky-500/25 border border-emerald-400/50 text-emerald-300 text-xs font-extrabold tracking-wide">
                  PRO AI
                </span>
              </div>
            </div>

            <div className="flex items-center gap-2.5 flex-wrap justify-end">
              <button
                type="button"
                onClick={onOpenSttModal}
                className={`flex items-center gap-2 px-4 py-3 rounded-xl border text-sm lg:text-base font-bold transition-colors shadow-sm ${
                  engineReady
                    ? 'bg-emerald-950/50 hover:bg-emerald-900/60 border-emerald-500/60 text-emerald-200'
                    : 'bg-amber-950/50 hover:bg-amber-900/60 border-amber-500/60 text-amber-200'
                }`}
                title="Deepgram · Soniox · OpenAI 고성능 AI 음성인식 엔진 선택 및 API 키 설정"
              >
                <Cpu className={`w-5 h-5 ${engineReady ? 'text-emerald-400' : 'text-amber-400'}`} />
                <span>{activeEngineLabel}</span>
                <span
                  className={`w-2 h-2 rounded-full ${
                    engineReady ? 'bg-emerald-400' : 'bg-amber-400 animate-pulse'
                  }`}
                />
              </button>

              <button
                type="button"
                onClick={onOpenCloudFileLibrary}
                className="flex items-center gap-2.5 px-5 py-3 rounded-xl bg-blue-600/20 hover:bg-blue-600/35 border border-blue-500/60 text-blue-100 text-base lg:text-lg font-bold transition-colors shadow-sm"
                title="원하는 파일만 클라우드에 업로드하고 필요한 파일만 골라 불러오기"
              >
                <CloudDownload className="w-5 h-5 text-blue-400" />
                <span>클라우드 파일함</span>
              </button>

              <button
                type="button"
                onClick={() => setIsLibraryOpen(true)}
                className="flex items-center gap-2.5 px-5 py-3 rounded-xl bg-gray-800/90 hover:bg-gray-700 border border-gray-700 text-white text-base lg:text-lg font-bold transition-colors shadow-sm"
              >
                <FolderOpen className="w-5 h-5 text-blue-400" />
                <span>보관함</span>
                <span className="px-2 py-0.5 rounded-lg bg-blue-600/30 text-blue-300 text-sm font-extrabold">
                  {scripts.length}
                </span>
              </button>

              <button
                type="button"
                onClick={() => onOpenCloudSync('cloud')}
                className={`flex items-center gap-2.5 px-5 py-3 rounded-xl border text-base lg:text-lg font-bold transition-colors ${
                  cloudConfig.token
                    ? 'bg-emerald-950/40 hover:bg-emerald-900/50 border-emerald-500/60 text-emerald-200'
                    : 'bg-gray-800/90 hover:bg-gray-700 border-gray-700 text-gray-200 hover:text-white'
                }`}
                title="GitHub 클라우드 동기화 · 백업"
              >
                <Cloud className="w-5 h-5" />
                <span className="hidden sm:inline">동기화</span>
              </button>

              <button
                type="button"
                onClick={onOpenSettings}
                className="flex items-center gap-2.5 px-5 py-3 rounded-xl bg-gray-800/90 hover:bg-gray-700 border border-gray-700 text-gray-200 hover:text-white text-base lg:text-lg font-bold transition-colors"
                title="환경설정"
              >
                <Sliders className="w-5 h-5" />
                <span className="hidden sm:inline">설정</span>
              </button>
            </div>
          </header>

          {/* Centered Clean Drag & Drop Hero */}
          <main className="flex-1 flex flex-col items-center justify-center px-6 py-10">
            <div
              onClick={() => fileInputRef.current?.click()}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  fileInputRef.current?.click();
                }
              }}
              className="w-full max-w-2xl rounded-3xl border-2 border-dashed border-gray-700 hover:border-blue-400 bg-[#12141c] hover:bg-[#151926] p-12 lg:p-16 flex flex-col items-center justify-center text-center cursor-pointer transition-all shadow-2xl group"
            >
              <div className="w-24 h-24 rounded-3xl bg-blue-600/15 border border-blue-500/30 group-hover:bg-blue-600/25 group-hover:scale-105 flex items-center justify-center mb-7 transition-all">
                <Upload className="w-11 h-11 text-blue-400" />
              </div>

              <h2 className="text-2xl lg:text-4xl font-extrabold text-white tracking-tight">
                대본 파일을 여기에 끌어다 놓으세요
              </h2>

              <p className="text-base lg:text-xl text-gray-400 mt-4">
                클릭해서 파일을 선택하거나 화면에 바로 드롭할 수 있습니다
              </p>

              <div className="flex flex-wrap items-center justify-center gap-2.5 mt-7">
                {['HWP', 'HWPX', 'DOCX', 'TXT', 'MD'].map((ext) => (
                  <span
                    key={ext}
                    className="px-3.5 py-1.5 rounded-xl bg-gray-800/90 border border-gray-700 text-sm lg:text-base font-bold text-gray-300"
                  >
                    .{ext.toLowerCase()}
                  </span>
                ))}
              </div>

              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  fileInputRef.current?.click();
                }}
                className="mt-9 flex items-center gap-3 px-10 py-4 rounded-2xl bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-500 hover:to-indigo-500 text-white text-xl font-extrabold shadow-xl shadow-blue-600/30 transition-all active:scale-95"
              >
                <Upload className="w-6 h-6" />
                <span>파일 불러오기</span>
              </button>
            </div>

            <div className="mt-8 flex flex-wrap items-center justify-center gap-4">
              <button
                type="button"
                onClick={onOpenCloudFileLibrary}
                className="flex items-center gap-2.5 px-6 py-3 rounded-xl bg-blue-950/50 hover:bg-blue-900/60 border border-blue-500/50 text-blue-200 hover:text-white text-base lg:text-lg font-bold transition-colors"
              >
                <CloudDownload className="w-5 h-5 text-blue-400" />
                <span>클라우드 파일함에서 골라 불러오기</span>
              </button>

              <button
                type="button"
                onClick={handleStartBlankScript}
                className="flex items-center gap-2 px-5 py-3 rounded-xl text-base lg:text-lg font-semibold text-gray-400 hover:text-white hover:bg-gray-800/60 transition-colors"
              >
                <Edit3 className="w-5 h-5" />
                <span>파일 없이 직접 대본 쓰기</span>
              </button>
            </div>
          </main>
        </div>
      ) : (
        /* ===================================================================== */
        /* VIEW 2: 대본 준비 화면 (A안 - 컬러 미리보기 중심 + 필요 시 출연자/편집 열기) */
        /* ===================================================================== */
        <div className="flex-1 flex flex-col h-full overflow-hidden">
          {/* Ready Screen Top Bar (큼직하고 깔끔한 메뉴) */}
          <header className="min-h-[82px] border-b border-gray-800 px-5 lg:px-8 py-3 flex flex-wrap items-center justify-between gap-3 bg-[#111218] flex-shrink-0">
            <div className="flex items-center gap-3 flex-1 min-w-[240px]">
              <button
                type="button"
                onClick={() => {
                  setIsEditingText(false);
                  setIsSpeakerPanelOpen(false);
                  onChangeViewStage('home');
                }}
                className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-gray-800/90 hover:bg-gray-700 border border-gray-700 text-gray-100 text-base font-bold transition-colors whitespace-nowrap"
                title="초기화면(파일 불러오기)으로 돌아가기"
              >
                <ArrowLeft className="w-5 h-5" />
                <span>홈</span>
              </button>

              <button
                type="button"
                onClick={() => setIsLibraryOpen(true)}
                className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-gray-800/90 hover:bg-gray-700 border border-gray-700 text-gray-100 text-base font-bold transition-colors whitespace-nowrap"
                title="저장된 대본 보관함 열기"
              >
                <FolderOpen className="w-5 h-5 text-blue-400" />
                <span>보관함</span>
                <span className="px-1.5 py-0.5 rounded-md bg-blue-600/30 text-blue-300 text-xs font-extrabold">
                  {scripts.length}
                </span>
              </button>

              <input
                type="text"
                value={activeScript?.title || ''}
                onChange={(e) => onUpdateScript(activeScript.id, { title: e.target.value })}
                placeholder="대본 제목 입력..."
                className="flex-1 min-w-[140px] bg-transparent text-xl lg:text-2xl font-extrabold text-white focus:outline-none placeholder-gray-500 select-text truncate px-2"
              />
            </div>

            <div className="flex items-center gap-2.5 flex-shrink-0">
              {/* AI 음성인식 엔진 빠른 선택 */}
              <button
                type="button"
                onClick={onOpenSttModal}
                className={`flex items-center gap-2 px-3.5 py-2.5 rounded-xl border text-sm lg:text-base font-bold transition-colors whitespace-nowrap ${
                  engineReady
                    ? 'bg-emerald-950/45 hover:bg-emerald-900/55 border-emerald-500/55 text-emerald-200'
                    : 'bg-amber-950/45 hover:bg-amber-900/55 border-amber-500/55 text-amber-200'
                }`}
                title="AI 음성인식 엔진(Deepgram · Soniox · OpenAI) 설정 및 전환"
              >
                <Cpu className={`w-4 h-4 ${engineReady ? 'text-emerald-400' : 'text-amber-400'}`} />
                <span>{activeEngineLabel}</span>
                {!engineReady && (
                  <span className="text-[11px] px-1.5 py-0.5 rounded bg-amber-500/25 text-amber-200">
                    키 필요
                  </span>
                )}
              </button>

              {/* 출연자 색상 관리 토글 */}
              <button
                type="button"
                onClick={() => setIsSpeakerPanelOpen((v) => !v)}
                className={`flex items-center gap-2 px-4 py-2.5 rounded-xl border text-base font-bold transition-colors whitespace-nowrap ${
                  isSpeakerPanelOpen
                    ? 'bg-amber-600/25 border-amber-400 text-amber-200'
                    : 'bg-gray-800/90 hover:bg-gray-700 border-gray-700 text-gray-200 hover:text-white'
                }`}
                title="감지된 출연자 확인·추가·이름/색상 변경"
              >
                <Users className="w-5 h-5 text-amber-400" />
                <span>출연자 {parsedPreview.speakers.length}명</span>
                {parsedPreview.speakers.length > 0 && (
                  <span className="hidden md:flex items-center gap-1 ml-0.5">
                    {parsedPreview.speakers.slice(0, 4).map((sp) => (
                      <span
                        key={sp.key}
                        className="w-2.5 h-2.5 rounded-full"
                        style={{ backgroundColor: sp.colorHex }}
                      />
                    ))}
                  </span>
                )}
                {isSpeakerPanelOpen ? (
                  <ChevronUp className="w-4 h-4" />
                ) : (
                  <ChevronDown className="w-4 h-4" />
                )}
              </button>

              {/* 대본 편집 모드 토글 */}
              <button
                type="button"
                onClick={() => setIsEditingText((v) => !v)}
                className={`flex items-center gap-2 px-4 py-2.5 rounded-xl border text-base font-bold transition-colors whitespace-nowrap ${
                  isEditingText
                    ? 'bg-blue-600/30 border-blue-400 text-blue-200'
                    : 'bg-gray-800/90 hover:bg-gray-700 border-gray-700 text-gray-200 hover:text-white'
                }`}
                title="대본 텍스트 및 색상 직접 수정"
              >
                <Edit3 className="w-5 h-5" />
                <span>{isEditingText ? '미리보기만' : '대본 편집'}</span>
              </button>

              {/* 환경설정 */}
              <button
                type="button"
                onClick={onOpenSettings}
                className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-gray-800/90 hover:bg-gray-700 border border-gray-700 text-gray-200 hover:text-white text-base font-bold transition-colors whitespace-nowrap"
                title="환경설정"
              >
                <Sliders className="w-5 h-5" />
                <span className="hidden xl:inline">설정</span>
              </button>

              {/* 프롬프터 시작 (Primary CTA) */}
              <button
                type="button"
                onClick={handleClickStartPrompter}
                className="flex items-center gap-2.5 px-6 lg:px-7 py-3 bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-500 hover:to-indigo-500 text-white rounded-2xl font-extrabold text-lg shadow-xl shadow-blue-600/30 transition-all transform active:scale-95 whitespace-nowrap"
              >
                <Play className="w-5 h-5 fill-current" />
                <span>프롬프터 시작</span>
              </button>
            </div>
          </header>

          {/* Collapsible Speaker Management Panel (출연자 버튼 클릭 시에만 열림) */}
          {isSpeakerPanelOpen && (
            <div className="px-6 lg:px-8 py-4 bg-[#14161f] border-b border-gray-800 space-y-3 flex-shrink-0">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2.5">
                  <span className="text-sm lg:text-base font-bold text-gray-200 flex items-center gap-2">
                    <Users className="w-5 h-5 text-blue-400" />
                    <span>
                      {parsedPreview.speakers.length > 0
                        ? `감지된 출연자 (${parsedPreview.speakers.length}명 · 클릭해 이름/색상 변경)`
                        : `감지된 출연자 없음 (${activeMinSpeakerCount}회 미만 제외)`}
                    </span>
                  </span>

                  <select
                    aria-label="자동 발표자 인식 최소 등장 횟수"
                    value={activeMinSpeakerCount}
                    onChange={(e) => {
                      if (!activeScript) return;
                      const val = parseInt(e.target.value, 10);
                      if (Number.isFinite(val) && val >= 1) {
                        onUpdateScript(activeScript.id, { minSpeakerCount: val });
                      }
                    }}
                    className="px-3 py-1.5 rounded-xl bg-gray-900 border border-gray-700 text-sm font-semibold text-gray-200 focus:outline-none focus:border-blue-500 cursor-pointer"
                  >
                    <option value={10}>10회 이상 (기본)</option>
                    <option value={5}>5회 이상</option>
                    <option value={3}>3회 이상</option>
                    <option value={2}>2회 이상</option>
                    <option value={1}>1회 이상</option>
                  </select>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleUnifyAllSpeakerColors}
                    className="flex items-center gap-2 px-4 py-2 rounded-xl bg-amber-600/20 hover:bg-amber-600/35 border border-amber-500/50 text-amber-200 text-sm font-bold transition-all"
                  >
                    <Users className="w-4 h-4 text-amber-400" />
                    <span>출연자 색상 맞추기</span>
                  </button>

                  <button
                    type="button"
                    onClick={handleOpenAddSpeaker}
                    className="flex items-center gap-1.5 px-4 py-2 rounded-xl border border-dashed border-blue-500/70 bg-blue-950/40 hover:bg-blue-900/50 text-blue-200 text-sm font-bold transition-all"
                  >
                    <UserPlus className="w-4 h-4" />
                    <span>출연자 추가</span>
                  </button>

                  {(activeScript?.excludedSpeakers?.length || 0) > 0 && (
                    <button
                      type="button"
                      onClick={handleResetExcludedSpeakers}
                      className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-gray-700 bg-gray-800 hover:bg-gray-700 text-sm font-semibold text-gray-200 transition-colors"
                    >
                      <RotateCcw className="w-4 h-4" />
                      <span>제외 복원 ({activeScript?.excludedSpeakers?.length})</span>
                    </button>
                  )}
                </div>
              </div>

              {/* Speaker Pills */}
              {parsedPreview.speakers.length > 0 && (
                <div className="flex flex-wrap items-center gap-2.5">
                  {parsedPreview.speakers.map((sp) => {
                    const isSelected = editingSpeakerKey === sp.key;
                    return (
                      <button
                        key={sp.key}
                        type="button"
                        onClick={() => handleSelectSpeakerForEdit(sp.key, sp.label)}
                        className={`flex items-center gap-2 px-4 py-1.5 rounded-full border text-sm font-bold transition-all hover:brightness-125 active:scale-95 ${
                          isSelected ? 'ring-2 ring-white/80 brightness-125' : ''
                        }`}
                        style={{
                          color: sp.colorHex,
                          borderColor: isSelected ? sp.colorHex : `${sp.colorHex}77`,
                          backgroundColor: isSelected ? `${sp.colorHex}30` : `${sp.colorHex}18`,
                        }}
                      >
                        <span
                          className="w-3 h-3 rounded-full flex-shrink-0"
                          style={{ backgroundColor: sp.colorHex }}
                        />
                        <span>{sp.label}</span>
                        <span className="text-xs opacity-80">({sp.lineCount}회)</span>
                        <Pencil className="w-3.5 h-3.5 opacity-70" />
                      </button>
                    );
                  })}
                </div>
              )}

              {/* Add Speaker Form */}
              {isAddingSpeaker && (
                <div className="flex flex-wrap items-center gap-3 p-3.5 rounded-2xl bg-[#0e1017] border border-blue-500/50">
                  <span className="text-sm font-bold text-blue-300 flex items-center gap-1.5">
                    <UserPlus className="w-4 h-4" />
                    <span>새 출연자:</span>
                  </span>
                  <input
                    type="text"
                    value={newSpeakerName}
                    onChange={(e) => setNewSpeakerName(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') handleConfirmAddSpeaker();
                      if (e.key === 'Escape') setIsAddingSpeaker(false);
                    }}
                    placeholder="출연자 이름 입력 (예: 김철수, 진행자)"
                    autoFocus
                    className="px-3.5 py-2 bg-[#161822] border border-gray-700 rounded-xl text-sm text-white placeholder-gray-500 focus:outline-none focus:border-blue-500 select-text w-60"
                  />
                  <div className="flex items-center gap-1.5">
                    {FONT_COLOR_PRESETS.map((preset) => (
                      <button
                        key={`add-col-${preset.tag}`}
                        type="button"
                        onClick={() => setNewSpeakerColorTag(preset.tag)}
                        className={`w-6 h-6 rounded-full transition-transform flex items-center justify-center ${
                          newSpeakerColorTag === preset.tag
                            ? 'ring-2 ring-white scale-110'
                            : 'opacity-70 hover:opacity-100'
                        }`}
                        style={{ backgroundColor: preset.hex }}
                        title={preset.label}
                      >
                        {newSpeakerColorTag === preset.tag && (
                          <Check className="w-3.5 h-3.5 text-black stroke-[3]" />
                        )}
                      </button>
                    ))}
                  </div>
                  <button
                    type="button"
                    onClick={handleConfirmAddSpeaker}
                    className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-sm font-bold transition-colors"
                  >
                    추가
                  </button>
                  <button
                    type="button"
                    onClick={() => setIsAddingSpeaker(false)}
                    className="p-2 rounded-xl text-gray-400 hover:text-white hover:bg-gray-800 transition-colors"
                    title="취소"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              )}

              {/* Edit Speaker Form */}
              {editingSpeakerKey &&
                (() => {
                  const targetSpeaker = parsedPreview.speakers.find(
                    (s) => s.key === editingSpeakerKey
                  );
                  if (!targetSpeaker) return null;
                  return (
                    <div className="flex flex-wrap items-center justify-between gap-3 p-3.5 rounded-2xl bg-[#0e1017] border border-gray-700">
                      <div className="flex flex-wrap items-center gap-3">
                        <span className="text-sm font-bold text-gray-200 flex items-center gap-1.5">
                          <Pencil className="w-4 h-4 text-amber-400" />
                          <span>이름 변경:</span>
                        </span>
                        <input
                          type="text"
                          value={editingSpeakerName}
                          onChange={(e) => setEditingSpeakerName(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              handleRenameSpeaker(targetSpeaker.key, targetSpeaker.label);
                            }
                            if (e.key === 'Escape') {
                              setEditingSpeakerKey(null);
                            }
                          }}
                          className="px-3.5 py-2 bg-[#161822] border border-gray-700 rounded-xl text-sm text-white focus:outline-none focus:border-amber-400 select-text w-48"
                        />
                        <button
                          type="button"
                          onClick={() =>
                            handleRenameSpeaker(targetSpeaker.key, targetSpeaker.label)
                          }
                          className="px-4 py-2 rounded-xl bg-amber-600/30 hover:bg-amber-600/50 border border-amber-500/50 text-amber-200 text-sm font-bold transition-colors"
                        >
                          이름 적용
                        </button>

                        <span className="text-gray-700">|</span>

                        <span className="text-sm font-semibold text-gray-300">색상:</span>
                        <div className="flex items-center gap-1.5">
                          {FONT_COLOR_PRESETS.map((preset) => {
                            const isCurrent = targetSpeaker.colorTag === preset.tag;
                            return (
                              <button
                                key={`edit-col-${preset.tag}`}
                                type="button"
                                onClick={() =>
                                  handleSetSpeakerColor(
                                    targetSpeaker.key,
                                    targetSpeaker.label,
                                    preset.tag
                                  )
                                }
                                className={`w-6 h-6 rounded-full transition-transform flex items-center justify-center ${
                                  isCurrent
                                    ? 'ring-2 ring-white scale-110'
                                    : 'opacity-70 hover:opacity-100'
                                }`}
                                style={{ backgroundColor: preset.hex }}
                                title={`${preset.label} 색상으로 변경`}
                              >
                                {isCurrent && (
                                  <Check className="w-3.5 h-3.5 text-black stroke-[3]" />
                                )}
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() =>
                            handleRemoveSpeaker(targetSpeaker.key, targetSpeaker.label)
                          }
                          className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-red-950/50 hover:bg-red-900/60 border border-red-500/50 text-red-200 text-sm font-bold transition-colors"
                        >
                          <Trash2 className="w-4 h-4" />
                          <span>출연자 제외</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingSpeakerKey(null)}
                          className="p-2 rounded-xl text-gray-400 hover:text-white hover:bg-gray-800 transition-colors"
                          title="닫기"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  );
                })()}
            </div>
          )}

          {/* Main Ready Content Area */}
          <main className="flex-1 flex flex-col p-5 lg:p-7 overflow-hidden">
            {!isEditingText ? (
              /* 기본 A안: 깔끔한 컬러 대본 미리보기 단일 화면 */
              <div className="flex-1 max-w-5xl mx-auto w-full bg-black border border-gray-800 rounded-3xl p-7 lg:p-10 overflow-y-auto shadow-2xl">
                {renderPreviewLines(true)}
              </div>
            ) : (
              /* 대본 편집 모드 (필요할 때만 열어 텍스트/색상 직접 편집) */
              <div className="flex-1 flex flex-col overflow-hidden gap-3">
                {/* Color Tag Toolbar */}
                <div className="p-3.5 bg-[#14151c] border border-gray-800 rounded-2xl flex flex-wrap items-center justify-between gap-2.5 flex-shrink-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="flex items-center gap-1.5 text-sm font-bold text-gray-200 mr-1">
                      <Palette className="w-4 h-4 text-amber-400" />
                      <span>줄/단어 색상:</span>
                    </span>
                    {FONT_COLOR_PRESETS.map((preset) => (
                      <button
                        key={preset.tag}
                        type="button"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => handleApplyColor(preset.tag)}
                        className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-gray-900 hover:bg-gray-800 border ${preset.borderClass} text-sm font-bold ${preset.textClass} transition-all active:scale-95`}
                      >
                        <span
                          className="w-3 h-3 rounded-full flex-shrink-0"
                          style={{ backgroundColor: preset.hex }}
                        />
                        <span>{preset.tag}</span>
                      </button>
                    ))}
                    <button
                      type="button"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => handleApplyColor(null)}
                      className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-gray-800 hover:bg-gray-700 border border-gray-700 text-sm font-semibold text-gray-200 transition-all"
                    >
                      <Eraser className="w-4 h-4" />
                      <span>기본색</span>
                    </button>
                  </div>

                  <button
                    type="button"
                    onClick={() => setShowColorPreview((prev) => !prev)}
                    className={`flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl border text-sm font-bold transition-all ${
                      showColorPreview
                        ? 'bg-blue-600/30 border-blue-500 text-blue-200'
                        : 'bg-gray-800 border-gray-700 text-gray-300 hover:text-white'
                    }`}
                  >
                    <Eye className="w-4 h-4" />
                    <span>{showColorPreview ? '미리보기 숨김' : '미리보기 열기'}</span>
                  </button>
                </div>

                {/* Split Textarea + Live Preview */}
                <div className="flex-1 flex gap-5 overflow-hidden">
                  <div className="flex-1 flex flex-col h-full overflow-hidden">
                    <textarea
                      ref={textareaRef}
                      value={activeScript?.content || ''}
                      onChange={(e) =>
                        onUpdateScript(activeScript.id, { content: e.target.value })
                      }
                      placeholder="# 1. 오프닝&#10;[진행자] 안녕하세요, 반갑습니다!&#10;[출연자A] 네, 안녕하세요!"
                      className="flex-1 w-full p-6 bg-[#14151d] border border-gray-800 rounded-3xl text-gray-100 placeholder-gray-600 text-lg leading-relaxed focus:outline-none focus:border-blue-500/80 resize-none font-sans select-text"
                    />
                  </div>

                  {showColorPreview && (
                    <div className="hidden lg:flex flex-1 flex-col h-full overflow-hidden bg-black border border-gray-800 rounded-3xl p-6 overflow-y-auto">
                      {renderPreviewLines(false)}
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* Clean Bottom Status & Secondary Actions Bar */}
            <footer className="mt-4 max-w-5xl mx-auto w-full flex flex-wrap items-center justify-between gap-3 text-sm lg:text-base text-gray-400 flex-shrink-0">
              <div className="flex items-center gap-5">
                <span className="flex items-center gap-2 font-semibold text-gray-300">
                  <FileText className="w-4 h-4 text-gray-500" />
                  <span>{charCount.toLocaleString()}자</span>
                  <span className="text-gray-600">·</span>
                  <span>{wordCount.toLocaleString()}단어</span>
                </span>
                <span className="flex items-center gap-2 font-bold text-blue-400">
                  <Clock className="w-4 h-4" />
                  <span>예상 약 {estimatedMinutes}분</span>
                </span>
                <span className="hidden sm:flex items-center gap-1.5 text-gray-400">
                  <Mic
                    className={`w-4 h-4 ${
                      settings.voiceTracking ? 'text-emerald-400' : 'text-gray-500'
                    }`}
                  />
                  <span>{settings.voiceTracking ? '음성 동조 ON' : '수동 스크롤'}</span>
                </span>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={onOpenCloudFileLibrary}
                  className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-blue-600/20 hover:bg-blue-600/35 border border-blue-500/50 text-blue-200 text-sm font-bold transition-colors"
                >
                  <CloudDownload className="w-4 h-4" />
                  <span>클라우드 파일함</span>
                </button>
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-gray-800/80 hover:bg-gray-700 text-gray-200 text-sm font-semibold transition-colors"
                >
                  <Upload className="w-4 h-4" />
                  <span>다른 파일</span>
                </button>
                <button
                  type="button"
                  onClick={handleFileDownload}
                  className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-gray-800/80 hover:bg-gray-700 text-gray-200 text-sm font-semibold transition-colors"
                >
                  <Download className="w-4 h-4" />
                  <span>저장(.txt)</span>
                </button>
                <button
                  type="button"
                  onClick={() => onOpenCloudSync('share')}
                  className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-gray-800/80 hover:bg-gray-700 text-gray-200 text-sm font-semibold transition-colors"
                >
                  <Link2 className="w-4 h-4" />
                  <span>공유</span>
                </button>
                <button
                  type="button"
                  onClick={() => onOpenCloudSync('cloud')}
                  className={`flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-sm font-semibold transition-colors ${
                    cloudConfig.token
                      ? 'bg-emerald-950/50 hover:bg-emerald-900/60 text-emerald-200 border border-emerald-600/40'
                      : 'bg-gray-800/80 hover:bg-gray-700 text-gray-200'
                  }`}
                >
                  <Cloud className="w-4 h-4" />
                  <span>동기화</span>
                </button>
              </div>
            </footer>
          </main>
        </div>
      )}
    </div>
  );
};
