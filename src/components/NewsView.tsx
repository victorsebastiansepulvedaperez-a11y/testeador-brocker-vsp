import React, { useMemo, useState } from 'react';
import { ArrowUpRight, Newspaper, TrendingDown, TrendingUp } from 'lucide-react';
import type { NewsItem } from '../lib/types';
import { formatDateTime } from '../utils/format';

interface NewsViewProps {
  news: NewsItem[];
  onOpenAssetInTerminal: (symbol: string) => void;
}

const CATEGORIES = ['Todas', 'Acciones', 'Cripto', 'Macro'] as const;

export const NewsView: React.FC<NewsViewProps> = ({ news, onOpenAssetInTerminal }) => {
  const [category, setCategory] = useState<(typeof CATEGORIES)[number]>('Todas');
  const [search, setSearch] = useState('');

  const filtered = useMemo(() => {
    return news.filter((item) => {
      if (category !== 'Todas' && item.category !== category) return false;
      if (search.trim()) {
        const q = search.toLowerCase();
        return (
          item.title.toLowerCase().includes(q) ||
          item.summary.toLowerCase().includes(q) ||
          item.symbols.some((s) => s.toLowerCase().includes(q))
        );
      }
      return true;
    });
  }, [news, category, search]);

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div
          role="tablist"
          aria-label="Categorías de noticias"
          className="inline-flex items-center rounded-lg bg-slate-100 dark:bg-slate-800/80 p-1 w-fit"
        >
          {CATEGORIES.map((cat) => (
            <button
              key={cat}
              type="button"
              role="tab"
              aria-selected={category === cat}
              onClick={() => setCategory(cat)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                category === cat
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              {cat}
            </button>
          ))}
        </div>

        <input
          type="search"
          aria-label="Buscar noticias o símbolos"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Filtrar por titular o activo (ej. NVDA)..."
          className="w-full sm:w-72 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#111827] px-3.5 py-2 text-xs text-slate-900 dark:text-white"
        />
      </div>

      {filtered.length === 0 ? (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-10 text-center space-y-2">
          <Newspaper className="w-8 h-8 mx-auto text-slate-400" aria-hidden="true" />
          <p className="text-sm text-slate-500">No hay noticias que coincidan con el filtro.</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {filtered.map((item) => (
            <article
              key={item.id}
              className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 flex flex-col justify-between gap-4"
            >
              <div className="space-y-2.5">
                <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                  <span className="font-medium text-slate-700 dark:text-slate-300">{item.source}</span>
                  <span aria-hidden="true">·</span>
                  <span>{item.category}</span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono tabular-nums">{formatDateTime(item.publishedAt)}</span>
                  <span aria-hidden="true">·</span>
                  <span
                    className={`inline-flex items-center gap-1 font-medium ${
                      item.sentiment === 'Positivo'
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : item.sentiment === 'Negativo'
                          ? 'text-rose-600 dark:text-rose-400'
                          : 'text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    {item.sentiment === 'Positivo' && <TrendingUp className="w-3.5 h-3.5" aria-hidden="true" />}
                    {item.sentiment === 'Negativo' && <TrendingDown className="w-3.5 h-3.5" aria-hidden="true" />}
                    {item.sentiment} (Impacto {item.impact})
                  </span>
                </div>

                <h3 className="text-base font-semibold text-slate-900 dark:text-white leading-snug">
                  {item.title}
                </h3>

                <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                  {item.summary}
                </p>
              </div>

              <div className="pt-3 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-mono text-slate-500 dark:text-slate-400">
                  Activos: {item.symbols.join(' · ')}
                </span>
                {item.symbols[0] && (
                  <button
                    type="button"
                    onClick={() => onOpenAssetInTerminal(item.symbols[0])}
                    className="inline-flex items-center gap-1 text-xs font-medium text-emerald-600 dark:text-emerald-400 hover:underline whitespace-nowrap"
                  >
                    Operar {item.symbols[0]}
                    <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                )}
              </div>
            </article>
          ))}
        </div>
      )}
    </div>
  );
};
