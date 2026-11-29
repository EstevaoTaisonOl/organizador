// Modo local: guarda as tarefas num arquivo. Usado pelo server.js e pelo mcp.js.
const fs = require('node:fs');
const path = require('node:path');
const core = require('./core');

const FILE = process.env.ORGANIZADOR_DADOS || path.join(__dirname, '..', 'dados', 'tarefas.json');
const LOCK = FILE + '.lock';

const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

function read() {
  try {
    return JSON.parse(fs.readFileSync(FILE, 'utf8').replace(/^﻿/, ''));
  } catch (err) {
    if (err.code === 'ENOENT') return core.emptyDb();
    // Arquivo corrompido: melhor falhar do que sobrescrever e perder tudo.
    throw new Error(`Não consegui ler ${FILE}: ${err.message}`);
  }
}

function write(db) {
  const tmp = `${FILE}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(db, null, 2), 'utf8');
  if (fs.existsSync(FILE)) fs.copyFileSync(FILE, FILE + '.bak');
  for (let i = 0; ; i++) {
    try { return fs.renameSync(tmp, FILE); }
    catch (err) { if (i >= 20) throw err; sleep(25); }
  }
}

// Site e MCP são processos separados: a trava evita que um apague a mudança do outro.
function transaction(fn) {
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  for (let i = 0; ; i++) {
    try { fs.mkdirSync(LOCK); break; }
    catch (err) {
      if (i >= 200) throw new Error('O arquivo de tarefas está ocupado. Tente de novo.');
      try { if (Date.now() - fs.statSync(LOCK).mtimeMs > 10000) fs.rmdirSync(LOCK); } catch {}
      sleep(25);
    }
  }
  try {
    const db = read();
    const result = fn(db);
    write(db);
    return result;
  } finally {
    fs.rmdirSync(LOCK);
  }
}

module.exports = {
  FILE,
  list: () => core.view(read()),
  createMany: (items, autor) => transaction((db) => core.createMany(db, items, autor)),
  update: (id, changes, autor) => transaction((db) => core.update(db, id, changes, autor)),
  remove: (id) => transaction((db) => core.remove(db, id)),
  setPositions: (list) => transaction((db) => core.setPositions(db, list)),
  saveGroup: (input) => transaction((db) => core.saveGroup(db, input)),
  setOrder: (ids) =>transaction((db) => core.setOrder(db, ids)),
  resetPositions: () =>transaction((db) => core.resetPositions(db)),
  projects: () => read().meusProjetos || [],
  saveProject: (input) => transaction((db) => core.saveProject(db, input)),
  removeProject: (name) => transaction((db) => core.removeProject(db, name)),
  rules: () => read().regras || [],
  saveRule: (input) => transaction((db) => core.saveRule(db, input)),
  removeRule: (id) => transaction((db) => core.removeRule(db, id)),
  github: () => read().github || null,
  setGithub: (github) => transaction((db) => { db.github = github; }),
};
