/** Endereço do cliente para a NFS-e (formato do Portal Nacional). */
export interface EnderecoNfse {
  cep: string;
  logradouro: string;
  numero: string;
  complemento: string;
  bairro: string;
  /** Código IBGE do município (7 dígitos). */
  codigoMunicipio: string;
  /** Só para mostrar na tela, ex.: "Iturama/MG". */
  municipioNome?: string;
}

export const enderecoVazio = (): EnderecoNfse => ({ cep: '', logradouro: '', numero: '', complemento: '', bairro: '', codigoMunicipio: '', municipioNome: '' });

export const cepPontuado = (c: string) => {
  const d = (c || '').replace(/\D/g, '').slice(0, 8);
  return d.length > 5 ? `${d.slice(0, 5)}-${d.slice(5)}` : d;
};

export const UFS = ['AC', 'AL', 'AP', 'AM', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MT', 'MS', 'MG', 'PA', 'PB', 'PR', 'PE', 'PI', 'RJ', 'RN', 'RS', 'RO', 'RR', 'SC', 'SP', 'SE', 'TO'];

/** Os campos do endereço como aparecem no cadastro do cliente. No banco continua sendo um texto só. */
export interface EnderecoCampos {
  logradouro: string;
  numero: string;
  complemento: string;
  bairro: string;
  cidade: string;
  uf: string;
  cep: string;
}

export const camposVazios = (): EnderecoCampos => ({ logradouro: '', numero: '', complemento: '', bairro: '', cidade: '', uf: '', cep: '' });

const PARECE_RUA = /^(rua|r\.|avenida|av\.?|travessa|tv\.|alameda|al\.|rodovia|rod\.|estrada|pra[çc]a|fazenda|s[ií]tio|ch[áa]cara)(\s|$)/i;

/** Palavras e números do texto, para conferir que a separação não deixou nada para trás. */
const pedacos = (t: string) => t.toLowerCase().replace(/(\d)[.\-](?=\d)/g, '$1').split(/[^a-z0-9à-ú]+/).filter(p => p && p !== 'cep');

/**
 * Separa o endereço guardado em um texto só. Entende o formato da consulta de CNPJ
 * ("RUA TAL, 310 - COMPLEMENTO - BAIRRO - CIDADE/UF - CEP: 00000-000") e o das planilhas antigas
 * ("RUA TAL, 310 - BAIRRO - CIDADE - 00000-000"). Se não der para separar sem perder informação,
 * devolve tudo na rua, para a pessoa organizar.
 */
export function separarEndereco(texto: string | undefined): EnderecoCampos {
  const t = (texto || '').trim();
  const r = camposVazios();
  if (!t) return r;
  const resto: string[] = [];
  let temCep = false;

  for (const parte of t.split(/\s+-\s+/).map(p => p.trim()).filter(Boolean)) {
    let m: RegExpExecArray | null;
    if ((m = /^CEP\s*:?\s*([\d.\- ]*)$/i.exec(parte)) || (m = /^(\d{5}-?\d{3})$/.exec(parte))) {
      r.cep = cepPontuado(m[1]);
      temCep = true;
    } else if ((m = /^CIDADE:\s*(.*)$/i.exec(parte))) r.cidade = m[1];
    else if ((m = /^Bairro:\s*(.*)$/i.exec(parte))) r.bairro = m[1];
    else if ((m = /^Compl\.\s*(.*)$/i.exec(parte))) r.complemento = m[1];
    else if ((m = /^Nº\s*(.*)$/i.exec(parte))) r.numero = m[1];
    else if ((m = /^([^,/]+)\/([A-Za-z]{2})$/.exec(parte))) { r.cidade = m[1].trim(); r.uf = m[2].toUpperCase(); }
    // "Bairro, Cidade/SP" ou "Rua X, 10, Centro, Cidade/MG"
    else if ((m = /^(.*),\s*([^,/]+)\/([A-Za-z]{2})$/.exec(parte))) { resto.push(m[1].trim()); r.cidade = m[2].trim(); r.uf = m[3].toUpperCase(); }
    else resto.push(parte);
  }

  // "... - Cidade - MG"
  if (!r.cidade && resto.length >= 2 && UFS.includes(resto[resto.length - 1].toUpperCase())) {
    r.uf = resto.pop()!.toUpperCase();
    const antes = resto.pop()!;
    const m = /^(.*),\s*([^,]+)$/.exec(antes);
    if (m) { resto.push(m[1].trim()); r.cidade = m[2].trim(); } else r.cidade = antes;
  }
  // Planilha antiga: "Rua, 10 - Bairro - Cidade - CEP" (sem UF)
  if (!r.cidade && !r.bairro && temCep && resto.length >= 3) r.cidade = resto.pop()!;

  if (resto.length) {
    const comVirgula = /^(.*?),\s*([^,\s]+)\s*(.*)$/.exec(resto[0]);
    let extras: string[];
    if (comVirgula) {
      r.logradouro = comVirgula[1].trim();
      r.numero = comVirgula[2].trim();
      extras = [comVirgula[3].replace(/^[,\s]+/, '').trim(), ...resto.slice(1)].filter(Boolean);
    } else {
      const soBairro = resto.length === 1 && !r.bairro && !PARECE_RUA.test(resto[0]) && Boolean(r.cidade || temCep);
      if (!soBairro) r.logradouro = resto[0];
      extras = soBairro ? resto : resto.slice(1);
    }
    if (extras.length) {
      if (!r.bairro) r.bairro = extras.pop()!;
      if (extras.length) r.complemento = [r.complemento, ...extras].filter(Boolean).join(' - ');
    }
  }

  const sobrou = pedacos(Object.values(r).join(' '));
  const perdeu = pedacos(t).some(p => !['bairro', 'cidade', 'compl', 'nº', 'n'].includes(p) && !sobrou.includes(p));
  return perdeu ? { ...camposVazios(), logradouro: t } : r;
}

/** Monta o texto único a partir dos campos (o caminho de volta de separarEndereco). */
export function juntarEndereco(c: EnderecoCampos): string {
  // " - " e vírgula separam os campos no texto: dentro de um campo viram outra coisa
  const limpo = (v: string) => (v || '').replace(/\s+/g, ' ').replace(/ - /g, ' – ').trim();
  const rua = limpo(c.logradouro).replace(/\s*,\s*/g, ' ');
  const numero = limpo(c.numero).replace(/[\s,]+/g, '');
  const complemento = limpo(c.complemento);
  const bairro = limpo(c.bairro);
  const cidade = limpo(c.cidade).replace(/[,/]/g, ' ').trim();
  const cep = cepPontuado(c.cep);
  // Cidade sem UF só se entende sozinha no formato das planilhas (rua + bairro + CEP)
  const cidadeSolta = cep.replace(/\D/g, '').length === 8 && Boolean(rua && bairro);
  return [
    rua && `${rua}, ${numero || 'S/N'}`,
    !rua && numero && numero !== 'S/N' && `Nº ${numero}`,
    complemento && (rua && bairro && cidade ? complemento : `Compl. ${complemento}`),
    bairro && (rua ? bairro : `Bairro: ${bairro}`),
    cidade && (c.uf ? `${cidade}/${c.uf}` : cidadeSolta ? cidade : `CIDADE: ${cidade}`),
    cep && `CEP: ${cep}`
  ].filter(Boolean).join(' - ');
}

/** Texto do endereço a partir das partes que a consulta de CNPJ devolve. */
export function enderecoDaReceita(r: { logradouro?: string; numero?: string; complemento?: string; bairro?: string; municipio?: string; uf?: string; cep?: string }): string {
  return juntarEndereco({
    logradouro: r.logradouro || '',
    numero: r.logradouro ? r.numero || '' : '',
    complemento: r.complemento || '',
    bairro: r.bairro || '',
    cidade: r.municipio || '',
    uf: r.uf || '',
    cep: r.cep || ''
  });
}

/**
 * Separa o endereço do cadastro para a NFS-e. É só um palpite para poupar digitação
 * e a pessoa confere na tela.
 */
export function endereçoDoCadastro(texto: string | undefined): Partial<EnderecoNfse> {
  const c = separarEndereco(texto);
  const r: Partial<EnderecoNfse> = {};
  // Mesmo quando o texto não dá para separar, o CEP é aproveitado
  const cep = c.cep || /\b\d{5}-?\d{3}\b/.exec(texto || '')?.[0] || '';
  if (cep) r.cep = cep.replace(/\D/g, '');
  if (c.logradouro) r.logradouro = c.logradouro;
  if (c.numero) r.numero = c.numero;
  if (c.complemento) r.complemento = c.complemento;
  if (c.bairro) r.bairro = c.bairro;
  return r;
}

/** Endereço completo em texto único, no mesmo formato do cadastro (para guardar no cliente). */
export function enderecoParaTexto(e: EnderecoNfse): string {
  return [
    e.logradouro && `${e.logradouro.trim()}, ${e.numero.trim() || 'S/N'}`,
    e.complemento.trim(),
    e.bairro.trim(),
    e.municipioNome,
    e.cep && `CEP: ${cepPontuado(e.cep)}`
  ].filter(Boolean).join(' - ');
}

/** Consulta pública de CEP (ViaCEP). Só o CEP é enviado. */
export async function buscarCep(cep: string): Promise<Partial<EnderecoNfse> | null> {
  const d = (cep || '').replace(/\D/g, '');
  if (d.length !== 8) return null;
  try {
    const resp = await fetch(`https://viacep.com.br/ws/${d}/json/`);
    if (!resp.ok) return null;
    const j = await resp.json();
    if (!j || j.erro) return null;
    return {
      cep: d,
      logradouro: j.logradouro || '',
      bairro: j.bairro || '',
      codigoMunicipio: String(j.ibge || ''),
      municipioNome: j.localidade ? `${j.localidade}/${j.uf}` : ''
    };
  } catch {
    return null;
  }
}

export function enderecoCompleto(e: EnderecoNfse): boolean {
  return e.cep.replace(/\D/g, '').length === 8 && e.codigoMunicipio.replace(/\D/g, '').length === 7 && Boolean(e.logradouro.trim() && e.numero.trim() && e.bairro.trim());
}

const chave = (clienteId: string) => `contaju_nfse_end_${clienteId}`;
/** Lembra o endereço usado por cliente, neste navegador (só conveniência). */
export function lembrarEndereco(clienteId: string, e: EnderecoNfse) {
  try { localStorage.setItem(chave(clienteId), JSON.stringify(e)); } catch { /* sem armazenamento: segue sem lembrar */ }
}
export function enderecoLembrado(clienteId: string): EnderecoNfse | null {
  try {
    const raw = localStorage.getItem(chave(clienteId));
    return raw ? { ...enderecoVazio(), ...JSON.parse(raw) } : null;
  } catch {
    return null;
  }
}
