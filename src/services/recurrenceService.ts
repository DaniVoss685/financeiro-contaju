/**
 * Recorrência a partir de um lançamento que já existe (edição de um lançamento ou edição em massa).
 * Gera os meses seguintes com a competência e o vencimento certos:
 *  - MESMO_MES: competência 12/2026 vence em 12/2026 (ex.: aluguel, internet)
 *  - MES_SEGUINTE: competência 12/2026 vence em 01/2027 (ex.: salário, FGTS, INSS, DAS)
 * Não cria mês que já existe (mesma descrição, mesmo fornecedor, mesma competência) nem mês encerrado.
 */
import type { FinancialTitle } from '../types';
import { advanceCompetence, getDaysInMonth } from '../utils/dateUtils';
import { FinancialEngine } from './financialEngine';
import { storage } from './storageService';

export type DueMonthMode = 'MESMO_MES' | 'MES_SEGUINTE';

/** De quanto em quanto tempo se repete. */
export type RecurrenceFrequency = 'SEMANAL' | 'QUINZENAL' | 'MENSAL' | 'TRIMESTRAL' | 'SEMESTRAL' | 'ANUAL';

export const FREQUENCY_OPTIONS: { id: RecurrenceFrequency; label: string; unit: string; units: string }[] = [
  { id: 'SEMANAL', label: 'Semanal (toda semana)', unit: 'semana', units: 'semanas' },
  { id: 'QUINZENAL', label: 'Quinzenal (a cada 15 dias)', unit: 'quinzena', units: 'quinzenas' },
  { id: 'MENSAL', label: 'Mensal (todo mês)', unit: 'mês', units: 'meses' },
  { id: 'TRIMESTRAL', label: 'Trimestral (a cada 3 meses)', unit: 'trimestre', units: 'trimestres' },
  { id: 'SEMESTRAL', label: 'Semestral (a cada 6 meses)', unit: 'semestre', units: 'semestres' },
  { id: 'ANUAL', label: 'Anual (uma vez por ano)', unit: 'ano', units: 'anos' }
];

/** Quantas vezes sugerir por padrão (cerca de 1 ano). */
export const DEFAULT_COUNT: Record<RecurrenceFrequency, number> = {
  SEMANAL: 52, QUINZENAL: 26, MENSAL: 12, TRIMESTRAL: 4, SEMESTRAL: 2, ANUAL: 3
};

/** Opções rápidas de "quantas vezes" para cada frequência. */
export const COUNT_PRESETS: Record<RecurrenceFrequency, number[]> = {
  SEMANAL: [4, 8, 12, 26, 52],
  QUINZENAL: [2, 4, 6, 12, 26],
  MENSAL: [3, 6, 9, 12, 24, 36],
  TRIMESTRAL: [2, 4, 8, 12],
  SEMESTRAL: [2, 4, 6, 10],
  ANUAL: [2, 3, 5, 10]
};

const STEP_MONTHS: Partial<Record<RecurrenceFrequency, number>> = { MENSAL: 1, TRIMESTRAL: 3, SEMESTRAL: 6, ANUAL: 12 };
const STEP_DAYS: Partial<Record<RecurrenceFrequency, number>> = { SEMANAL: 7, QUINZENAL: 14 };

/** Semanal e quinzenal contam por dias (várias no mesmo mês); as outras por meses. */
export const isDayBased = (f: RecurrenceFrequency = 'MENSAL') => !!STEP_DAYS[f];

export function addDaysISO(dateISO: string, days: number): string {
  const [y, m, d] = dateISO.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return dt.toISOString().substring(0, 10);
}

/** Próxima data depois de um vencimento, conforme a frequência (para sugerir o início). */
export function nextAfter(dueDateISO: string, f: RecurrenceFrequency): string {
  return STEP_DAYS[f] ? addDaysISO(dueDateISO, STEP_DAYS[f]!) : dueDateISO;
}

export interface RecurrencePlanItem {
  competence: string; // YYYY-MM
  dueDate: string; // YYYY-MM-DD
  exists: boolean;
  closed: boolean;
}

const SUFFIX = /\s+-\s+\d{4}-\d{2}(-\d{2})?$/;

/** O lançamento vence no mês seguinte ao da competência? (ex.: competência 11/2026, vencimento 05/12/2026) */
export function inferDueMonthMode(t: Pick<FinancialTitle, 'competence' | 'dueDate'>): DueMonthMode {
  const comp = t.competence || '';
  const dueMonth = (t.dueDate || '').substring(0, 7);
  return comp && dueMonth && dueMonth > comp ? 'MES_SEGUINTE' : 'MESMO_MES';
}

export function dueDateFor(competence: string, dueDay: number, mode: DueMonthMode): string {
  const dueMonth = mode === 'MES_SEGUINTE' ? advanceCompetence(competence, 1) : competence;
  const [y, m] = dueMonth.split('-').map(Number);
  const day = Math.min(Math.max(1, dueDay || 10), getDaysInMonth(y, m));
  return `${dueMonth}-${String(day).padStart(2, '0')}`;
}

const sameLaunch = (a: FinancialTitle, ref: { type: string; counterpartyId?: string; description: string }) =>
  a.type === ref.type &&
  (a.counterpartyId || '') === (ref.counterpartyId || '') &&
  (a.description || '').trim() === ref.description.trim() &&
  a.documentState !== 'CANCELADO';

/** Cada repetição do que será criado. */
export function buildRecurrencePlan(params: {
  ref: { type: string; counterpartyId?: string; description: string };
  startCompetence: string;
  count: number;
  dueDay: number;
  dueMonth: DueMonthMode;
  existing?: FinancialTitle[];
  frequency?: RecurrenceFrequency;
  /** Semanal/quinzenal: data do 1º vencimento */
  firstDueDate?: string;
}): RecurrencePlanItem[] {
  const existing = params.existing || storage.getTitles();
  const list: RecurrencePlanItem[] = [];
  const freq = params.frequency || 'MENSAL';
  const max = Math.max(0, Math.min(isDayBased(freq) ? 260 : 120, params.count));
  if (isDayBased(freq)) {
    const first = params.firstDueDate || `${params.startCompetence}-${String(Math.min(28, params.dueDay || 1)).padStart(2, '0')}`;
    for (let i = 0; i < max; i++) {
      const dueDate = addDaysISO(first, i * STEP_DAYS[freq]!);
      const competence = dueDate.substring(0, 7);
      list.push({
        competence,
        dueDate,
        exists: existing.some(e => e.dueDate === dueDate && sameLaunch(e, params.ref)),
        closed: FinancialEngine.isPeriodClosed(competence)
      });
    }
    return list;
  }
  const step = STEP_MONTHS[freq] || 1;
  for (let i = 0; i < max; i++) {
    const competence = advanceCompetence(params.startCompetence, i * step);
    list.push({
      competence,
      dueDate: dueDateFor(competence, params.dueDay, params.dueMonth),
      exists: existing.some(e => e.competence === competence && sameLaunch(e, params.ref)),
      closed: FinancialEngine.isPeriodClosed(competence)
    });
  }
  return list;
}

/**
 * Cria os lançamentos dos próximos meses a partir de um lançamento base (copia valor, categoria, fornecedor,
 * banco previsto e código de barras). Devolve os novos lançamentos (ainda não gravados) e o base ajustado
 * (marcado como recorrente e com o número da série, para "excluir este e os próximos" achar a série certa).
 */
export function buildRecurringTitles(base: FinancialTitle, params: {
  startCompetence: string;
  count: number;
  dueDay: number;
  dueMonth: DueMonthMode;
  amount?: number;
  description?: string;
  counterpartyId?: string;
  frequency?: RecurrenceFrequency;
  firstDueDate?: string;
  accountId?: string;
  existing?: FinancialTitle[];
}): { newTitles: FinancialTitle[]; updatedBase: FinancialTitle } {
  const description = (params.description ?? base.description ?? '').trim();
  const counterpartyId = params.counterpartyId !== undefined ? (params.counterpartyId || undefined) : base.counterpartyId;
  const amount = Math.round((params.amount ?? base.originalAmount) * 100) / 100;
  const plan = buildRecurrencePlan({
    ref: { type: base.type, counterpartyId, description },
    startCompetence: params.startCompetence,
    count: params.count,
    dueDay: params.dueDay,
    dueMonth: params.dueMonth,
    existing: params.existing,
    frequency: params.frequency,
    firstDueDate: params.firstDueDate
  });
  const dayBased = isDayBased(params.frequency || 'MENSAL');

  const seriesBase = (base.titleNumber || 'TIT').replace(SUFFIX, '').split(' - ')[0].trim() || 'TIT';
  const now = new Date().toISOString();
  const today = now.substring(0, 10);
  const stamp = Date.now();
  const isPagar = base.type === 'PAGAR';

  const newTitles: FinancialTitle[] = plan
    .filter(p => !p.exists && !p.closed)
    .map((p, i) => ({
      id: `title-rec-${stamp}-${i}-${Math.random().toString(36).slice(2, 8)}`,
      companyId: base.companyId || 'comp-1',
      titleNumber: `${seriesBase} - ${dayBased ? p.dueDate : p.competence}`,
      type: base.type,
      counterpartyId,
      description,
      launchDate: today,
      issueDate: today,
      competence: p.competence,
      dueDate: p.dueDate,
      expectedCashDate: p.dueDate,
      originalAmount: amount,
      settledPrincipal: 0,
      balancePrincipal: amount,
      accruedInterest: 0,
      accruedFine: 0,
      documentState: 'CONFIRMADO',
      settlementState: 'ABERTO',
      originType: isPagar ? 'RECORRENCIA_PAGAR' : (base.originType === 'CONTRATO' ? 'CONTRATO' : 'MANUAL'),
      accountId: params.accountId || base.accountId,
      expectedBankAccountId: base.expectedBankAccountId,
      barcode: undefined,
      notes: `Lançamento recorrente ${(FREQUENCY_OPTIONS.find(o => o.id === (params.frequency || 'MENSAL'))?.label || 'mensal').split(' ')[0].toLowerCase()} [Recorrência]`,
      createdAt: now,
      updatedAt: now
    } as FinancialTitle));

  const updatedBase: FinancialTitle = {
    ...base,
    titleNumber: SUFFIX.test(base.titleNumber || '') ? base.titleNumber : `${seriesBase} - ${dayBased ? base.dueDate : base.competence}`,
    originType: isPagar && base.originType !== 'CONTRATO' ? 'RECORRENCIA_PAGAR' : base.originType,
    updatedAt: now
  };

  return { newTitles, updatedBase };
}
