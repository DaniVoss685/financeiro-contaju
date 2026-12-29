import React, { useEffect, useRef, useState } from 'react';
import { MapPin, Loader2 } from 'lucide-react';
import { PremiumSelect } from './PremiumSelect';
import { buscarCep, cepPontuado, juntarEndereco, separarEndereco, EnderecoCampos, UFS } from '../../utils/nfseEndereco';

/**
 * Endereço em campos separados (rua, número, complemento, bairro, CEP, cidade, UF).
 * Recebe e devolve o mesmo texto único que o sistema já guarda; só grava quando a pessoa mexe,
 * então um endereço antigo aberto e não alterado continua exatamente igual.
 */
export const EnderecoFields: React.FC<{ value: string; onChange: (texto: string) => void; titulo?: string }> = ({ value, onChange, titulo = 'Endereço' }) => {
  const [campos, setCampos] = useState<EnderecoCampos>(() => separarEndereco(value));
  const [buscando, setBuscando] = useState(false);
  const enviado = useRef(value);
  const atual = useRef(campos);
  atual.current = campos;

  // Mudança vinda de fora (abriu outro cadastro, consulta de CNPJ): separa de novo
  useEffect(() => {
    if (value === enviado.current) return;
    enviado.current = value;
    setCampos(separarEndereco(value));
  }, [value]);

  const gravar = (novo: EnderecoCampos) => {
    atual.current = novo;
    setCampos(novo);
    enviado.current = juntarEndereco(novo);
    onChange(enviado.current);
  };
  const mudar = (campo: keyof EnderecoCampos, v: string) => gravar({ ...atual.current, [campo]: v });

  const mudarCep = async (v: string) => {
    const cep = cepPontuado(v);
    const anterior = atual.current.cep;
    mudar('cep', cep);
    if (cep === anterior || cep.length !== 9) return;
    setBuscando(true);
    const r = await buscarCep(cep);
    setBuscando(false);
    // Se o CEP foi trocado enquanto buscava, essa resposta não vale mais
    if (!r || atual.current.cep !== cep) return;
    const [cidade, uf] = (r.municipioNome || '').split('/');
    const a = atual.current;
    gravar({ ...a, logradouro: r.logradouro || a.logradouro, bairro: r.bairro || a.bairro, cidade: cidade || a.cidade, uf: uf || a.uf });
  };

  const temAlgo = Object.values(campos).some(Boolean);
  const faltaRua = temAlgo && !campos.logradouro.trim();
  const INPUT = 'w-full min-w-0 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] text-[var(--text-primary)] px-3 py-2 focus:outline-none focus:border-amber-400';
  const campo = (rotulo: string, k: keyof EnderecoCampos, span: string, extra: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <label className={`block min-w-0 ${span}`}>
      <span className="block font-semibold text-[var(--text-secondary)] mb-1">{rotulo}</span>
      <input type="text" value={campos[k]} onChange={e => mudar(k, e.target.value)} className={INPUT} {...extra} />
    </label>
  );

  return (
    <fieldset className="rounded-xl border border-[var(--border-subtle)] p-3 space-y-3">
      <legend className="px-1.5 flex items-center gap-1.5 text-xs font-bold text-[var(--text-primary)]">
        <MapPin className="w-3.5 h-3.5 text-amber-500" />
        {titulo}
      </legend>

      <div className="grid grid-cols-6 gap-3">
        {campo('Rua', 'logradouro', 'col-span-6 sm:col-span-4', { autoComplete: 'off' })}
        {campo('Número', 'numero', 'col-span-2 sm:col-span-2', { autoComplete: 'off' })}
        {campo('Complemento', 'complemento', 'col-span-4 sm:col-span-3', { placeholder: 'Sala, apto...' })}
        {campo('Bairro', 'bairro', 'col-span-6 sm:col-span-3')}

        <div className="col-span-6 grid grid-cols-[minmax(0,1fr)_5.5rem] sm:grid-cols-[8rem_minmax(0,1fr)_5.5rem] gap-3">
        <label className="block min-w-0 col-span-2 sm:col-span-1">
          <span className="flex items-center gap-1.5 font-semibold text-[var(--text-secondary)] mb-1">
            CEP {buscando && <Loader2 className="w-3 h-3 animate-spin text-amber-500" />}
          </span>
          <input type="text" inputMode="numeric" value={campos.cep} onChange={e => mudarCep(e.target.value)} placeholder="00000-000" className={INPUT} />
        </label>
        {campo('Cidade', 'cidade', '')}
        <label className="block min-w-0">
          <span className="block font-semibold text-[var(--text-secondary)] mb-1">UF</span>
          <PremiumSelect sheetTitle="Estado" aria-label="Estado (UF)" value={campos.uf} onChange={e => mudar('uf', e.target.value)} className={INPUT}>
            <option value="">—</option>
            {UFS.map(uf => <option key={uf} value={uf}>{uf}</option>)}
          </PremiumSelect>
        </label>
        </div>
      </div>

      {faltaRua ? (
        <p className="text-xs text-[var(--status-warning)] leading-relaxed">
          Falta a rua e o número. A Receita não divulga o endereço completo de alguns CNPJs (empresário individual).
        </p>
      ) : (
        <p className="text-xs text-[var(--text-muted)]">Digite o CEP que a rua, o bairro e a cidade são preenchidos. É usado nas notas fiscais.</p>
      )}
    </fieldset>
  );
};
