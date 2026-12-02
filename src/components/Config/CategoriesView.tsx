import React, { useEffect, useMemo, useState } from 'react';
import {
  Plus,
  Pencil,
  Eye,
  EyeOff,
  Check,
  X,
  ChevronDown,
  ChevronRight,
  Search,
  FolderPlus,
  Folder,
  Tag,
  ChevronsDownUp,
  ChevronsUpDown
} from 'lucide-react';
import { storage } from '../../services/storageService';
import { isRevenueAccount, isCostOrExpenseAccount } from '../../services/financialEngine';
import { calculateNextChildCode } from '../../services/chartOfAccountsEngine';
import { formatAccountDescription } from './ChartOfAccountsView';
import { Card, Button, Badge, IconBadge, TabPills } from '../Common/ui';
import { PremiumSelect } from '../Common/PremiumSelect';
import { ModalShell, Campo, Aviso, CAMPO } from '../Fiscal/nfseUi';
import type { ChartAccount } from '../../types';

type Aba = 'RECEBER' | 'PAGAR';

interface No {
  conta: ChartAccount;
  filhos: No[];
  /** categorias (folhas) ativas dentro deste grupo, em qualquer nível */
  ativas: number;
  /** categorias escondidas dentro deste grupo, em qualquer nível */
  escondidas: number;
}

const semAcento = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/** Grupos vêm em CAIXA ALTA no plano de contas; na tela ficam como frase. */
const nomeNaTela = (nome: string): string => {
  const t = (nome || '').trim();
  if (t && t === t.toUpperCase() && t !== t.toLowerCase()) {
    const l = t.toLowerCase();
    return l.charAt(0).toUpperCase() + l.slice(1);
  }
  return t;
};

const ehControle = (a: ChartAccount) => a.id.startsWith('acc-8.') || a.id === 'grp-8';

const ehDaAba = (a: ChartAccount, aba: Aba) => (aba === 'RECEBER' ? isRevenueAccount(a) : isCostOrExpenseAccount(a));

/**
 * Categorias de receita e de despesa da empresa, em linguagem simples.
 * Mostra o plano inteiro em árvore: grupo → subgrupo → categoria. O código contábil só
 * aparece para o escritório (versão contábil).
 */
export const CategoriesView: React.FC = () => {
  const [tick, setTick] = useState(0);
  const [aba, setAba] = useState<Aba>('RECEBER');
  const [busca, setBusca] = useState('');
  const [recolhidos, setRecolhidos] = useState<Set<string>>(new Set());
  const [editandoId, setEditandoId] = useState<string | null>(null);
  const [rascunho, setRascunho] = useState('');
  const [criando, setCriando] = useState<null | { modo: 'categoria' | 'grupo'; grupoId?: string }>(null);
  const [destaque, setDestaque] = useState<string | null>(null);

  const contas = useMemo(() => storage.getChartAccounts(), [tick]);

  const gravar = (alteradas: ChartAccount[]) => {
    storage.saveChartAccounts(alteradas);
    setTick(t => t + 1);
  };

  const alterar = (id: string, mudancas: Partial<ChartAccount>) => {
    gravar(storage.getChartAccounts().map(a => (a.id === id ? { ...a, ...mudancas } : a)));
  };

  /** Árvore da aba atual, já podada (só o que tem categoria da aba) e filtrada pela busca. */
  const { raizes, totalAtivas, totalDaAba } = useMemo(() => {
    const q = semAcento(busca.trim());
    const porPai = new Map<string, ChartAccount[]>();
    contas.forEach(a => {
      const pai = a.parentId || '';
      if (!porPai.has(pai)) porPai.set(pai, []);
      porPai.get(pai)!.push(a);
    });
    const ordenar = (l: ChartAccount[]) => [...l].sort((x, y) => x.code.localeCompare(y.code, undefined, { numeric: true }));

    const montar = (conta: ChartAccount): No | null => {
      if (ehControle(conta)) return null;
      if (conta.isAnalytical) {
        if (!ehDaAba(conta, aba)) return null;
        if (q && !semAcento(conta.name).includes(q)) return null;
        const ativa = conta.isActive !== false;
        return { conta, filhos: [], ativas: ativa ? 1 : 0, escondidas: ativa ? 0 : 1 };
      }
      const filhos = ordenar(porPai.get(conta.id) || [])
        .map(montar)
        .filter((n): n is No => !!n);
      const temFolhaNaBase = (porPai.get(conta.id) || []).length > 0;
      // grupo vazio só aparece se for da aba (ex.: grupo recém-criado, ainda sem categorias)
      if (filhos.length === 0) {
        if (q || temFolhaNaBase || !ehDaAba(conta, aba)) return null;
      }
      return {
        conta,
        filhos,
        ativas: filhos.reduce((s, f) => s + f.ativas, 0),
        escondidas: filhos.reduce((s, f) => s + f.escondidas, 0)
      };
    };

    const topo = ordenar(porPai.get('') || [])
      .map(montar)
      .filter((n): n is No => !!n);
    const soma = topo.reduce((s, n) => s + n.ativas, 0);

    // total da aba sem filtro de busca, para o contador da aba
    let total = 0;
    contas.forEach(a => {
      if (a.isAnalytical && a.isActive !== false && !ehControle(a) && ehDaAba(a, aba)) total += 1;
    });
    return { raizes: topo, totalAtivas: soma, totalDaAba: total };
  }, [contas, aba, busca]);

  const contagemOutraAba = useMemo(() => {
    const outra: Aba = aba === 'RECEBER' ? 'PAGAR' : 'RECEBER';
    return contas.filter(a => a.isAnalytical && a.isActive !== false && !ehControle(a) && ehDaAba(a, outra)).length;
  }, [contas, aba]);

  const idsDeGrupos = useMemo(() => {
    const ids: string[] = [];
    const visitar = (n: No) => {
      if (!n.conta.isAnalytical) {
        ids.push(n.conta.id);
        n.filhos.forEach(visitar);
      }
    };
    raizes.forEach(visitar);
    return ids;
  }, [raizes]);

  const buscando = busca.trim().length > 0;
  const alternar = (id: string) =>
    setRecolhidos(prev => {
      const novo = new Set(prev);
      if (novo.has(id)) novo.delete(id);
      else novo.add(id);
      return novo;
    });

  // Depois de criar algo: abre os grupos acima, destaca a linha nova e rola até ela.
  useEffect(() => {
    if (!destaque) return;
    const t1 = window.setTimeout(() => document.getElementById(`cat-${destaque}`)?.scrollIntoView({ block: 'center', behavior: 'smooth' }), 80);
    const t2 = window.setTimeout(() => setDestaque(null), 2800);
    return () => {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
    };
  }, [destaque]);

  const salvarNome = (conta: ChartAccount) => {
    const novo = rascunho.trim();
    if (novo && novo !== conta.name) alterar(conta.id, { name: formatAccountDescription(novo) });
    setEditandoId(null);
  };

  const campoDeNome = (conta: ChartAccount) => (
    <div className="flex items-center gap-2 flex-1 min-w-0">
      <input
        autoFocus
        value={rascunho}
        onChange={e => setRascunho(e.target.value)}
        onKeyDown={e => {
          if (e.key === 'Enter') salvarNome(conta);
          if (e.key === 'Escape') setEditandoId(null);
        }}
        aria-label="Novo nome"
        className="flex-1 min-w-0 h-10 px-3 text-sm rounded-lg border border-[var(--border-highlight)] bg-[var(--surface-input)] text-[var(--text-primary)] focus:outline-hidden focus:border-[var(--brand-gold-fill)]"
      />
      <button
        type="button"
        aria-label="Salvar nome"
        onClick={() => salvarNome(conta)}
        className="w-10 h-10 shrink-0 flex items-center justify-center rounded-lg text-[var(--status-success)] hover:bg-[var(--surface-hover)] cursor-pointer"
      >
        <Check className="w-4 h-4" />
      </button>
      <button
        type="button"
        aria-label="Cancelar"
        onClick={() => setEditandoId(null)}
        className="w-10 h-10 shrink-0 flex items-center justify-center rounded-lg text-[var(--text-muted)] hover:bg-[var(--surface-hover)] cursor-pointer"
      >
        <X className="w-4 h-4" />
      </button>
    </div>
  );

  const botaoIcone = 'w-10 h-10 flex items-center justify-center rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)] cursor-pointer transition-colors';

  const linhaCategoria = (n: No) => {
    const c = n.conta;
    const escondida = c.isActive === false;
    return (
      <li
        key={c.id}
        id={`cat-${c.id}`}
        className={`flex items-center justify-between gap-3 pl-4 pr-2 min-h-[52px] transition-colors duration-700 ${
          destaque === c.id ? 'bg-[var(--brand-gold-soft)]' : ''
        }`}
      >
        {editandoId === c.id ? (
          campoDeNome(c)
        ) : (
          <>
            <div className="flex items-center gap-3 min-w-0">
              <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${escondida ? 'bg-[var(--text-muted)] opacity-50' : 'bg-[var(--brand-gold)]'}`} />
              <span className={`text-sm truncate ${escondida ? 'text-[var(--text-muted)] line-through' : 'text-[var(--text-primary)]'}`}>{c.name}</span>
              <span className="adv-only text-xs font-mono text-[var(--text-muted)] shrink-0">{c.code}</span>
              {escondida && <Badge className="shrink-0">Escondida</Badge>}
            </div>
            <div className="flex items-center shrink-0">
              {!escondida && (
                <button
                  type="button"
                  title="Mudar o nome"
                  aria-label={`Mudar o nome de ${c.name}`}
                  onClick={() => {
                    setEditandoId(c.id);
                    setRascunho(c.name);
                  }}
                  className={botaoIcone}
                >
                  <Pencil className="w-4 h-4" />
                </button>
              )}
              <button
                type="button"
                title={escondida ? 'Mostrar de novo nos lançamentos' : 'Esconder dos lançamentos'}
                aria-label={escondida ? `Mostrar ${c.name} de novo` : `Esconder ${c.name}`}
                onClick={() => alterar(c.id, { isActive: escondida })}
                className={`${botaoIcone} ${escondida ? 'hover:text-[var(--status-success)]' : 'hover:text-[var(--status-danger)]'}`}
              >
                {escondida ? <Eye className="w-4 h-4" /> : <EyeOff className="w-4 h-4" />}
              </button>
            </div>
          </>
        )}
      </li>
    );
  };

  const blocoGrupo = (n: No, nivel: number): React.ReactNode => {
    const c = n.conta;
    const aberto = buscando || !recolhidos.has(c.id);
    const topo = nivel === 0;
    const podeReceberCategoria = !n.filhos.some(f => !f.conta.isAnalytical);
    const conteudo = (
      <>
        <div className={`flex items-center gap-2 ${topo ? 'px-4 sm:px-5 py-3.5' : 'pl-3 pr-2 py-2.5'}`}>
          <button
            type="button"
            onClick={() => alternar(c.id)}
            aria-expanded={aberto}
            aria-label={`${aberto ? 'Recolher' : 'Abrir'} ${nomeNaTela(c.name)}`}
            className="flex items-center gap-3 flex-1 min-w-0 text-left cursor-pointer min-h-10"
          >
            {topo ? (
              <IconBadge tone="gold">
                <Folder />
              </IconBadge>
            ) : aberto ? (
              <ChevronDown className="w-4 h-4 text-[var(--text-muted)] shrink-0" />
            ) : (
              <ChevronRight className="w-4 h-4 text-[var(--text-muted)] shrink-0" />
            )}
            {editandoId === c.id ? null : (
              <span className="min-w-0">
                <span className={`block truncate ${topo ? 'text-[15px] font-semibold' : 'text-sm font-medium'} text-[var(--text-primary)]`}>
                  {nomeNaTela(c.name)}
                  <span className="adv-only ml-2 text-xs font-mono font-normal text-[var(--text-muted)]">{c.code}</span>
                </span>
                <span className="block text-xs text-[var(--text-muted)] mt-0.5">
                  {n.ativas} {n.ativas === 1 ? 'categoria' : 'categorias'}
                  {n.escondidas > 0 && ` · ${n.escondidas} ${n.escondidas === 1 ? 'escondida' : 'escondidas'}`}
                </span>
              </span>
            )}
          </button>
          {editandoId === c.id ? (
            campoDeNome(c)
          ) : (
            <div className="flex items-center shrink-0">
              <button
                type="button"
                title="Mudar o nome do grupo"
                aria-label={`Mudar o nome de ${nomeNaTela(c.name)}`}
                onClick={() => {
                  setEditandoId(c.id);
                  setRascunho(nomeNaTela(c.name));
                }}
                className={botaoIcone}
              >
                <Pencil className="w-4 h-4" />
              </button>
              {podeReceberCategoria && (
                <button
                  type="button"
                  title="Nova categoria neste grupo"
                  aria-label={`Nova categoria em ${nomeNaTela(c.name)}`}
                  onClick={() => setCriando({ modo: 'categoria', grupoId: c.id })}
                  className={`${botaoIcone} hover:text-[var(--brand-gold)]`}
                >
                  <Plus className="w-4 h-4" />
                </button>
              )}
            </div>
          )}
        </div>
        {aberto && (
          <div className={topo ? 'border-t border-[var(--border-subtle)]' : ''}>
            {n.filhos.some(f => f.conta.isAnalytical) && (
              <ul className="divide-y divide-[var(--border-subtle)]">{n.filhos.filter(f => f.conta.isAnalytical).map(linhaCategoria)}</ul>
            )}
            {n.filhos.some(f => !f.conta.isAnalytical) && (
              <div className={`${topo ? 'px-3 sm:px-4 py-3' : 'pl-4 py-1'} space-y-2`}>
                {n.filhos.filter(f => !f.conta.isAnalytical).map(f => blocoGrupo(f, nivel + 1))}
              </div>
            )}
            {n.filhos.length === 0 && (
              <div className="px-5 py-4 text-sm text-[var(--text-muted)]">
                Nenhuma categoria aqui ainda.{' '}
                <button type="button" onClick={() => setCriando({ modo: 'categoria', grupoId: c.id })} className="text-[var(--brand-gold)] font-medium cursor-pointer">
                  Criar a primeira
                </button>
              </div>
            )}
          </div>
        )}
      </>
    );

    if (topo) {
      return (
        <div key={c.id} id={`cat-${c.id}`}>
          <Card padded={false}>{conteudo}</Card>
        </div>
      );
    }
    return (
      <div key={c.id} id={`cat-${c.id}`} className="rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)]/40 overflow-hidden">
        {conteudo}
      </div>
    );
  };

  return (
    <div className="space-y-5">
      <p className="text-sm text-[var(--text-secondary)] max-w-3xl">
        Estas são as categorias que aparecem quando você lança uma receita ou uma despesa, organizadas por grupo. Crie as da sua empresa, mude o nome ou esconda as que você não usa.
      </p>

      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <TabPills
          value={aba}
          onChange={id => {
            setAba(id as Aba);
            setBusca('');
          }}
          tabs={[
            { id: 'RECEBER', label: 'Receitas', count: aba === 'RECEBER' ? totalDaAba : contagemOutraAba },
            { id: 'PAGAR', label: 'Despesas', count: aba === 'PAGAR' ? totalDaAba : contagemOutraAba }
          ]}
        />
        <div className="flex items-center gap-2 flex-wrap">
          <Button icon={<FolderPlus className="w-4 h-4" />} onClick={() => setCriando({ modo: 'grupo' })}>
            Novo grupo
          </Button>
          <Button variant="primary" icon={<Plus className="w-4 h-4" />} onClick={() => setCriando({ modo: 'categoria' })}>
            Nova categoria
          </Button>
        </div>
      </div>

      <div className="flex flex-col sm:flex-row sm:items-center gap-3">
        <div className="relative flex-1 min-w-0">
          <Search className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-[var(--text-muted)] pointer-events-none" />
          <input
            value={busca}
            onChange={e => setBusca(e.target.value)}
            placeholder="Buscar categoria"
            aria-label="Buscar categoria"
            className={`${CAMPO} pl-10`}
          />
        </div>
        <div className="flex items-center gap-1 shrink-0">
          <Button variant="ghost" icon={<ChevronsUpDown className="w-4 h-4" />} onClick={() => setRecolhidos(new Set())}>
            Abrir tudo
          </Button>
          <Button variant="ghost" icon={<ChevronsDownUp className="w-4 h-4" />} onClick={() => setRecolhidos(new Set(idsDeGrupos))}>
            Recolher tudo
          </Button>
        </div>
      </div>

      {raizes.length === 0 ? (
        <Card className="text-center py-12">
          <div className="mx-auto w-12 h-12 rounded-2xl flex items-center justify-center bg-[var(--brand-gold-soft)] text-[var(--brand-gold)]">
            <Tag className="w-6 h-6" />
          </div>
          <h3 className="mt-4 text-[15px] font-semibold text-[var(--text-primary)]">
            {buscando ? 'Nenhuma categoria encontrada' : aba === 'PAGAR' ? 'Nenhuma categoria de despesa ainda' : 'Nenhuma categoria de receita ainda'}
          </h3>
          <p className="mt-1 text-sm text-[var(--text-muted)]">
            {buscando ? `Nada com “${busca.trim()}”. Tente outra palavra.` : 'Crie a primeira para usar nos seus lançamentos.'}
          </p>
          {!buscando && (
            <div className="mt-5">
              <Button variant="primary" icon={<Plus className="w-4 h-4" />} onClick={() => setCriando({ modo: 'categoria' })}>
                Nova categoria
              </Button>
            </div>
          )}
        </Card>
      ) : (
        <div className="space-y-4">
          {buscando && (
            <p className="text-sm text-[var(--text-muted)]">
              {totalAtivas === 0 ? 'Só categorias escondidas combinam com a busca.' : `${totalAtivas} ${totalAtivas === 1 ? 'categoria encontrada' : 'categorias encontradas'}`}
            </p>
          )}
          {raizes.map(n => blocoGrupo(n, 0))}
        </div>
      )}

      {criando && (
        <NovaCategoriaModal
          aba={aba}
          modo={criando.modo}
          grupoInicial={criando.grupoId}
          contas={contas}
          onClose={() => setCriando(null)}
          onCriada={nova => {
            // abre os grupos acima da nova linha
            setRecolhidos(prev => {
              const novo = new Set(prev);
              let pai = nova.parentId;
              while (pai) {
                novo.delete(pai);
                pai = storage.getChartAccounts().find(a => a.id === pai)?.parentId || null;
              }
              novo.delete(nova.id);
              return novo;
            });
            setBusca('');
            setCriando(null);
            setTick(t => t + 1);
            setDestaque(nova.id);
          }}
        />
      )}
    </div>
  );
};

/* ------------------------------------------------------------------ */

interface ModalProps {
  aba: Aba;
  modo: 'categoria' | 'grupo';
  grupoInicial?: string;
  contas: ChartAccount[];
  onClose: () => void;
  onCriada: (conta: ChartAccount) => void;
}

/** Cria uma categoria dentro de um grupo, ou um grupo novo (que herda as regras de um grupo parecido). */
const NovaCategoriaModal: React.FC<ModalProps> = ({ aba, modo, grupoInicial, contas, onClose, onCriada }) => {
  const [nome, setNome] = useState('');
  const [erro, setErro] = useState('');

  // Grupos "de baixo" (que não têm subgrupos) e que são desta aba: onde uma categoria pode morar.
  const grupos = useMemo(() => {
    const porId = new Map<string, ChartAccount>();
    contas.forEach(c => porId.set(c.id, c));
    const temSubgrupo = new Set<string>();
    contas.forEach(c => {
      if (!c.isAnalytical && c.parentId) temSubgrupo.add(c.parentId);
    });
    const caminho = (c: ChartAccount): string => {
      const partes: string[] = [];
      let atual: ChartAccount | undefined = c;
      while (atual) {
        partes.unshift(nomeNaTela(atual.name));
        atual = atual.parentId ? porId.get(atual.parentId) : undefined;
      }
      return partes.join(' › ');
    };
    return contas
      .filter(c => !c.isAnalytical && !ehControle(c) && !temSubgrupo.has(c.id) && ehDaAba(c, aba))
      // deduções e afins (código 1.x) vão para o fim da lista nas despesas, para a sugestão inicial ser um grupo comum
      .sort((x, y) => {
        const fim = (c: ChartAccount) => (aba === 'PAGAR' && c.code.startsWith('1') ? 1 : 0);
        return fim(x) - fim(y) || x.code.localeCompare(y.code, undefined, { numeric: true });
      })
      .map(c => ({ conta: c, rotulo: caminho(c) }));
  }, [contas, aba]);

  // Para criar um grupo novo ele precisa nascer ao lado de um grupo existente (mesma "pasta" de cima).
  const modelos = useMemo(() => grupos.filter(g => !!g.conta.parentId), [grupos]);

  const [grupoId, setGrupoId] = useState(() => {
    const lista = modo === 'grupo' ? modelos : grupos;
    if (grupoInicial && lista.some(g => g.conta.id === grupoInicial)) return grupoInicial;
    return lista[0]?.conta.id || '';
  });

  const lista = modo === 'grupo' ? modelos : grupos;
  const escolhido = lista.find(g => g.conta.id === grupoId)?.conta;

  const salvar = () => {
    setErro('');
    const limpo = nome.trim();
    if (!limpo) {
      setErro(modo === 'grupo' ? 'Escreva o nome do grupo.' : 'Escreva o nome da categoria.');
      return;
    }
    if (!escolhido) {
      setErro('Escolha onde ela fica.');
      return;
    }
    const todas = storage.getChartAccounts();
    const formatado = formatAccountDescription(limpo);
    const paiDoNovo = modo === 'grupo' ? todas.find(a => a.id === escolhido.parentId) : escolhido;
    if (!paiDoNovo) {
      setErro('Não foi possível encontrar o grupo escolhido. Atualize a tela e tente de novo.');
      return;
    }
    const irmaos = todas.filter(a => a.parentId === paiDoNovo.id);
    if (irmaos.some(a => semAcento(a.name.trim()) === semAcento(formatado))) {
      setErro(modo === 'grupo' ? 'Já existe um grupo com esse nome aqui.' : 'Já existe uma categoria com esse nome neste grupo.');
      return;
    }
    const codigo = calculateNextChildCode(paiDoNovo.code, todas);
    if (todas.some(a => a.code.trim() === codigo)) {
      setErro('Não foi possível gerar um código livre. Tente de novo.');
      return;
    }
    const modeloRegras = escolhido; // para grupo novo: copia as regras do grupo parecido; para categoria: do grupo onde cai
    const linhaDre = modeloRegras.dremap?.line || 'NAO_APLICAVEL';
    const nova: ChartAccount = {
      id: `${modo === 'grupo' ? 'grp' : 'acc'}-${Date.now()}`,
      code: codigo,
      name: formatado,
      parentId: paiDoNovo.id,
      nature: modeloRegras.nature,
      dremap:
        modo === 'grupo'
          ? { include: false, line: linhaDre, multiplier: modeloRegras.dremap?.multiplier ?? (aba === 'RECEBER' ? 1 : -1) }
          : { include: linhaDre !== 'NAO_APLICAVEL', line: linhaDre, multiplier: modeloRegras.dremap?.multiplier ?? (aba === 'RECEBER' ? 1 : -1) },
      cashFlowCategory: modeloRegras.cashFlowCategory,
      isAnalytical: modo === 'categoria',
      isSynthetic: modo === 'grupo',
      isActive: true,
      status: 'ATIVO',
      dreLineMapping: linhaDre
    };
    storage.saveChartAccounts([...todas, nova]);
    const usuario = storage.getCurrentUser();
    storage.addAuditLog({
      userName: usuario.name,
      userRole: usuario.role,
      action: modo === 'grupo' ? 'CRIACAO_GRUPO_CATEGORIAS' : 'CRIACAO_CATEGORIA',
      module: 'Plano de Contas',
      recordId: nova.id,
      details: `${modo === 'grupo' ? 'Grupo' : 'Categoria'} ${nova.code} - ${nova.name} criado pela tela de Categorias.`
    });
    onCriada(nova);
  };

  const semOpcoes = lista.length === 0;

  return (
    <ModalShell
      size="md"
      icon={modo === 'grupo' ? <FolderPlus /> : <Tag />}
      title={modo === 'grupo' ? 'Novo grupo' : aba === 'RECEBER' ? 'Nova categoria de receita' : 'Nova categoria de despesa'}
      subtitle={modo === 'grupo' ? 'Um grupo junta categorias parecidas, como “Despesas com pessoal”.' : 'Ela passa a aparecer na hora de lançar.'}
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" className="h-12 sm:h-10" onClick={onClose}>
            Cancelar
          </Button>
          <Button variant="primary" className="h-12 sm:h-10" onClick={salvar} disabled={semOpcoes} icon={<Check className="w-4 h-4" />}>
            {modo === 'grupo' ? 'Criar grupo' : 'Criar categoria'}
          </Button>
        </>
      }
    >
      <form
        className="space-y-5"
        onSubmit={e => {
          e.preventDefault();
          salvar();
        }}
      >
        {erro && <Aviso tipo="erro">{erro}</Aviso>}
        {semOpcoes && <Aviso tipo="aviso">Não há grupo disponível para isso nesta aba.</Aviso>}
        <Campo label={modo === 'grupo' ? 'Nome do grupo' : 'Nome da categoria'}>
          <input autoFocus value={nome} onChange={e => setNome(e.target.value)} className={CAMPO} maxLength={80} />
        </Campo>
        <Campo
          label={modo === 'grupo' ? 'Funciona como' : 'Em qual grupo ela fica'}
          hint={
            modo === 'grupo'
              ? 'O novo grupo segue as mesmas regras do que você escolher aqui, e fica ao lado dele.'
              : 'A categoria segue as regras do grupo escolhido.'
          }
        >
          <PremiumSelect value={grupoId} onChange={e => setGrupoId(e.target.value)} className={CAMPO} disabled={semOpcoes}>
            {lista.map(g => (
              <option key={g.conta.id} value={g.conta.id}>
                {g.rotulo}
              </option>
            ))}
          </PremiumSelect>
        </Campo>
      </form>
    </ModalShell>
  );
};
