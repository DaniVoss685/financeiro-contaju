import React from 'react';
import { Infinity as InfinityIcon, CalendarCheck } from 'lucide-react';
import { DateField } from './DateField';
import type { RecurrenceEnd } from '../../services/recurrenceService';

interface Props {
  end: RecurrenceEnd;
  untilDate: string;
  onChange: (end: RecurrenceEnd, untilDate: string) => void;
  /** Cor de destaque do modal (roxo na edição, dourado no novo) */
  accent?: 'purple' | 'gold';
}

/** "Até quando repete": sempre (até a pessoa parar) ou até uma data. Sem contar quantas vezes. */
export const RecurrenceEndPicker: React.FC<Props> = ({ end, untilDate, onChange, accent = 'gold' }) => {
  const on = accent === 'purple'
    ? 'border-purple-500 bg-purple-100/80 dark:bg-purple-900/40 ring-1 ring-purple-500'
    : 'border-amber-500 bg-amber-500/10 ring-1 ring-amber-500';
  const off = accent === 'purple'
    ? 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:border-purple-400'
    : 'border-slate-300 bg-white hover:border-amber-400';
  return (
    <div>
      <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">Até quando *</label>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2" role="radiogroup" aria-label="Até quando">
        <button
          type="button"
          role="radio"
          aria-checked={end === 'SEMPRE'}
          onClick={() => onChange('SEMPRE', untilDate)}
          className={`text-left rounded-xl border px-3 py-2 transition-colors cursor-pointer ${end === 'SEMPRE' ? on : off}`}
        >
          <span className="flex items-center gap-1.5 text-xs font-semibold text-slate-900 dark:text-slate-100">
            <InfinityIcon className="w-3.5 h-3.5" /> Sempre, até eu parar
          </span>
          <span className="block text-[10px] text-slate-500 dark:text-slate-400 mt-0.5">
            Deixa 2 anos prontos e cria mais sozinho quando for chegando perto
          </span>
        </button>
        <button
          type="button"
          role="radio"
          aria-checked={end === 'ATE'}
          onClick={() => onChange('ATE', untilDate)}
          className={`text-left rounded-xl border px-3 py-2 transition-colors cursor-pointer ${end === 'ATE' ? on : off}`}
        >
          <span className="flex items-center gap-1.5 text-xs font-semibold text-slate-900 dark:text-slate-100">
            <CalendarCheck className="w-3.5 h-3.5" /> Até uma data
          </span>
          <span className="block text-[10px] text-slate-500 dark:text-slate-400 mt-0.5">Para de repetir depois dessa data</span>
        </button>
      </div>
      {end === 'ATE' && (
        <div className="mt-2">
          <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">Último vencimento até *</label>
          <DateField
            value={untilDate}
            onChange={(e) => onChange('ATE', e.target.value)}
            className="w-full sm:w-60 rounded-lg border border-slate-300 dark:border-slate-700 px-2.5 py-1.5 text-xs bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 font-medium"
            required
          />
        </div>
      )}
    </div>
  );
};
