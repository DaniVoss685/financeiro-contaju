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
// Formatos encontrados nos cadastros (com dados inventados): nenhum pode cair inteiro na rua
const formatos = [
  'Rua Alfa, 25 - Jardim Beta - Cidade Gama - 38280-000', 'Av Alfa, 25 - Centro - Cidade Gama - 38280-000', 'Av. Alfa, 25 - Jardim Beta - Cidade Gama - 38280000',
  'Alfa Delta, 25 - Centro - Cidade Gama/MG - CEP: 38280-000', 'Rua 9, 25 - Jardim Beta - Cidade Gama - 38280-000', 'Alfa Delta, 25 - Jardim Beta - Cidade Gama/MG - CEP: 38280-000',
  'Rua Alfa, 25 - Jardim Beta, Cidade Gama/SP', 'Alfa Delta, SN - Jardim Beta - Cidade Gama - 38280-000', 'Rua F, 25 - Jardim Beta - Cidade Gama - 38280-000',
  'Fazenda Alfa, S/N - Zona Rural - Cidade Gama - 38280-000', 'Rua Alfa, 25 - N. Sra Aparecida - Cidade Gama - 38280-000', 'Al. Alfa. Delta, SN - Centro - Cidade Gama - 38280000',
  'CENTRO - Cidade Gama/MG - CEP: 38280-000', 'Av Alfa', 'Alfa Delta'
];
const caidos = formatos.filter(f => separarEndereco(f).logradouro === f && f.includes(' - '));
ok(caidos.length === 0, `formatos dos cadastros separados em campos (${formatos.length - caidos.length}/${formatos.length})`);
const errados = formatos.filter(f => f.endsWith('38280-000') && !f.includes('CEP') && separarEndereco(f).cidade !== 'Cidade Gama');
ok(errados.length === 0, 'cidade sem UF reconhecida como cidade');
ok(formatos.filter(f => /38280-?000/.test(f)).every(f => endereçoDoCadastro(f).cep === '38280000'), 'nota fiscal sempre recebe o CEP');
ok(endereçoDoCadastro('CEP 38280000 perto do posto, lote 4').cep === '38280000', 'texto livre ainda entrega o CEP para a nota');
console.log(failures ? `\n${failures} FALHA(S)` : '\nTUDO CERTO');
process.exit(failures ? 1 : 0);
