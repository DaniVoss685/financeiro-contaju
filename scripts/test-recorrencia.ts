/**
 * Recorrência: vencimento no mesmo mês ou no mês seguinte à competência, e recorrência em massa.
 * Dados sintéticos, rede bloqueada. Rodar: npx tsx scripts/test-recorrencia.ts
 */
const store = new Map<string, string>();
(globalThis as any).localStorage = {
  getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
  setItem: (k: string, v: string) => { store.set(k, String(v)); },
  removeItem: (k: string) => { store.delete(k); },
  clear: () => store.clear(),
  key: (i: number) => Array.from(store.keys())[i] ?? null,
  get length() { return store.size; }
};
(globalThis as any).window = globalThis;
(globalThis as any).document = { visibilityState: 'visible', addEventListener: () => {} };
(globalThis as any).addEventListener = () => {};
(globalThis as any).fetch = async () => { throw new Error('rede bloqueada no teste'); };

let failures = 0;
const ok = (cond: boolean, msg: string) => { console.log(`${cond ? '  OK ' : '  FALHOU'} ${msg}`); if (!cond) failures++; };

async function main() {
  const { storage } = await import('../src/services/storageService');
  const rec = await import('../src/services/recurrenceService');
  const { RecurringSeriesService } = await import('../src/services/recurringSeriesService');
  const { detectSeriesDelete } = await import('../src/components/Modals/SeriesDeleteModal');

  storage.initIfEmpty(true);
  storage.saveTitles([]); storage.savePeriodClosures([]);
  const acc = storage.getChartAccounts().find(a => a.isAnalytical && a.nature.startsWith('DESPESA'))!;
  const now = new Date().toISOString();
  const mk = (id: string, desc: string, v: number, comp: string, due: string, extra: any = {}) => ({
    id, companyId: 'comp-1', type: 'PAGAR', titleNumber: `PAG-${id}`, description: desc, accountId: acc.id,
    launchDate: due, competence: comp, issueDate: due, dueDate: due, expectedCashDate: due,
    originalAmount: v, settledPrincipal: 0, balancePrincipal: v, accruedInterest: 0, accruedFine: 0,
    documentState: 'CONFIRMADO', settlementState: 'ABERTO', originType: 'MANUAL', createdAt: now, updatedAt: now, ...extra
  });

  console.log('\n[1] Vencimento no mesmo mês ou no mês seguinte');
  ok(rec.dueDateFor('2026-12', 5, 'MESMO_MES') === '2026-12-05', 'competência 12/2026, mesmo mês: vence 05/12/2026');
  ok(rec.dueDateFor('2026-12', 5, 'MES_SEGUINTE') === '2027-01-05', 'competência 12/2026, mês seguinte: vence 05/01/2027');
  ok(rec.dueDateFor('2027-01', 31, 'MES_SEGUINTE') === '2027-02-28', 'dia 31 em fevereiro vira 28/02');
  ok(rec.inferDueMonthMode({ competence: '2026-11', dueDate: '2026-12-05' } as any) === 'MES_SEGUINTE', 'detecta salário (competência 11, vence 12)');
  ok(rec.inferDueMonthMode({ competence: '2026-12', dueDate: '2026-12-10' } as any) === 'MESMO_MES', 'detecta aluguel (mesmo mês)');

  console.log('\n[2] Gerar a partir de um lançamento (salário: vence no mês seguinte)');
  const sal = mk('sal', 'SALARIO HANDREL', 1844.32, '2026-12', '2027-01-05');
  storage.saveTitles([sal] as any);
  const { newTitles, updatedBase } = rec.buildRecurringTitles(sal as any, { startCompetence: '2027-01', count: 12, dueDay: 5, dueMonth: 'MES_SEGUINTE' });
  ok(newTitles.length === 12, '12 meses criados');
  ok(newTitles[0].competence === '2027-01' && newTitles[0].dueDate === '2027-02-05', '1º: competência 01/2027, vence 05/02/2027');
  ok(newTitles[11].competence === '2027-12' && newTitles[11].dueDate === '2028-01-05', 'último: competência 12/2027, vence 05/01/2028');
  ok(newTitles.every(t => t.originalAmount === 1844.32 && t.accountId === acc.id && t.originType === 'RECORRENCIA_PAGAR'), 'mesmo valor, categoria e marcados como recorrentes');
  ok(updatedBase.originType === 'RECORRENCIA_PAGAR' && updatedBase.titleNumber === 'PAG-sal - 2026-12', 'lançamento de origem marcado na mesma série');
  storage.saveTitles([...newTitles, updatedBase] as any);
  const base = storage.getTitles().find(t => t.id === 'sal')!;
  const sd = detectSeriesDelete([base]);
  ok(!!sd && sd.nextIds.length === 12, `"excluir este e os próximos" acha os 12 meses (achou ${sd?.nextIds.length})`);
  const again = rec.buildRecurringTitles(base, { startCompetence: '2027-01', count: 12, dueDay: 5, dueMonth: 'MES_SEGUINTE' });
  ok(again.newTitles.length === 0, 'rodar de novo não duplica (os meses já existem)');

  console.log('\n[3] Mês encerrado não é criado');
  storage.savePeriodClosures([{ id: 'pc', yearMonth: '2027-03', isClosed: true, closedAt: now, closedBy: 't' } as any]);
  const plan = rec.buildRecurrencePlan({ ref: { type: 'PAGAR', description: 'NOVA' }, startCompetence: '2027-02', count: 3, dueDay: 10, dueMonth: 'MESMO_MES' });
  ok(plan.map(p => p.closed).join() === 'false,true,false', 'prévia marca 03/2027 como encerrado');
  storage.savePeriodClosures([]);

  console.log('\n[4] Recorrência em massa (vários de uma vez, cada um com seu jeito)');
  const fgts = mk('fgts', 'FGTS', 160, '2026-12', '2027-01-20');
  const alug = mk('alug', 'ALUGUEL', 1500, '2026-12', '2026-12-10');
  const alugJan = mk('alug-jan', 'ALUGUEL', 1500, '2027-01', '2027-01-10');
  storage.saveTitles([...storage.getTitles(), fgts, alug, alugJan] as any);
  let all = storage.getTitles();
  const created: any[] = [];
  for (const t of all.filter(x => ['fgts', 'alug', 'alug-jan'].includes(x.id)).sort((a, b) => a.competence.localeCompare(b.competence))) {
    const r = rec.buildRecurringTitles(t, {
      startCompetence: '2027-01' > t.competence ? '2027-01' : '2027-02',
      count: 6,
      dueDay: parseInt(t.dueDate.split('-')[2], 10),
      dueMonth: rec.inferDueMonthMode(t),
      existing: [...all, ...created]
    });
    created.push(...r.newTitles);
  }
  const fg = created.filter(t => t.description === 'FGTS');
  const al = created.filter(t => t.description === 'ALUGUEL');
  ok(fg.length === 6 && fg[0].dueDate === '2027-02-20', 'FGTS: 6 meses, vence no mês seguinte (1º 20/02/2027)');
  ok(al.length === 6 && al[0].competence === '2027-02' && al[0].dueDate === '2027-02-10', 'ALUGUEL: janeiro já existia, cria de 02/2027 em diante, vence no mesmo mês');
  ok(new Set(al.map(t => t.competence)).size === al.length, 'sem mês repetido mesmo com 2 aluguéis selecionados');
  void RecurringSeriesService;

  console.log(failures === 0 ? '\nTUDO CERTO' : `\n${failures} FALHA(S)`);
  process.exit(failures === 0 ? 0 : 1);
}
main().catch(err => { console.error(err); process.exit(1); });
