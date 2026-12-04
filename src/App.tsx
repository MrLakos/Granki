import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUp,
  BarChart3,
  Download,
  Eye,
  FileText,
  Filter,
  List,
  Loader2,
  Pause,
  Play,
  RotateCcw,
  Save,
  Sparkles,
  Upload,
} from 'lucide-react';
import {
  DEFAULT_PROOFREAD_SETTINGS,
  ManuscriptDocument,
  ManuscriptParagraph,
  ProofreadSettings,
  TokenUsageStats,
  stripInlineTags,
} from './shared/types';
import { DiffParagraph, ManuscriptViewMode } from './components/DiffParagraph';
import { TypographySummaryBar } from './components/TypographySummaryBar';
import { InspectorSidebar } from './components/InspectorSidebar';
import { UploadStage } from './components/UploadStage';
import { ManuscriptNavigator } from './components/ManuscriptNavigator';

function formatDuration(ms: number): string {
  const totalSec = Math.max(0, Math.round(ms / 1000));
  const hours = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  if (hours > 0) return `${hours} ч ${mins} мин`;
  if (mins > 0) return `${mins} мин ${secs} сек`;
  return `${secs} сек`;
}

export default function App() {
  const [doc, setDoc] = useState<ManuscriptDocument | null>(null);
  const [settings, setSettings] = useState<ProofreadSettings>(DEFAULT_PROOFREAD_SETTINGS);
  const [viewMode, setViewMode] = useState<ManuscriptViewMode>('diff');
  const [showInvisibles, setShowInvisibles] = useState(true);
  const [onlyChanged, setOnlyChanged] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedParagraphId, setSelectedParagraphId] = useState<string | null>(null);
  const [windowRange, setWindowRange] = useState<{ start: number; end: number }>({
    start: 0,
    end: 80,
  });
  const [showNavigator, setShowNavigator] = useState(true);
  const [pendingScrollId, setPendingScrollId] = useState<string | null>(null);
  const [showBackToTop, setShowBackToTop] = useState(false);

  const [isUploading, setIsUploading] = useState(false);
  const [isProofreading, setIsProofreading] = useState(false);
  const [isPausing, setIsPausing] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [progressInfo, setProgressInfo] = useState<{
    processed: number;
    total: number;
    elapsedMs: number;
    estimatedRemainingMs: number;
  } | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [showGuide, setShowGuide] = useState(false);
  const projectInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const onScroll = () => {
      setShowBackToTop(window.scrollY > 450);
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  const handleUploadFile = async (file: File) => {
    setIsUploading(true);
    setErrorMsg(null);
    try {
      const formData = new FormData();
      formData.append('file', file);
      formData.append('settings', JSON.stringify(settings));

      const res = await fetch('/api/manuscript/upload', {
        method: 'POST',
        body: formData,
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Не удалось загрузить файл DOCX.');
      }
      setDoc(data);
      setWindowRange({ start: 0, end: 80 });
      setSelectedParagraphId(data.paragraphs[0]?.id ?? null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Ошибка загрузки файла.');
    } finally {
      setIsUploading(false);
    }
  };

  const handleLoadProject = async (file: File) => {
    setIsUploading(true);
    setErrorMsg(null);
    try {
      const formData = new FormData();
      formData.append('file', file);

      const res = await fetch('/api/manuscript/project/load', {
        method: 'POST',
        body: formData,
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Не удалось открыть файл проекта.');
      }
      setDoc(data);
      setSettings(data.settings);
      setShowGuide(false);
      setWindowRange({ start: 0, end: 80 });
      setSelectedParagraphId(data.paragraphs[0]?.id ?? null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Ошибка загрузки проекта.');
    } finally {
      setIsUploading(false);
    }
  };

  const handleLoadSample = async () => {
    setIsUploading(true);
    setErrorMsg(null);
    try {
      const res = await fetch('/api/manuscript/sample', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ settings }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Не удалось открыть пример.');
      setDoc(data);
      setShowGuide(false);
      setWindowRange({ start: 0, end: 80 });
      setSelectedParagraphId(data.paragraphs[0]?.id ?? null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Ошибка загрузки примера.');
    } finally {
      setIsUploading(false);
    }
  };

  const handleUpdateSettings = async (
    nextSettings: ProofreadSettings,
    retypograph = false
  ) => {
    setSettings(nextSettings);
    if (!doc) return;

    if (retypograph) {
      try {
        const res = await fetch('/api/manuscript/retypograph', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            sessionId: doc.sessionId,
            settings: nextSettings,
          }),
        });
        if (res.ok) {
          const updated: ManuscriptDocument = await res.json();
          setDoc(updated);
        }
      } catch {
        // ignore transient errors during toggle
      }
    } else {
      setDoc((prev) => (prev ? { ...prev, settings: nextSettings } : prev));
    }
  };

  const handlePauseProofread = async () => {
    if (!doc || !isProofreading || isPausing) return;
    setIsPausing(true);
    try {
      await fetch(`/api/manuscript/${doc.sessionId}/pause`, {
        method: 'POST',
      });
    } catch {
      // ignore
    }
  };

  const handleRunProofread = async (restartFromBeginning = false) => {
    if (!doc || isProofreading) return;
    setIsProofreading(true);
    setIsPausing(false);
    setErrorMsg(null);
    setProgressInfo(null);

    try {
      const res = await fetch('/api/manuscript/proofread', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionId: doc.sessionId,
          settings,
          restartFromBeginning,
        }),
      });

      if (!res.ok || !res.body) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.error || 'Не удалось запустить вычитку рукописи.');
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const events = buffer.split('\n\n');
        buffer = events.pop() ?? '';

        for (const rawEvent of events) {
          const line = rawEvent.trim();
          if (!line.startsWith('data:')) continue;
          const payload = JSON.parse(line.slice(5).trim());

          if (payload.type === 'start') {
            setProgressInfo({
              processed: payload.processedCount ?? 0,
              total: payload.totalParagraphs ?? 0,
              elapsedMs: payload.elapsedMs ?? 0,
              estimatedRemainingMs: 0,
            });
          } else if (payload.type === 'batch_start') {
            const ids = new Set<string>(payload.paragraphIds ?? []);
            setDoc((prev) =>
              prev
                ? {
                    ...prev,
                    paragraphs: prev.paragraphs.map((p) =>
                      ids.has(p.id) ? { ...p, status: 'proofreading' } : p
                    ),
                  }
                : prev
            );
          } else if (payload.type === 'paragraph_done') {
            const updatedPara: ManuscriptParagraph = payload.paragraph;
            const tokenUsage: TokenUsageStats | undefined = payload.tokenUsage;
            const elapsedMs: number = payload.elapsedMs ?? 0;
            setProgressInfo({
              processed: payload.processedCount,
              total: payload.totalParagraphs,
              elapsedMs,
              estimatedRemainingMs: payload.estimatedRemainingMs ?? 0,
            });
            setDoc((prev) =>
              prev
                ? {
                    ...prev,
                    tokenUsage: tokenUsage ?? prev.tokenUsage,
                    proofreadingElapsedMs: elapsedMs,
                    paragraphs: prev.paragraphs.map((p) =>
                      p.id === updatedPara.id ? updatedPara : p
                    ),
                  }
                : prev
            );
          } else if (payload.type === 'paused') {
            setDoc(payload.doc);
          } else if (payload.type === 'done') {
            setDoc(payload.doc);
          } else if (payload.type === 'error') {
            if (payload.doc) {
              setDoc(payload.doc);
            }
            throw new Error(payload.error || 'Ошибка корректуры.');
          }
        }
      }
    } catch (err) {
      setDoc((prev) =>
        prev
          ? {
              ...prev,
              paragraphs: prev.paragraphs.map((p) =>
                p.status === 'proofreading' ? { ...p, status: 'typographed' } : p
              ),
            }
          : prev
      );
      setErrorMsg(
        err instanceof Error ? err.message : 'Ошибка при литературной вычитке.'
      );
    } finally {
      setIsProofreading(false);
      setIsPausing(false);
      setProgressInfo(null);
    }
  };

  const handleToggleEdit = async (
    paragraphId: string,
    editId: string,
    nextStatus: 'accepted' | 'rejected'
  ) => {
    if (!doc) return;
    try {
      const res = await fetch(
        `/api/manuscript/${doc.sessionId}/paragraph/${paragraphId}`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ editId, status: nextStatus }),
        }
      );
      if (!res.ok) return;
      const { paragraph } = await res.json();
      setDoc((prev) =>
        prev
          ? {
              ...prev,
              paragraphs: prev.paragraphs.map((p) =>
                p.id === paragraph.id ? paragraph : p
              ),
            }
          : prev
      );
    } catch {
      // ignore network error
    }
  };

  const handleSaveManualText = async (paragraphId: string, manualText: string) => {
    if (!doc) return;
    try {
      const res = await fetch(
        `/api/manuscript/${doc.sessionId}/paragraph/${paragraphId}`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ manualText }),
        }
      );
      if (!res.ok) return;
      const { paragraph } = await res.json();
      setDoc((prev) =>
        prev
          ? {
              ...prev,
              paragraphs: prev.paragraphs.map((p) =>
                p.id === paragraph.id ? paragraph : p
              ),
            }
          : prev
      );
    } catch {
      // ignore
    }
  };

  const handleBulkEdits = async (
    status: 'accepted' | 'rejected',
    source: 'all' | 'ai' | 'typographer' = 'all'
  ) => {
    if (!doc) return;
    try {
      const res = await fetch(`/api/manuscript/${doc.sessionId}/bulk-edits`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status, source }),
      });
      if (!res.ok) return;
      const { doc: updatedDoc } = await res.json();
      setDoc(updatedDoc);
    } catch {
      // ignore
    }
  };

  const handleExportDocx = async () => {
    if (!doc || isExporting) return;
    setIsExporting(true);
    setErrorMsg(null);
    try {
      const res = await fetch(`/api/manuscript/${doc.sessionId}/export`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ settings }),
      });
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.error || 'Не удалось собрать DOCX.');
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      const baseName = doc.fileName.replace(/\.docx$/i, '');
      const suffix = doc.proofreadCompleted ? 'вычитано' : 'типографика';
      a.href = url;
      a.download = `${baseName}_${suffix}.docx`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Ошибка скачивания DOCX.');
    } finally {
      setIsExporting(false);
    }
  };

  const triggerDownload = async (url: string, fallbackName: string) => {
    setErrorMsg(null);
    try {
      const res = await fetch(url);
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.error || 'Не удалось скачать файл.');
      }
      const blob = await res.blob();
      const blobUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = blobUrl;
      a.download = fallbackName;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(blobUrl);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Ошибка при выгрузке файла.');
    }
  };

  const handleExportStyle = (format: 'docx' | 'md') => {
    if (!doc) return;
    const baseName = doc.fileName.replace(/\.docx$/i, '');
    triggerDownload(
      `/api/manuscript/${doc.sessionId}/style-export?format=${format}`,
      `${baseName}_стиль.${format}`
    );
  };

  const handleExportReport = (format: 'docx' | 'md') => {
    if (!doc) return;
    const baseName = doc.fileName.replace(/\.docx$/i, '');
    triggerDownload(
      `/api/manuscript/${doc.sessionId}/report-export?format=${format}`,
      `${baseName}_отчет.${format}`
    );
  };

  const handleSaveProject = () => {
    if (!doc) return;
    const baseName = doc.fileName.replace(/\.docx$/i, '');
    triggerDownload(
      `/api/manuscript/${doc.sessionId}/project`,
      `${baseName}.granki.json`
    );
  };

  const visibleParagraphs = useMemo(() => {
    if (!doc) return [];
    const q = searchQuery.trim().toLowerCase();
    return doc.paragraphs.filter((p) => {
      if (onlyChanged) {
        const changed =
          stripInlineTags(p.originalText) !== stripInlineTags(p.finalText) ||
          p.isBlankRedundant ||
          p.preservedStyleNotes.length > 0;
        if (!changed) return false;
      }
      if (q) {
        const hay = (
          stripInlineTags(p.originalText) +
          ' ' +
          stripInlineTags(p.finalText)
        ).toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [doc, onlyChanged, searchQuery]);

  const renderedParagraphs = useMemo(
    () => visibleParagraphs.slice(windowRange.start, windowRange.end),
    [visibleParagraphs, windowRange]
  );

  const jumpToParagraph = useCallback(
    (paragraphId: string) => {
      if (!doc) return;
      const visibleIdx = visibleParagraphs.findIndex((p) => p.id === paragraphId);
      if (visibleIdx !== -1) {
        setWindowRange((prev) => {
          if (visibleIdx >= prev.start && visibleIdx < prev.end) {
            return prev;
          }
          return {
            start: Math.max(0, visibleIdx - 12),
            end: visibleIdx + 68,
          };
        });
      } else {
        const fullIdx = doc.paragraphs.findIndex((p) => p.id === paragraphId);
        if (fullIdx === -1) return;
        setOnlyChanged(false);
        setSearchQuery('');
        setWindowRange({
          start: Math.max(0, fullIdx - 12),
          end: fullIdx + 68,
        });
      }
      setSelectedParagraphId(paragraphId);
      setPendingScrollId(paragraphId);
    },
    [doc, visibleParagraphs]
  );

  useEffect(() => {
    if (!pendingScrollId) return;
    const el = document.getElementById(`para-${pendingScrollId}`);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      setPendingScrollId(null);
    }
  }, [pendingScrollId, renderedParagraphs]);

  const jumpRelativeEdit = useCallback(
    (direction: 'prev' | 'next') => {
      if (!doc || doc.paragraphs.length === 0) return;
      const isEdited = (p: ManuscriptParagraph) =>
        p.edits.length > 0 ||
        stripInlineTags(p.originalText) !== stripInlineTags(p.finalText);

      const editedIndices: number[] = [];
      for (let i = 0; i < doc.paragraphs.length; i++) {
        if (isEdited(doc.paragraphs[i])) {
          editedIndices.push(i);
        }
      }
      if (editedIndices.length === 0) return;

      const currentIdx = selectedParagraphId
        ? doc.paragraphs.findIndex((p) => p.id === selectedParagraphId)
        : -1;

      let targetIdx: number;
      if (direction === 'next') {
        targetIdx =
          editedIndices.find((idx) => idx > currentIdx) ?? editedIndices[0];
      } else {
        const prevCandidates = editedIndices.filter((idx) => idx < currentIdx);
        targetIdx =
          prevCandidates.length > 0
            ? prevCandidates[prevCandidates.length - 1]
            : editedIndices[editedIndices.length - 1];
      }
      const target = doc.paragraphs[targetIdx];
      if (target) {
        jumpToParagraph(target.id);
      }
    },
    [doc, selectedParagraphId, jumpToParagraph]
  );

  const totalAcceptedEdits = useMemo(() => {
    if (!doc) return 0;
    return doc.paragraphs.reduce(
      (acc, p) => acc + p.edits.filter((e) => e.status === 'accepted').length,
      0
    );
  }, [doc]);

  const totalStyleNotes = useMemo(() => {
    if (!doc) return 0;
    return doc.paragraphs.reduce((acc, p) => acc + p.preservedStyleNotes.length, 0);
  }, [doc]);

  const proofreadCounts = useMemo(() => {
    if (!doc) return { done: 0, total: 0 };
    const nonEmpty = doc.paragraphs.filter(
      (p) =>
        p.role !== 'empty' &&
        p.role !== 'scene_break' &&
        stripInlineTags(p.typographedText).trim().length > 0
    );
    const done = nonEmpty.filter((p) => p.status === 'done').length;
    return { done, total: nonEmpty.length };
  }, [doc]);

  const isPausedMidBook =
    !isProofreading &&
    !doc?.proofreadCompleted &&
    proofreadCounts.done > 0 &&
    proofreadCounts.done < proofreadCounts.total;

  return (
    <div className="min-h-screen flex flex-col bg-[#F7F8FA] text-[#14181F]">
      {/* Top Bar Contract: 3 zones separated by gap-8 */}
      <header className="sticky top-0 z-30 bg-white/95 backdrop-blur-xs border-b border-slate-200">
        <div className="max-w-[1440px] mx-auto px-6 h-16 flex items-center justify-between gap-8">
          {/* Zone 1: Single text element wordmark */}
          <button
            type="button"
            onClick={() => {
              setDoc(null);
              setShowGuide(false);
              setErrorMsg(null);
            }}
            className="text-xl font-editorial font-semibold tracking-tight text-[#14181F] whitespace-nowrap shrink-0 cursor-pointer"
          >
            Гранки
          </button>

          {/* Zone 2: Clean single-line text nav links */}
          <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-600">
            <button
              type="button"
              onClick={() => setShowGuide(false)}
              className={`hover:text-[#14181F] transition-colors whitespace-nowrap shrink-0 ${
                !showGuide ? 'text-[#14181F]' : ''
              }`}
            >
              Рабочий стол
            </button>
            <button
              type="button"
              onClick={() => setShowGuide(true)}
              className={`hover:text-[#14181F] transition-colors whitespace-nowrap shrink-0 ${
                showGuide ? 'text-[#14181F]' : ''
              }`}
            >
              Памятка вёрстки
            </button>
            <button
              type="button"
              onClick={() => projectInputRef.current?.click()}
              className="hover:text-[#14181F] transition-colors whitespace-nowrap shrink-0"
            >
              Открыть проект
            </button>
            {doc && (
              <button
                type="button"
                onClick={() => {
                  setDoc(null);
                  setShowGuide(false);
                  setErrorMsg(null);
                }}
                className="hover:text-[#14181F] transition-colors whitespace-nowrap shrink-0"
              >
                Новый файл
              </button>
            )}
          </nav>
          <input
            ref={projectInputRef}
            type="file"
            accept=".json,.granki,application/json"
            className="hidden"
            onChange={(e) => {
              if (e.target.files && e.target.files[0]) {
                handleLoadProject(e.target.files[0]);
                e.target.value = '';
              }
            }}
          />

          {/* Zone 3: 1 Primary Action */}
          <div className="flex items-center shrink-0">
            {doc && !showGuide ? (
              <button
                type="button"
                onClick={handleExportDocx}
                disabled={isExporting}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-[#14181F] hover:bg-slate-800 disabled:opacity-60 rounded-md transition-colors whitespace-nowrap shrink-0"
              >
                {isExporting ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Download className="w-3.5 h-3.5" />
                )}
                Скачать DOCX
              </button>
            ) : (
              <button
                type="button"
                onClick={handleLoadSample}
                disabled={isUploading}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-[#14181F] hover:bg-slate-800 disabled:opacity-60 rounded-md transition-colors whitespace-nowrap shrink-0"
              >
                <Upload className="w-3.5 h-3.5" />
                Проверить пример
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Main Workspace or Guide */}
      {showGuide ? (
        <main className="max-w-[960px] mx-auto px-6 py-10 space-y-8">
          <div className="space-y-2">
            <h1 className="text-3xl font-semibold text-[#14181F]">
              Правила литературной корректуры и типографики
            </h1>
            <p className="text-sm text-slate-600">
              Стандарты, по которым «Гранки» подготавливают рукопись к изданию и экспорту в DOCX.
            </p>
          </div>

          <div className="bg-white border border-slate-200 rounded-lg p-6 space-y-4">
            <h2 className="text-lg font-semibold text-[#14181F]">
              Порядок работы и когда скачивать DOCX
            </h2>
            <ol className="space-y-2.5 text-sm text-slate-600 leading-relaxed list-decimal list-inside">
              <li>
                <strong className="text-[#14181F]">Шаг 1 (автоматически при загрузке):</strong> выполняется детерминированная типографика и чистка оформления — «ёлочки», тире, многоточия, спецсимволы, неразрывные пробелы, удаление ручных отступов и лишних пустых строк. Если вам нужна только типографика без правки текста, кнопку «Скачать DOCX» можно нажимать сразу: файл сохранится с суффиксом <code className="font-mono text-xs bg-slate-100 px-1 py-0.5 rounded-xs">_типографика.docx</code>.
              </li>
              <li>
                <strong className="text-[#14181F]">Шаг 2 (кнопка «Проверить орфографию и пунктуацию»):</strong> литературный ИИ-корректор вычитывает рукопись абзац за абзацем, исправляет опечатки, запятые и грамматику, но бережно оставляет речь героев и авторский слог, занося их во вкладку «Стиль».
              </li>
              <li>
                <strong className="text-[#14181F]">Шаг 3 (проверка и выгрузка):</strong> примите или отклоните отдельные правки, затем нажмите «Скачать DOCX» — готовый документ сохранится с суффиксом <code className="font-mono text-xs bg-slate-100 px-1 py-0.5 rounded-xs">_вычитано.docx</code>.
              </li>
            </ol>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <div className="bg-white border border-slate-200 rounded-lg p-6 space-y-2.5">
              <h2 className="text-lg font-semibold text-[#14181F]">
                1. Кавычки и тире
              </h2>
              <p className="text-sm text-slate-600 leading-relaxed">
                Внешние прямые и английские кавычки заменяются на «ёлочки», вложенные — на „лапки“. Дефис в диалогах и между частями предложения заменяется на длинное тире (—) с неразрывным пробелом, а в числовых диапазонах (1941–1945) — на короткое тире (–).
              </p>
            </div>
            <div className="bg-white border border-slate-200 rounded-lg p-6 space-y-2.5">
              <h2 className="text-lg font-semibold text-[#14181F]">
                2. Неразрывные пробелы и спецзнаки
              </h2>
              <p className="text-sm text-slate-600 leading-relaxed">
                Одно- и двухбуквенные предлоги, союзы, частицы (бы, же, ли), инициалы перед фамилией (А. С. Пушкин), единицы измерения и знак № привязываются неразрывным пробелом. Три точки становятся многоточием (…), (c) — знаком ©.
              </p>
            </div>
            <div className="bg-white border border-slate-200 rounded-lg p-6 space-y-2.5">
              <h2 className="text-lg font-semibold text-[#14181F]">
                3. Сохранение авторского стиля
              </h2>
              <p className="text-sm text-slate-600 leading-relaxed">
                Литературный корректор исправляет опечатки, пунктуацию и грамматику, но намеренно не трогает диалектизмы, характерную речь персонажей, авторские неологизмы и защищённые имена из вашего словаря.
              </p>
            </div>
            <div className="bg-white border border-slate-200 rounded-lg p-6 space-y-2.5">
              <h2 className="text-lg font-semibold text-[#14181F]">
                4. Структура и сборка DOCX
              </h2>
              <p className="text-sm text-slate-600 leading-relaxed">
                Убираются пробелы, поставленные вручную вместо красной строки, схлопываются лишние пустые строки, центрируются отбивки (* * *). Можно выбрать издательский книжный макет или точечное обновление XML исходного файла.
              </p>
            </div>
          </div>

          <div>
            <button
              type="button"
              onClick={() => setShowGuide(false)}
              className="px-4 py-2 text-sm font-semibold text-white bg-[#14181F] rounded-md hover:bg-slate-800"
            >
              Вернуться к рабочему столу
            </button>
          </div>
        </main>
      ) : !doc ? (
        <UploadStage
          isUploading={isUploading}
          error={errorMsg}
          onUploadFile={handleUploadFile}
          onLoadProject={handleLoadProject}
          onLoadSample={handleLoadSample}
        />
      ) : (
        <main className="max-w-[1440px] w-full mx-auto px-6 py-6 space-y-5 flex-1">
          {/* Document Header & Actions */}
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div className="space-y-1 min-w-0">
              <div className="flex items-center gap-2.5">
                <FileText className="w-5 h-5 text-[#B91C1C] shrink-0" />
                <h1 className="text-2xl font-semibold text-[#14181F] truncate">
                  {doc.fileName}
                </h1>
              </div>
              {/* Zero-pill inline metadata */}
              <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 tabular-nums">
                <span>{doc.totalParagraphs} абзацев</span>
                <span aria-hidden="true">·</span>
                <span>{doc.wordCount.toLocaleString('ru-RU')} слов</span>
                <span aria-hidden="true">·</span>
                <span>{totalAcceptedEdits.toLocaleString('ru-RU')} принятых правок</span>
                <span aria-hidden="true">·</span>
                <span>{totalStyleNotes} авторских приёмов</span>
                {doc.tokenUsage && doc.tokenUsage.totalTokens > 0 && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="text-slate-700 font-medium">
                      Токены: {doc.tokenUsage.totalTokens.toLocaleString('ru-RU')}
                    </span>
                  </>
                )}
              </div>
            </div>

            {/* Project, Report & Proofread Controls */}
            <div className="flex flex-wrap items-center gap-2.5 shrink-0">
              <button
                type="button"
                onClick={handleSaveProject}
                title="Сохранить весь прогресс, правки и стиль в файл .granki.json для продолжения позже"
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:border-slate-300 rounded-md transition-colors whitespace-nowrap shrink-0"
              >
                <Save className="w-3.5 h-3.5 text-slate-600" />
                Сохранить проект
              </button>

              <button
                type="button"
                onClick={() => handleExportReport('docx')}
                title="Выгрузить сводный отчёт со статистикой правок, токенов и времени"
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:border-slate-300 rounded-md transition-colors whitespace-nowrap shrink-0"
              >
                <BarChart3 className="w-3.5 h-3.5 text-slate-600" />
                Отчёт (.docx)
              </button>

              {isProofreading ? (
                <button
                  type="button"
                  onClick={handlePauseProofread}
                  disabled={isPausing}
                  className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-[#14181F] bg-amber-100 hover:bg-amber-200 border border-amber-300 disabled:opacity-60 rounded-md transition-colors whitespace-nowrap shrink-0"
                >
                  {isPausing ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Pause className="w-3.5 h-3.5" />
                  )}
                  {isPausing ? 'Пауза после блока…' : 'Пауза'}
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={() => handleRunProofread(false)}
                    className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-[#B91C1C] hover:bg-[#991B1B] rounded-md transition-colors whitespace-nowrap shrink-0"
                  >
                    {isPausedMidBook ? (
                      <Play className="w-3.5 h-3.5" />
                    ) : (
                      <Sparkles className="w-4 h-4" />
                    )}
                    {isPausedMidBook
                      ? `Продолжить вычитку (${proofreadCounts.done}/${proofreadCounts.total})`
                      : doc.proofreadCompleted
                        ? 'Повторить вычитку'
                        : 'Проверить орфографию и пунктуацию'}
                  </button>

                  {isPausedMidBook && (
                    <button
                      type="button"
                      onClick={() => handleRunProofread(true)}
                      title="Сбросить частичную вычитку и проверить книгу заново"
                      className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-600 bg-white border border-slate-200 hover:border-slate-300 rounded-md whitespace-nowrap shrink-0"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      Сначала
                    </button>
                  )}
                </>
              )}
            </div>
          </div>

          {/* Live Proofreading Progress, ETA & Token Meter */}
          {(isProofreading ||
            isPausedMidBook ||
            (doc.tokenUsage && doc.tokenUsage.totalTokens > 0)) && (
            <div className="bg-white border border-slate-200 rounded-lg px-4 py-3 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
                <div className="flex flex-wrap items-center gap-2.5 text-slate-700 tabular-nums">
                  <span className="font-semibold text-[#14181F]">
                    {isProofreading
                      ? `Вычитано ${progressInfo?.processed ?? proofreadCounts.done} из ${progressInfo?.total ?? proofreadCounts.total} абзацев`
                      : doc.proofreadCompleted
                        ? `Вычитка завершена (${proofreadCounts.done} из ${proofreadCounts.total} абзацев)`
                        : `На паузе: вычитано ${proofreadCounts.done} из ${proofreadCounts.total} абзацев`}
                  </span>
                  <span aria-hidden="true" className="text-slate-300">·</span>
                  <span className="text-slate-500">
                    Прошло: {formatDuration(progressInfo?.elapsedMs ?? doc.proofreadingElapsedMs ?? 0)}
                  </span>
                  {isProofreading && (
                    <>
                      <span aria-hidden="true" className="text-slate-300">·</span>
                      <span className="text-[#B91C1C] font-medium">
                        {progressInfo && progressInfo.estimatedRemainingMs > 0
                          ? `Осталось ~${formatDuration(progressInfo.estimatedRemainingMs)}`
                          : 'Оценка времени после 1-го блока…'}
                      </span>
                    </>
                  )}
                </div>

                {doc.tokenUsage && doc.tokenUsage.totalTokens > 0 && (
                  <div className="text-xs text-slate-600 tabular-nums font-mono">
                    Всего {doc.tokenUsage.totalTokens.toLocaleString('ru-RU')} ток.{' '}
                    <span className="text-slate-400">
                      (вход {doc.tokenUsage.promptTokens.toLocaleString('ru-RU')} · выход{' '}
                      {doc.tokenUsage.outputTokens.toLocaleString('ru-RU')}
                      {doc.tokenUsage.thinkingTokens > 0
                        ? ` · размышл. ${doc.tokenUsage.thinkingTokens.toLocaleString('ru-RU')}`
                        : ''}
                      )
                    </span>
                  </div>
                )}
              </div>

              {proofreadCounts.total > 0 && (
                <div className="w-full h-1.5 bg-slate-100 rounded-full overflow-hidden">
                  <div
                    className={`h-full transition-all duration-300 ${
                      doc.proofreadCompleted
                        ? 'bg-emerald-600'
                        : isProofreading
                          ? 'bg-[#B91C1C]'
                          : 'bg-amber-500'
                    }`}
                    style={{
                      width: `${Math.min(
                        100,
                        Math.round(
                          ((progressInfo?.processed ?? proofreadCounts.done) /
                            (progressInfo?.total || proofreadCounts.total)) *
                            100
                        )
                      )}%`,
                    }}
                  />
                </div>
              )}
            </div>
          )}

          {/* 3-Step Workflow Strip */}
          <div className="grid grid-cols-1 md:grid-cols-3 border border-slate-200 rounded-lg bg-white divide-y md:divide-y-0 md:divide-x divide-slate-200 text-xs">
            <div className="px-4 py-2.5 flex items-start justify-between gap-3">
              <div>
                <div className="font-semibold text-[#14181F]">01. Типографика и оформление</div>
                <div className="text-slate-500 mt-0.5">
                  Выполнено при загрузке: кавычки, тире, пробелы, отступы
                </div>
              </div>
              <span className="text-emerald-700 font-medium whitespace-nowrap shrink-0">
                Готово
              </span>
            </div>

            <div className="px-4 py-2.5 flex items-start justify-between gap-3">
              <div>
                <div className="font-semibold text-[#14181F]">02. Орфография и пунктуация</div>
                <div className="text-slate-500 mt-0.5">
                  ИИ-вычитка с сохранением речи героев и слога автора
                </div>
              </div>
              <span
                className={`font-medium whitespace-nowrap shrink-0 ${
                  doc.proofreadCompleted
                    ? 'text-emerald-700'
                    : isProofreading
                      ? 'text-[#B91C1C]'
                      : 'text-amber-700'
                }`}
              >
                {doc.proofreadCompleted
                  ? 'Вычитано'
                  : isProofreading
                    ? 'В процессе…'
                    : isPausedMidBook
                      ? 'На паузе'
                      : 'Ожидает запуска'}
              </span>
            </div>

            <div className="px-4 py-2.5 flex items-start justify-between gap-3">
              <div>
                <div className="font-semibold text-[#14181F]">03. Выгрузка в DOCX</div>
                <div className="text-slate-500 mt-0.5">
                  {doc.proofreadCompleted
                    ? 'Кнопка «Скачать DOCX» сохранит файл с суффиксом _вычитано'
                    : 'Сейчас скачается файл _типографика (без полной вычитки)'}
                </div>
              </div>
              <button
                type="button"
                onClick={handleExportDocx}
                disabled={isExporting}
                className="text-[#14181F] font-semibold underline underline-offset-4 hover:text-[#B91C1C] whitespace-nowrap shrink-0"
              >
                Скачать
              </button>
            </div>
          </div>

          {errorMsg && (
            <div className="px-4 py-3 rounded-md border border-red-200 bg-red-50 text-xs text-[#B91C1C] flex flex-wrap items-center justify-between gap-3">
              <span>{errorMsg}</span>
              <button
                type="button"
                onClick={() => handleRunProofread(false)}
                disabled={isProofreading}
                className="px-3 py-1.5 rounded-sm bg-[#B91C1C] text-white font-medium hover:bg-[#991B1B] whitespace-nowrap shrink-0"
              >
                {isPausedMidBook ? 'Продолжить вычитку' : 'Повторить вычитку'}
              </button>
            </div>
          )}

          {/* Typography KPI Row */}
          <TypographySummaryBar stats={doc.typographyStats} />

          {/* Workspace Toolbar */}
          <div className="flex flex-wrap items-center justify-between gap-3 bg-white border border-slate-200 rounded-lg px-4 py-2.5">
            {/* View Mode Segmented Control */}
            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-md">
              <button
                type="button"
                onClick={() => setViewMode('diff')}
                className={`px-3 py-1 text-xs font-medium rounded-sm transition-colors whitespace-nowrap shrink-0 ${
                  viewMode === 'diff'
                    ? 'bg-white text-[#14181F] shadow-2xs'
                    : 'text-slate-600 hover:text-[#14181F]'
                }`}
              >
                Правки в тексте
              </button>
              <button
                type="button"
                onClick={() => setViewMode('split')}
                className={`px-3 py-1 text-xs font-medium rounded-sm transition-colors whitespace-nowrap shrink-0 ${
                  viewMode === 'split'
                    ? 'bg-white text-[#14181F] shadow-2xs'
                    : 'text-slate-600 hover:text-[#14181F]'
                }`}
              >
                Было / Стало
              </button>
              <button
                type="button"
                onClick={() => setViewMode('clean')}
                className={`px-3 py-1 text-xs font-medium rounded-sm transition-colors whitespace-nowrap shrink-0 ${
                  viewMode === 'clean'
                    ? 'bg-white text-[#14181F] shadow-2xs'
                    : 'text-slate-600 hover:text-[#14181F]'
                }`}
              >
                Чистовик
              </button>
            </div>

            {/* Filters, Navigation & Search */}
            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                onClick={() => setShowNavigator((v) => !v)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border transition-colors whitespace-nowrap shrink-0 ${
                  showNavigator
                    ? 'bg-[#14181F] text-white border-[#14181F]'
                    : 'bg-white text-slate-700 border-slate-200 hover:border-slate-300'
                }`}
              >
                <List className="w-3.5 h-3.5" />
                Оглавление
              </button>
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  setWindowRange({ start: 0, end: 80 });
                }}
                placeholder="Поиск по тексту рукописи…"
                className="text-xs px-3 py-1.5 border border-slate-200 rounded-md w-52 focus:outline-none focus:border-[#14181F]"
              />
              <button
                type="button"
                onClick={() => {
                  setOnlyChanged((v) => !v);
                  setWindowRange({ start: 0, end: 80 });
                }}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border transition-colors whitespace-nowrap shrink-0 ${
                  onlyChanged
                    ? 'bg-[#14181F] text-white border-[#14181F]'
                    : 'bg-white text-slate-700 border-slate-200 hover:border-slate-300'
                }`}
              >
                <Filter className="w-3.5 h-3.5" />
                Только с правками
              </button>
              <button
                type="button"
                onClick={() => setShowInvisibles((v) => !v)}
                title="Подсвечивать неразрывные пробелы (°)"
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border transition-colors whitespace-nowrap shrink-0 ${
                  showInvisibles
                    ? 'bg-sky-50 text-sky-900 border-sky-200'
                    : 'bg-white text-slate-700 border-slate-200 hover:border-slate-300'
                }`}
              >
                <Eye className="w-3.5 h-3.5" />
                Неразрывные пробелы
              </button>
            </div>
          </div>

          {/* 3-Column or 2-Column Editorial Workbench: Navigator + Galley Proof + Inspector */}
          <div
            className={`grid grid-cols-1 gap-6 items-start ${
              showNavigator
                ? 'lg:grid-cols-[260px_minmax(0,1fr)_340px]'
                : 'lg:grid-cols-[minmax(0,1fr)_340px]'
            }`}
          >
            {showNavigator && (
              <ManuscriptNavigator
                paragraphs={doc.paragraphs}
                selectedParagraphId={selectedParagraphId}
                onJumpToParagraph={jumpToParagraph}
                onJumpRelativeEdit={jumpRelativeEdit}
              />
            )}

            <section className="min-w-0 space-y-3">
              {visibleParagraphs.length === 0 ? (
                <div className="bg-white border border-slate-200 rounded-lg p-12 text-center text-sm text-slate-500">
                  По текущему фильтру абзацев не найдено.
                </div>
              ) : (
                <>
                  {windowRange.start > 0 && (
                    <div className="pb-1">
                      <button
                        type="button"
                        onClick={() =>
                          setWindowRange((prev) => ({
                            ...prev,
                            start: Math.max(0, prev.start - 80),
                          }))
                        }
                        className="w-full py-2.5 text-xs font-semibold text-slate-700 bg-white border border-slate-200 hover:border-slate-300 rounded-lg tabular-nums"
                      >
                        Показать предыдущие 80 абзацев (скрыто сверху: {windowRange.start})
                      </button>
                    </div>
                  )}

                  {renderedParagraphs.map((para) => (
                    <DiffParagraph
                      key={para.id}
                      paragraph={para}
                      viewMode={viewMode}
                      showInvisibles={showInvisibles}
                      isSelected={selectedParagraphId === para.id}
                      isHighlightedActive={para.status === 'proofreading'}
                      onSelect={setSelectedParagraphId}
                      onSaveManualText={handleSaveManualText}
                    />
                  ))}

                  {visibleParagraphs.length > windowRange.end && (
                    <div className="pt-2">
                      <button
                        type="button"
                        onClick={() =>
                          setWindowRange((prev) => ({
                            ...prev,
                            end: prev.end + 80,
                          }))
                        }
                        className="w-full py-2.5 text-xs font-semibold text-slate-700 bg-white border border-slate-200 hover:border-slate-300 rounded-lg tabular-nums"
                      >
                        Показать следующие 80 абзацев (осталось:{' '}
                        {visibleParagraphs.length - windowRange.end})
                      </button>
                    </div>
                  )}
                </>
              )}
            </section>

            <div>
              <InspectorSidebar
                doc={doc}
                selectedParagraphId={selectedParagraphId}
                settings={settings}
                isProofreading={isProofreading}
                onSelectParagraph={jumpToParagraph}
                onToggleEdit={handleToggleEdit}
                onBulkEdits={handleBulkEdits}
                onUpdateSettings={handleUpdateSettings}
                onRunProofread={() => handleRunProofread(false)}
                onExportStyle={handleExportStyle}
                onExportReport={handleExportReport}
              />
            </div>
          </div>
        </main>
      )}

      {showBackToTop && (
        <button
          type="button"
          onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}
          title="Вернуться в начало страницы"
          className="fixed bottom-5 right-5 z-30 inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-[#14181F] text-white rounded-md shadow-md hover:bg-slate-800 transition-opacity"
        >
          <ArrowUp className="w-3.5 h-3.5" />
          Наверх
        </button>
      )}
    </div>
  );
}
