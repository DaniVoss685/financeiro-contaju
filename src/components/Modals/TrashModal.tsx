import React, { useEffect, useMemo, useState } from 'react';
import { Trash2, X, RotateCcw, CheckCircle2, AlertTriangle, Loader2, Inbox, CloudOff } from 'lucide-react';
import { formatBRL } from '../../services/financialEngine';
import { listTrash, restoreFromTrash, closedPeriodsFor, TrashEntry, TrashKind, TRASH_RETENTION_DAYS } from '../../services/trashService';

interface TrashModalProps {
  isOpen: boolean;
  onClose: () => void;
  kind: TrashKind;
  onRestored?: () => void;
}

const TITLES: Record<TrashKind, string> = {
  PAGAR: 'Lixeira de Contas a Pagar',
  RECEBER: 'Lixeira de Contas a Receber',
  VENDA: 'Lixeira de Vendas'
};

const fmtDate = (iso?: string) => {
  if (!iso) return '';
  const d = iso.substring(0, 10).split('-');
  return d.length === 3 ? `${d[2]}/${d[1]}/${d[0]}` : iso;
};

const daysLeft = (expiresAt: string) => Math.max(0, Math.ceil((new Date(expiresAt).getTime() - Date.now()) / 86400000));

export const TrashModal: React.FC<TrashModalProps> = ({ isOpen, onClose, kind, onRestored }) => {
  const [loading, setLoading] = useState(false);
  const [entries, setEntries] = useState<TrashEntry[]>([]);
  const [source, setSource] = useState<'nuvem' | 'aparelho'>('nuvem');
  const [loadError, setLoadError] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [restoring, setRestoring] = useState(false);
  const [result, setResult] = useState<{ restored: number; titles: number; sales: number; errors: string[] } | null>(null);
  const [search, setSearch] = useState('');

  const load = async () => {
    setLoading(true);
    setLoadError(null);
    const res = await listTrash();
    setEntries(res.entries.filter(e => e.kind === kind));
    setSource(res.source);
    setLoadError(res.error || null);
    setLoading(false);
  };

  useEffect(() => {
    if (isOpen) {
      setSelected(new Set());
      setResult(null);
      setSearch('');
      load();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, kind]);

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return entries;
    return entries.filter(e => `${e.label} ${e.counterpartyName || ''}`.toLowerCase().includes(q));
  }, [entries, search]);

  if (!isOpen) return null;

  const toggle = (id: string) => {
    setSelected(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  };
  const allChecked = visible.length > 0 && visible.every(e => selected.has(e.id));
  const toggleAll = () => {
    setSelected(allChecked ? new Set() : new Set(visible.map(e => e.id)));
  };

  const doRestore = async (list: TrashEntry[]) => {
    if (list.length === 0) return;
    setRestoring(true);
    const res = await restoreFromTrash(list);
    setRestoring(false);
    setResult(res);
    setSelected(new Set());
    if (res.restored > 0) onRestored?.();
    load();
  };

  const selectedEntries = entries.filter(e => selected.has(e.id));
  const selectedTotal = selectedEntries.reduce((s, e) => s + e.amount, 0);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/70 backdrop-blur-xs animate-fadeIn" onClick={onClose}>
      <div
        className="w-full max-w-2xl max-h-[92vh] flex flex-col rounded-3xl border border-[var(--border-subtle)] bg-[var(--surface-card)] shadow-2xl overflow-hidden"
        onClick={e => e.stopPropagation()}
        role="dialog"
        aria-label={TITLES[kind]}
      >
        {/* Cabeçalho */}
        <div className="px-5 sm:px-6 py-4 border-b border-[var(--border-subtle)] flex items-start justify-between gap-3 shrink-0">
          <div className="flex items-start gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl icon-tile-gold flex items-center justify-center shrink-0">
              <Trash2 className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h3 className="text-base font-bold text-[var(--text-primary)]">{TITLES[kind]}</h3>
              <p className="text-xs text-[var(--text-muted)] mt-0.5 leading-relaxed">
                O que foi excluído fica aqui por {TRASH_RETENTION_DAYS} dias. Ao recuperar, volta exatamente como estava, com pagamentos e movimentações.
              </p>
            </div>
          </div>
          <button type="button" onClick={onClose} className="p-2 rounded-xl text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)] cursor-pointer" aria-label="Fechar">
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Resultado da recuperação */}
        {result && (
          <div className="px-5 sm:px-6 pt-4 shrink-0">
            {result.restored > 0 && (
              <div className="p-3.5 rounded-2xl border border-emerald-500/30 bg-emerald-500/10 flex items-start gap-2.5 text-sm">
                <CheckCircle2 className="w-5 h-5 text-emerald-500 shrink-0 mt-px" />
                <div>
                  <div className="font-semibold text-[var(--text-primary)]">
                    {result.restored === 1 ? '1 item recuperado' : `${result.restored} itens recuperados`}
                  </div>
                  <div className="text-xs text-[var(--text-secondary)] mt-0.5">
                    {kind === 'VENDA'
                      ? `A venda voltou para a lista${result.titles > 0 ? `, com ${result.titles} lançamento(s) no Contas a Receber` : ''}.`
                      : 'Já está de volta na lista, com os pagamentos e as movimentações do banco que tinha.'}
                  </div>
                </div>
              </div>
            )}
            {result.errors.length > 0 && (
              <div className="mt-2 p-3.5 rounded-2xl border border-rose-500/30 bg-rose-500/10 flex items-start gap-2.5 text-xs text-[var(--text-primary)]">
                <AlertTriangle className="w-4 h-4 text-rose-500 shrink-0 mt-px" />
                <div className="space-y-1">{result.errors.map((er, i) => <div key={i}>{er}</div>)}</div>
              </div>
            )}
          </div>
        )}

        {/* Busca e selecionar tudo */}
        {!loading && entries.length > 0 && (
          <div className="px-5 sm:px-6 pt-4 pb-2 flex flex-col sm:flex-row sm:items-center gap-3 shrink-0">
            <label className="flex items-center gap-2 text-sm text-[var(--text-secondary)] cursor-pointer select-none min-h-[40px]">
              <input type="checkbox" checked={allChecked} onChange={toggleAll} className="w-4 h-4 rounded cursor-pointer" />
              Selecionar todos
            </label>
            <input
              type="text"
              value={search}
              onChange={e => setSearch(e.target.value)}
              placeholder="Buscar pela descrição ou nome..."
              className="sm:ml-auto w-full sm:w-64 h-10 px-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
            />
          </div>
        )}

        {/* Lista */}
        <div className="flex-1 overflow-y-auto px-5 sm:px-6 py-2">
          {loading ? (
            <div className="py-16 flex flex-col items-center gap-3 text-[var(--text-muted)] text-sm">
              <Loader2 className="w-6 h-6 animate-spin" />
              Carregando a lixeira...
            </div>
          ) : entries.length === 0 ? (
            <div className="py-16 flex flex-col items-center text-center gap-3">
              <div className="w-12 h-12 rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] flex items-center justify-center text-[var(--text-muted)]">
                <Inbox className="w-6 h-6" />
              </div>
              <div className="text-sm font-semibold text-[var(--text-primary)]">A lixeira está vazia</div>
              <div className="text-xs text-[var(--text-muted)] max-w-sm leading-relaxed">
                Quando você excluir algo aqui, ele aparece nesta lista por {TRASH_RETENTION_DAYS} dias para você poder recuperar.
              </div>
            </div>
          ) : visible.length === 0 ? (
            <div className="py-12 text-center text-sm text-[var(--text-muted)]">Nada encontrado com essa busca.</div>
          ) : (
            <ul className="space-y-2 pb-2">
              {visible.map(e => {
                const closed = closedPeriodsFor(e);
                const left = daysLeft(e.expiresAt);
                const isSel = selected.has(e.id);
                const paid = (e.payload.settlements || []).filter(s => !s.isReversed).length;
                return (
                  <li
                    key={e.id}
                    className={`rounded-2xl border p-3.5 sm:p-4 flex items-start gap-3 transition-colors ${
                      isSel ? 'border-[var(--brand-gold-fill)] bg-[var(--surface-hover)]' : 'border-[var(--border-subtle)] bg-[var(--surface-elevated)]'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={isSel}
                      onChange={() => toggle(e.id)}
                      disabled={closed.length > 0}
                      className="w-4 h-4 mt-1 rounded cursor-pointer shrink-0"
                      aria-label={`Selecionar ${e.label}`}
                    />
                    <div className="flex-1 min-w-0">
                      <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-1 sm:gap-3">
                        <div className="min-w-0">
                          <div className="text-[15px] font-bold text-[var(--text-primary)] leading-snug">{e.label}</div>
                          {e.counterpartyName && <div className="text-xs text-[var(--text-muted)] mt-0.5">{e.counterpartyName}</div>}
                        </div>
                        <div className="sm:text-right shrink-0 flex sm:block items-baseline gap-2">
                          <div className="text-sm font-bold font-mono text-[var(--text-primary)]">{formatBRL(e.amount)}</div>
                          {e.dueDate && <div className="text-[11px] text-[var(--text-muted)] whitespace-nowrap">{kind === 'VENDA' ? 'Data' : 'Venc.'} {fmtDate(e.dueDate)}</div>}
                        </div>
                      </div>
                      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-[var(--text-muted)]">
                        <span>Excluído em {fmtDate(e.deletedAt)}{e.deletedBy ? ` por ${e.deletedBy}` : ''}</span>
                        <span className={left <= 3 ? 'text-rose-500 font-semibold' : ''}>
                          {left <= 0 ? 'Some hoje' : left === 1 ? 'Some amanhã' : `Some em ${left} dias`}
                        </span>
                        {paid > 0 && <span>Tinha {paid} pagamento(s) registrado(s)</span>}
                        {kind === 'VENDA' && (e.payload.titles || []).length > 0 && <span>{e.payload.titles.length} lançamento(s) junto</span>}
                      </div>
                      {closed.length > 0 && (
                        <div className="mt-2 text-[11px] text-rose-500">Mês encerrado ({closed.map(m => m.split('-').reverse().join('/')).join(', ')}): reabra o período para recuperar.</div>
                      )}
                    </div>
                    <button
                      type="button"
                      disabled={restoring || closed.length > 0}
                      onClick={() => doRestore([e])}
                      className="shrink-0 h-9 px-3 rounded-xl border border-[var(--border-subtle)] text-xs font-semibold text-[var(--text-primary)] hover:border-[var(--brand-gold-fill)] hover:bg-[var(--surface-hover)] disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer inline-flex items-center gap-1.5"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span className="hidden sm:inline">Recuperar</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}

          {!loading && (loadError || source === 'aparelho') && entries.length > 0 && (
            <div className="mt-2 mb-3 p-3 rounded-xl border border-amber-500/30 bg-amber-500/10 text-[11px] text-[var(--text-secondary)] flex items-start gap-2">
              <CloudOff className="w-4 h-4 text-amber-500 shrink-0" />
              <span>Sem conexão com a nuvem agora: mostrando o que foi excluído neste aparelho.</span>
            </div>
          )}
        </div>

        {/* Rodapé */}
        <div className="px-5 sm:px-6 py-4 border-t border-[var(--border-subtle)] flex flex-col-reverse sm:flex-row sm:items-center justify-between gap-3 shrink-0">
          <button type="button" onClick={onClose} className="h-11 px-4 rounded-xl text-sm font-semibold text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] cursor-pointer">
            Fechar
          </button>
          {entries.length > 0 && <button
            type="button"
            disabled={selected.size === 0 || restoring}
            onClick={() => doRestore(selectedEntries)}
            className="h-11 px-5 rounded-xl btn-gold text-sm font-bold inline-flex items-center justify-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
          >
            {restoring ? <Loader2 className="w-4 h-4 animate-spin" /> : <RotateCcw className="w-4 h-4" />}
            {restoring
              ? 'Recuperando...'
              : selected.size === 0
                ? 'Recuperar selecionados'
                : `Recuperar ${selected.size} (${formatBRL(selectedTotal)})`}
          </button>}
        </div>
      </div>
    </div>
  );
};
