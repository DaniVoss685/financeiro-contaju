import React, { useMemo, useState } from 'react';
import { X, Layers, Calendar, CheckCircle2, AlertCircle, Repeat } from 'lucide-react';
import { advanceCompetence } from '../../utils/dateUtils';
import { formatBRL } from '../../services/financialEngine';
import { DueMonthMode, inferDueMonthMode, buildRecurrencePlan, buildRecurringTitles, RecurrenceFrequency, FREQUENCY_OPTIONS, DEFAULT_COUNT, COUNT_PRESETS, isDayBased, nextAfter, RecurrenceEnd, endDateFor } from '../../services/recurrenceService';
import { RecurrenceEndPicker } from '../Common/RecurrenceEndPicker';
import { PremiumSelect } from '../Common/PremiumSelect';
import { FinancialTitle } from '../../types';
import { storage } from '../../services/storageService';
import { getFilteredChartAccounts, formatChartAccountSelectOptions } from '../../services/financialEngine';
import { SearchableSelect, SelectOption } from '../Common/SearchableSelect';
import { DateField, MonthField } from '../Common/DateField';

interface BatchEditTitlesModalProps {
  isOpen: boolean;
  selectedTitleIds: string[];
  type: 'RECEBER' | 'PAGAR';
  onClose: () => void;
  onSaved: () => void;
}

export const BatchEditTitlesModal: React.FC<BatchEditTitlesModalProps> = ({
  isOpen,
  selectedTitleIds,
  type,
  onClose,
  onSaved
}) => {
  const [enableCompetence, setEnableCompetence] = useState(false);
  const [competence, setCompetence] = useState('');

  const [enableDueDate, setEnableDueDate] = useState(false);
  const [dueDateMode, setDueDateMode] = useState<'FIXED' | 'POSTPONE'>('FIXED');
  const [newDueDate, setNewDueDate] = useState('');
  const [postponeDays, setPostponeDays] = useState<number>(30);

  const [enableAccount, setEnableAccount] = useState(false);
  const [accountId, setAccountId] = useState('');

  const [enableBank, setEnableBank] = useState(false);
  const [expectedBankAccountId, setExpectedBankAccountId] = useState('');

  // Tornar recorrente (repetir nos próximos meses)
  const [enableRecurring, setEnableRecurring] = useState(false);
  const [recurringCount, setRecurringCount] = useState<number>(12);
  const [recurringEnd, setRecurringEnd] = useState<RecurrenceEnd>('SEMPRE');
  const [recurringUntil, setRecurringUntil] = useState('');
  const [recurringFrequency, setRecurringFrequency] = useState<RecurrenceFrequency>('MENSAL');
  const STEP: Record<RecurrenceFrequency, number> = { SEMANAL: 0, QUINZENAL: 0, MENSAL: 1, TRIMESTRAL: 3, SEMESTRAL: 6, ANUAL: 12 };
  const startFor = (t: FinancialTitle) => advanceCompetence(t.competence, STEP[recurringFrequency] || 1);
  const firstDueFor = (t: FinancialTitle) => (isDayBased(recurringFrequency) && t.dueDate ? nextAfter(t.dueDate, recurringFrequency) : undefined);
  const [recurringDayMode, setRecurringDayMode] = useState<number>(0); // 0 = o mesmo dia de cada lançamento
  const [recurringDueMonth, setRecurringDueMonth] = useState<'AUTO' | DueMonthMode>('AUTO');
  const [doneInfo, setDoneInfo] = useState<{ updated: number; created: number; recurringTitles: number } | null>(null);

  const [errorMessage, setErrorMessage] = useState('');

  const fmtComp = (c: string) => (c ? c.split('-').reverse().join('/') : '');
  const fmtDate = (d: string) => (d ? d.split('-').reverse().join('/') : '');

  // Prévia: para cada lançamento selecionado, os meses que serão criados depois dele
  const recurringPreview = useMemo(() => {
    if (!isOpen || !enableRecurring) return [];
    const titles = storage.getTitles();
    const chosen = titles.filter(t => selectedTitleIds.includes(t.id) && t.documentState !== 'CANCELADO')
      .sort((a, b) => (a.competence || '').localeCompare(b.competence || ''));
    return chosen.map(t => {
      const dueMonth: DueMonthMode = recurringDueMonth === 'AUTO' ? inferDueMonthMode(t) : recurringDueMonth;
      const dueDay = recurringDayMode || parseInt((t.dueDate || '').split('-')[2] || '10', 10) || 10;
      const plan = buildRecurrencePlan({
        ref: { type: t.type, counterpartyId: t.counterpartyId, description: t.description || '' },
        startCompetence: startFor(t),
        count: recurringCount,
        dueDay,
        dueMonth,
        existing: titles,
        frequency: recurringFrequency,
        firstDueDate: firstDueFor(t),
        untilDate: endDateFor(recurringEnd, recurringUntil)
      });
      const toCreate = plan.filter(p => !p.exists && !p.closed);
      return { title: t, dueMonth, dueDay, plan, toCreate };
    });
  }, [isOpen, enableRecurring, selectedTitleIds, recurringCount, recurringDayMode, recurringDueMonth, recurringFrequency, recurringEnd, recurringUntil]);
  const recurringNewTotal = recurringPreview.reduce((s, p) => s + p.toCreate.length, 0);
  const recurringNewValue = recurringPreview.reduce((s, p) => s + p.toCreate.length * (p.title.originalAmount || 0), 0);

  if (!isOpen || selectedTitleIds.length === 0) return null;

  const allChartAccounts = storage.getChartAccounts();
  const chartAccounts = getFilteredChartAccounts(allChartAccounts, type);
  const bankAccounts = storage.getBankAccounts().filter(a => a.status === 'ATIVO');

  const chartAccountOptions: SelectOption[] = formatChartAccountSelectOptions(chartAccounts);

  const bankAccountOptions: SelectOption[] = [
    { value: '', label: 'Indiferente / Não definida' },
    ...bankAccounts.map(b => ({
      value: b.id,
      label: b.name,
      sublabel: b.institution
    }))
  ];

  const handleApply = (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage('');

    if (enableRecurring && recurringEnd === 'ATE' && !recurringUntil) {
      setErrorMessage('Informe até quando repete.');
      return;
    }
    if (!enableCompetence && !enableDueDate && !enableAccount && !enableBank && !enableRecurring) {
      setErrorMessage('Selecione ao menos um campo para alterar em massa.');
      return;
    }

    if (enableCompetence && !competence) {
      setErrorMessage('Informe a nova competência.');
      return;
    }

    if (enableDueDate && dueDateMode === 'FIXED' && !newDueDate) {
      setErrorMessage('Informe a nova data de vencimento.');
      return;
    }

    if (enableAccount && !accountId) {
      setErrorMessage('Selecione a conta analítica do plano de contas.');
      return;
    }

    const titles = storage.getTitles();
    const setIds = new Set(selectedTitleIds);
    let updatedCount = 0;

    const updated = titles.map(t => {
      if (!setIds.has(t.id)) return t;
      if (!enableCompetence && !enableDueDate && !enableAccount && !enableBank) return t;

      const updates: Partial<FinancialTitle> = {};

      if (enableCompetence && competence) {
        updates.competence = competence;
      }

      if (enableDueDate) {
        if (dueDateMode === 'FIXED' && newDueDate) {
          updates.dueDate = newDueDate;
          updates.expectedCashDate = newDueDate;
        } else if (dueDateMode === 'POSTPONE' && postponeDays) {
          const parts = t.dueDate.split('-').map(Number);
          const dateObj = new Date(parts[0], parts[1] - 1, parts[2]);
          dateObj.setDate(dateObj.getDate() + postponeDays);
          const nextY = dateObj.getFullYear();
          const nextM = String(dateObj.getMonth() + 1).padStart(2, '0');
          const nextD = String(dateObj.getDate()).padStart(2, '0');
          const finalDate = `${nextY}-${nextM}-${nextD}`;
          updates.dueDate = finalDate;
          updates.expectedCashDate = finalDate;
        }
      }

      if (enableAccount && accountId) {
        updates.accountId = accountId;
      }

      if (enableBank) {
        updates.expectedBankAccountId = expectedBankAccountId || undefined;
      }

      updatedCount++;
      return {
        ...t,
        ...updates,
        updatedAt: new Date().toISOString()
      };
    });

    if (enableCompetence || enableDueDate || enableAccount || enableBank) {
      storage.saveTitles(updated);
    } else {
      updatedCount = 0;
    }

    // Tornar recorrente: para cada selecionado, cria os próximos meses (sem repetir o que já existe)
    let createdCount = 0;
    let recurringTitlesCount = 0;
    if (enableRecurring) {
      let all = storage.getTitles();
      const chosen = all.filter(t => setIds.has(t.id) && t.documentState !== 'CANCELADO')
        .sort((a, b) => (a.competence || '').localeCompare(b.competence || ''));
      const created: FinancialTitle[] = [];
      const baseUpdates = new Map<string, FinancialTitle>();
      for (const t of chosen) {
        const dueMonth: DueMonthMode = recurringDueMonth === 'AUTO' ? inferDueMonthMode(t) : recurringDueMonth;
        const dueDay = recurringDayMode || parseInt((t.dueDate || '').split('-')[2] || '10', 10) || 10;
        const { newTitles, updatedBase } = buildRecurringTitles(t, {
          startCompetence: startFor(t),
          count: recurringCount,
          dueDay,
          dueMonth,
          existing: [...all, ...created],
          frequency: recurringFrequency,
          firstDueDate: firstDueFor(t),
          untilDate: endDateFor(recurringEnd, recurringUntil),
          forever: recurringEnd === 'SEMPRE'
        });
        created.push(...newTitles);
        baseUpdates.set(t.id, updatedBase);
        if (newTitles.length > 0) recurringTitlesCount++;
      }
      all = all.map(t => baseUpdates.get(t.id) || t);
      storage.saveTitles([...created, ...all]);
      createdCount = created.length;
    }

    const currentUser = storage.getCurrentUser();
    storage.addAuditLog({
      userName: currentUser.name,
      userRole: currentUser.role,
      action: 'ALTERACAO_EM_MASSA_TITULOS',
      module: type === 'RECEBER' ? 'Contas a Receber' : 'Contas a Pagar',
      recordId: `batch-${selectedTitleIds.length}`,
      details: `Alteração em lote aplicada a ${updatedCount} lançamentos.${enableRecurring ? ` Recorrência: ${createdCount} lançamento(s) criados a partir de ${recurringTitlesCount} selecionado(s), ${recurringEnd === 'SEMPRE' ? 'sempre' : 'até ' + recurringUntil}.` : ''}`
    });

    setDoneInfo({ updated: updatedCount, created: createdCount, recurringTitles: recurringTitlesCount });
  };

  if (doneInfo) {
    return (
      <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
        <div className="bg-[var(--surface-card)] rounded-3xl shadow-2xl max-w-md w-full p-7 text-center border border-[var(--border-subtle)]">
          <div className="mx-auto w-14 h-14 rounded-2xl bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center text-emerald-600 mb-4">
            <CheckCircle2 className="w-7 h-7" />
          </div>
          <h3 className="text-base font-bold text-[var(--text-primary)] mb-2">Alteração em massa concluída</h3>
          <div className="text-sm text-[var(--text-secondary)] space-y-1 mb-6">
            {doneInfo.updated > 0 && <p>{doneInfo.updated} lançamento(s) alterado(s).</p>}
            {enableRecurring && (
              <p>
                {doneInfo.created > 0
                  ? <><strong className="text-[var(--text-primary)]">{doneInfo.created} lançamento(s)</strong> criado(s) para os próximos meses, a partir de {doneInfo.recurringTitles} selecionado(s).</>
                  : 'Nenhum mês novo foi criado: os próximos meses já existiam.'}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={() => { setDoneInfo(null); setEnableRecurring(false); onSaved(); onClose(); }}
            className="w-full h-11 rounded-xl btn-gold text-sm font-bold cursor-pointer"
          >
            Entendi
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="bg-white rounded-xl shadow-2xl max-w-2xl w-full overflow-hidden border border-slate-200 animate-in fade-in zoom-in-95 max-h-[92vh] flex flex-col">
        
        {/* Header */}
        <div className="px-6 py-4 flex items-center justify-between border-b border-amber-500/30 bg-gradient-to-r from-slate-950 via-slate-900 to-slate-950 text-white">
          <div className="flex items-center space-x-2">
            <Layers className="w-5 h-5 text-amber-400" />
            <div>
              <h2 className="text-base font-bold text-white">
                Alteração em Massa ({selectedTitleIds.length} selecionados)
              </h2>
              <p className="text-[11px] text-slate-300">
                Escolha os campos que deseja alterar simultaneamente nos títulos selecionados.
              </p>
            </div>
          </div>
          <button onClick={onClose} className="text-slate-400 hover:text-white p-1 rounded-lg">
            <X className="w-5 h-5" />
          </button>
        </div>

        {errorMessage && (
          <div className="mx-6 mt-4 p-3 bg-rose-50 border border-rose-200 rounded-lg flex items-center text-xs text-rose-800">
            <AlertCircle className="w-4 h-4 mr-2 flex-shrink-0" />
            <span>{errorMessage}</span>
          </div>
        )}

        <form onSubmit={handleApply} className="p-4 sm:p-6 space-y-4 text-xs overflow-y-auto flex-1">
          
          {/* Opção: Competência */}
          <div className="p-3 rounded-lg border border-slate-200 bg-slate-50 space-y-2">
            <div className="flex items-center justify-between">
              <label className="flex items-center space-x-2 cursor-pointer font-medium text-slate-800">
                <input
                  type="checkbox"
                  checked={enableCompetence}
                  onChange={(e) => setEnableCompetence(e.target.checked)}
                  className="rounded text-amber-500 focus:ring-amber-500"
                />
                <span>Alterar Competência de Todos</span>
              </label>
            </div>
            {enableCompetence && (
              <div className="pt-2 pl-6">
                <MonthField
                  value={competence}
                  onChange={(e) => setCompetence(e.target.value)}
                  className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs bg-white w-full"
                  required={enableCompetence}
                />
              </div>
            )}
          </div>

          {/* Opção: Vencimento */}
          <div className="p-3 rounded-lg border border-slate-200 bg-slate-50 space-y-2">
            <div className="flex items-center justify-between">
              <label className="flex items-center space-x-2 cursor-pointer font-medium text-slate-800">
                <input
                  type="checkbox"
                  checked={enableDueDate}
                  onChange={(e) => setEnableDueDate(e.target.checked)}
                  className="rounded text-amber-500 focus:ring-amber-500"
                />
                <span>Alterar Data de Vencimento</span>
              </label>
            </div>
            {enableDueDate && (
              <div className="pt-2 pl-6 space-y-2">
                <div className="flex items-center space-x-4">
                  <label className="flex items-center space-x-1.5 cursor-pointer text-slate-700">
                    <input
                      type="radio"
                      name="dueDateMode"
                      checked={dueDateMode === 'FIXED'}
                      onChange={() => setDueDateMode('FIXED')}
                      className="text-amber-500 focus:ring-amber-500"
                    />
                    <span>Data Fixa</span>
                  </label>
                  <label className="flex items-center space-x-1.5 cursor-pointer text-slate-700">
                    <input
                      type="radio"
                      name="dueDateMode"
                      checked={dueDateMode === 'POSTPONE'}
                      onChange={() => setDueDateMode('POSTPONE')}
                      className="text-amber-500 focus:ring-amber-500"
                    />
                    <span>Postergar Dias (+X dias)</span>
                  </label>
                </div>

                {dueDateMode === 'FIXED' ? (
                  <DateField
                    value={newDueDate}
                    onChange={(e) => setNewDueDate(e.target.value)}
                    className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs bg-white w-full"
                    required={enableDueDate && dueDateMode === 'FIXED'}
                  />
                ) : (
                  <div className="flex items-center space-x-2">
                    <span className="text-slate-600">Adicionar</span>
                    <input
                      type="number"
                      min="1"
                      max="365"
                      value={postponeDays}
                      onChange={(e) => setPostponeDays(parseInt(e.target.value) || 0)}
                      className="w-24 rounded-lg border border-slate-300 px-3 py-1.5 text-xs bg-white text-center font-bold"
                    />
                    <span className="text-slate-600">dias ao vencimento atual de cada um</span>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Opção: Categoria / Plano de Contas */}
          <div className="p-3 rounded-lg border border-slate-200 bg-slate-50 space-y-2">
            <div className="flex items-center justify-between">
              <label className="flex items-center space-x-2 cursor-pointer font-medium text-slate-800">
                <input
                  type="checkbox"
                  checked={enableAccount}
                  onChange={(e) => setEnableAccount(e.target.checked)}
                  className="rounded text-amber-500 focus:ring-amber-500"
                />
                <span>
                  Alterar Classificação Contábil ({type === 'RECEBER' ? 'Apenas Receitas' : 'Apenas Custos & Despesas'})
                </span>
              </label>
              <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${
                type === 'RECEBER' 
                  ? 'bg-emerald-50 text-emerald-700 border-emerald-200' 
                  : 'bg-rose-50 text-rose-700 border-rose-200'
              }`}>
                {type === 'RECEBER' ? 'Receitas' : 'Custos & Despesas'}
              </span>
            </div>
            {enableAccount && (
              <div className="pt-2 pl-6">
                <SearchableSelect
                  options={chartAccountOptions}
                  value={accountId}
                  onChange={setAccountId}
                  placeholder={type === 'RECEBER' ? "Selecione nova conta de receita..." : "Selecione nova conta de custos/despesas..."}
                  searchPlaceholder="Buscar conta analítica..."
                  required={enableAccount}
                />
              </div>
            )}
          </div>

          {/* Opção: Banco Previsto */}
          <div className="p-3 rounded-lg border border-slate-200 bg-slate-50 space-y-2">
            <div className="flex items-center justify-between">
              <label className="flex items-center space-x-2 cursor-pointer font-medium text-slate-800">
                <input
                  type="checkbox"
                  checked={enableBank}
                  onChange={(e) => setEnableBank(e.target.checked)}
                  className="rounded text-amber-500 focus:ring-amber-500"
                />
                <span>Alterar Conta Bancária Prevista</span>
              </label>
            </div>
            {enableBank && (
              <div className="pt-2 pl-6">
                <SearchableSelect
                  options={bankAccountOptions}
                  value={expectedBankAccountId}
                  onChange={setExpectedBankAccountId}
                  placeholder="Selecione o banco previsto..."
                />
              </div>
            )}
          </div>

          {/* Opção: Tornar recorrente */}
          <div className={`p-3 rounded-lg border space-y-2 ${enableRecurring ? 'border-purple-300 bg-purple-50/70' : 'border-slate-200 bg-slate-50'}`}>
            <label className="flex items-center space-x-2 cursor-pointer font-medium text-slate-800">
              <input
                type="checkbox"
                checked={enableRecurring}
                onChange={(e) => setEnableRecurring(e.target.checked)}
                className="rounded text-amber-500 focus:ring-amber-500"
              />
              <Repeat className="w-3.5 h-3.5 text-purple-600" />
              <span>Tornar recorrente (repetir nos próximos meses)</span>
            </label>
            {enableRecurring && (
              <div className="pt-2 pl-6 space-y-3">
                <p className="text-[11px] text-slate-600 leading-relaxed">
                  Cada lançamento selecionado se repete depois dele, com o mesmo valor, descrição, fornecedor e categoria.
                </p>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">Repete a cada *</label>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2" role="radiogroup" aria-label="Frequência">
                    {FREQUENCY_OPTIONS.map(o => (
                      <button
                        key={o.id}
                        type="button"
                        role="radio"
                        aria-checked={recurringFrequency === o.id}
                        onClick={() => { setRecurringFrequency(o.id); setRecurringCount(DEFAULT_COUNT[o.id]); }}
                        className={`rounded-lg border px-2.5 py-2 text-xs font-semibold transition-colors cursor-pointer ${
                          recurringFrequency === o.id
                            ? 'border-purple-500 bg-purple-100/80 ring-1 ring-purple-500 text-slate-900'
                            : 'border-slate-300 bg-white text-slate-700 hover:border-purple-400'
                        }`}
                      >
                        {o.label.split(' (')[0]}
                      </button>
                    ))}
                  </div>
                </div>
                <RecurrenceEndPicker
                  accent="purple"
                  end={recurringEnd}
                  untilDate={recurringUntil}
                  onChange={(e, d) => { setRecurringEnd(e); setRecurringUntil(d); }}
                />
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="hidden">
                    <label className="block text-[11px] font-semibold text-slate-700 mb-1">Repetir por *</label>
                    <PremiumSelect
                      value={recurringCount}
                      onChange={(e) => setRecurringCount(parseInt(e.target.value, 10) || 12)}
                      className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs bg-white font-medium cursor-pointer"
                    >
                      {COUNT_PRESETS[recurringFrequency].map(n => {
                        const fi = FREQUENCY_OPTIONS.find(o => o.id === recurringFrequency)!;
                        return <option key={n} value={n}>{n} {n === 1 ? fi.unit : fi.units}</option>;
                      })}
                    </PremiumSelect>
                  </div>
                  <div className={isDayBased(recurringFrequency) ? 'hidden' : ''}>
                    <label className="block text-[11px] font-semibold text-slate-700 mb-1">Dia do vencimento *</label>
                    <PremiumSelect
                      value={recurringDayMode}
                      onChange={(e) => setRecurringDayMode(parseInt(e.target.value, 10) || 0)}
                      className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs bg-white font-medium cursor-pointer"
                    >
                      <option value={0}>O mesmo dia de cada lançamento</option>
                      {Array.from({ length: 31 }, (_, i) => i + 1).map(d => (
                        <option key={d} value={d}>Todo dia {String(d).padStart(2, '0')}</option>
                      ))}
                    </PremiumSelect>
                  </div>
                </div>
                <div className={isDayBased(recurringFrequency) ? 'hidden' : ''}>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">Quando vence *</label>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2" role="radiogroup" aria-label="Quando vence">
                    {([
                      { id: 'AUTO', title: 'Como está em cada um', hint: 'Segue o vencimento atual de cada lançamento' },
                      { id: 'MESMO_MES', title: 'No mesmo mês', hint: 'Competência 12/2026 vence em 12/2026' },
                      { id: 'MES_SEGUINTE', title: 'No mês seguinte', hint: 'Salário, FGTS, INSS: 12/2026 vence em 01/2027' }
                    ] as const).map(opt => (
                      <button
                        key={opt.id}
                        type="button"
                        role="radio"
                        aria-checked={recurringDueMonth === opt.id}
                        onClick={() => setRecurringDueMonth(opt.id)}
                        className={`text-left rounded-lg border px-2.5 py-2 transition-colors cursor-pointer ${
                          recurringDueMonth === opt.id
                            ? 'border-purple-500 bg-purple-100/80 ring-1 ring-purple-500'
                            : 'border-slate-300 bg-white hover:border-purple-400'
                        }`}
                      >
                        <span className="block text-xs font-semibold text-slate-900">{opt.title}</span>
                        <span className="block text-[10px] text-slate-500 mt-0.5 leading-snug">{opt.hint}</span>
                      </button>
                    ))}
                  </div>
                </div>

                {/* Prévia */}
                <div className="rounded-lg border border-purple-200 bg-white overflow-hidden">
                  <div className="px-3 py-2 border-b border-purple-100 flex flex-wrap items-center justify-between gap-x-3 gap-y-0.5 text-[11px]">
                    <span className="font-bold text-purple-900">Prévia</span>
                    <span className="text-slate-600">
                      <strong className="text-slate-900">{recurringNewTotal}</strong> lançamento(s) novos · <strong className="text-slate-900">{formatBRL(recurringNewValue)}</strong>
                    </span>
                  </div>
                  <ul className="max-h-56 overflow-y-auto divide-y divide-slate-100">
                    {recurringPreview.map(p => {
                      const first = p.toCreate[0];
                      const last = p.toCreate[p.toCreate.length - 1];
                      const skipped = p.plan.length - p.toCreate.length;
                      return (
                        <li key={p.title.id} className="px-3 py-2">
                          <div className="flex items-start justify-between gap-2">
                            <span className="text-xs font-semibold text-slate-900 leading-snug">{p.title.description}</span>
                            <span className="text-xs font-mono text-slate-700 shrink-0">{formatBRL(p.title.originalAmount)}</span>
                          </div>
                          <div className="text-[11px] text-slate-500 mt-0.5">
                            {p.toCreate.length === 0
                              ? 'Nada novo: os próximos meses já existem.'
                              : <>
                                  {p.toCreate.length} vez(es): vencimentos de {fmtDate(first.dueDate)} a {fmtDate(last.dueDate)}
                                  {p.dueMonth === 'MES_SEGUINTE' ? ' (mês seguinte)' : ''}
                                  {skipped > 0 ? ` · ${skipped} já existe(m)` : ''}
                                </>}
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              </div>
            )}
          </div>

          {/* Footer */}
          <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-end gap-2 sm:gap-3 pt-4 border-t border-slate-200">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2.5 text-xs font-medium text-slate-700 hover:bg-slate-100 rounded-lg transition-colors"
            >
              Cancelar
            </button>
            <button
              type="submit"
              className="px-5 py-2.5 text-xs font-bold text-slate-950 bg-amber-500 hover:bg-amber-400 rounded-lg shadow-sm transition-colors flex items-center justify-center cursor-pointer"
            >
              <CheckCircle2 className="w-3.5 h-3.5 mr-1.5" />
              {enableRecurring && !enableCompetence && !enableDueDate && !enableAccount && !enableBank
                ? `Criar ${recurringNewTotal} lançamento(s)`
                : `Aplicar em ${selectedTitleIds.length} lançamento(s)`}
            </button>
          </div>

        </form>

      </div>
    </div>
  );
};
