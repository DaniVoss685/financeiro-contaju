/**
 * Empresa nova (caso Prime Tecnologia, 12/2026): contratos e lançamentos saíam com o código de empresa 'comp-1',
 * que não existe nela, e o banco recusava tudo. Supabase falso com as regras do banco. Rodar: npx tsx scripts/test-empresa-nova.ts
 */
const store = new Map<string, string>();
(globalThis as any).localStorage = {
  getItem: (k: string) => (store.has(k) ? store.get(k)! : null), setItem: (k: string, v: string) => { store.set(k, String(v)); },
  removeItem: (k: string) => { store.delete(k); }, clear: () => store.clear(), key: () => null, get length() { return store.size; }
};
(globalThis as any).window = globalThis;
(globalThis as any).document = { visibilityState: 'visible', addEventListener: () => {} };
(globalThis as any).addEventListener = () => {};
try { Object.defineProperty(globalThis, 'navigator', { value: { onLine: true, userAgent: 'teste' }, configurable: true }); } catch { /* ignora */ }
process.env.VITE_SUPABASE_URL = 'http://fake.supabase.local';
process.env.VITE_SUPABASE_ANON_KEY = 'fake-anon-key';
store.set('contaju_supabase_url', 'http://fake.supabase.local');
store.set('contaju_supabase_anon_key', 'fake-anon-key');

const ORG = 'org-nova';
const db: Record<string, any[]> = {};
const T = (t: string) => (db[t] = db[t] || []);
const has = (t: string, id: any) => T(t).some(r => r.id === id);
const FK: Record<string, Array<[string, string]>> = {
  contaju_contracts: [['customer_id', 'contaju_counterparties'], ['company_id', 'contaju_companies']],
  contaju_sales: [['customer_id', 'contaju_counterparties'], ['contract_id', 'contaju_contracts']],
  contaju_financial_titles: [['company_id', 'contaju_companies'], ['counterparty_id', 'contaju_counterparties'], ['contract_id', 'contaju_contracts'], ['sale_id', 'contaju_sales']],
  contaju_settlements: [['title_id', 'contaju_financial_titles']]
};
const UNIQUE: Record<string, string> = { contaju_contracts: 'contract_number', contaju_sales: 'sale_number' };
const json = (b: any, status: number) => new Response(JSON.stringify(b), { status, headers: { 'content-type': 'application/json' } });
(globalThis as any).fetch = async (input: any, init?: any) => {
  const url = new URL(typeof input === 'string' ? input : input.url);
  const table = (url.pathname.match(/\/rest\/v1\/([^/]+)/) || [])[1] || '';
  const method = String(init?.method || 'GET').toUpperCase();
  if (method === 'GET') {
    const v = url.searchParams.get('id') || '';
    const inIds = v.startsWith('in.(') ? v.slice(4, -1).split(',').map(x => x.replace(/"/g, '')) : null;
    const eq = (k: string) => { const q = url.searchParams.get(k); return q && q.startsWith('eq.') ? q.slice(3) : null; };
    const cs = url.searchParams.get('title_ids');
    const ids: string[] | null = cs && cs.startsWith('cs.') ? JSON.parse(cs.slice(3)) : null;
    return json(T(table).filter(r => (!inIds || inIds.includes(r.id)) && (!eq('contract_id') || r.contract_id === eq('contract_id'))
      && (!eq('competence') || r.competence === eq('competence')) && (!ids || ids.every(x => (r.title_ids || []).includes(x)))), 200);
  }
  const rows: any[] = [].concat(JSON.parse(String(init?.body || '[]')));
  const u = UNIQUE[table];
  const next = T(table).filter(r => !rows.some(n => n.id === r.id)).concat(rows);
  if (u && new Set(next.map(r => r[u])).size < next.length) return json({ code: '23505', message: `duplicate key value violates unique constraint "${table}_${u}_key"` }, 409);
  for (const r of rows) for (const [col, ref] of FK[table] || []) {
    if (r[col] && !has(ref, r[col])) return json({ code: '23503', message: `insert or update on table "${table}" violates foreign key constraint "${table}_${col}_fkey"` }, 409);
  }
  db[table] = next;
  return new Response('', { status: 201 });
};

let failures = 0;
const check = (ok: boolean, msg: string) => { console.log(`${ok ? 'OK  ' : 'FALHA'} ${msg}`); if (!ok) failures++; };

(async () => {
  const { setTabOrg } = await import('../src/services/supabaseClient');
  const { storage } = await import('../src/services/storageService');
  const { supabaseSync } = await import('../src/services/supabaseSyncService');
  const guard = await import('../src/services/unsyncedGuard');
  store.set('contaju_active_org', ORG); store.set('contaju_cache_org', ORG);
  store.set('contaju_orgs', JSON.stringify([{ id: ORG, name: 'Empresa Nova' }]));
  setTabOrg(ORG);
  T('contaju_companies').push({ id: `comp-${ORG}`, org_id: ORG });

  const cli = (id: string): any => ({ id, name: id, type: 'CLIENTE', status: 'ATIVO', document: '' });
  const ctr = (id: string, num: string, c: string): any => ({ id, contractNumber: num, customerId: c, companyId: 'comp-1', description: 'Mensalidade', items: [], monthlyTotal: 600, startDate: '2026-12-01', dueDay: 10, status: 'ATIVO', createdAt: '2026-12-22T10:00:00Z' });
  const ym = '2026-12';
  const sale = (c: any, n: string): any => ({ id: `sale-${c.id}`, saleNumber: n, date: '2026-12-22', competence: ym, customerId: c.customerId, contractId: c.id, status: 'CONFIRMADA', originType: 'CONTRATO', items: [], grossTotal: 600, discountTotal: 0, netTotal: 600, installmentsCount: 1, titleIds: [`tit-${c.id}`], createdAt: '2026-12-22T10:00:00Z' });
  const tit = (c: any): any => ({ id: `tit-${c.id}`, companyId: 'comp-1', type: 'RECEBER', titleNumber: `FAT-${c.id}`, counterpartyId: c.customerId, description: 'Mensalidade', accountId: '', launchDate: '2026-12-22', competence: ym, issueDate: '2026-12-22', dueDate: '2027-01-10', expectedCashDate: '2027-01-10', originalAmount: 600, settledPrincipal: 0, balancePrincipal: 600, accruedInterest: 0, accruedFine: 0, documentState: 'CONFIRMADO', settlementState: 'ABERTO', originType: 'CONTRATO', originId: c.id, contractId: c.id, saleId: `sale-${c.id}`, createdAt: '2026-12-22T10:00:00Z' });
  const c1 = ctr('c1', 'CTR-2026-919', 'cli-a'); const c2 = ctr('c2', 'CTR-2026-919', 'cli-b'); const orfao = ctr('c3', 'CTR-2026-155', 'cli-excluido');
  const set = (k: string, v: any) => store.set(k, JSON.stringify(v));
  set('contaju_counterparties', [cli('cli-a'), cli('cli-b')]);
  set('contaju_contracts', [c1, c2, orfao]);
  set('contaju_sales', [sale(c1, 'VEN-1'), sale(c2, 'VEN-1'), sale(orfao, 'VEN-3')]);
  set('contaju_titles', [tit(c1), tit(c2), tit(orfao)]);
  set('contaju_settlements', [{ id: 'set-1', titleId: 'tit-c1', settlementNumber: 'B1', settlementDate: '2026-12-28', bankAccountId: '', components: { principalSettled: 600, interest: 0, fine: 0, discount: 0, bankFee: 0, netFinancialAmount: 600 }, isReversed: false, createdAt: '2026-12-28T10:00:00Z' }]);
  set('contaju_movements', []); set('contaju_bank_accounts', []); set('contaju_statements', []);
  storage.invalidateCache();
  (storage as any).isCloudHydrated = true;

  const r1 = await supabaseSync.syncAllToSupabase();
  check(has('contaju_contracts', 'c1') && has('contaju_contracts', 'c2'), 'contratos da empresa nova subiram');
  check(T('contaju_contracts').length > 0 && T('contaju_contracts').every(c => c.company_id === `comp-${ORG}`), 'com o cadastro da própria empresa');
  check(new Set(T('contaju_contracts').map(c => c.contract_number)).size === 2, `número repetido não perde contrato (${T('contaju_contracts').map(c => c.contract_number).join(', ')})`);
  check(has('contaju_sales', 'sale-c1') && has('contaju_sales', 'sale-c2'), 'vendas subiram');
  const t1 = T('contaju_financial_titles').find(t => t.id === 'tit-c1');
  check(!!t1 && t1.sale_id === 'sale-c1' && t1.contract_id === 'c1' && t1.counterparty_id === 'cli-a', 'lançamento subiu ligado a cliente, contrato e venda');
  check(has('contaju_settlements', 'set-1'), 'baixa subiu');
  check(!r1.success && !has('contaju_financial_titles', 'tit-c3'), 'contrato de cliente excluído fica pendente inteiro (não sobe pela metade)');
  check(guard.hasDirty(), 'e a pendência aparece na tela (recusa não fica mais em silêncio)');

  // o cliente excluído volta ao cadastro: o contrato, a venda e o lançamento sobem com os vínculos
  storage.saveCounterparties([cli('cli-a'), cli('cli-b'), cli('cli-excluido')]);
  const r2 = await supabaseSync.syncAllToSupabase();
  const t3 = T('contaju_financial_titles').find(t => t.id === 'tit-c3');
  check(!!t3 && t3.sale_id === 'sale-c3' && t3.contract_id === 'c3' && t3.counterparty_id === 'cli-excluido', 'com o cliente de volta, o contrato pendente sobe completo');
  check(!(r2.errors || []).some(e => /Contratos|Vendas|Títulos|Liquida/.test(e)), 'nenhuma recusa restante');
  check(T('contaju_contracts').length === 3 && T('contaju_sales').length === 3 && T('contaju_financial_titles').length === 3, 'nada em dobro');

  // contrato lançado agora: o título sai antes do contrato e da venda
  const c4 = ctr('c4', 'CTR-2026-500', 'cli-a');
  storage.saveContracts([c1, c2, orfao, c4]); storage.saveSales([...storage.getSales(), sale(c4, 'VEN-4')]);
  await supabaseSync.saveTitlesDirectly([tit(c4)]);
  check(has('contaju_financial_titles', 'tit-c4'), 'contrato novo: lançamento sobe na hora');

  // empresa antiga, que tem o cadastro comp-1: nada muda
  setTabOrg('org-antiga'); store.set('contaju_active_org', 'org-antiga'); store.set('contaju_cache_org', 'org-antiga');
  T('contaju_companies').push({ id: 'comp-1' });
  await supabaseSync.saveTitlesDirectly([{ ...tit(c1), id: 'tit-antiga', saleId: undefined, contractId: undefined }]);
  check(T('contaju_financial_titles').find(t => t.id === 'tit-antiga')?.company_id === 'comp-1', 'empresa antiga continua com comp-1 (nada muda)');

  console.log(failures === 0 ? '\nTUDO CERTO' : `\n${failures} FALHA(S)`);
  process.exit(failures === 0 ? 0 : 1);
})().catch(e => { console.error(e); process.exit(2); });
