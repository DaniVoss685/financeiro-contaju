/**
 * Dois computadores com cópias antigas da mesma empresa (caso Prime, 12/2026). A nuvem já tem a versão certa.
 * A cópia velha não pode gravar por cima, a lista repetida não pode subir e nada digitado pode sumir sem cópia.
 * Rodar: npx tsx scripts/test-copia-antiga.ts
 */
const store = new Map<string, string>();
(globalThis as any).localStorage = {
  getItem: (k: string) => (store.has(k) ? store.get(k)! : null), setItem: (k: string, v: string) => { store.set(k, String(v)); },
  removeItem: (k: string) => { store.delete(k); }, clear: () => store.clear(), key: (i: number) => Array.from(store.keys())[i] ?? null, get length() { return store.size; }
};
(globalThis as any).window = globalThis;
(globalThis as any).document = { visibilityState: 'visible', addEventListener: () => {} };
(globalThis as any).addEventListener = () => {};
(globalThis as any).dispatchEvent = () => true;
try { Object.defineProperty(globalThis, 'navigator', { value: { onLine: true, userAgent: 'teste' }, configurable: true }); } catch { /* ignora */ }
process.env.VITE_SUPABASE_URL = 'http://fake.supabase.local';
process.env.VITE_SUPABASE_ANON_KEY = 'fake-anon-key';
store.set('contaju_supabase_url', 'http://fake.supabase.local');
store.set('contaju_supabase_anon_key', 'fake-anon-key');

const ORG = 'org-nova';
const db: Record<string, any[]> = {};
const T = (t: string) => (db[t] = db[t] || []);
const writes: string[] = [];
const json = (b: any, status: number) => new Response(JSON.stringify(b), { status, headers: { 'content-type': 'application/json' } });
(globalThis as any).fetch = async (input: any, init?: any) => {
  const url = new URL(typeof input === 'string' ? input : input.url);
  const table = (url.pathname.match(/\/rest\/v1\/([^/]+)/) || [])[1] || '';
  const method = String(init?.method || 'GET').toUpperCase();
  if (method === 'GET') return json(T(table), 200);
  const rows: any[] = [].concat(JSON.parse(String(init?.body || '[]')));
  for (const r of rows) {
    writes.push(`${table}:${r.id}`);
    // regra do banco: cliente tem que existir
    if (r.customer_id && !T('contaju_counterparties').some(c => c.id === r.customer_id)) return json({ code: '23503', message: `violates "${table}_customer_id_fkey"` }, 409);
  }
  db[table] = T(table).filter(r => !rows.some(n => n.id === r.id)).concat(rows);
  return new Response('', { status: 201 });
};
let failures = 0;
const check = (ok: boolean, msg: string) => { console.log(`${ok ? 'OK  ' : 'FALHA'} ${msg}`); if (!ok) failures++; };

(async () => {
  const { setTabOrg } = await import('../src/services/supabaseClient');
  const { storage } = await import('../src/services/storageService');
  const { supabaseSync } = await import('../src/services/supabaseSyncService');
  const guard = await import('../src/services/unsyncedGuard');
  const lista = (k: string) => JSON.parse(store.get(k) || '[]') as any[];

  const base = () => {
    store.set('contaju_active_org', ORG); store.set('contaju_cache_org', ORG);
    store.set('contaju_orgs', JSON.stringify([{ id: ORG, name: 'Empresa Nova' }]));
    setTabOrg(ORG);
  };
  const NUVEM = '2026-12-22T11:58:20.98+00:00'; const LOCAL = '2026-12-22T11:58:20.980Z'; // o MESMO instante
  T('contaju_companies').push({ id: `comp-${ORG}`, company_name: 'Nova' });
  T('contaju_chart_of_accounts').push({ id: 'acc-1.1.01', code: '1.1.01', name: 'Vendas', nature: 'RECEITA_SERVICO', is_analytical: true });
  T('contaju_counterparties').push({ id: 'cartorio', type: 'CLIENTE', name: 'Cartório', document: '1', status: 'ATIVO', created_at: NUVEM });
  T('contaju_contracts').push({ id: 'c1', contract_number: 'CTR-1', customer_id: 'cartorio', company_id: `comp-${ORG}`, description: 'M', items: [], monthly_total: 600, start_date: '2026-12-01', due_day: 10, due_rule: 'NEXT_MONTH', status: 'ATIVO', created_at: NUVEM });
  T('contaju_sales').push({ id: 's1', sale_number: 'V-1', customer_id: 'cartorio', contract_id: 'c1', competence: '2026-12', date: '2026-12-22', items: [], net_total: 600, gross_total: 600, title_ids: ['t1'], created_at: NUVEM });
  T('contaju_financial_titles').push({ id: 't1', company_id: `comp-${ORG}`, type: 'RECEBER', title_number: 'F-1', counterparty_id: 'cartorio', description: 'M', account_id: 'acc-1.1.01', launch_date: '2026-12-22', competence: '2026-12', issue_date: '2026-12-22', due_date: '2027-01-10', expected_cash_date: '2027-01-10', original_amount: 600, settled_principal: 0, balance_principal: 600, document_state: 'CONFIRMADO', settlement_state: 'ABERTO', contract_id: 'c1', sale_id: 's1', created_at: NUVEM, updated_at: '2026-12-30T12:00:00+00:00' });
  for (const [t, id] of [['contaju_contracts', 'c9'], ['contaju_sales', 's9'], ['contaju_financial_titles', 't9']]) T('contaju_deleted_records').push({ table_name: t, record_id: id });

  const ctr = (id: string, cust: string) => ({ id, contractNumber: id, customerId: cust, companyId: 'comp-1', description: 'M', items: [], monthlyTotal: 600, startDate: '2026-12-01', dueDay: 10, status: 'ATIVO', createdAt: LOCAL });
  const sale = (id: string, c: string, cust: string) => ({ id, saleNumber: id, date: '2026-12-22', competence: '2026-12', customerId: cust, contractId: c, items: [], grossTotal: 600, netTotal: 600, installmentsCount: 1, titleIds: [], createdAt: LOCAL });
  const tit = (id: string, c: string, s: string | undefined, cust: string, type = 'RECEBER') => ({ id, companyId: 'comp-1', type, titleNumber: id, counterpartyId: cust, description: 'M', accountId: 'acc-1.1.01', launchDate: '2026-12-22', competence: '2026-12', issueDate: '2026-12-22', dueDate: '2027-01-10', expectedCashDate: '2027-01-10', originalAmount: 600, settledPrincipal: 0, balancePrincipal: 600, accruedInterest: 0, accruedFine: 0, documentState: 'CONFIRMADO', settlementState: 'ABERTO', contractId: c || undefined, saleId: s, createdAt: LOCAL, updatedAt: LOCAL });
  const abrir = async (l: { c: any[]; s: any[]; t: any[] }) => {
    store.clear(); store.set('contaju_supabase_url', 'http://fake.supabase.local'); store.set('contaju_supabase_anon_key', 'fake-anon-key'); base();
    store.set('contaju_contracts', JSON.stringify(l.c)); store.set('contaju_sales', JSON.stringify(l.s)); store.set('contaju_titles', JSON.stringify(l.t));
    for (const k of ['contaju_settlements', 'contaju_movements', 'contaju_bank_accounts', 'contaju_statements']) store.set(k, '[]');
    storage.invalidateCache(); (storage as any).isCloudHydrated = false; (supabaseSync as any).pushedSig.clear();
    guard.markDirty('recusado_pelo_banco'); writes.length = 0;
    await storage.initializeDatabaseFirst();
    const r = await supabaseSync.syncAllToSupabase();
    return r;
  };

  // computador 1: mesma lista, mas ligada ao cliente que foi excluído
  const r1 = await abrir({ c: [ctr('c1', 'excluido')], s: [sale('s1', 'c1', 'excluido')], t: [tit('t1', 'c1', 's1', 'excluido')] });
  check(lista('contaju_contracts').length === 1 && lista('contaju_contracts')[0].customerId === 'cartorio', 'computador 1: o contrato da nuvem vence a cópia antiga (mesmo instante, texto diferente)');
  check(lista('contaju_sales')[0].customerId === 'cartorio' && lista('contaju_titles')[0].counterpartyId === 'cartorio', 'venda e lançamento também');
  check(!writes.some(w => /contracts|sales|titles/.test(w)), `nada foi regravado por cima (${writes.filter(w => /contracts|sales|titles/.test(w)).join(', ') || 'nenhuma gravação'})`);
  check(!(r1.errors || []).some(e => /Contratos|Vendas|Títulos/.test(e)), 'nenhuma recusa: o aviso some');

  // computador 2: contrato repetido (na lista de descarte) + uma despesa que só existe nele
  await abrir({ c: [ctr('c9', 'cartorio')], s: [sale('s9', 'c9', 'cartorio')], t: [tit('t9', 'c9', 's9', 'cartorio'), tit('despesa', '', undefined, 'cartorio', 'PAGAR')] });
  check(T('contaju_contracts').length === 1 && T('contaju_sales').length === 1, 'computador 2: contrato e venda repetidos não sobem');
  check(!T('contaju_financial_titles').some(t => t.id === 't9') && T('contaju_financial_titles').some(t => t.id === 'despesa' && t.company_id === `comp-${ORG}`), 'lançamento repetido não sobe; a despesa que só existia ali sobe');
  check(lista('contaju_contracts').map(c => c.id).join() === 'c1', 'a tela mostra só a lista certa');
  const d = guard.readDiscarded();
  check(!!d.contaju_contracts?.some(c => c.id === 'c9') && !!d.contaju_sales?.some(c => c.id === 's9') && !!d.contaju_titles?.some(c => c.id === 't9'), 'o que saiu da tela ficou guardado à parte');
  check(!!JSON.parse(storage.exportFullBackup()).data.DESCARTADOS?.contaju_contracts, 'e vai junto no Exportar backup');

  // a despesa digitada só no computador 2 já foi recuperada na nuvem com outro final no código
  const ts = 1798482348022;
  const desp = (id: string, n: string) => ({ ...tit(id, '', undefined, '', 'PAGAR'), titleNumber: n });
  for (const n of [1, 2]) T('contaju_financial_titles').push({ ...T('contaju_financial_titles').find(t => t.id === 't1'), id: `tit-${ts}-${n}-${n === 1 ? 758 : 0}`, type: 'PAGAR', title_number: `PAG-4104 - ${n}`, sale_id: null, contract_id: null, counterparty_id: null });
  const antes = T('contaju_financial_titles').length;
  await abrir({ c: [], s: [], t: [desp(`tit-${ts}-1-758`, 'PAG-4104 - 1'), desp(`tit-${ts + 1}-2-431`, 'PAG-4104 - 2'), desp('tit-1798499999999-2-431', 'PAG-4104 - 2')] });
  const pagar = lista('contaju_titles').filter(t => /^PAG-4104/.test(t.titleNumber));
  check(pagar.length === 3 && !pagar.some(t => t.id === `tit-${ts + 1}-2-431`), 'despesa recuperada não entra em dobro quando o computador 2 abre');
  check(T('contaju_financial_titles').length === antes + 1 && T('contaju_financial_titles').some(t => t.id === 'tit-1798499999999-2-431'), 'lançamento parecido, mas digitado em outro momento, continua subindo');

  console.log(failures === 0 ? '\nTUDO CERTO' : `\n${failures} FALHA(S)`);
  process.exit(failures === 0 ? 0 : 1);
})().catch(e => { console.error(e); process.exit(2); });
