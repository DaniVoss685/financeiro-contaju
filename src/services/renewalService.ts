import { FinancialTitle } from '../types';
import { storage } from './storageService';
import { FinancialEngine } from './financialEngine';
import { getDaysInMonth, advanceCompetence } from '../utils/dateUtils';
import { RecurringSeriesService } from './recurringSeriesService';
import { addMonthsISO, buildRecurringTitles, FOREVER_HORIZON_MONTHS, FOREVER_RENEW_WHEN_MONTHS, inferDueMonthMode, isDayBased, nextAfter, parseForever } from './recurrenceService';

/** Marca gravada nas observações das contas que se repetem "sempre" (sem data para acabar). */
export const FOREVER_MARK = 'RECORRENTE SEMPRE';

const SERIES_SUFFIX = / - \d{4}-\d{2}$/;

const monthsAhead = (n: number): string => {
  const d = new Date();
  const t = new Date(d.getFullYear(), d.getMonth() + n, 1);
  return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}`;
};

/** Tira a marca "sempre" das contas de uma série (usado quando o usuário exclui "este mês e os próximos"). */
export function stopForeverSeries(titleIds: string[]) {
  if (titleIds.length === 0) return;
  const ids = new Set(titleIds);
  const all = storage.getTitles();
  let changed = false;
  const next = all.map(t => {
    if (ids.has(t.id) && t.notes && t.notes.includes(FOREVER_MARK)) {
      changed = true;
      return { ...t, notes: t.notes.replace(FOREVER_MARK, 'RECORRENTE') };
    }
    return t;
  });
  if (changed) storage.saveTitles(next);
}

/**
 * Séries "sempre" (até a pessoa parar): mantém lançamentos prontos para 2 anos à frente.
 * Quando faltar menos de 1 ano, cria mais até completar 2 anos. Nunca deixa a série acabar.
 *
 * Segurança (foi o que causou a duplicação de 24/11/2026):
 *  - só roda depois de os dados da nuvem chegarem nesta abertura (senão a cópia do aparelho pode estar velha);
 *  - cada repetição tem número FIXO (série + data): se dois aparelhos criarem a mesma, gravam o mesmo registro;
 *  - não recria o que a pessoa excluiu, nem cria em mês encerrado;
 *  - "excluir este e os próximos" tira a marca "sempre" e a série para de crescer.
 */
export function renewForeverRecurrences(attempt = 0): number {
  if (!storage.isHydratedFromCloud() || storage.isCloudPullInProgress()) {
    // Ainda carregando da nuvem: tenta de novo daqui a pouco (até ~5 minutos)
    if (attempt < 30 && typeof setTimeout === 'function') setTimeout(() => { try { renewForeverRecurrences(attempt + 1); } catch { /* tenta amanhã */ } }, 10000);
    return 0;
  }

  const titles = storage.getTitles();
  const deleted = new Set<string>(((storage as any).get('contaju_deleted_title_ids', []) as string[]) || []);
  const groups = new Map<string, FinancialTitle[]>();
  titles.forEach(t => {
    if (t.documentState === 'CANCELADO' || !parseForever(t.notes)) return;
    const base = RecurringSeriesService.extractBaseTitleNumber(t.titleNumber || '');
    const key = `${t.type}|${t.counterpartyId || ''}|${base}`;
    const list = groups.get(key) || [];
    list.push(t);
    groups.set(key, list);
  });

  const today = new Date().toISOString().substring(0, 10);
  const threshold = addMonthsISO(today, FOREVER_RENEW_WHEN_MONTHS);
  const target = addMonthsISO(today, FOREVER_HORIZON_MONTHS);
  let all = titles;
  const created: FinancialTitle[] = [];

  groups.forEach(list => {
    const sorted = [...list].sort((a, b) => (a.dueDate || '').localeCompare(b.dueDate || ''));
    const last = sorted[sorted.length - 1];
    if (!last || (last.dueDate || '') >= threshold) return;
    const freq = parseForever(last.notes) || 'MENSAL';
    const step: Record<string, number> = { MENSAL: 1, TRIMESTRAL: 3, SEMESTRAL: 6, ANUAL: 12 };
    const first = sorted[0];
    const { newTitles } = buildRecurringTitles({ ...first, notes: first.notes }, {
      startCompetence: advanceCompetence(last.competence, step[freq] || 1),
      count: 0,
      dueDay: Number(String(last.dueDate || '').substring(8, 10)) || 10,
      dueMonth: inferDueMonthMode(last),
      frequency: freq,
      firstDueDate: isDayBased(freq) ? nextAfter(last.dueDate, freq) : undefined,
      untilDate: target,
      amount: last.originalAmount,
      description: (last.description || '').replace(/\s*\[Recorrente [^\]]*\]\s*$/, ''),
      counterpartyId: last.counterpartyId || '',
      accountId: last.accountId,
      existing: [...all, ...created],
      forever: true
    });
    created.push(...newTitles.filter(t => !deleted.has(t.id)));
  });

  if (created.length > 0) {
    storage.saveTitles([...created, ...all]);
    all = storage.getTitles();
  }
  return created.length;
}


/** Contratos que se repetem todo mês: garante as faturas dos últimos meses e dos próximos 12. */
export function renewContractInvoices() {
  // DESLIGADO (25/11/2026, pedido do Guilherme): nenhuma rotina gera lançamento sozinha.
  // Ela rodava ao abrir o sistema, às vezes antes de os dados da nuvem chegarem, e recriava todas as
  // faturas (Contaju foi de 1.417 para 2.779 lançamentos em 24/11). Recorrência é criada só quando o
  // usuário cadastra ou edita o contrato/lançamento.
  return;
  // eslint-disable-next-line no-unreachable

  const back = monthsAhead(-3);
  storage.getContracts()
    .filter(c => c.status === 'ATIVO' && c.contractType !== 'AVULSO' && c.isRecurring !== false && !c.endDate && c.autoGenerateFutureMonths !== false)
    .forEach(c => {
      const startComp = String(c.startDate || '').substring(0, 7);
      const from = startComp && startComp > back ? startComp : back;
      FinancialEngine.generateContractFutureInstallments(c, 16, from);
    });
}

/**
 * Garante que todo contrato que se repete todo mês tenha uma cobrança VENCENDO em cada mês
 * (do mês atual até 12 meses à frente). Quem manda é a data de vencimento, não a competência.
 */
export function renewContractDueMonths(): number {
  // DESLIGADO (25/11/2026, pedido do Guilherme): nenhuma rotina gera lançamento sozinha.
  // Ela rodava ao abrir o sistema, às vezes antes de os dados da nuvem chegarem, e recriava todas as
  // faturas (Contaju foi de 1.417 para 2.779 lançamentos em 24/11). Recorrência é criada só quando o
  // usuário cadastra ou edita o contrato/lançamento.
  return 0;
  // eslint-disable-next-line no-unreachable

  const titles = storage.getTitles();
  const created: FinancialTitle[] = [];
  const now = new Date().toISOString();
  const nowYm = monthsAhead(0);

  storage.getContracts()
    .filter(c => c.status === 'ATIVO' && c.contractType !== 'AVULSO' && c.isRecurring !== false && !c.endDate && c.autoGenerateFutureMonths !== false)
    .forEach(c => {
      const mine = titles.filter(t =>
        t.type === 'RECEBER' && t.originType === 'CONTRATO' && t.documentState !== 'CANCELADO' &&
        (t.originId === c.id || t.contractId === c.id || t.contractNumber === c.contractNumber)
      );
      if (mine.length === 0) return;
      const dueMonths = new Set(mine.map(t => String(t.dueDate || '').substring(0, 7)));
      const firstDue = [...dueMonths].sort()[0];
      const template = [...mine].sort((a, b) => a.competence.localeCompare(b.competence)).pop()!;
      const dueDay = c.dueDay || Number(String(template.dueDate || '').substring(8, 10)) || 10;
      const nextMonthRule = c.dueRule === 'NEXT_MONTH';

      for (let i = 0; i <= 12; i++) {
        const ym = monthsAhead(i);
        if (ym < nowYm || ym < firstDue || dueMonths.has(ym)) continue;
        const [y, m] = ym.split('-').map(Number);
        const due = `${y}-${String(m).padStart(2, '0')}-${String(Math.min(dueDay, getDaysInMonth(y, m))).padStart(2, '0')}`;
        const comp = nextMonthRule ? advanceCompetence(ym, -1) : ym;
        const amount = c.monthlyTotal || template.originalAmount;
        created.push({
          ...template,
          id: `tit-due-${c.id}-${ym}`,
          titleNumber: `FAT-${comp}-${String(c.contractNumber || '').replace('CTR-', '').replace('CT-', '')}-V${ym.replace('-', '')}`,
          description: (template.description || '').replace(/Comp\.\s*\d{2}\/\d{4}/, `Comp. ${comp.substring(5)}/${comp.substring(0, 4)}`),
          competence: comp,
          issueDate: due,
          dueDate: due,
          expectedCashDate: due,
          originalAmount: amount,
          settledPrincipal: 0,
          balancePrincipal: amount,
          accruedInterest: 0,
          accruedFine: 0,
          documentState: 'CONFIRMADO',
          settlementState: 'ABERTO',
          saleId: undefined,
          saleNumber: undefined,
          createdAt: now,
          updatedAt: now
        });
      }
    });

  if (created.length > 0) storage.saveTitles([...created, ...titles]);
  return created.length;
}
