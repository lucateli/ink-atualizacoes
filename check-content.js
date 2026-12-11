// Validação completa do content.js antes de publicar.
// Uso: node check-content.js [caminho]   (padrão: content.js)
const fs = require('fs');
const vm = require('vm');
const path = require('path');

const file = process.argv[2] || 'content.js';
const src = fs.readFileSync(file, 'utf8');
const errors = [];

try { new vm.Script(src, { filename: file }); }
catch (e) { errors.push('Sintaxe inválida: ' + e.message); }

const header = (src.match(/^\/\/ @version\s+(\d+\.\d+\.\d+)\s*$/m) || [])[1];
const state = (src.match(/^\s*window\.__inkState\.version\s*=\s*['"](\d+\.\d+\.\d+)['"];?\s*$/m) || [])[1];
const runtime = (src.match(/^\s*const VERSION\s*=\s*['"](\d+\.\d+\.\d+)['"];?\s*$/m) || [])[1];

if (!header) errors.push('Versão ausente ou inválida no cabeçalho (@version).');
if (!state) errors.push('Versão ausente ou inválida em window.__inkState.version.');
if (!runtime) errors.push('Versão ausente ou inválida em const VERSION.');
if (header && state && runtime && !(header === state && state === runtime)) {
  errors.push('Versões divergentes: ' + JSON.stringify({ header, state, runtime }));
}

if (!src.trimEnd().endsWith('/*INK_EOF*/')) errors.push('Marcador INK_EOF ausente no fim do arquivo.');
if (src.length < 100000) errors.push('Arquivo pequeno demais (' + src.length + ' bytes).');

const manifestPath = path.join(path.dirname(file), 'version.json');
if (fs.existsSync(manifestPath) && header) {
  try {
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    if (manifest.version !== header) errors.push('version.json divergente: ' + manifest.version + ' / ' + header);
  } catch (e) { errors.push('version.json inválido: ' + e.message); }
}

if (errors.length) {
  console.error('❌ content.js reprovado:\n - ' + errors.join('\n - '));
  process.exit(1);
}
console.log('✅ content.js aprovado — versão ' + runtime + ', ' + src.length + ' bytes');
