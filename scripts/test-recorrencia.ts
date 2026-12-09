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

  console.log('\n[5] Semanal, quinzenal, trimestral, semestral e anual');
  const ref = { type: 'PAGAR', description: 'FREQ TESTE' };
  const sem = rec.buildRecurrencePlan({ ref, startCompetence: '2026-12', count: 5, dueDay: 1, dueMonth: 'MESMO_MES', frequency: 'SEMANAL', firstDueDate: '2026-12-28', existing: [] });
  ok(sem.map(p => p.dueDate).join() === '2026-12-28,2027-01-04,2027-01-11,2027-01-18,2027-01-25', 'semanal: a cada 7 dias, virando o ano');
  ok(sem[1].competence === '2027-01', 'semanal: competência é o mês do vencimento');
  const qui = rec.buildRecurrencePlan({ ref, startCompetence: '2026-12', count: 3, dueDay: 1, dueMonth: 'MESMO_MES', frequency: 'QUINZENAL', firstDueDate: '2026-12-10', existing: [] });
  ok(qui.map(p => p.dueDate).join() === '2026-12-10,2026-12-24,2027-01-07', 'quinzenal: a cada 14 dias');
  const tri = rec.buildRecurrencePlan({ ref, startCompetence: '2027-01', count: 4, dueDay: 20, dueMonth: 'MESMO_MES', frequency: 'TRIMESTRAL', existing: [] });
  ok(tri.map(p => p.competence).join() === '2027-01,2027-04,2027-07,2027-10', 'trimestral: jan, abr, jul, out');
  const smt = rec.buildRecurrencePlan({ ref, startCompetence: '2027-06', count: 2, dueDay: 10, dueMonth: 'MES_SEGUINTE', frequency: 'SEMESTRAL', existing: [] });
  ok(smt.map(p => p.dueDate).join() === '2027-07-10,2028-01-10', 'semestral com vencimento no mês seguinte');
  const anu = rec.buildRecurrencePlan({ ref, startCompetence: '2027-03', count: 3, dueDay: 31, dueMonth: 'MESMO_MES', frequency: 'ANUAL', existing: [] });
  ok(anu.map(p => p.dueDate).join() === '2027-03-31,2028-03-31,2029-03-31', 'anual');
  const wk = mk('wk', 'DIARISTA', 150, '2026-12', '2026-12-04');
  const r5 = rec.buildRecurringTitles(wk as any, { startCompetence: '2026-12', count: 4, dueDay: 4, dueMonth: 'MESMO_MES', frequency: 'SEMANAL', firstDueDate: '2026-12-11', existing: [wk as any] });
  ok(r5.newTitles.length === 4 && new Set(r5.newTitles.map(t => t.titleNumber)).size === 4, 'semanal: 4 lançamentos com número próprio (vários no mesmo mês)');
  storage.saveTitles([...storage.getTitles(), ...r5.newTitles, r5.updatedBase] as any);
  const sd5 = detectSeriesDelete([storage.getTitles().find(t => t.id === 'wk')!]);
  ok(!!sd5 && sd5.nextIds.length === 4, `semanal: "excluir este e os próximos" acha as 4 semanas (achou ${sd5?.nextIds.length})`);
  const r5b = rec.buildRecurringTitles(r5.updatedBase, { startCompetence: '2026-12', count: 4, dueDay: 4, dueMonth: 'MESMO_MES', frequency: 'SEMANAL', firstDueDate: '2026-12-11' });
  ok(r5b.newTitles.length === 0, 'semanal: não duplica');

  console.log('\n[6] Até uma data / sempre (sem contar quantas vezes)');
  const ate = rec.buildRecurrencePlan({ ref, startCompetence: '2027-01', count: 0, dueDay: 10, dueMonth: 'MESMO_MES', frequency: 'TRIMESTRAL', untilDate: '2027-12-31', existing: [] });
  ok(ate.map(p => p.dueDate).join() === '2027-01-10,2027-04-10,2027-07-10,2027-10-10', 'trimestral até 31/12/2027: 4 vezes, sem perguntar quantas');
  const hoje = new Date().toISOString().substring(0, 10);
  const fim = rec.endDateFor('SEMPRE', '', hoje);
  ok(fim === rec.addMonthsISO(hoje, 24), '"sempre" deixa 2 anos prontos');
  const qz = rec.buildRecurrencePlan({ ref, startCompetence: hoje.substring(0, 7), count: 0, dueDay: 1, dueMonth: 'MESMO_MES', frequency: 'QUINZENAL', firstDueDate: hoje, untilDate: fim, existing: [] });
  ok(qz.length >= 52 && qz.length <= 54, `quinzenal "sempre": ~2 anos de quinzenas (${qz.length})`);

  console.log('\n[7] Renovação automática do "sempre"');
  const { renewForeverRecurrences } = await import('../src/services/renewalService');
  storage.saveTitles([]);
  const mesAtual = hoje.substring(0, 7);
  const baseS = mk('srv', 'SERVICO LIMPEZA', 300, mesAtual, `${mesAtual}-10`, { notes: 'Contrato verbal' });
  const g1 = rec.buildRecurringTitles(baseS as any, { startCompetence: rec.addMonthsISO(`${mesAtual}-10`, 3).substring(0, 7), count: 0, dueDay: 10, dueMonth: 'MESMO_MES', frequency: 'TRIMESTRAL', untilDate: rec.addMonthsISO(hoje, 6), forever: true, existing: [baseS as any] });
  storage.saveTitles([g1.updatedBase, ...g1.newTitles] as any);
  ok((g1.updatedBase.notes || '').includes('RECORRENTE SEMPRE [TRIMESTRAL]') && (g1.updatedBase.notes || '').startsWith('Contrato verbal'), 'série marcada como "sempre" sem apagar a observação');
  (storage as any).isCloudHydrated = false;
  ok(renewForeverRecurrences(99) === 0, 'não roda antes de os dados da nuvem chegarem');
  (storage as any).isCloudHydrated = true;
  const n1 = renewForeverRecurrences();
  const serie = storage.getTitles().filter(t => t.description === 'SERVICO LIMPEZA').sort((a, b) => a.dueDate.localeCompare(b.dueDate));
  const ultimo = serie[serie.length - 1].dueDate;
  ok(n1 > 0 && ultimo > rec.addMonthsISO(hoje, 21) && ultimo <= rec.addMonthsISO(hoje, 24), `faltando pouco, completou até ~2 anos (criou ${n1}, último ${ultimo})`);
  ok(new Set(serie.map(t => t.dueDate)).size === serie.length, 'sem vencimento repetido');
  ok(renewForeverRecurrences() === 0, 'rodar de novo não cria nada (já tem 2 anos)');
  const apagado = serie[serie.length - 1];
  storage.batchDeleteTitles([apagado.id], { skipTrash: true });
  storage.saveTitles(storage.getTitles().map(t => t.id === serie[serie.length - 2].id ? { ...t } : t));
  ok(renewForeverRecurrences() === 0 || !storage.getTitles().some(t => t.id === apagado.id), 'não recria o que foi excluído');

  console.log(failures === 0 ? '\nTUDO CERTO' : `\n${failures} FALHA(S)`);
  process.exit(failures === 0 ? 0 : 1);
}
main().catch(err => { console.error(err); process.exit(1); });
