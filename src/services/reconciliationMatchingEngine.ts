import { 
  BankStatementEntry, 
  FinancialTitle, 
  Counterparty, 
  ReconciliationMatchResult, 
  ReconciliationMatchConfidence,
  Settlement
} from '../types';
import { normalizeForSearch } from '../utils/searchUtils';

// Stop words bancárias irrelevantes em extratos brasileiros
const BANK_STOP_WORDS = new Set([
  'pix', 'ted', 'doc', 'transf', 'transferencia', 'pagto', 'pagamento', 'pgto',
  'eletronico', 'rec', 'recebimento', 'compra', 'debito', 'credito', 'tarifa',
  'bancaria', 'aut', 'terminal', 'banco', 'sa', 'ltda', 'me', 'epp', 'eireli',
  'cia', 'cc', 'ag', 'cta', 'dep', 'deposito', 'liq', 'cobranca', 'bb', 'itau',
  'bradesco', 'santander', 'inter', 'nubank', 'sicoob', 'sicredi', 'caixa',
  'cx', 'extrato', 'lancamento', 'operacao', 'ref', 'chq', 'cheque'
]);

const CLEAN_DESC_CACHE = new Map<string, { cleaned: string; tokens: string[]; docDigits: string }>();

/**
 * Limpa e higieniza histórico de extrato bancário removendo códigos e stop words (memoizado com cache de alta performance)
 */
export function cleanBankDescription(raw: string): { cleaned: string; tokens: string[]; docDigits: string } {
  if (!raw) return { cleaned: '', tokens: [], docDigits: '' };

  const cached = CLEAN_DESC_CACHE.get(raw);
  if (cached) return cached;

  // Extrai dígitos para possível CPF/CNPJ (ex: 8 dígitos ou mais)
  const allDigits = raw.replace(/\D/g, '');
  const docDigits = allDigits.length >= 8 ? allDigits : '';

  // Normaliza string (remove acentos, pontuações e põe em minúsculas)
  const normalized = normalizeForSearch(raw);

  // Divide em palavras e filtra stop words bancárias e palavras com 1 ou 2 letras
  const tokens = normalized
    .split(/\s+/)
    .filter(t => t.length > 2 && !BANK_STOP_WORDS.has(t));

  const result = {
    cleaned: tokens.join(' '),
    tokens,
    docDigits
  };

  // Mantém tamanho máximo de 500 itens no cache
  if (CLEAN_DESC_CACHE.size > 500) {
    const firstKey = CLEAN_DESC_CACHE.keys().next().value;
    if (firstKey) CLEAN_DESC_CACHE.delete(firstKey);
  }
  CLEAN_DESC_CACHE.set(raw, result);

  return result;
}

/** Uma baixa já feita: quanto saiu/entrou de fato no banco e em que dia */
export interface TitlePayment {
  amount: number;
  date: string;
}

/** Baixas válidas (não estornadas) agrupadas por título */
export function buildPaymentsByTitle(settlements: Settlement[]): Map<string, TitlePayment[]> {
  const map = new Map<string, TitlePayment[]>();
  for (const s of settlements) {
    if (!s || s.isReversed || !s.titleId) continue;
    const c = s.components;
    const amount = Number(c?.netFinancialAmount) || 0;
    if (amount <= 0) continue;
    const list = map.get(s.titleId) || [];
    list.push({ amount, date: s.settlementDate });
    map.set(s.titleId, list);
  }
  return map;
}

/**
 * Baixas que ESTA conciliação criou (marcadas com o FITID ou a descrição do extrato).
 * Lista vazia = o extrato só foi vinculado a um pagamento que já existia; desfazer não pode estornar nada.
 */
export function getSettlementsFromStatement(
  stmt: BankStatementEntry,
  titleId: string,
  settlements: Settlement[]
): Settlement[] {
  return settlements.filter(s => {
    if (!s || s.isReversed || s.titleId !== titleId) return false;
    if (stmt.fitId && String(s.voucherRef || '').split(';').includes(stmt.fitId)) return true;
    const notes = s.notes || '';
    return /concilia/i.test(notes) && Boolean(stmt.description) && notes.includes(stmt.description);
  });
}

/**
 * Valor do título que deve ser comparado com o extrato.
 * Em aberto: o saldo. Já baixado: o que foi PAGO (uma das baixas ou a soma, a mais próxima do extrato).
 * Sem valor de extrato (seleção múltipla), o baixado vale a soma paga.
 */
export function getTitleMatchAmount(
  title: FinancialTitle,
  payments?: TitlePayment[],
  statementAmount?: number
): number {
  const openAmount = title.balancePrincipal > 0 ? title.balancePrincipal : title.originalAmount;
  if (title.settlementState !== 'LIQUIDADO' || !payments || payments.length === 0) return openAmount;
  const total = Math.round(payments.reduce((sum, p) => sum + p.amount, 0) * 100) / 100;
  if (statementAmount === undefined) return total;
  const target = Math.abs(statementAmount);
  return payments.reduce((best, p) => (Math.abs(p.amount - target) < Math.abs(best - target) ? p.amount : best), total);
}

/**
 * Calcula a similaridade detalhada entre um lançamento do extrato bancário e um título do ERP
 */
export function calculateReconciliationSimilarity(
  stmt: BankStatementEntry,
  title: FinancialTitle,
  counterparty?: Counterparty,
  payments?: TitlePayment[]
): ReconciliationMatchResult {
  const isStmtDebit = stmt.amount < 0;
  const isTitlePagar = title.type === 'PAGAR';

  // REGRA ELIMINATÓRIA 1: Incompatibilidade contábil (Débito no banco DEVE ser Pagar no ERP, Crédito DEVE ser Receber)
  if (isStmtDebit !== isTitlePagar) {
    return createZeroMatch('Natureza contábil oposta');
  }

  // Título já baixado também é pontuado (serve para cruzar com o extrato sem lançar o caixa de novo).
  // REGRA ELIMINATÓRIA 2: só não pode se ele já foi conciliado com outro lançamento do extrato.
  const isSettled = title.settlementState === 'LIQUIDADO';
  if (isSettled && title.reconciliationStatus === 'CONCILIADO' && stmt.matchedTitleId !== title.id) {
    return createZeroMatch('Título já conciliado');
  }

  // =========================================================================
  // 1. CRITÉRIO VALOR (0 a 60 pontos) — o mais importante: valor parecido já indica forte que é o mesmo
  // =========================================================================
  const stmtAbsAmount = Math.abs(stmt.amount);
  const targetTitleAmount = getTitleMatchAmount(title, payments, stmtAbsAmount);
  const diffAmount = Math.abs(stmtAbsAmount - targetTitleAmount);

  let amountScore = 0;
  let amountSummary = '';

  if (diffAmount <= 0.01) {
    amountScore = 60;
    amountSummary = 'Mesmo valor';
  } else if (diffAmount <= 0.05) {
    amountScore = 59;
    amountSummary = `Centavos de dif. (R$ ${diffAmount.toFixed(2)})`;
  } else if (diffAmount <= 5.00 || (targetTitleAmount > 0 && diffAmount <= targetTitleAmount * 0.01)) {
    // Tolerância para tarifas bancárias retidas de boletos ou encargos leves
    amountScore = 56;
    amountSummary = `Dif. de R$ ${diffAmount.toFixed(2)} (tarifa/taxa)`;
  } else if (targetTitleAmount > 0 && diffAmount <= targetTitleAmount * 0.03) {
    amountScore = 52;
    amountSummary = `Valor muito próximo (dif. R$ ${diffAmount.toFixed(2)})`;
  } else if (targetTitleAmount > 0 && diffAmount <= targetTitleAmount * 0.05) {
    amountScore = 46;
    amountSummary = `Variação até 5% (R$ ${diffAmount.toFixed(2)})`;
  } else if (targetTitleAmount > 0 && diffAmount <= targetTitleAmount * 0.10) {
    amountScore = 34;
    amountSummary = `Variação até 10% (R$ ${diffAmount.toFixed(2)})`;
  } else if (targetTitleAmount > 0 && diffAmount <= targetTitleAmount * 0.20) {
    amountScore = 16;
    amountSummary = `Variação até 20% (R$ ${diffAmount.toFixed(2)})`;
  } else {
    amountScore = 0;
    amountSummary = `Diferença grande de valor (R$ ${diffAmount.toFixed(2)})`;
  }

  // =========================================================================
  // 3º CRITÉRIO: DATA de vencimento x pagamento (0 a 15 pontos)
  // =========================================================================
  // Compara contra a data mais favorável: expectedCashDate ou dueDate
  const stmtDateMs = new Date(stmt.date).getTime();
  const dueDateMs = new Date(title.dueDate).getTime();
  const cashDateMs = title.expectedCashDate ? new Date(title.expectedCashDate).getTime() : dueDateMs;

  const diffDaysDue = Math.abs(stmtDateMs - dueDateMs) / (1000 * 3600 * 24);
  const diffDaysCash = Math.abs(stmtDateMs - cashDateMs) / (1000 * 3600 * 24);
  // Título baixado: o dia do pagamento é o que mais importa para bater com o extrato
  const paidDays = isSettled
    ? (payments || []).map(p => Math.abs(stmtDateMs - new Date(p.date).getTime()) / (1000 * 3600 * 24)).filter(n => !isNaN(n))
    : [];
  const minDayDiff = Math.min(diffDaysDue, diffDaysCash, ...paidDays);

  let dateScore = 0;
  let dateSummary = '';

  if (minDayDiff <= 0.1) {
    dateScore = 15;
    dateSummary = 'Mesma data';
  } else if (minDayDiff <= 1.1) {
    dateScore = 14;
    dateSummary = '1 dia de diferença';
  } else if (minDayDiff <= 3.1) {
    // Janela de compensação bancária de final de semana (sexta -> segunda)
    dateScore = 12;
    dateSummary = `${Math.round(minDayDiff)} dias dif. (fim de semana)`;
  } else if (minDayDiff <= 5.1) {
    dateScore = 9;
    dateSummary = `${Math.round(minDayDiff)} dias de diferença`;
  } else if (minDayDiff <= 10.1) {
    dateScore = 6;
    dateSummary = `${Math.round(minDayDiff)} dias de diferença`;
  } else if (minDayDiff <= 20.1) {
    dateScore = 3;
    dateSummary = `${Math.round(minDayDiff)} dias de diferença`;
  } else {
    dateScore = 0;
    dateSummary = 'Data distante (>20 dias)';
  }

  // =========================================================================
  // 2º CRITÉRIO: DESCRIÇÃO / FAVORECIDO / DOCUMENTO / BOLETO (0 a 25 pontos)
  // =========================================================================
  const bankInfo = cleanBankDescription(stmt.description);
  let descriptionScore = 0;
  let descriptionSummary = '';
  let isBoletoMatched = false;

  // 3.0 Checa correspondência por Linha Digitável, Código de Barras ou Nosso Número de Boleto
  const rawBarcode = (title.barcode || '').replace(/\D/g, '');
  const rawDocNum = (title.bankDocumentNumber || '').replace(/\D/g, '');
  const rawStmtDoc = (stmt.documentNumber || '').replace(/\D/g, '');
  const rawStmtDescDigits = stmt.description.replace(/\D/g, '');

  if (rawBarcode && rawBarcode.length >= 8) {
    const barcodeTail = rawBarcode.slice(-10); // últimos 10 dígitos frequentemente presentes no extrato/retorno
    if (
      (rawStmtDoc && (rawStmtDoc.includes(rawBarcode) || rawBarcode.includes(rawStmtDoc) || (rawStmtDoc.length >= 6 && rawBarcode.includes(rawStmtDoc)))) ||
      (rawStmtDescDigits && (rawStmtDescDigits.includes(rawBarcode) || rawStmtDescDigits.includes(barcodeTail)))
    ) {
      descriptionScore = 25;
      descriptionSummary = 'Boleto / Linha Digitável Coincidente';
      isBoletoMatched = true;
    }
  }

  if (!isBoletoMatched && rawDocNum && rawDocNum.length >= 4) {
    if (
      (rawStmtDoc && (rawStmtDoc === rawDocNum || rawStmtDoc.includes(rawDocNum) || rawDocNum.includes(rawStmtDoc))) ||
      (rawStmtDescDigits && rawStmtDescDigits.includes(rawDocNum))
    ) {
      descriptionScore = 25;
      descriptionSummary = `Nosso Número / Doc Bancário ${title.bankDocumentNumber} Confirmado`;
      isBoletoMatched = true;
    }
  }

  // 3.1 Checa correspondência por CNPJ/CPF se houver dígitos no extrato
  if (!isBoletoMatched) {
    const rawDoc = counterparty?.document || (counterparty as any)?.taxId || '';
    if (rawDoc && bankInfo.docDigits) {
      const cleanDoc = rawDoc.replace(/\D/g, '');
      if (cleanDoc && (bankInfo.docDigits.includes(cleanDoc) || cleanDoc.includes(bankInfo.docDigits))) {
        descriptionScore = 25;
        descriptionSummary = `Documento ${rawDoc} identificado`;
      }
    }
  }

  // 3.2 Se não houve match por documento, avalia correspondência textual
  if (descriptionScore === 0) {
    const titleTokens = normalizeForSearch(`${title.description} ${title.titleNumber}`)
      .split(/\s+/)
      .filter(t => t.length > 2);

    const cpTokens = counterparty 
      ? normalizeForSearch(`${counterparty.name} ${counterparty.tradeName || ''}`)
          .split(/\s+/)
          .filter(t => t.length > 2 && !BANK_STOP_WORDS.has(t))
      : [];

    const allTargetTokens = Array.from(new Set([...titleTokens, ...cpTokens]));

    // Conta tokens em comum
    let matchesCount = 0;
    let hasFavorecidoMatch = false;

    for (const bToken of bankInfo.tokens) {
      if (allTargetTokens.some(t => t === bToken || (t.length > 3 && (t.includes(bToken) || bToken.includes(t))))) {
        matchesCount++;
        if (cpTokens.some(ct => ct === bToken || (ct.length > 3 && (ct.includes(bToken) || bToken.includes(ct))))) {
          hasFavorecidoMatch = true;
        }
      }
    }

    if (hasFavorecidoMatch && matchesCount >= 2) {
      descriptionScore = 25;
      descriptionSummary = `Favorecido confirmado (${counterparty?.tradeName || counterparty?.name})`;
    } else if (hasFavorecidoMatch) {
      descriptionScore = 22;
      descriptionSummary = `Favorecido identificado (${counterparty?.tradeName || counterparty?.name})`;
    } else if (matchesCount >= 2) {
      descriptionScore = 20;
      descriptionSummary = 'Descrição semelhante';
    } else if (matchesCount === 1) {
      descriptionScore = 16;
      descriptionSummary = 'Palavra-chave coincidente';
    } else {
      descriptionScore = 0;
      descriptionSummary = 'Sem texto em comum';
    }
  }

  // =========================================================================
  // 3.3 DETECÇÃO INTELIGENTE DE PAGAMENTO PARCIAL (SUGESTÃO AUTOMÁTICA)
  // =========================================================================
  let isPartialMatch = false;
  let partialPercentage: number | undefined = undefined;
  let remainingBalanceEstimated: number | undefined = undefined;

  // Se o extrato for menor que o saldo do título, e favorecido/documento ou descrição baterem bem
  if (!isSettled && stmtAbsAmount < targetTitleAmount - 0.005 && targetTitleAmount > 0) {
    const pct = Math.round((stmtAbsAmount / targetTitleAmount) * 100);
    const hasStrongIdentity = isBoletoMatched || descriptionScore >= 20;

    // Se identificação do favorecido/documento for forte ou tiver descrição compatível com data aceitável
    if (pct >= 2 && pct <= 98 && (hasStrongIdentity || (descriptionScore >= 16 && dateScore >= 6))) {
      isPartialMatch = true;
      partialPercentage = pct;
      remainingBalanceEstimated = Math.round((targetTitleAmount - stmtAbsAmount) * 100) / 100;

      // Atribui pontuação balanceada para o critério valor em baixa parcial
      const partialAmountScore = hasStrongIdentity ? 43 : 34;
      if (amountScore < partialAmountScore) {
        amountScore = partialAmountScore;
        amountSummary = `💡 Pagamento Parcial (${pct}% do saldo • Restará R$ ${remainingBalanceEstimated.toFixed(2).replace('.', ',')})`;
      }
    }
  }

  // =========================================================================
  // PONTUAÇÃO CONSOLIDADA E CLASSIFICAÇÃO
  // =========================================================================
  let totalScore = Math.min(100, Math.round(amountScore + dateScore + descriptionScore));

  // Se o boleto / linha digitável bateu e o valor é exato, garantia de 100%
  if (isBoletoMatched && diffAmount <= 0.05) {
    totalScore = 100;
  }

  let confidence: ReconciliationMatchConfidence = 'BAIXA';
  if (totalScore >= 90) {
    confidence = 'MUITO_FORTE';
  } else if (totalScore >= 75) {
    confidence = 'FORTE';
  } else if (totalScore >= 60) {
    confidence = 'POSSIVEL';
  }

  const isHighlighted = totalScore >= 60;

  // Monta resumo visual conciso
  const summaryParts: string[] = [];
  if (isPartialMatch && partialPercentage !== undefined && remainingBalanceEstimated !== undefined) {
    summaryParts.push(`💡 Provável Pagamento Parcial (${partialPercentage}% • Resta R$ ${remainingBalanceEstimated.toFixed(2).replace('.', ',')})`);
  } else {
    if (isBoletoMatched) {
      summaryParts.push('Boleto / Linha Digitável Confirmada');
    }
    if (amountScore >= 56) summaryParts.push('Mesmo valor');
    else if (amountScore >= 46) summaryParts.push('Valor próximo');
  }

  if (dateScore >= 12) summaryParts.push(dateSummary);

  if (!isBoletoMatched && descriptionScore >= 20 && !isPartialMatch) summaryParts.push(descriptionSummary);

  const summaryBadge = summaryParts.length > 0 ? summaryParts.join(' • ') : 'Pouca aderência';

  return {
    score: totalScore,
    confidence,
    isHighlighted,
    isPartialMatch,
    partialPercentage,
    remainingBalanceEstimated,
    breakdown: {
      amountScore,
      dateScore,
      descriptionScore,
      amountSummary,
      dateSummary,
      descriptionSummary,
      isPartialMatch,
      partialPercentage,
      remainingBalanceEstimated
    },
    summaryBadge
  };
}

/**
 * Cria resultado com score zero para casos eliminatórios
 */
function createZeroMatch(reason: string): ReconciliationMatchResult {
  return {
    score: 0,
    confidence: 'BAIXA',
    isHighlighted: false,
    breakdown: {
      amountScore: 0,
      dateScore: 0,
      descriptionScore: 0,
      amountSummary: reason,
      dateSummary: '-',
      descriptionSummary: '-'
    },
    summaryBadge: reason
  };
}

/**
 * Classifica e ordena títulos do ERP em relação a um extrato bancário selecionado.
 * Prioriza candidatos com score >= 60% e mantém os demais acessíveis.
 */
export function rankCandidateTitles(
  stmt: BankStatementEntry,
  titles: FinancialTitle[],
  counterparties: Counterparty[]
): Array<{ title: FinancialTitle; match: ReconciliationMatchResult }> {
  const counterpartyMap = new Map<string, Counterparty>();
  for (const cp of counterparties) {
    counterpartyMap.set(cp.id, cp);
  }

  const targetType = stmt.amount < 0 ? 'PAGAR' : 'RECEBER';

  // Filtra títulos do mesmo tipo que ainda estão em aberto (ou que já foram vinculados a este extrato)
  const candidateTitles = titles.filter(t => {
    if (t.type !== targetType) return false;
    if (t.settlementState === 'LIQUIDADO' && stmt.matchedTitleId !== t.id) return false;
    return true;
  });

  const scored = candidateTitles.map(t => {
    const cp = counterpartyMap.get(t.counterpartyId);
    const match = calculateReconciliationSimilarity(stmt, t, cp);
    return { title: t, match };
  });

  // Ordena prioritariamente por:
  // 1. Destaque (score >= 60% vem primeiro)
  // 2. Maior score para menor score
  // 3. Data de vencimento mais próxima em caso de empate
  scored.sort((a, b) => {
    if (a.match.isHighlighted && !b.match.isHighlighted) return -1;
    if (!a.match.isHighlighted && b.match.isHighlighted) return 1;
    if (b.match.score !== a.match.score) return b.match.score - a.match.score;
    return a.title.dueDate.localeCompare(b.title.dueDate);
  });

  return scored;
}

/**
 * Classifica e ordena extratos bancários em relação a um título selecionado no ERP (bidirecionalidade).
 */
export function rankCandidateStatements(
  title: FinancialTitle,
  statements: BankStatementEntry[],
  counterparty?: Counterparty
): Array<{ statement: BankStatementEntry; match: ReconciliationMatchResult }> {
  const scored = statements.map(s => {
    const match = calculateReconciliationSimilarity(s, title, counterparty);
    return { statement: s, match };
  });

  // Ordena prioritariamente por destaque (score >= 60%), maior score, e data mais recente
  scored.sort((a, b) => {
    if (a.match.isHighlighted && !b.match.isHighlighted) return -1;
    if (!a.match.isHighlighted && b.match.isHighlighted) return 1;
    if (b.match.score !== a.match.score) return b.match.score - a.match.score;
    return b.statement.date.localeCompare(a.statement.date);
  });

  return scored;
}
