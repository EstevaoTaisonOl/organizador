-- Uma linha por conta do GitHub; as tarefas ficam em "dados" (JSON).
CREATE TABLE IF NOT EXISTS usuarios (
  id INTEGER PRIMARY KEY,      -- número da conta no GitHub
  login TEXT NOT NULL,
  dados TEXT NOT NULL,
  versao INTEGER NOT NULL
);
-- Conexões do Claude (OAuth). Códigos e tokens são guardados só como resumo (hash).
CREATE TABLE IF NOT EXISTS clientes (id TEXT PRIMARY KEY, nome TEXT NOT NULL, redirects TEXT NOT NULL, criado INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS codigos (hash TEXT PRIMARY KEY, cliente TEXT NOT NULL, usuario INTEGER NOT NULL, redirect TEXT NOT NULL, desafio TEXT NOT NULL, expira INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS tokens (hash TEXT PRIMARY KEY, tipo TEXT NOT NULL, cliente TEXT NOT NULL, usuario INTEGER NOT NULL, expira INTEGER NOT NULL);
