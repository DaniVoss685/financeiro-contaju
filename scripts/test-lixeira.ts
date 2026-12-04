/**
 * Lixeira (Pagar, Receber, Vendas) e "excluir só este ou os próximos" — dados sintéticos, rede bloqueada.
 * Rodar: npx tsx scripts/test-lixeira.ts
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
const near = (a: number, b: number) => Math.abs(a - b) < 0.005;
const tick = () => new Promise(r => setTimeout(r, 50));

async function main() {
  const { storage } = await import('../src/services/storageService');
  const { FinancialEngine } = await import('../src/services/financialEngine');
  const trash = await import('../src/services/trashService');
  const { detectSeriesDelete } = await import('../src/components/Modals/SeriesDeleteModal');

  storage.initIfEmpty(true);
  storage.saveTitles([]); storage.saveSettlements([]); storage.saveMovements([]); storage.saveSales([]);
  storage.savePeriodClosures([]);
  const BANK = 'bank-lixeira';
  storage.saveBankAccounts([{ id: BANK, name: 'Banco Teste', bankName: 'Teste', accountType: 'CORRENTE', initialBalance: 1000, currentBalance: 1000, isActive: true, status: 'ATIVO', createdAt: new Date().toISOString() } as any]);
  const acc = storage.getChartAccounts().find(a => a.isAnalytical && a.nature.startsWith('DESPESA'))!;
  const now = new Date().toISOString();
  const mk = (id: string, type: 'PAGAR' | 'RECEBER', desc: string, v: number, comp: string, extra: any = {}) => ({
    id, companyId: 'comp-1', type, titleNumber: `NUM-${id}`, description: desc, accountId: acc.id,
    launchDate: `${comp}-01`, competence: comp, issueDate: `${comp}-01`, dueDate: `${comp}-10`, expectedCashDate: `${comp}-10`,
    originalAmount: v, settledPrincipal: 0, balancePrincipal: v, accruedInterest: 0, accruedFine: 0,
    documentState: 'CONFIRMADO', settlementState: 'ABERTO', originType: 'MANUAL', createdAt: now, updatedAt: now, ...extra
  });

  console.log('\n[1] Excluir lançamento pago vai para a lixeira e volta igual');
  storage.saveTitles([mk('t-luz', 'PAGAR', 'Conta de luz', 200, '2026-11')] as any);
  FinancialEngine.postSettlement({ titleId: 't-luz', settlementDate: '2026-11-20', bankAccountId: BANK, principalSettled: 200 } as any);
  ok(near(FinancialEngine.getAccountBalance(BANK), 800), 'banco 800 depois de pagar 200');
  const before = JSON.stringify(storage.getTitles().find(t => t.id === 't-luz'));
  const res1 = storage.batchDeleteTitles(['t-luz']);
  await tick();
  ok(res1.deletedCount === 1 && !storage.getTitles().some(t => t.id === 't-luz'), 'lançamento saiu da lista');
  ok(near(FinancialEngine.getAccountBalance(BANK), 1000), 'saída do banco saiu junto (banco 1000)');
  let list = await trash.listTrash();
  const e1 = list.entries.find(e => e.recordId === 't-luz');
  ok(!!e1 && e1.kind === 'PAGAR' && e1.payload.settlements.length === 1 && e1.payload.movements.length === 1, 'lixeira guardou lançamento + baixa + movimentação');
  ok(!!e1 && Math.round((new Date(e1.expiresAt).getTime() - new Date(e1.deletedAt).getTime()) / 86400000) === 30, 'fica 30 dias');
  const r1 = await trash.restoreFromTrash([e1!]);
  ok(r1.restored === 1 && r1.errors.length === 0, 'recuperou');
  ok(JSON.stringify(storage.getTitles().find(t => t.id === 't-luz')) === before, 'lançamento voltou idêntico (pago)');
  ok(storage.getSettlements().some(s => s.titleId === 't-luz') && near(FinancialEngine.getAccountBalance(BANK), 800), 'baixa e saída do banco voltaram (banco 800)');
  ok(!(JSON.parse(store.get('contaju_deleted_title_ids') || '[]') as string[]).includes('t-luz'), 'marca de apagado removida');
  list = await trash.listTrash();
  ok(!list.entries.some(e => e.recordId === 't-luz'), 'saiu da lixeira');
  const r1b = await trash.restoreFromTrash([e1!]);
  ok(storage.getTitles().filter(t => t.id === 't-luz').length === 1 && r1b.titles === 0, 'recuperar de novo não duplica');

  console.log('\n[2] Mês encerrado bloqueia recuperar');
  storage.saveTitles([...storage.getTitles(), mk('t-old', 'RECEBER', 'Honorário antigo', 300, '2026-09')] as any);
  storage.batchDeleteTitles(['t-old']);
  await tick();
  storage.savePeriodClosures([{ id: 'pc', yearMonth: '2026-09', isClosed: true, closedAt: now, closedBy: 'teste' } as any]);
  const e2 = (await trash.listTrash()).entries.find(e => e.recordId === 't-old')!;
  ok(e2.kind === 'RECEBER', 'receita foi para a lixeira de Receber');
  const r2 = await trash.restoreFromTrash([e2]);
  ok(r2.restored === 0 && r2.errors.length === 1 && !storage.getTitles().some(t => t.id === 't-old'), `bloqueado ("${r2.errors[0]}")`);
  storage.savePeriodClosures([]);
  const r2b = await trash.restoreFromTrash([e2]);
  ok(r2b.restored === 1 && storage.getTitles().some(t => t.id === 't-old'), 'depois de reabrir o mês, recupera');

  console.log('\n[3] Venda vai para a lixeira com os lançamentos dela');
  const sale = { id: 'v-1', saleNumber: 'VND-1', customerId: 'cli-x', competence: '2026-12', date: '2026-12-01', items: [{ description: 'Consultoria', quantity: 1, unitPrice: 500, total: 500 }], grossTotal: 500, discountTotal: 0, netTotal: 500, installmentsCount: 1, createdAt: now, titleIds: ['t-v1'] } as any;
  storage.saveSales([sale]);
  storage.saveTitles([...storage.getTitles(), mk('t-v1', 'RECEBER', 'Consultoria (venda)', 500, '2026-12', { saleId: 'v-1' })] as any);
  const rs = storage.deleteSale('v-1');
  await tick();
  ok(rs.success && rs.deletedTitlesCount === 1 && !storage.getSales().some(s => s.id === 'v-1') && !storage.getTitles().some(t => t.id === 't-v1'), 'venda e lançamento saíram');
  list = await trash.listTrash();
  const e3 = list.entries.find(e => e.kind === 'VENDA');
  ok(!!e3 && e3.payload.titles.length === 1 && !list.entries.some(e => e.recordId === 't-v1'), 'uma entrada só (a venda, com o lançamento dentro)');
  const r3 = await trash.restoreFromTrash([e3!]);
  ok(r3.restored === 1 && storage.getSales().some(s => s.id === 'v-1') && storage.getTitles().some(t => t.id === 't-v1'), 'venda e lançamento voltaram');

  console.log('\n[4] Excluir em lote: detecta série que se repete');
  const rec = (i: number) => mk(`t-al-${i}`, 'PAGAR', 'Aluguel', 1000, `2027-0${i}`, { originType: 'RECORRENCIA_PAGAR', titleNumber: `ALG - 2027-0${i}` });
  storage.saveTitles([...storage.getTitles(), rec(1), rec(2), rec(3), rec(4), mk('t-solo', 'PAGAR', 'Avulsa', 50, '2027-01')] as any);
  const sel = storage.getTitles().filter(t => t.id === 't-al-1' || t.id === 't-solo');
  const sd = detectSeriesDelete(sel);
  ok(!!sd && sd.nextIds.length === 3 && sd.nextIds.every(id => id.startsWith('t-al-')), `achou os 3 meses seguintes do aluguel (veio ${sd?.nextIds.join(',')})`);
  ok(detectSeriesDelete(storage.getTitles().filter(t => t.id === 't-solo')) === null, 'avulsa não pergunta');
  storage.batchDeleteTitles([...sel.map(t => t.id), ...sd!.nextIds]);
  await tick();
  ok(!storage.getTitles().some(t => t.id.startsWith('t-al-') || t.id === 't-solo'), 'selecionadas + próximos meses excluídos');
  ok((await trash.listTrash()).entries.filter(e => e.recordId.startsWith('t-al-')).length === 4, 'os 4 meses estão na lixeira');

  console.log(failures === 0 ? '\nTUDO CERTO' : `\n${failures} FALHA(S)`);
  process.exit(failures === 0 ? 0 : 1);
}
main().catch(err => { console.error(err); process.exit(1); });
