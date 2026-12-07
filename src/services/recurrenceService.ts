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

export interface RecurrencePlanItem {
  competence: string; // YYYY-MM
  dueDate: string; // YYYY-MM-DD
  exists: boolean;
  closed: boolean;
}

const SUFFIX = /\s+-\s+\d{4}-\d{2}$/;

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

/** Mês a mês do que será criado. */
export function buildRecurrencePlan(params: {
  ref: { type: string; counterpartyId?: string; description: string };
  startCompetence: string;
  count: number;
  dueDay: number;
  dueMonth: DueMonthMode;
  existing?: FinancialTitle[];
}): RecurrencePlanItem[] {
  const existing = params.existing || storage.getTitles();
  const list: RecurrencePlanItem[] = [];
  for (let i = 0; i < Math.max(0, Math.min(120, params.count)); i++) {
    const competence = advanceCompetence(params.startCompetence, i);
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
    existing: params.existing
  });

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
      titleNumber: `${seriesBase} - ${p.competence}`,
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
      notes: 'Lançamento recorrente mensal [Recorrência]',
      createdAt: now,
      updatedAt: now
    } as FinancialTitle));

  const updatedBase: FinancialTitle = {
    ...base,
    titleNumber: SUFFIX.test(base.titleNumber || '') ? base.titleNumber : `${seriesBase} - ${base.competence}`,
    originType: isPagar && base.originType !== 'CONTRATO' ? 'RECORRENCIA_PAGAR' : base.originType,
    updatedAt: now
  };

  return { newTitles, updatedBase };
}
