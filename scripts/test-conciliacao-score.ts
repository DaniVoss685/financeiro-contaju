/** Confiança da conciliação: valor 1º, descrição 2º, data 3º. Rodar: npx tsx scripts/test-conciliacao-score.ts */
(globalThis as any).localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {}, key: () => null, length: 0 };
(globalThis as any).window = globalThis;
let failures = 0;
const ok = (c: boolean, m: string) => { console.log(`${c ? '  OK ' : '  FALHOU'} ${m}`); if (!c) failures++; };
(async () => {
  const { calculateReconciliationSimilarity: sim } = await import('../src/services/reconciliationMatchingEngine');
  const st = (amount: number, date: string, description: string) => ({ id: 's', bankAccountId: 'b', date, amount, description } as any);
  const tt = (v: number, due: string, description: string) => ({ id: 't', type: v < 0 ? 'PAGAR' : 'PAGAR', titleNumber: 'X', description, originalAmount: v, balancePrincipal: v, settledPrincipal: 0, dueDate: due, settlementState: 'ABERTO' } as any);
  const cp = { id: 'c', name: 'POSTO BOA VIAGEM' } as any;

  const a = sim(st(-600, '2026-12-20', 'Pix enviado Posto Boa Viagem'), tt(590, '2026-12-10', 'Combustivel'), cp);
  ok(a.breakdown.amountScore >= 52, `600 x 590: valor muito próximo (${a.breakdown.amountScore}/60)`);
  ok(a.confidence === 'FORTE' || a.confidence === 'MUITO_FORTE', `600 x 590 com favorecido: forte (${a.score} ${a.confidence})`);

  const b = sim(st(-600, '2026-12-25', 'Pix enviado Fulano'), tt(600, '2026-12-01', 'Aluguel'));
  const c = sim(st(-600, '2026-12-01', 'Pix enviado Fulano'), tt(380, '2026-12-01', 'Aluguel'));
  ok(b.score > c.score, `valor igual com data distante (${b.score}) vale mais que valor diferente na mesma data (${c.score})`);

  const d = sim(st(-300, '2026-12-10', 'Pix Energisa'), tt(300, '2026-12-25', 'Conta de luz ENERGISA'));
  const e = sim(st(-300, '2026-12-10', 'Pix Fulano'), tt(300, '2026-12-10', 'Conta de luz ENERGISA'));
  ok(d.score > e.score, `mesmo valor: descrição batendo (${d.score}) vale mais que data batendo (${e.score})`);
  ok(b.breakdown.amountScore + b.breakdown.dateScore + b.breakdown.descriptionScore <= 100, 'escala até 100');
  // Títulos já baixados: a mesma regra vale, comparando com o que foi PAGO
  const paid = (v: number, due: string, description: string, extra: any = {}) => ({ ...tt(v, due, description), settlementState: 'LIQUIDADO', balancePrincipal: 0, settledPrincipal: v, ...extra });
  const f = sim(st(-600, '2026-12-10', 'Pix Energisa'), paid(600, '2026-12-10', 'Conta de luz ENERGISA'));
  ok(f.score >= 90, `baixado, mesmo valor/descrição/data: pontua (${f.score})`);
  const g = sim(st(-590, '2026-12-20', 'Pix Fulano'), paid(600, '2026-11-01', 'Aluguel'), undefined, [{ amount: 590, date: '2026-12-20' }]);
  ok(g.breakdown.amountScore === 60 && g.breakdown.dateScore === 15, `baixado com desconto: compara valor e data do pagamento (${g.breakdown.amountScore}/60, ${g.breakdown.dateScore}/15)`);
  const h = sim(st(-200, '2026-12-10', 'Pix Energisa'), paid(600, '2026-12-10', 'Conta de luz ENERGISA'));
  ok(!h.isPartialMatch, 'baixado nunca sugere pagamento parcial');
  const i = sim(st(-600, '2026-12-10', 'Pix Energisa'), paid(600, '2026-12-10', 'ENERGISA', { reconciliationStatus: 'CONCILIADO' }));
  ok(i.score === 0, 'baixado já conciliado com outro extrato não é oferecido de novo');
  const j = sim(st(-200, '2026-12-05', 'Pix Fulano'), paid(600, '2026-12-05', 'Aluguel'), undefined, [{ amount: 200, date: '2026-12-05' }, { amount: 400, date: '2026-12-09' }]);
  ok(j.breakdown.amountScore === 60, `baixado em 2 vezes: reconhece a parcela (${j.breakdown.amountScore}/60)`);
  // Desfazer: só estorna o que a própria conciliação lançou
  const { getSettlementsFromStatement } = await import('../src/services/reconciliationMatchingEngine');
  const ex = { ...st(-590, '2026-12-20', 'Pix Energisa'), fitId: 'F1' };
  const baixa = (extra: any) => [{ id: 'x', titleId: 't', isReversed: false, ...extra }] as any;
  ok(getSettlementsFromStatement(ex, 't', baixa({ notes: 'Pago na mão', voucherRef: 'REC-1' })).length === 0, 'desfazer: pagamento lançado na mão não é estornado');
  ok(getSettlementsFromStatement(ex, 't', baixa({ voucherRef: 'F1' })).length === 1, 'desfazer: baixa da conciliação (FITID) é estornada');
  ok(getSettlementsFromStatement(ex, 't', baixa({ notes: 'Baixa via Conciliação Bancária Extrato (Pix Energisa)' })).length === 1, 'desfazer: baixa da conciliação (descrição) é estornada');
  console.log(failures ? `\n${failures} FALHA(S)` : '\nTUDO CERTO');
  process.exit(failures ? 1 : 0);
})();
