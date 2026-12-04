import React, { useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight, List, Search } from 'lucide-react';
import { ManuscriptParagraph, stripInlineTags } from '../shared/types';

export interface ChapterEntry {
  paragraphId: string;
  index: number;
  title: string;
  level: 1 | 2 | 3;
  editsCount: number;
}

interface ManuscriptNavigatorProps {
  paragraphs: ManuscriptParagraph[];
  selectedParagraphId: string | null;
  onJumpToParagraph: (paragraphId: string) => void;
  onJumpRelativeEdit: (direction: 'prev' | 'next') => void;
}

function isLikelyChapterHeading(p: ManuscriptParagraph): { match: boolean; level: 1 | 2 | 3 } {
  if (p.role === 'title' || p.role === 'heading1') return { match: true, level: 1 };
  if (p.role === 'heading2') return { match: true, level: 2 };
  if (p.role === 'heading3') return { match: true, level: 3 };

  const plain = stripInlineTags(p.finalText).trim();
  if (!plain || plain.length > 90 || /[.!?,;:]$/.test(plain)) {
    return { match: false, level: 2 };
  }

  if (/^(?:часть|книга|том|раздел)\s+[а-яёa-z0-9ivxlcdm]+/i.test(plain)) {
    return { match: true, level: 1 };
  }
  if (/^(?:глава|пролог|эпилог|интерлюдия|вступление|предисловие|послесловие)(?=$|[\s.:—–-])/i.test(plain)) {
    return { match: true, level: 2 };
  }
  if (/^[IVXLCDM]{1,6}$/.test(plain) || /^\d{1,3}(?:\.\s+\S.*)?$/.test(plain)) {
    return { match: true, level: 2 };
  }
  return { match: false, level: 2 };
}

export const ManuscriptNavigator: React.FC<ManuscriptNavigatorProps> = ({
  paragraphs,
  selectedParagraphId,
  onJumpToParagraph,
  onJumpRelativeEdit,
}) => {
  const [tocQuery, setTocQuery] = useState('');
  const [jumpInput, setJumpInput] = useState('');

  const chapters = useMemo<ChapterEntry[]>(() => {
    const entries: ChapterEntry[] = [];
    for (let i = 0; i < paragraphs.length; i++) {
      const p = paragraphs[i];
      const check = isLikelyChapterHeading(p);
      if (check.match) {
        entries.push({
          paragraphId: p.id,
          index: p.index,
          title: stripInlineTags(p.finalText).trim(),
          level: check.level,
          editsCount: 0,
        });
      }
    }

    // Compute edits count per chapter span
    for (let c = 0; c < entries.length; c++) {
      const startIdx = entries[c].index;
      const endIdx = c + 1 < entries.length ? entries[c + 1].index : Infinity;
      let count = 0;
      for (const p of paragraphs) {
        if (p.index >= startIdx && p.index < endIdx) {
          count += p.edits.filter((e) => e.status === 'accepted').length;
        }
      }
      entries[c].editsCount = count;
    }

    return entries;
  }, [paragraphs]);

  const filteredChapters = useMemo(() => {
    const q = tocQuery.trim().toLowerCase();
    if (!q) return chapters;
    return chapters.filter((c) => c.title.toLowerCase().includes(q));
  }, [chapters, tocQuery]);

  const activeChapterId = useMemo(() => {
    if (!selectedParagraphId || chapters.length === 0) return null;
    const sel = paragraphs.find((p) => p.id === selectedParagraphId);
    if (!sel) return null;
    let current: string | null = null;
    for (const ch of chapters) {
      if (ch.index <= sel.index) current = ch.paragraphId;
      else break;
    }
    return current;
  }, [selectedParagraphId, chapters, paragraphs]);

  const handleJumpNumber = (e: React.FormEvent) => {
    e.preventDefault();
    const num = parseInt(jumpInput.trim(), 10);
    if (Number.isNaN(num) || num < 1) return;
    const targetIdx = Math.min(paragraphs.length - 1, Math.max(0, num - 1));
    const target = paragraphs[targetIdx];
    if (target) {
      onJumpToParagraph(target.id);
    }
  };

  return (
    <aside className="flex flex-col bg-white border border-slate-200 rounded-lg overflow-hidden max-h-72 lg:max-h-[calc(100vh-110px)] lg:sticky lg:top-20">
      <div className="px-3.5 py-2.5 border-b border-slate-200 bg-slate-50/70 flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-xs font-semibold text-[#14181F]">
          <List className="w-3.5 h-3.5 text-[#B91C1C]" />
          <span>Навигация</span>
        </div>
        <span className="text-[11px] text-slate-500 tabular-nums">
          {chapters.length > 0 ? `глав: ${chapters.length}` : `${paragraphs.length} абз.`}
        </span>
      </div>

      {/* Quick Jump by Paragraph # and Prev/Next Edit */}
      <div className="p-3 border-b border-slate-100 space-y-2.5">
        <form onSubmit={handleJumpNumber} className="flex gap-1.5">
          <input
            type="number"
            min={1}
            max={paragraphs.length}
            value={jumpInput}
            onChange={(e) => setJumpInput(e.target.value)}
            placeholder={`Абзац 1–${paragraphs.length}`}
            className="flex-1 min-w-0 text-xs px-2.5 py-1.5 border border-slate-200 rounded-md tabular-nums focus:outline-none focus:border-[#14181F]"
          />
          <button
            type="submit"
            className="px-2.5 py-1.5 text-xs font-medium bg-[#14181F] text-white rounded-md hover:bg-slate-800 whitespace-nowrap shrink-0"
          >
            Перейти
          </button>
        </form>

        <div className="grid grid-cols-2 gap-1.5">
          <button
            type="button"
            onClick={() => onJumpRelativeEdit('prev')}
            title="К предыдущему абзацу с правками"
            className="inline-flex items-center justify-center gap-1 px-2 py-1.5 text-[11.5px] font-medium text-slate-700 bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-md whitespace-nowrap"
          >
            <ChevronLeft className="w-3.5 h-3.5" />
            Пред. правка
          </button>
          <button
            type="button"
            onClick={() => onJumpRelativeEdit('next')}
            title="К следующему абзацу с правками"
            className="inline-flex items-center justify-center gap-1 px-2 py-1.5 text-[11.5px] font-medium text-slate-700 bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-md whitespace-nowrap"
          >
            След. правка
            <ChevronRight className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="grid grid-cols-2 gap-1.5">
          <button
            type="button"
            onClick={() => paragraphs[0] && onJumpToParagraph(paragraphs[0].id)}
            className="inline-flex items-center justify-center gap-1 px-2 py-1 text-[11px] text-slate-600 hover:text-[#14181F] border border-slate-200 rounded-md whitespace-nowrap"
          >
            <ArrowUp className="w-3 h-3" />
            В начало
          </button>
          <button
            type="button"
            onClick={() =>
              paragraphs.length > 0 &&
              onJumpToParagraph(paragraphs[paragraphs.length - 1].id)
            }
            className="inline-flex items-center justify-center gap-1 px-2 py-1 text-[11px] text-slate-600 hover:text-[#14181F] border border-slate-200 rounded-md whitespace-nowrap"
          >
            <ArrowDown className="w-3 h-3" />
            В конец
          </button>
        </div>
      </div>

      {/* Chapter Filter & Outline List */}
      {chapters.length > 8 && (
        <div className="px-3 pt-2.5">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={tocQuery}
              onChange={(e) => setTocQuery(e.target.value)}
              placeholder="Фильтр глав…"
              className="w-full text-xs pl-7 pr-2.5 py-1.5 border border-slate-200 rounded-md focus:outline-none focus:border-[#14181F]"
            />
          </div>
        </div>
      )}

      <div className="flex-1 overflow-y-auto p-2 space-y-0.5">
        {filteredChapters.length === 0 ? (
          <div className="px-2 py-6 text-center text-xs text-slate-500 leading-relaxed">
            {chapters.length === 0
              ? 'Заголовки глав не найдены. Используйте переход по номеру абзаца выше.'
              : 'По запросу глав не найдено.'}
          </div>
        ) : (
          filteredChapters.map((ch) => {
            const isActive = activeChapterId === ch.paragraphId;
            return (
              <button
                key={ch.paragraphId}
                type="button"
                onClick={() => onJumpToParagraph(ch.paragraphId)}
                className={`w-full text-left px-2.5 py-1.5 rounded-md transition-colors flex items-center justify-between gap-2 ${
                  isActive
                    ? 'bg-[#14181F] text-white'
                    : 'text-slate-700 hover:bg-slate-100'
                }`}
              >
                <span
                  className={`text-xs truncate ${
                    ch.level === 1
                      ? 'font-semibold'
                      : ch.level === 3
                        ? 'pl-3 text-[11.5px]'
                        : 'font-medium'
                  }`}
                  title={ch.title}
                >
                  {ch.title}
                </span>
                <span
                  className={`text-[10.5px] font-mono tabular-nums shrink-0 ${
                    isActive ? 'text-slate-300' : 'text-slate-400'
                  }`}
                >
                  #{ch.index + 1}
                </span>
              </button>
            );
          })
        )}
      </div>
    </aside>
  );
};
