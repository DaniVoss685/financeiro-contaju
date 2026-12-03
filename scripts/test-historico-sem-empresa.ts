/**
 * Histórico gravado antes de a empresa do login estar definida não pode ir incompleto (o banco recusava).
 * Rodar: npx tsx scripts/test-historico-sem-empresa.ts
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

const sent: Array<{ table: string; conflict: string; org: string | null }> = [];
(globalThis as any).fetch = async (input: any, init?: any) => {
  const url = new URL(typeof input === 'string' ? input : input.url);
  const table = (url.pathname.match(/\/rest\/v1\/([^/]+)/) || [])[1] || '';
  const method = String(init?.method || 'GET').toUpperCase();
  if (method === 'GET') return new Response('[]', { status: 200, headers: { 'content-type': 'application/json' } });
  const rows = [].concat(JSON.parse(String(init?.body || '[]')));
  const conflict = url.searchParams.get('on_conflict') || '';
  sent.push({ table, conflict, org: (rows[0] as any)?.org_id || null });
  // o banco real recusa on_conflict=id (a chave é empresa + id)
  if (conflict === 'id') return new Response(JSON.stringify({ code: '42P10', message: 'there is no unique or exclusion constraint matching the ON CONFLICT specification' }), { status: 400 });
  return new Response('', { status: 201 });
};
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
let failures = 0;
const check = (ok: boolean, msg: string) => { console.log(`${ok ? 'OK  ' : 'FALHA'} ${msg}`); if (!ok) failures++; };

(async () => {
  const { storage } = await import('../src/services/storageService');
  const { setTabOrg } = await import('../src/services/supabaseClient');
  const { supabaseSync } = await import('../src/services/supabaseSyncService');
  // login ainda terminando: a empresa desta aba não está definida
  storage.addAuditLog({ userName: 'Teste', userRole: 'ADMIN', action: 'TESTE_SEM_EMPRESA', module: 'Teste', recordId: 'x', details: 'linha gravada antes da empresa' } as any);
  await sleep(800);
  check(!sent.some(r => r.table === 'contaju_audit_logs'), `nada foi enviado sem a empresa (${sent.filter(r => r.table === 'contaju_audit_logs').length} envio(s))`);
  check(!sent.some(r => r.conflict === 'id'), 'nenhum pedido incompleto (que o banco recusaria)');
  // login terminou: empresa definida; o envio completo sobe o que ficou
  setTabOrg('org-teste');
  (storage as any).isCloudHydrated = true;
  await supabaseSync.syncAllToSupabase();
  const audit = sent.filter(r => r.table === 'contaju_audit_logs');
  check(audit.length > 0 && audit.every(r => r.org === 'org-teste' && r.conflict === 'org_id,id'), 'depois do login a linha do histórico subiu, com a empresa');
  console.log(failures === 0 ? '\nTUDO CERTO' : `\n${failures} FALHA(S)`);
  process.exit(failures === 0 ? 0 : 1);
})().catch(e => { console.error(e); process.exit(2); });
