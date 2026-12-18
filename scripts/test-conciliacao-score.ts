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
  console.log(failures ? `\n${failures} FALHA(S)` : '\nTUDO CERTO');
  process.exit(failures ? 1 : 0);
})();
