/**
 * Contrato novo: o sistema grava os títulos antes das vendas. O título não pode perder o vínculo com a venda.
 * Supabase falso que imita a regra do banco (a venda do título tem que existir). Rodar: npx tsx scripts/test-venda-antes-titulo.ts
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

const ORG = 'org-teste';
const db: Record<string, any[]> = { contaju_sales: [], contaju_financial_titles: [] };
(globalThis as any).fetch = async (input: any, init?: any) => {
  const url = new URL(typeof input === 'string' ? input : input.url);
  const table = (url.pathname.match(/\/rest\/v1\/([^/]+)/) || [])[1] || '';
  const method = String(init?.method || 'GET').toUpperCase();
  db[table] = db[table] || [];
  if (method === 'GET') {
    const inIds = (url.searchParams.get('id') || '').match(/^in\.\((.*)\)$/);
    const ids = inIds ? inIds[1].split(',').map(x => x.replace(/"/g, '')) : null;
    const eqv = (k: string) => { const v = url.searchParams.get(k); return v && v.startsWith('eq.') ? v.slice(3) : null; };
    const cs = url.searchParams.get('title_ids');
    const csIds: string[] | null = cs && cs.startsWith('cs.') ? JSON.parse(cs.slice(3)) : null;
    const rows = db[table].filter(r => (!ids || ids.includes(r.id))
      && (!eqv('contract_id') || r.contract_id === eqv('contract_id'))
      && (!eqv('competence') || r.competence === eqv('competence'))
      && (!csIds || csIds.every(x => (r.title_ids || []).includes(x))));
    return new Response(JSON.stringify(rows), { status: 200, headers: { 'content-type': 'application/json' } });
  }
  const rows = [].concat(JSON.parse(String(init?.body || '[]')));
  if (table === 'contaju_financial_titles') {
    const bad = rows.find((r: any) => r.sale_id && !db.contaju_sales.some(sv => sv.id === r.sale_id));
    if (bad) return new Response(JSON.stringify({ code: '23503', message: 'insert or update on table "contaju_financial_titles" violates foreign key constraint "contaju_financial_titles_sale_id_fkey"' }), { status: 409, headers: { 'content-type': 'application/json' } });
  }
  for (const r of rows as any[]) {
    const i = db[table].findIndex(x => x.id === r.id);
    if (i >= 0) db[table][i] = { ...db[table][i], ...r }; else db[table].push(r);
  }
  return new Response('', { status: 201 });
};

let failures = 0;
const check = (ok: boolean, msg: string) => { console.log(`${ok ? 'OK  ' : 'FALHA'} ${msg}`); if (!ok) failures++; };

(async () => {
  const { setTabOrg } = await import('../src/services/supabaseClient');
  const { storage } = await import('../src/services/storageService');
  const { supabaseSync } = await import('../src/services/supabaseSyncService');
  setTabOrg(ORG);
  store.set('contaju_cache_org', ORG);
  const meses = ['2026-11', '2026-12'];
  const vendas = meses.map(ym => ({ id: `sale-ctr-x-${ym}`, saleNumber: `VEN-${ym}`, date: '2026-11-28', competence: ym, customerId: '', status: 'CONFIRMADA', originType: 'CONTRATO', items: [], grossTotal: 650, discountTotal: 0, netTotal: 650, installmentsCount: 1, titleIds: [`tit-x-${ym}`], createdAt: '2026-11-28T22:53:00Z' })) as any[];
  const titulos = meses.map(ym => ({ id: `tit-x-${ym}`, companyId: 'c', type: 'RECEBER', titleNumber: `FAT-${ym}`, counterpartyId: '', description: 'Mensalidade',
    launchDate: '2026-11-28', competence: ym, issueDate: '2026-11-28', dueDate: `${ym}-15`, expectedCashDate: `${ym}-15`, originalAmount: 650, settledPrincipal: 0,
    balancePrincipal: 650, accruedInterest: 0, accruedFine: 0, documentState: 'CONFIRMADO', settlementState: 'ABERTO', originType: 'CONTRATO',
    saleId: `sale-ctr-x-${ym}`, saleNumber: `VEN-${ym}`, createdAt: '2026-11-28T22:53:00Z' })) as any[];
  // as vendas existem no aparelho, mas os títulos sobem primeiro (como no contrato do Leonardo)
  store.set('contaju_sales', JSON.stringify(vendas));
  const res = await supabaseSync.saveTitlesDirectly(titulos);
  check(res.success, `gravação dos títulos deu certo (${res.error || 'ok'})`);
  check(db.contaju_sales.length === 2, `as vendas que faltavam subiram antes (${db.contaju_sales.length} na nuvem)`);
  check(db.contaju_financial_titles.every(t => t.sale_id && t.sale_id.startsWith('sale-ctr-x-')), 'todos os títulos chegaram JÁ ligados à venda');

  // Caso de risco: a nuvem já tem OUTRA venda para o mesmo mês do contrato. Não pode nascer venda em dobro.
  db.contaju_sales.push({ id: 'sale-outra-2027-01', contract_id: 'ctr-x', competence: '2027-01', title_ids: ['tit-outro'], org_id: ORG });
  const vendaLocal: any = { ...vendas[0], id: 'sale-ctr-x-2027-01', competence: '2027-01', contractId: 'ctr-x', titleIds: ['tit-x-2027-01'] };
  store.set('contaju_sales', JSON.stringify([...vendas, vendaLocal]));
  storage.invalidateCache();
  const t3: any = { ...titulos[0], id: 'tit-x-2027-01', competence: '2027-01', titleNumber: 'FAT-2027-01', saleId: 'sale-ctr-x-2027-01' };
  const r3 = await supabaseSync.saveTitlesDirectly([t3]);
  check(r3.success, 'o lançamento do mês que já tinha outra venda foi gravado (não se perdeu)');
  check(!db.contaju_sales.some(sv => sv.id === 'sale-ctr-x-2027-01'), 'NÃO subiu segunda venda para o mesmo mês do contrato');
  check(db.contaju_sales.filter(sv => sv.competence === '2027-01').length === 1, 'continua 1 venda só nesse mês (sem faturamento em dobro)');

  console.log(failures === 0 ? '\nTUDO CERTO' : `\n${failures} FALHA(S)`);
  process.exit(failures === 0 ? 0 : 1);
})().catch(e => { console.error(e); process.exit(2); });
