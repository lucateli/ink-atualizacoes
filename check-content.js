// Validação do content.js antes de gerar o APK / publicar o release.
// Uso: node check-content.js [caminho]   (padrão: content.js)
const fs = require('fs');
const vm = require('vm');

const file = process.argv[2] || 'content.js';
const src = fs.readFileSync(file, 'utf8');
const erros = [];

// 1. sintaxe
try { new vm.Script(src, { filename: file }); }
catch (e) { erros.push('Sintaxe inválida: ' + e.message); }

// 2. versões iguais nos dois lugares
const vHead = (src.match(/^\/\/ @version\s+(\S+)/m) || [])[1];
const vConst = (src.match(/^\s*const VERSION = '(\d[^']*)';/m) || [])[1];
if (!vHead) erros.push('Não achei "// @version" no cabeçalho.');
if (!vConst) erros.push("Não achei \"const VERSION = '…';\".");
if (vHead && vConst && vHead !== vConst) erros.push(`Versões diferentes: @version=${vHead} / VERSION=${vConst}`);
if (vConst && !/^\d+\.\d+\.\d+$/.test(vConst)) erros.push(`Versão fora do formato X.Y.Z: ${vConst}`);

// 3. marcador de fim de arquivo (arquivo cortado)
if (!src.trimEnd().endsWith('/*' + 'INK_EOF' + '*/')) erros.push('A última linha não é o marcador INK_EOF (arquivo cortado?).');

// 4. tamanho mínimo (proteção contra arquivo vazio/truncado)
if (src.length < 100000) erros.push(`Arquivo pequeno demais (${src.length} bytes).`);

if (erros.length) {
  console.error('❌ content.js reprovado:\n - ' + erros.join('\n - '));
  process.exit(1);
}
console.log(`✅ content.js ok — versão ${vConst}, ${src.length} bytes`);
