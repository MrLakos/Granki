import React, { useRef, useState } from 'react';
import { BookOpen, FileUp, FolderOpen, Sparkles } from 'lucide-react';

interface UploadStageProps {
  isUploading: boolean;
  error: string | null;
  onUploadFile: (file: File) => void;
  onLoadProject: (file: File) => void;
  onLoadSample: () => void;
}

export const UploadStage: React.FC<UploadStageProps> = ({
  isUploading,
  error,
  onUploadFile,
  onLoadProject,
  onLoadSample,
}) => {
  const inputRef = useRef<HTMLInputElement>(null);
  const projectInputRef = useRef<HTMLInputElement>(null);
  const [isDragActive, setIsDragActive] = useState(false);

  const handleFiles = (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const file = files[0];
    const lower = file.name.toLowerCase();
    if (lower.endsWith('.json') || lower.endsWith('.granki')) {
      onLoadProject(file);
      return;
    }
    if (lower.endsWith('.docx')) {
      onUploadFile(file);
    }
  };

  return (
    <main className="max-w-[1200px] mx-auto px-6 py-10 lg:py-16">
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-stretch">
        {/* Left column: Headline, explanation & dropzone */}
        <div className="lg:col-span-6 flex flex-col justify-between gap-8">
          <div className="space-y-4">
            <div className="text-xs font-medium text-[#B91C1C] tracking-wide">
              Литературная подготовка рукописей к печати
            </div>
            <h1 className="text-3xl sm:text-4xl lg:text-[42px] font-semibold text-[#14181F] leading-[1.15] tracking-tight [text-wrap:balance]">
              Корректура и типографика DOCX без потери авторского голоса
            </h1>
            <p className="text-[15.5px] text-slate-600 leading-[1.65] max-w-xl">
              Загрузите черновик рукописи «как есть» — с дефисами вместо тире, компьютерными кавычками, лишними пробелами, опечатками и сбитым оформлением. Вы получите вычитанный и типографированный документ DOCX, где исправлены ошибки, но бережно сохранены речь героев и слог автора.
            </p>
          </div>

          <div className="space-y-4">
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setIsDragActive(true);
              }}
              onDragLeave={() => setIsDragActive(false)}
              onDrop={(e) => {
                e.preventDefault();
                setIsDragActive(false);
                handleFiles(e.dataTransfer.files);
              }}
              onClick={() => inputRef.current?.click()}
              className={`border-2 border-dashed rounded-lg p-7 text-center cursor-pointer transition-colors bg-white ${
                isDragActive
                  ? 'border-[#B91C1C] bg-red-50/40'
                  : 'border-slate-300 hover:border-[#14181F]'
              }`}
            >
              <input
                ref={inputRef}
                type="file"
                accept=".docx,.json,.granki,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/json"
                className="hidden"
                onChange={(e) => handleFiles(e.target.files)}
              />
              <input
                ref={projectInputRef}
                type="file"
                accept=".json,.granki,application/json"
                className="hidden"
                onChange={(e) => {
                  if (e.target.files && e.target.files[0]) {
                    onLoadProject(e.target.files[0]);
                  }
                }}
              />
              <div className="flex flex-col items-center gap-3">
                <div className="w-11 h-11 rounded-lg bg-slate-100 flex items-center justify-center text-[#14181F]">
                  <FileUp className="w-5 h-5" />
                </div>
                <div className="space-y-1">
                  <div className="text-sm font-semibold text-[#14181F]">
                    {isUploading
                      ? 'Загружаем документ и подготавливаем рабочий стол…'
                      : 'Перетащите файл .docx или проект .granki.json сюда'}
                  </div>
                  <div className="text-xs text-slate-500">
                    Сохраняются заголовки, эпиграфы, курсив, полужирный шрифт и прогресс вычитки
                  </div>
                </div>
              </div>
            </div>

            {error && (
              <div className="px-4 py-3 rounded-md border border-red-200 bg-red-50 text-xs text-[#B91C1C]">
                {error}
              </div>
            )}

            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                disabled={isUploading}
                onClick={() => inputRef.current?.click()}
                className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold text-white bg-[#14181F] hover:bg-slate-800 rounded-md transition-colors whitespace-nowrap shrink-0"
              >
                <FileUp className="w-4 h-4" />
                Выбрать рукопись DOCX
              </button>
              <button
                type="button"
                disabled={isUploading}
                onClick={() => projectInputRef.current?.click()}
                className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium text-slate-700 bg-white border border-slate-200 hover:border-slate-300 rounded-md transition-colors whitespace-nowrap shrink-0"
              >
                <FolderOpen className="w-4 h-4 text-slate-600" />
                Загрузить проект
              </button>
              <button
                type="button"
                disabled={isUploading}
                onClick={onLoadSample}
                className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium text-slate-700 bg-white border border-slate-200 hover:border-slate-300 rounded-md transition-colors whitespace-nowrap shrink-0"
              >
                <BookOpen className="w-4 h-4 text-[#B91C1C]" />
                Пример рукописи
              </button>
            </div>
          </div>
        </div>

        {/* Right column: Editorial proof sheet illustration */}
        <div className="lg:col-span-6 flex">
          <div className="w-full bg-white border border-slate-200 rounded-lg p-6 lg:p-8 flex flex-col justify-between gap-6">
            <div className="flex items-center justify-between text-xs text-slate-500 border-b border-slate-100 pb-3">
              <span className="font-medium text-[#14181F]">Пример корректурного листа</span>
              <span>До и после обработки</span>
            </div>

            <div className="space-y-5 manuscript-prose">
              <div className="space-y-1.5">
                <div className="font-sans text-[11px] font-medium text-slate-400">
                  Исходный набор
                </div>
                <div className="p-3.5 rounded-md bg-slate-50 border border-slate-200/70 text-[15px] leading-relaxed text-slate-600">
                  <span className="text-slate-400">    </span>- Послушай ,брат - прохрипел он , - ты пароход "Надежда" в 1923-1924 гг не видал ?.. Он тут ишшо с утра болтался... и сгинул вникуда.
                </div>
              </div>

              <div className="space-y-1.5">
                <div className="font-sans text-[11px] font-medium text-emerald-800 flex items-center gap-1.5">
                  <Sparkles className="w-3.5 h-3.5" />
                  После корректуры и типографики
                </div>
                <div className="p-3.5 rounded-md bg-white border border-emerald-200 text-[15.5px] leading-[1.7] text-[#14181F]">
                  — Послушай, брат, — прохрипел он, — ты пароход «Надежда» в 1923–1924 гг. не видал?.. Он тут <span className="underline decoration-amber-500/80 decoration-wavy underline-offset-4" title="Речь персонажа сохранена">ишшо</span> с утра болтался… и сгинул{' '}
                  <span className="bg-emerald-50 text-emerald-900 px-0.5 rounded-xs">в никуда</span>.
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-4 border-t border-slate-100 text-xs">
              <div>
                <div className="font-semibold text-[#14181F] mb-0.5">Кавычки и тире</div>
                <p className="text-slate-500 leading-relaxed">
                  «Ёлочки», внутренние „лапки“, длинное тире (—) и короткое (–) в датах.
                </p>
              </div>
              <div>
                <div className="font-semibold text-[#14181F] mb-0.5">Живая речь героев</div>
                <p className="text-slate-500 leading-relaxed">
                  Диалектизмы вроде «ишшо» и авторский ритм остаются нетронутыми.
                </p>
              </div>
              <div>
                <div className="font-semibold text-[#14181F] mb-0.5">Готовый DOCX</div>
                <p className="text-slate-500 leading-relaxed">
                  Красная строка 1,25 см, убраны ручные отступы и лишние пустые строки.
                </p>
              </div>
            </div>
          </div>
        </div>
      </div>
    </main>
  );
};
