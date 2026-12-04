import React, { useState } from 'react';
import {
  Check,
  CheckCheck,
  Download,
  Feather,
  Plus,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
  X,
} from 'lucide-react';
import {
  EditCategory,
  EditItem,
  ManuscriptDocument,
  PreservedStyleNote,
  ProofreadSettings,
  StyleNoteKind,
} from '../shared/types';

type InspectorTab = 'edits' | 'style' | 'settings';

interface InspectorSidebarProps {
  doc: ManuscriptDocument;
  selectedParagraphId: string | null;
  settings: ProofreadSettings;
  isProofreading: boolean;
  onSelectParagraph: (id: string) => void;
  onToggleEdit: (paragraphId: string, editId: string, nextStatus: 'accepted' | 'rejected') => void;
  onBulkEdits: (status: 'accepted' | 'rejected', source?: 'all' | 'ai' | 'typographer') => void;
  onUpdateSettings: (next: ProofreadSettings, retypograph?: boolean) => void;
  onRunProofread: () => void;
  onExportStyle: (format: 'docx' | 'md') => void;
  onExportReport: (format: 'docx' | 'md') => void;
}

const CATEGORY_LABELS: Record<EditCategory, string> = {
  orthography: 'Орфография',
  punctuation: 'Пунктуация',
  grammar: 'Грамматика',
  typography: 'Типографика',
  formatting: 'Оформление',
};

const STYLE_KIND_LABELS: Record<StyleNoteKind, string> = {
  character_speech: 'Речь персонажа',
  author_neologism: 'Авторский неологизм',
  expressive_syntax: 'Авторский синтаксис',
  dialect_archaic: 'Диалектизм / архаизм',
};

export const InspectorSidebar: React.FC<InspectorSidebarProps> = ({
  doc,
  selectedParagraphId,
  settings,
  isProofreading,
  onSelectParagraph,
  onToggleEdit,
  onBulkEdits,
  onUpdateSettings,
  onRunProofread,
  onExportStyle,
  onExportReport,
}) => {
  const [activeTab, setActiveTab] = useState<InspectorTab>('edits');
  const [categoryFilter, setCategoryFilter] = useState<'all' | EditCategory>('all');
  const [scopeSelectedOnly, setScopeSelectedOnly] = useState(false);
  const [newProtectedTerm, setNewProtectedTerm] = useState('');
  const [editsLimit, setEditsLimit] = useState(100);
  const [styleLimit, setStyleLimit] = useState(100);

  const allEdits: Array<{ edit: EditItem; paraIndex: number }> = [];
  const allStyleNotes: Array<{ note: PreservedStyleNote; paraIndex: number }> = [];

  for (const para of doc.paragraphs) {
    for (const edit of para.edits) {
      if (scopeSelectedOnly && selectedParagraphId && para.id !== selectedParagraphId) continue;
      if (categoryFilter !== 'all' && edit.category !== categoryFilter) continue;
      allEdits.push({ edit, paraIndex: para.index });
    }
    for (const note of para.preservedStyleNotes) {
      if (scopeSelectedOnly && selectedParagraphId && para.id !== selectedParagraphId) continue;
      allStyleNotes.push({ note, paraIndex: para.index });
    }
  }

  const visibleEdits = allEdits.slice(0, editsLimit);
  const visibleStyleNotes = allStyleNotes.slice(0, styleLimit);

  const totalEditsCount = doc.paragraphs.reduce((acc, p) => acc + p.edits.length, 0);
  const totalStyleCount = doc.paragraphs.reduce(
    (acc, p) => acc + p.preservedStyleNotes.length,
    0
  );

  const addProtectedTerm = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = newProtectedTerm.trim();
    if (!cleaned) return;
    if (!settings.protectedTerms.includes(cleaned)) {
      onUpdateSettings({
        ...settings,
        protectedTerms: [...settings.protectedTerms, cleaned],
      });
    }
    setNewProtectedTerm('');
  };

  const removeProtectedTerm = (term: string) => {
    onUpdateSettings({
      ...settings,
      protectedTerms: settings.protectedTerms.filter((t) => t !== term),
    });
  };

  return (
    <aside className="flex flex-col bg-white border border-slate-200 rounded-lg overflow-hidden h-full max-h-[calc(100vh-140px)] sticky top-20">
      {/* Segmented Navigation Tabs */}
      <div className="p-2 border-b border-slate-200 bg-slate-50/70">
        <div className="grid grid-cols-3 gap-1 p-1 bg-slate-200/60 rounded-md">
          <button
            type="button"
            onClick={() => setActiveTab('edits')}
            className={`px-2 py-1.5 text-xs font-medium rounded-sm transition-colors whitespace-nowrap truncate ${
              activeTab === 'edits'
                ? 'bg-white text-[#14181F] shadow-2xs'
                : 'text-slate-600 hover:text-[#14181F]'
            }`}
          >
            Правки ({totalEditsCount})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('style')}
            className={`px-2 py-1.5 text-xs font-medium rounded-sm transition-colors whitespace-nowrap truncate ${
              activeTab === 'style'
                ? 'bg-white text-[#14181F] shadow-2xs'
                : 'text-slate-600 hover:text-[#14181F]'
            }`}
          >
            Стиль ({totalStyleCount})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('settings')}
            className={`px-2 py-1.5 text-xs font-medium rounded-sm transition-colors whitespace-nowrap truncate ${
              activeTab === 'settings'
                ? 'bg-white text-[#14181F] shadow-2xs'
                : 'text-slate-600 hover:text-[#14181F]'
            }`}
          >
            Настройки
          </button>
        </div>
      </div>

      {/* Tab Content */}
      <div className="flex-1 overflow-y-auto p-4 space-y-4">
        {activeTab === 'edits' && (
          <>
            <div className="space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <select
                  value={categoryFilter}
                  onChange={(e) => setCategoryFilter(e.target.value as 'all' | EditCategory)}
                  className="text-xs border border-slate-200 rounded-md px-2.5 py-1.5 bg-white text-slate-700 focus:outline-none focus:border-[#14181F]"
                >
                  <option value="all">Все категории</option>
                  <option value="orthography">Орфография</option>
                  <option value="punctuation">Пунктуация</option>
                  <option value="grammar">Грамматика</option>
                  <option value="typography">Типографика</option>
                  <option value="formatting">Оформление</option>
                </select>

                {selectedParagraphId && (
                  <button
                    type="button"
                    onClick={() => setScopeSelectedOnly((v) => !v)}
                    className={`text-xs px-2.5 py-1.5 rounded-md border transition-colors whitespace-nowrap shrink-0 ${
                      scopeSelectedOnly
                        ? 'bg-[#14181F] text-white border-[#14181F]'
                        : 'bg-white text-slate-600 border-slate-200 hover:border-slate-300'
                    }`}
                  >
                    Только выбранный
                  </button>
                )}
              </div>

              {totalEditsCount > 0 && (
                <div className="flex items-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => onBulkEdits('accepted', 'all')}
                    className="flex-1 inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md border border-slate-200 text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                  >
                    <CheckCheck className="w-3.5 h-3.5 text-emerald-700" />
                    Принять все
                  </button>
                  <button
                    type="button"
                    onClick={() => onBulkEdits('rejected', 'all')}
                    className="flex-1 inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md border border-slate-200 text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                  >
                    <RotateCcw className="w-3.5 h-3.5 text-[#B91C1C]" />
                    Отклонить все
                  </button>
                </div>
              )}
            </div>

            {allEdits.length === 0 ? (
              <div className="py-10 text-center text-xs text-slate-500 space-y-2">
                <p>В выбранной области правки не найдены.</p>
                {settings.useAiProofread &&
                  doc.paragraphs.some((p) => p.status === 'typographed') && (
                    <button
                      type="button"
                      onClick={onRunProofread}
                      disabled={isProofreading}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-[#B91C1C] hover:bg-[#991B1B] rounded-md whitespace-nowrap"
                    >
                      <Sparkles className="w-3.5 h-3.5" />
                      Проверить орфографию и пунктуацию
                    </button>
                  )}
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {visibleEdits.map(({ edit, paraIndex }) => {
                  const isAccepted = edit.status === 'accepted';
                  return (
                    <div
                      key={edit.id}
                      onClick={() => onSelectParagraph(edit.paragraphId)}
                      className="py-3 first:pt-1 last:pb-1 space-y-1.5 cursor-pointer hover:bg-slate-50/70 -mx-2 px-2 rounded-md transition-colors"
                    >
                      <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500">
                        <div className="flex items-center gap-1.5 truncate">
                          <span className="font-mono tabular-nums">#{paraIndex + 1}</span>
                          <span aria-hidden="true">·</span>
                          <span className="font-medium text-slate-700">
                            {CATEGORY_LABELS[edit.category]}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span>{edit.source === 'ai' ? 'Корректор' : 'Типограф'}</span>
                        </div>

                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onToggleEdit(
                                edit.paragraphId,
                                edit.id,
                                isAccepted ? 'rejected' : 'accepted'
                              );
                            }}
                            className={`inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium rounded-sm border transition-colors whitespace-nowrap ${
                              isAccepted
                                ? 'border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
                                : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300'
                            }`}
                          >
                            {isAccepted ? (
                              <>
                                <Check className="w-3 h-3" />
                                Принято
                              </>
                            ) : (
                              <>
                                <X className="w-3 h-3" />
                                Отклонено
                              </>
                            )}
                          </button>
                        </div>
                      </div>

                      <div className="text-[13px] leading-snug manuscript-prose flex flex-wrap items-baseline gap-1.5">
                        {edit.before ? (
                          <span className="line-through text-[#B91C1C] bg-red-50 px-1 rounded-xs">
                            {edit.before.replace(/\u00A0/g, '°')}
                          </span>
                        ) : (
                          <span className="text-[11px] text-slate-400 italic">вставка</span>
                        )}
                        <span className="text-slate-400">→</span>
                        {edit.after ? (
                          <span className="text-emerald-900 bg-emerald-50 px-1 rounded-xs">
                            {edit.after.replace(/\u00A0/g, '°')}
                          </span>
                        ) : (
                          <span className="text-[11px] text-slate-400 italic">удалено</span>
                        )}
                      </div>

                      <p className="text-[11.5px] text-slate-500 leading-relaxed">
                        {edit.reason}
                      </p>
                    </div>
                  );
                })}
                {allEdits.length > visibleEdits.length && (
                  <div className="pt-3">
                    <button
                      type="button"
                      onClick={() => setEditsLimit((l) => l + 100)}
                      className="w-full py-2 text-xs font-medium text-slate-700 border border-slate-200 rounded-md hover:bg-slate-50 tabular-nums"
                    >
                      Показать ещё 100 (осталось {allEdits.length - visibleEdits.length})
                    </button>
                  </div>
                )}
              </div>
            )}
          </>
        )}

        {activeTab === 'style' && (
          <div className="space-y-5">
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-[#14181F] flex items-center gap-1.5">
                  <Feather className="w-4 h-4 text-amber-700" />
                  Сохранённый авторский стиль
                </h3>
              </div>
              <p className="text-xs text-slate-500 leading-relaxed">
                Корректор фиксирует диалектизмы, речевую манеру персонажей и авторские неологизмы, оставляя их без изменений.
              </p>

              <div className="flex items-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => onExportStyle('docx')}
                  className="flex-1 inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md border border-slate-200 bg-white text-slate-700 hover:border-slate-300 hover:bg-slate-50 whitespace-nowrap"
                >
                  <Download className="w-3.5 h-3.5 text-[#14181F]" />
                  Стиль (.docx)
                </button>
                <button
                  type="button"
                  onClick={() => onExportStyle('md')}
                  className="flex-1 inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md border border-slate-200 bg-white text-slate-700 hover:border-slate-300 hover:bg-slate-50 whitespace-nowrap"
                >
                  <Download className="w-3.5 h-3.5 text-slate-500" />
                  Стиль (.md)
                </button>
              </div>
            </div>

            {allStyleNotes.length === 0 ? (
              <div className="py-5 px-3 border border-dashed border-slate-200 rounded-md text-center text-xs text-slate-500">
                После литературной вычитки здесь появятся все авторские обороты и речевые особенности героев, бережно сохранённые без правки.
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {visibleStyleNotes.map(({ note, paraIndex }) => (
                  <div
                    key={note.id}
                    onClick={() => onSelectParagraph(note.paragraphId)}
                    className="py-3 first:pt-0 space-y-1 cursor-pointer hover:bg-slate-50/70 -mx-2 px-2 rounded-md"
                  >
                    <div className="flex items-center gap-1.5 text-[11px] text-slate-500">
                      <span className="font-mono tabular-nums">#{paraIndex + 1}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-medium text-amber-800">
                        {STYLE_KIND_LABELS[note.kind] || 'Авторский приём'}
                      </span>
                    </div>
                    <div className="text-[13.5px] font-medium manuscript-prose text-[#14181F]">
                      «{note.fragment}»
                    </div>
                    <p className="text-xs text-slate-600 leading-relaxed">{note.explanation}</p>
                  </div>
                ))}
                {allStyleNotes.length > visibleStyleNotes.length && (
                  <div className="pt-3">
                    <button
                      type="button"
                      onClick={() => setStyleLimit((l) => l + 100)}
                      className="w-full py-2 text-xs font-medium text-slate-700 border border-slate-200 rounded-md hover:bg-slate-50 tabular-nums"
                    >
                      Показать ещё 100 (осталось {allStyleNotes.length - visibleStyleNotes.length})
                    </button>
                  </div>
                )}
              </div>
            )}

            <hr className="border-slate-200" />

            {/* Protected terms */}
            <div className="space-y-2.5">
              <label className="block text-xs font-semibold text-[#14181F]">
                Защищённый словарь (имена, неологизмы, термины)
              </label>
              <form onSubmit={addProtectedTerm} className="flex gap-2">
                <input
                  type="text"
                  value={newProtectedTerm}
                  onChange={(e) => setNewProtectedTerm(e.target.value)}
                  placeholder="Напр.: ишшо, гравилётик, Ольгерд"
                  className="flex-1 min-w-0 text-xs px-2.5 py-1.5 border border-slate-200 rounded-md focus:outline-none focus:border-[#14181F]"
                />
                <button
                  type="submit"
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium bg-[#14181F] text-white rounded-md hover:bg-slate-800 whitespace-nowrap shrink-0"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Добавить
                </button>
              </form>
              {settings.protectedTerms.length > 0 && (
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {settings.protectedTerms.map((term) => (
                    <button
                      key={term}
                      type="button"
                      onClick={() => removeProtectedTerm(term)}
                      title="Удалить из словаря"
                      className="inline-flex items-center gap-1 text-xs px-2 py-1 rounded-md border border-slate-200 bg-slate-50 text-slate-700 hover:border-red-200 hover:text-[#B91C1C]"
                    >
                      <span>{term}</span>
                      <X className="w-3 h-3" />
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Author style instructions */}
            <div className="space-y-1.5">
              <label className="block text-xs font-semibold text-[#14181F]">
                Примечания автора для корректора
              </label>
              <textarea
                rows={3}
                value={settings.authorStyleNotes}
                onChange={(e) =>
                  onUpdateSettings({ ...settings, authorStyleNotes: e.target.value })
                }
                placeholder="Например: герой Никанор говорит северным говором; сохранять намеренные парцелляции в монологах."
                className="w-full text-xs p-2.5 border border-slate-200 rounded-md focus:outline-none focus:border-[#14181F] leading-relaxed"
              />
            </div>
          </div>
        )}

        {activeTab === 'settings' && (
          <div className="space-y-4">
            <div className="flex items-center gap-1.5 text-sm font-semibold text-[#14181F]">
              <SlidersHorizontal className="w-4 h-4 text-slate-500" />
              Параметры обработки DOCX
            </div>

            <div className="space-y-3">
              <label className="flex items-start gap-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={settings.fixTypography}
                  onChange={(e) =>
                    onUpdateSettings({ ...settings, fixTypography: e.target.checked }, true)
                  }
                  className="mt-0.5 accent-[#14181F]"
                />
                <span className="text-xs leading-relaxed text-slate-700">
                  <strong className="block text-[#14181F]">Литературная типографика</strong>
                  Замена "прямых" кавычек на «ёлочки» и „лапки“, дефисов на — и –, ... на …, (c) на ©.
                </span>
              </label>

              <label className="flex items-start gap-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={settings.fixNonBreakingSpaces}
                  onChange={(e) =>
                    onUpdateSettings(
                      { ...settings, fixNonBreakingSpaces: e.target.checked },
                      true
                    )
                  }
                  className="mt-0.5 accent-[#14181F]"
                />
                <span className="text-xs leading-relaxed text-slate-700">
                  <strong className="block text-[#14181F]">Неразрывные пробелы</strong>
                  Привязка коротких предлогов, частиц бы/же/ли, инициалов (А. С. Пушкин), единиц измерения и тире.
                </span>
              </label>

              <label className="flex items-start gap-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={settings.fixFormatting}
                  onChange={(e) =>
                    onUpdateSettings({ ...settings, fixFormatting: e.target.checked }, true)
                  }
                  className="mt-0.5 accent-[#14181F]"
                />
                <span className="text-xs leading-relaxed text-slate-700">
                  <strong className="block text-[#14181F]">Чистка оформления</strong>
                  Удаление двойных пробелов, ручных отступов пробелами/табами, лишних пустых абзацев и нормализация отбивок * * *.
                </span>
              </label>

              <label className="flex items-start gap-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={settings.useAiProofread}
                  onChange={(e) =>
                    onUpdateSettings({ ...settings, useAiProofread: e.target.checked })
                  }
                  className="mt-0.5 accent-[#14181F]"
                />
                <span className="text-xs leading-relaxed text-slate-700">
                  <strong className="block text-[#14181F]">Литературный ИИ-корректор</strong>
                  Орфография, пунктуация и грамматика с сохранением речи героев и авторского слога.
                </span>
              </label>

              <label className="flex items-start gap-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={settings.restoreYo}
                  onChange={(e) =>
                    onUpdateSettings({ ...settings, restoreYo: e.target.checked })
                  }
                  className="mt-0.5 accent-[#14181F]"
                />
                <span className="text-xs leading-relaxed text-slate-700">
                  <strong className="block text-[#14181F]">Обязательная буква «ё»</strong>
                  Восстанавливать «ё» во всех словах, где она требуется по норме.
                </span>
              </label>
            </div>

            <hr className="border-slate-200" />

            <div className="space-y-2">
              <div className="text-xs font-semibold text-[#14181F]">
                Форматирование итогового DOCX
              </div>
              <div className="space-y-2">
                <label className="flex items-start gap-2.5 cursor-pointer">
                  <input
                    type="radio"
                    name="docxLayoutPreset"
                    checked={settings.docxLayoutPreset === 'publishing'}
                    onChange={() =>
                      onUpdateSettings({ ...settings, docxLayoutPreset: 'publishing' })
                    }
                    className="mt-0.5 accent-[#14181F]"
                  />
                  <span className="text-xs text-slate-700 leading-relaxed">
                    <strong className="block text-[#14181F]">Издательский книжный макет</strong>
                    Georgia 12 pt, полуторный интервал, выравнивание по ширине, красная строка 1,25 см, заголовки и отбивки * * * по центру.
                  </span>
                </label>

                <label className="flex items-start gap-2.5 cursor-pointer">
                  <input
                    type="radio"
                    name="docxLayoutPreset"
                    checked={settings.docxLayoutPreset === 'preserve'}
                    onChange={() =>
                      onUpdateSettings({ ...settings, docxLayoutPreset: 'preserve' })
                    }
                    className="mt-0.5 accent-[#14181F]"
                  />
                  <span className="text-xs text-slate-700 leading-relaxed">
                    <strong className="block text-[#14181F]">Сохранить исходный макет DOCX</strong>
                    Точечная замена текста внутри XML-разметки загруженного файла с сохранением шрифтов, колонтитулов и таблиц.
                  </span>
                </label>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Quiet workflow & report export footer */}
      <div className="px-4 py-2.5 border-t border-slate-200 bg-slate-50/70 text-[11.5px] text-slate-600 flex items-center justify-between gap-2">
        <span className="truncate">
          {doc.proofreadCompleted
            ? 'Вычитка завершена'
            : 'Ожидает или на паузе'}
        </span>
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => onExportReport('docx')}
            className="font-medium text-[#14181F] hover:text-[#B91C1C] underline underline-offset-2 whitespace-nowrap"
          >
            Отчёт .docx
          </button>
          <span aria-hidden="true" className="text-slate-300">·</span>
          <button
            type="button"
            onClick={() => onExportReport('md')}
            className="font-medium text-slate-600 hover:text-[#14181F] underline underline-offset-2 whitespace-nowrap"
          >
            .md
          </button>
        </div>
      </div>
    </aside>
  );
};
