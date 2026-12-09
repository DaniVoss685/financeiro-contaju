/** "Novo a partir deste": guarda o lançamento-modelo até a tela de novo lançamento abrir e usar. */
import type { FinancialTitle } from '../types';

let pending: FinancialTitle | null = null;

export function setNewTitleTemplate(t: FinancialTitle | null) {
  pending = t;
}

/** Devolve o modelo (uma vez só) e limpa. */
export function takeNewTitleTemplate(): FinancialTitle | null {
  const t = pending;
  pending = null;
  return t;
}
