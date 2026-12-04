import React from 'react';
import { Repeat, Trash2, X } from 'lucide-react';
import type { FinancialTitle } from '../../types';
import { RecurringSeriesService } from '../../services/recurringSeriesService';
import { formatBRL } from '../../services/financialEngine';
import { storage } from '../../services/storageService';

export interface SeriesDeleteState {
  titles: FinancialTitle[]; // o que a pessoa escolheu excluir
  nextIds: string[]; // meses seguintes (em aberto) das mesmas séries, fora os escolhidos
  allIds: string[]; // todos os meses das séries (para tirar a marca "sempre")
}

/**
 * Para excluir: se algum dos lançamentos escolhidos se repete todo mês e tem meses seguintes em aberto,
 * devolve a situação para perguntar "só este(s) ou este(s) e os próximos". Senão, null.
 */
export function detectSeriesDelete(titles: FinancialTitle[]): SeriesDeleteState | null {
  const chosen = new Set(titles.map(t => t.id));
  const next = new Set<string>();
  const all = new Set<string>();
  for (const t of titles) {
    try {
      const s = RecurringSeriesService.detectSeries(t);
      if (!s.isSeries || (s.seriesType !== 'RECORRENCIA' && s.seriesType !== 'CONTRATO')) continue;
      s.subsequentOpenTitles.forEach(x => { if (!chosen.has(x.id)) next.add(x.id); });
      s.allSeriesTitles.forEach(x => all.add(x.id));
    } catch { /* segue sem série */ }
  }
  if (next.size === 0) return null;
  return { titles, nextIds: Array.from(next), allIds: Array.from(all) };
}

interface Props {
  state: SeriesDeleteState | null;
  noun: 'despesa' | 'receita';
  onClose: () => void;
  onOnlyChosen: (ids: string[]) => void;
  onWithNext: (ids: string[], allSeriesIds: string[]) => void;
}

export const SeriesDeleteModal: React.FC<Props> = ({ state, noun, onClose, onOnlyChosen, onWithNext }) => {
  if (!state) return null;
  const n = state.titles.length;
  const single = n === 1;
  const plural = noun === 'despesa' ? 'despesas' : 'receitas';
  const nextTitles = storage.getTitles().filter(t => state.nextIds.includes(t.id));
  const nextTotal = nextTitles.reduce((s, t) => s + (t.balancePrincipal || 0), 0);
  const lastDue = nextTitles.map(t => t.dueDate).sort().pop();
  const fmt = (d?: string) => (d ? d.split('-').reverse().join('/') : '');

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-xs animate-fadeIn" onClick={onClose}>
      <div
        className="w-full max-w-md rounded-3xl border border-[var(--border-subtle)] bg-[var(--surface-card)] shadow-2xl p-6 sm:p-7 space-y-5"
        onClick={e => e.stopPropagation()}
        role="dialog"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="w-11 h-11 rounded-2xl icon-tile-gold flex items-center justify-center shrink-0">
            <Repeat className="w-5 h-5" />
          </div>
          <button type="button" onClick={onClose} className="p-1.5 rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer" aria-label="Fechar">
            <X className="w-5 h-5" />
          </button>
        </div>
        <div className="space-y-1.5">
          <h2 className="text-lg font-semibold tracking-tight text-[var(--text-primary)]">
            {single ? `Excluir ${noun} que se repete` : `Excluir ${plural} que se repetem`}
          </h2>
          <p className="text-sm text-[var(--text-secondary)] leading-relaxed">
            {single
              ? <><strong className="text-[var(--text-primary)]">{state.titles[0].description}</strong> acontece todo mês. O que você quer excluir?</>
              : <>Entre as {n} {plural} selecionadas há {plural} que acontecem todo mês. O que você quer excluir?</>}
          </p>
        </div>

        <div className="p-3.5 rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] text-xs text-[var(--text-secondary)] space-y-1">
          <div>
            Próximos meses em aberto: <strong className="text-[var(--text-primary)]">{state.nextIds.length}</strong>
            {lastDue && <> (até {fmt(lastDue)})</>}
          </div>
          <div>Valor desses meses: <strong className="text-[var(--text-primary)] font-mono">{formatBRL(nextTotal)}</strong></div>
          <div className="text-[var(--text-muted)]">Meses já pagos não são excluídos. Tudo vai para a Lixeira por 30 dias.</div>
        </div>

        <div className="space-y-2.5">
          <button
            type="button"
            onClick={() => onOnlyChosen(state.titles.map(t => t.id))}
            className="w-full h-12 rounded-xl btn-gold text-sm font-semibold cursor-pointer inline-flex items-center justify-center gap-2"
          >
            <Trash2 className="w-4 h-4" />
            {single ? 'Só este mês' : `Só as selecionadas (${n})`}
          </button>
          <button
            type="button"
            onClick={() => onWithNext([...state.titles.map(t => t.id), ...state.nextIds], state.allIds)}
            className="w-full h-12 rounded-xl border border-[var(--border-highlight)] text-sm font-medium text-[var(--text-primary)] hover:bg-[var(--surface-hover)] cursor-pointer"
          >
            {single ? 'Este mês e os próximos' : 'As selecionadas e os próximos meses'} ({n + state.nextIds.length})
          </button>
          <button type="button" onClick={onClose} className="w-full h-10 text-sm text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer">
            Cancelar
          </button>
        </div>
      </div>
    </div>
  );
};
