/** Endereço do cadastro em campos separados. Rodar: npx tsx scripts/test-endereco.ts */
import { separarEndereco, juntarEndereco, camposVazios, endereçoDoCadastro } from '../src/utils/nfseEndereco';

let failures = 0;
const ok = (c: boolean, m: string) => { console.log(`${c ? '  OK ' : '  FALHOU'} ${m}`); if (!c) failures++; };
const igual = (texto: string, esperado: Partial<ReturnType<typeof camposVazios>>, nome: string) => {
  const r = separarEndereco(texto);
  const e = { ...camposVazios(), ...esperado };
  const bateu = JSON.stringify(r) === JSON.stringify(e);
  ok(bateu, nome + (bateu ? '' : ` -> ${JSON.stringify(r)}`));
};

igual('RUA DAS FLORES, 310 - SALA 2 - CENTRO - ITURAMA/MG - CEP: 38280-000',
  { logradouro: 'RUA DAS FLORES', numero: '310', complemento: 'SALA 2', bairro: 'CENTRO', cidade: 'ITURAMA', uf: 'MG', cep: '38280-000' }, 'formato da consulta de CNPJ');
igual('Rua Alfa, 25 - Centro - Iturama - 38280-000',
  { logradouro: 'Rua Alfa', numero: '25', bairro: 'Centro', cidade: 'Iturama', cep: '38280-000' }, 'formato das planilhas (cidade sem UF)');
igual('Rua Bela Cintra, 450 - Consolação, São Paulo/SP',
  { logradouro: 'Rua Bela Cintra', numero: '450', bairro: 'Consolação', cidade: 'São Paulo', uf: 'SP' }, 'bairro e cidade separados por vírgula');
igual('Rua X, 10, Centro, Iturama - MG',
  { logradouro: 'Rua X', numero: '10', bairro: 'Centro', cidade: 'Iturama', uf: 'MG' }, 'UF depois de traço');
igual('Avenida Beta', { logradouro: 'Avenida Beta' }, 'só a rua');
igual('zona rural perto da ponte', { logradouro: 'zona rural perto da ponte' }, 'texto livre fica na rua');
igual('CENTRO - ITURAMA/MG - CEP: 38280-000', { bairro: 'CENTRO', cidade: 'ITURAMA', uf: 'MG', cep: '38280-000' }, 'Receita sem a rua');
igual('', {}, 'vazio');

// Ida e volta: o que a pessoa digita nos campos volta nos mesmos campos
const campos = ['logradouro', 'numero', 'complemento', 'bairro', 'cidade', 'uf', 'cep'] as const;
const amostra = { logradouro: 'Rua das Palmeiras', numero: '45', complemento: 'Apto 2', bairro: 'Jardim Europa', cidade: 'Iturama', uf: 'MG', cep: '38280-000' };
let ruins: string[] = [];
for (let mask = 1; mask < 128; mask++) {
  const c = camposVazios();
  campos.forEach((k, i) => { if (mask & (1 << i)) c[k] = amostra[k]; });
  if (c.uf && !c.cidade) continue; // UF sem cidade não é guardada
  const volta = separarEndereco(juntarEndereco(c));
  const esperado = { ...c, numero: c.logradouro ? c.numero || 'S/N' : c.numero };
  if (JSON.stringify(volta) !== JSON.stringify(esperado)) ruins.push(`${juntarEndereco(c)} => ${JSON.stringify(volta)}`);
}
ok(ruins.length === 0, `ida e volta em todas as combinações de campos (${ruins.length} com diferença)`);
ruins.slice(0, 5).forEach(r => console.log('     ', r));
ok(juntarEndereco({ ...camposVazios(), logradouro: 'Rodovia BR 153 - KM 10', bairro: 'Zona Rural' }).startsWith('Rodovia BR 153 – KM 10, S/N'), 'traço dentro da rua não quebra os campos');
ok(endereçoDoCadastro('Rua Alfa, 25 - Centro - Iturama - 38280-000').bairro === 'Centro', 'nota fiscal pega o bairro certo (não a cidade)');
console.log(failures ? `\n${failures} FALHA(S)` : '\nTUDO CERTO');
process.exit(failures ? 1 : 0);
