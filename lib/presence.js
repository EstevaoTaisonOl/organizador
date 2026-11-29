// Como o site sabe se o Claude está conectado (modo local): cada MCP aberto deixa um
// arquivo pequeno com a hora do último sinal e apaga ao fechar.
const fs = require('node:fs');
const path = require('node:path');
const { FILE } = require('./store');

const DIR = path.join(path.dirname(FILE), 'conexoes');
const LAST_USE = path.join(DIR, 'ultimo-uso');
const ALIVE_MS = 45000;
const mine = path.join(DIR, `${process.pid}.sinal`);

// Nunca atrapalha o MCP: se não der para gravar, só não aparece o aviso.
function quietly(fn) {
  try { fs.mkdirSync(DIR, { recursive: true }); fn(); } catch {}
}

const beat = () => quietly(() => fs.writeFileSync(mine, String(Date.now())));
const used = () => quietly(() => fs.writeFileSync(LAST_USE, String(Date.now())));
const leave = () => { try { fs.rmSync(mine, { force: true }); } catch {} };

const readTime = (file) => { try { return Number(fs.readFileSync(file, 'utf8')) || 0; } catch { return 0; } };

function status() {
  let open = 0;
  try {
    for (const name of fs.readdirSync(DIR)) {
      if (!name.endsWith('.sinal')) continue;
      const file = path.join(DIR, name);
      const age = Date.now() - readTime(file);
      if (age < ALIVE_MS) open++;
      else if (age > 10 * ALIVE_MS) fs.rmSync(file, { force: true }); // sobra de processo encerrado à força
    }
  } catch {}
  const last = readTime(LAST_USE);
  return { conectado: open > 0, conversas: open, ultimoUso: last ? new Date(last).toISOString() : null };
}

module.exports = { beat, used, leave, status };
