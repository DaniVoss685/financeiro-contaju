/**
 * LIXEIRA (Contas a Pagar, Contas a Receber e Vendas)
 * O que é excluído fica guardado por 30 dias com tudo o que estava ligado a ele (baixas e movimentações do banco;
 * numa venda, também os lançamentos dela) e pode ser recuperado exatamente como estava.
 * A cópia fica no Supabase (tabela contaju_trash, separada por empresa) e também neste aparelho, para funcionar
 * mesmo sem conexão.
 */
import type { FinancialTitle, Settlement, FinancialMovement, Sale } from '../types';
import { storage } from './storageService';
import { getSupabaseClient, getTabOrg, isSupabaseConfigured } from './supabaseClient';
import { FinancialEngine } from './financialEngine';

export const TRASH_RETENTION_DAYS = 30;
export type TrashKind = 'PAGAR' | 'RECEBER' | 'VENDA';

export interface TrashPayload {
  titles: FinancialTitle[];
  settlements: Settlement[];
  movements: FinancialMovement[];
  sales: Sale[];
}

export interface TrashEntry {
  id: string;
  kind: TrashKind;
  recordId: string;
  label: string;
  counterpartyName?: string;
  amount: number;
  dueDate?: string;
  deletedAt: string;
  deletedBy?: string;
  expiresAt: string;
  payload: TrashPayload;
}

const TABLE = 'contaju_trash';
const localKey = () => `contaju_trash_local_${getTabOrg() || localStorage.getItem('contaju_active_org') || 'local'}`;

function uuid(): string {
  try {
    if (typeof crypto !== 'undefined' && typeof (crypto as any).randomUUID === 'function') return (crypto as any).randomUUID();
  } catch { /* segue */ }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => {
    const r = (Math.random() * 16) | 0;
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  });
}

function readLocal(): TrashEntry[] {
  try {
    const list = JSON.parse(localStorage.getItem(localKey()) || '[]');
    const now = new Date().toISOString();
    return Array.isArray(list) ? list.filter((e: TrashEntry) => e && e.expiresAt > now) : [];
  } catch {
    return [];
  }
}

function writeLocal(list: TrashEntry[]) {
  try {
    localStorage.setItem(localKey(), JSON.stringify(list.slice(0, 400)));
  } catch { /* cópia na nuvem continua valendo */ }
}

function cloudReady(): boolean {
  return isSupabaseConfigured() && !!getSupabaseClient() && !!getTabOrg();
}

const counterpartyName = (id?: string) => (id ? storage.getCounterparties().find(c => c.id === id)?.name : undefined);

/** Monta um item da lixeira para um lançamento (com as baixas e movimentações dele). */
export function buildTitleTrashEntry(title: FinancialTitle, settlements: Settlement[], movements: FinancialMovement[]): TrashEntry {
  const deletedAt = new Date();
  return {
    id: uuid(),
    kind: title.type === 'RECEBER' ? 'RECEBER' : 'PAGAR',
    recordId: title.id,
    label: title.description || title.titleNumber || 'Lançamento',
    counterpartyName: counterpartyName(title.counterpartyId),
    amount: Number(title.originalAmount) || 0,
    dueDate: title.dueDate,
    deletedAt: deletedAt.toISOString(),
    deletedBy: storage.getCurrentUser()?.name,
    expiresAt: new Date(deletedAt.getTime() + TRASH_RETENTION_DAYS * 86400000).toISOString(),
    payload: { titles: [title], settlements, movements, sales: [] }
  };
}

/** Monta um item da lixeira para uma venda (com os lançamentos, baixas e movimentações dela). */
export function buildSaleTrashEntry(sale: Sale, titles: FinancialTitle[], settlements: Settlement[], movements: FinancialMovement[]): TrashEntry {
  const deletedAt = new Date();
  return {
    id: uuid(),
    kind: 'VENDA',
    recordId: sale.id,
    label: `Venda ${sale.saleNumber || ''}`.trim() + (sale.items?.[0]?.description ? ` - ${sale.items[0].description}` : ''),
    counterpartyName: counterpartyName(sale.customerId),
    amount: Number(sale.netTotal) || 0,
    dueDate: sale.date,
    deletedAt: deletedAt.toISOString(),
    deletedBy: storage.getCurrentUser()?.name,
    expiresAt: new Date(deletedAt.getTime() + TRASH_RETENTION_DAYS * 86400000).toISOString(),
    payload: { titles, settlements, movements, sales: [sale] }
  };
}

/**
 * Guarda na lixeira. Grava primeiro aqui no aparelho; a gravação na nuvem entra na fila de gravações
 * ANTES da exclusão (as gravações saem uma de cada vez, na ordem).
 */
export function addToTrash(entries: TrashEntry[]): Promise<void> {
  if (entries.length === 0) return Promise.resolve();
  writeLocal([...entries, ...readLocal()]);
  if (!cloudReady()) return Promise.resolve();
  const client = getSupabaseClient()!;
  const rows = entries.map(e => ({
    id: e.id,
    kind: e.kind,
    record_id: e.recordId,
    label: (e.label || '').slice(0, 300),
    counterparty_name: e.counterpartyName || null,
    amount: Math.round((e.amount || 0) * 100) / 100,
    due_date: e.dueDate || null,
    payload: e.payload,
    deleted_at: e.deletedAt,
    deleted_by: e.deletedBy || null,
    expires_at: e.expiresAt
  }));
  return Promise.resolve(client.from(TABLE).insert(rows)).then(({ error }: any) => {
    if (error) console.warn('[Lixeira] Não foi possível guardar a cópia na nuvem (fica neste aparelho):', error.message);
  }).catch(() => {});
}

/** Itens que ainda podem ser recuperados (mais recentes primeiro). */
export async function listTrash(): Promise<{ entries: TrashEntry[]; source: 'nuvem' | 'aparelho'; error?: string }> {
  if (!cloudReady()) return { entries: readLocal(), source: 'aparelho' };
  try {
    const client = getSupabaseClient()!;
    const { data, error } = await client
      .from(TABLE)
      .select('*')
      .is('restored_at', null)
      .gt('expires_at', new Date().toISOString())
      .order('deleted_at', { ascending: false })
      .limit(500);
    if (error) throw error;
    const cloud: TrashEntry[] = (data || []).map((r: any) => ({
      id: r.id,
      kind: r.kind,
      recordId: r.record_id,
      label: r.label,
      counterpartyName: r.counterparty_name || undefined,
      amount: Number(r.amount) || 0,
      dueDate: r.due_date || undefined,
      deletedAt: r.deleted_at,
      deletedBy: r.deleted_by || undefined,
      expiresAt: r.expires_at,
      payload: r.payload
    }));
    // Itens deste aparelho que não chegaram à nuvem (sem conexão na hora) também aparecem
    const ids = new Set(cloud.map(e => e.id));
    const onlyHere = readLocal().filter(e => !ids.has(e.id));
    return { entries: [...cloud, ...onlyHere].sort((a, b) => b.deletedAt.localeCompare(a.deletedAt)), source: 'nuvem' };
  } catch (e: any) {
    return { entries: readLocal(), source: 'aparelho', error: e?.message || 'Falha ao ler a lixeira na nuvem.' };
  }
}

/** Devolve ao sistema o que está na cópia (sem duplicar o que já existe). */
function putBack(payload: TrashPayload): { titles: number; sales: number } {
  const titleIds = new Set((payload.titles || []).map(t => t.id));
  const saleIds = new Set((payload.sales || []).map(s => s.id));

  // Tira as marcas de "apagado" deste aparelho
  const delTitles = (storage as any).get('contaju_deleted_title_ids', []) as string[];
  (storage as any).set('contaju_deleted_title_ids', delTitles.filter(id => !titleIds.has(id)), { skipRemoteSync: true });
  const delSales = (storage as any).get('contaju_deleted_sale_ids', []) as string[];
  (storage as any).set('contaju_deleted_sale_ids', delSales.filter(id => !saleIds.has(id)), { skipRemoteSync: true });

  const currentTitles = storage.getTitles();
  const existingT = new Set(currentTitles.map(t => t.id));
  const newTitles = (payload.titles || []).filter(t => !existingT.has(t.id));
  if (newTitles.length) storage.saveTitles([...newTitles, ...currentTitles]);

  const currentSet = storage.getSettlements();
  const existingS = new Set(currentSet.map(s => s.id));
  const newSet = (payload.settlements || []).filter(s => !existingS.has(s.id));
  if (newSet.length) storage.saveSettlements([...newSet, ...currentSet]);

  const currentMov = storage.getMovements();
  const existingM = new Set(currentMov.map(m => m.id));
  const newMov = (payload.movements || []).filter(m => !existingM.has(m.id));
  if (newMov.length) storage.saveMovements([...newMov, ...currentMov]);

  const currentSales = storage.getSales();
  const existingV = new Set(currentSales.map(s => s.id));
  const newSales = (payload.sales || []).filter(s => !existingV.has(s.id));
  if (newSales.length) storage.saveSales([...newSales, ...currentSales]);

  if (newSet.length || newMov.length) {
    const nowIso = new Date().toISOString();
    storage.saveBankAccounts(storage.getBankAccounts().map(ba => ({
      ...ba,
      currentBalance: FinancialEngine.getAccountBalance(ba.id),
      updatedAt: nowIso
    })));
  }
  return { titles: newTitles.length, sales: newSales.length };
}

/** Mês encerrado em que a recuperação mexeria (bloqueia). */
export function closedPeriodsFor(entry: TrashEntry): string[] {
  const months = new Set<string>();
  (entry.payload.titles || []).forEach(t => t.competence && months.add(t.competence));
  (entry.payload.settlements || []).forEach(s => s.settlementDate && months.add(s.settlementDate.substring(0, 7)));
  return Array.from(months).filter(m => FinancialEngine.isPeriodClosed(m)).sort();
}

/** Recupera itens da lixeira. */
export async function restoreFromTrash(entries: TrashEntry[]): Promise<{ restored: number; titles: number; sales: number; errors: string[] }> {
  const errors: string[] = [];
  let restored = 0;
  let titles = 0;
  let sales = 0;
  const user = storage.getCurrentUser();
  const local = readLocal();

  for (const entry of entries) {
    const closed = closedPeriodsFor(entry);
    if (closed.length > 0) {
      errors.push(`"${entry.label}": o mês ${closed.map(m => m.split('-').reverse().join('/')).join(', ')} está encerrado. Reabra o período para recuperar.`);
      continue;
    }
    let payload: TrashPayload = entry.payload;
    if (cloudReady()) {
      const client = getSupabaseClient()!;
      const { data, error } = await client.rpc('contaju_trash_restore', { p_id: entry.id, p_user: user?.name || null });
      if (error) {
        // Item que só existe neste aparelho (não chegou à nuvem) é recuperado daqui mesmo
        const onlyLocal = local.some(e => e.id === entry.id) && /não encontrado/i.test(error.message || '');
        if (!onlyLocal) {
          errors.push(`"${entry.label}": ${error.message}`);
          continue;
        }
      } else if (data) {
        payload = data as TrashPayload;
      }
    }
    const res = putBack(payload);
    titles += res.titles;
    sales += res.sales;
    restored++;
    storage.addAuditLog({
      userName: user.name,
      userRole: user.role,
      action: 'RECUPERACAO_LIXEIRA',
      module: entry.kind === 'VENDA' ? 'Vendas' : entry.kind === 'RECEBER' ? 'Contas a Receber' : 'Contas a Pagar',
      recordId: entry.recordId,
      details: `Recuperado da lixeira: ${entry.label} (${res.titles} lançamento(s)${res.sales ? `, ${res.sales} venda(s)` : ''}).`
    });
  }

  const restoredIds = new Set(entries.map(e => e.id));
  writeLocal(readLocal().filter(e => !restoredIds.has(e.id) || errors.some(er => er.startsWith(`"${e.label}"`))));
  return { restored, titles, sales, errors };
}
