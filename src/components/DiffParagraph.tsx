import React, { useMemo, useState } from 'react';
import { diffWordsWithSpace } from 'diff';
import { Check, Pencil, X } from 'lucide-react';
import { ManuscriptParagraph, ParagraphRole, stripInlineTags } from '../shared/types';

export type ManuscriptViewMode = 'diff' | 'split' | 'clean';

interface DiffParagraphProps {
  paragraph: ManuscriptParagraph;
  viewMode: ManuscriptViewMode;
  showInvisibles: boolean;
  isSelected: boolean;
  isHighlightedActive: boolean;
  onSelect: (id: string) => void;
  onSaveManualText: (id: string, text: string) => void;
}

const ROLE_LABELS: Record<ParagraphRole, string> = {
  title: 'Название',
  heading1: 'Раздел',
  heading2: 'Глава',
  heading3: 'Подзаголовок',
  epigraph: 'Эпиграф',
  dialogue: 'Диалог',
  scene_break: 'Отбивка',
  list_item: 'Список',
  body: 'Абзац',
  empty: 'Пустая строка',
};

function renderTextWithInvisibles(text: string, showInvisibles: boolean): React.ReactNode {
  if (!showInvisibles) return text;
  const parts = text.split('\u00A0');
  if (parts.length === 1) return text;
  return parts.map((part, idx) => (
    <React.Fragment key={idx}>
      {part}
      {idx < parts.length - 1 && (
        <span
          title="Неразрывный пробел"
          className="inline-block px-0.5 mx-[0.5px] rounded-xs bg-sky-100 text-sky-700 font-mono text-[11px] align-baseline select-none"
        >
          °
        </span>
      )}
    </React.Fragment>
  ));
}

export const DiffParagraph: React.FC<DiffParagraphProps> = ({
  paragraph,
  viewMode,
  showInvisibles,
  isSelected,
  isHighlightedActive,
  onSelect,
  onSaveManualText,
}) => {
  const [isEditing, setIsEditing] = useState(false);
  const [draft, setDraft] = useState(stripInlineTags(paragraph.finalText));

  const originalPlain = stripInlineTags(paragraph.originalText);
  const finalPlain = stripInlineTags(paragraph.finalText);
  const hasChanges = originalPlain !== finalPlain;

  const diffParts = useMemo(() => {
    if (!hasChanges) return null;
    return diffWordsWithSpace(originalPlain, finalPlain);
  }, [originalPlain, finalPlain, hasChanges]);

  if (paragraph.role === 'empty') {
    if (viewMode === 'clean' && paragraph.isBlankRedundant) {
      return null;
    }
    return (
      <div
        id={`para-${paragraph.id}`}
        onClick={() => onSelect(paragraph.id)}
        className={`scroll-mt-24 group flex items-center justify-between px-4 py-1.5 rounded-md border text-xs transition-colors cursor-pointer ${
          isSelected
            ? 'border-[#14181F]/25 bg-slate-100/80'
            : 'border-transparent hover:border-slate-200 hover:bg-slate-50/70'
        }`}
      >
        <span className="font-mono text-[11px] text-slate-400 tabular-nums">
          #{paragraph.index + 1} · {ROLE_LABELS.empty}
        </span>
        <span className="text-[11px] text-slate-500">
          {paragraph.isBlankRedundant
            ? 'Лишняя пустая строка — будет удалена при сборке DOCX'
            : 'Разделительный интервал'}
        </span>
      </div>
    );
  }

  const isHeading =
    paragraph.role === 'title' ||
    paragraph.role === 'heading1' ||
    paragraph.role === 'heading2' ||
    paragraph.role === 'heading3';

  const proseClass = [
    'manuscript-prose leading-[1.72] text-[#14181F] break-words',
    paragraph.role === 'title' ? 'text-2xl font-semibold text-center tracking-tight' : '',
    paragraph.role === 'heading1' ? 'text-xl font-semibold text-center' : '',
    paragraph.role === 'heading2' ? 'text-lg font-semibold text-center' : '',
    paragraph.role === 'heading3' ? 'text-base font-semibold' : '',
    paragraph.role === 'epigraph' ? 'text-[15px] italic text-right pl-12 text-slate-700' : '',
    paragraph.role === 'scene_break' ? 'text-base text-center tracking-[0.35em] text-slate-600' : '',
    !isHeading && paragraph.role !== 'epigraph' && paragraph.role !== 'scene_break'
      ? 'text-[16.5px]'
      : '',
  ]
    .filter(Boolean)
    .join(' ');

  const acceptedCount = paragraph.edits.filter((e) => e.status === 'accepted').length;
  const styleNotesCount = paragraph.preservedStyleNotes.length;

  const startEdit = (e: React.MouseEvent) => {
    e.stopPropagation();
    setDraft(finalPlain);
    setIsEditing(true);
  };

  const commitEdit = (e: React.MouseEvent) => {
    e.stopPropagation();
    onSaveManualText(paragraph.id, draft);
    setIsEditing(false);
  };

  const cancelEdit = (e: React.MouseEvent) => {
    e.stopPropagation();
    setIsEditing(false);
  };

  return (
    <article
      id={`para-${paragraph.id}`}
      onClick={() => onSelect(paragraph.id)}
      className={`scroll-mt-24 group relative px-5 py-4 rounded-lg border transition-colors cursor-pointer ${
        isSelected
          ? 'bg-white border-[#14181F]/35 shadow-xs'
          : isHighlightedActive
            ? 'bg-amber-50/40 border-amber-300/70'
            : 'bg-white border-slate-200/80 hover:border-slate-300'
      }`}
    >
      {/* Top quiet metadata row — zero pills */}
      <div className="flex items-center justify-between gap-4 mb-2 text-xs text-slate-500">
        <div className="flex items-center gap-2 min-w-0 truncate">
          <span className="font-mono text-[11px] text-slate-400 tabular-nums">
            #{paragraph.index + 1}
          </span>
          <span aria-hidden="true" className="text-slate-300">
            ·
          </span>
          <span className="font-medium text-slate-600">{ROLE_LABELS[paragraph.role]}</span>
          {paragraph.hasLeadingManualIndent && (
            <>
              <span aria-hidden="true" className="text-slate-300">
                ·
              </span>
              <span className="text-amber-700">убран ручной отступ пробелами</span>
            </>
          )}
          {paragraph.status === 'proofreading' && (
            <>
              <span aria-hidden="true" className="text-slate-300">
                ·
              </span>
              <span className="text-[#B91C1C] font-medium">вычитывается…</span>
            </>
          )}
        </div>

        <div className="flex items-center gap-3 shrink-0">
          {acceptedCount > 0 && (
            <span className="text-emerald-700 tabular-nums font-medium">
              правок: {acceptedCount}
            </span>
          )}
          {styleNotesCount > 0 && (
            <span className="text-amber-800 tabular-nums">
              стиль сохранён: {styleNotesCount}
            </span>
          )}
          {!isEditing && paragraph.role !== 'scene_break' && (
            <button
              type="button"
              onClick={startEdit}
              title="Редактировать абзац вручную"
              className="opacity-0 group-hover:opacity-100 focus:opacity-100 inline-flex items-center gap-1 text-slate-500 hover:text-[#14181F] transition-opacity whitespace-nowrap shrink-0"
            >
              <Pencil className="w-3.5 h-3.5" />
              <span>Править</span>
            </button>
          )}
        </div>
      </div>

      {/* Body content */}
      {isEditing ? (
        <div className="space-y-2.5" onClick={(e) => e.stopPropagation()}>
          <textarea
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            rows={Math.max(3, Math.ceil(draft.length / 80))}
            className="w-full manuscript-prose text-[16px] leading-[1.65] p-3 rounded-md border border-slate-300 bg-slate-50/50 text-[#14181F] focus:outline-none focus:border-[#14181F]"
          />
          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={cancelEdit}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 rounded-md border border-slate-200 bg-white whitespace-nowrap shrink-0"
            >
              <X className="w-3.5 h-3.5" />
              Отмена
            </button>
            <button
              type="button"
              onClick={commitEdit}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-[#14181F] hover:bg-slate-800 rounded-md whitespace-nowrap shrink-0"
            >
              <Check className="w-3.5 h-3.5" />
              Сохранить правку
            </button>
          </div>
        </div>
      ) : viewMode === 'split' ? (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-5 pt-1">
          <div className="pr-2 md:border-r md:border-slate-100">
            <div className="text-[11px] font-medium text-slate-400 mb-1">Исходник</div>
            <p className={`${proseClass} text-slate-600`}>
              {originalPlain}
            </p>
          </div>
          <div>
            <div className="text-[11px] font-medium text-emerald-700 mb-1">Вычитано</div>
            <p className={proseClass}>
              {renderTextWithInvisibles(finalPlain, showInvisibles)}
            </p>
          </div>
        </div>
      ) : viewMode === 'clean' ? (
        <p className={proseClass}>
          {renderTextWithInvisibles(finalPlain, showInvisibles)}
        </p>
      ) : (
        <p className={proseClass}>
          {diffParts ? (
            diffParts.map((part, idx) => {
              if (part.removed) {
                const displayRemoved =
                  showInvisibles && /^[ \t]+$/.test(part.value)
                    ? part.value.replace(/ /g, '·').replace(/\t/g, '→')
                    : part.value;
                return (
                  <del
                    key={idx}
                    className="bg-red-50 text-[#B91C1C] line-through decoration-[#B91C1C]/70 px-0.5 rounded-xs mx-[0.5px]"
                  >
                    {displayRemoved}
                  </del>
                );
              }
              if (part.added) {
                return (
                  <ins
                    key={idx}
                    className="no-underline bg-emerald-50 text-emerald-900 border-b border-emerald-400/70 px-0.5 rounded-xs mx-[0.5px]"
                  >
                    {renderTextWithInvisibles(part.value, showInvisibles)}
                  </ins>
                );
              }
              return (
                <React.Fragment key={idx}>
                  {renderTextWithInvisibles(part.value, showInvisibles)}
                </React.Fragment>
              );
            })
          ) : (
            renderTextWithInvisibles(finalPlain, showInvisibles)
          )}
        </p>
      )}
    </article>
  );
};
