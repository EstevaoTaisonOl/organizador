// Servidor MCP local (stdio): é por aqui que o Claude cadastra e atualiza as tarefas neste PC.
const readline = require('node:readline');
const fs = require('node:fs');

// Cada conversa do Claude deixa este processo aberto. Para não continuar usando regras
// antigas depois de uma atualização, as bibliotecas são recarregadas quando mudam.
const LIBS = ['./lib/core', './lib/store', './lib/mcp-core'].map((name) => require.resolve(name));
let loaded = null;
let stamp = '';

function libs() {
  const now = LIBS.map((file) => fs.statSync(file).mtimeMs).join();
  if (now !== stamp) {
    try {
      for (const file of LIBS) delete require.cache[file];
      loaded = { store: require('./lib/store'), handle: require('./lib/mcp-core').handle };
      stamp = now;
    } catch (err) {
      if (!loaded) throw err;
      console.error('Mantendo a versão anterior:', err.message);
    }
  }
  return loaded;
}
libs();

function today() {
  const d = new Date();
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}

// Sinal de "estou conectado" para o site.
const presence = require('./lib/presence');
let heartbeat = null;
function announce() {
  if (heartbeat) return;
  presence.beat();
  heartbeat = setInterval(presence.beat, 15000);
}
function goodbye() {
  clearInterval(heartbeat);
  presence.leave();
}
process.on('exit', goodbye);

const send = (msg) =>process.stdout.write(JSON.stringify(msg) + '\n');

// Um pedido de cada vez, para as respostas saírem na ordem.
let queue = Promise.resolve();
readline.createInterface({ input: process.stdin }).on('line', (line) => {
  if (!line.trim()) return;
  queue = queue.then(async () => {
    let request;
    try { request = JSON.parse(line); }
    catch { return send({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'JSON inválido' } }); }
    announce();
    if (request?.method === 'tools/call') presence.used();
    const { store, handle } = libs();
    const response = await handle(request, store, today());
    if (response) send(response);
  });
}).on('close', () => queue.then(goodbye)); // o Claude fechou a conversa
