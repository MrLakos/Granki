import React from 'react';
import { TypographyStats } from '../shared/types';

interface TypographySummaryBarProps {
  stats: TypographyStats;
}

export const TypographySummaryBar: React.FC<TypographySummaryBarProps> = ({ stats }) => {
  const items = [
    { label: 'Кавычки «ёлочки»', value: stats.quotesFixed },
    { label: 'Длинные тире —', value: stats.emDashesFixed },
    { label: 'Диапазоны –', value: stats.enDashesFixed },
    { label: 'Спецсимволы и …', value: stats.ellipsisAndSymbols },
    { label: 'Неразрывные пробелы', value: stats.nonBreakingSpaces },
    { label: 'Пробелы и пустые строки', value: stats.spacingAndIndents + stats.emptyParagraphsRemoved },
  ];

  return (
    <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 border border-slate-200 rounded-lg bg-white divide-y sm:divide-y-0 sm:divide-x divide-slate-200">
      {items.map((item) => (
        <div key={item.label} className="px-4 py-3 flex flex-col gap-0.5">
          <span className="text-[12px] text-slate-500 truncate">{item.label}</span>
          <span className="text-lg font-semibold text-[#14181F] tabular-nums font-mono">
            {item.value}
          </span>
        </div>
      ))}
    </div>
  );
};
