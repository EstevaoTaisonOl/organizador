// Banco Turso (SQLite) pela API HTTP, sem dependências.
// Oferece o mesmo formato que o app usa: prepare(sql).bind(...).first() / .run().
const SCHEMA = [
  // Uma linha por conta do GitHub; as tarefas ficam em "dados" (JSON).
  'CREATE TABLE IF NOT EXISTS usuarios (id INTEGER PRIMARY KEY, login TEXT NOT NULL, dados TEXT NOT NULL, versao INTEGER NOT NULL)',
  // Conexões do Claude (OAuth). Códigos e tokens são guardados só como resumo (hash).
  'CREATE TABLE IF NOT EXISTS clientes (id TEXT PRIMARY KEY, nome TEXT NOT NULL, redirects TEXT NOT NULL, criado INTEGER NOT NULL)',
  'CREATE TABLE IF NOT EXISTS codigos (hash TEXT PRIMARY KEY, cliente TEXT NOT NULL, usuario INTEGER NOT NULL, redirect TEXT NOT NULL, desafio TEXT NOT NULL, expira INTEGER NOT NULL)',
  'CREATE TABLE IF NOT EXISTS tokens (hash TEXT PRIMARY KEY, tipo TEXT NOT NULL, cliente TEXT NOT NULL, usuario INTEGER NOT NULL, expira INTEGER NOT NULL)',
];

function encode(value) {
  if (value === null || value === undefined) return { type: 'null' };
  if (Number.isInteger(value)) return { type: 'integer', value: String(value) };
  if (typeof value === 'number') return { type: 'float', value };
  return { type: 'text', value: String(value) };
}

function decode(cell) {
  if (cell.type === 'null') return null;
  return cell.type === 'integer' || cell.type === 'float' ? Number(cell.value) : cell.value;
}

export function turso({ url, token, fetcher = fetch }) {
  if (!url || !token) throw new Error('Banco não configurado: faltam TURSO_DATABASE_URL e TURSO_AUTH_TOKEN.');
  const endpoint = `${url.replace(/^(libsql|turso):\/\//, 'https://').replace(/\/+$/, '')}/v2/pipeline`;
  if (!endpoint.startsWith('https://')) throw new Error('TURSO_DATABASE_URL precisa começar com libsql:// ou https://');

  async function pipeline(statements) {
    let response, body;
    try {
      response = await fetcher(endpoint, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          requests: [
            ...statements.map(([sql, args = []]) => ({ type: 'execute', stmt: { sql, args: args.map(encode) } })),
            { type: 'close' },
          ],
        }),
        signal: AbortSignal.timeout(10000),
      });
      body = response.ok ? await response.json() : null;
    } catch (err) {
      console.error('Banco:', err.message);
      throw new Error('O banco de dados não respondeu. Tente de novo.');
    }
    const failed = body?.results?.find((r) => r.type === 'error');
    if (!body || failed) {
      // O detalhe fica só no registro do servidor.
      console.error('Banco:', failed?.error?.message || `HTTP ${response.status}`);
      throw new Error('O banco de dados recusou o pedido.');
    }
    return statements.map((_, i) => body.results[i].response.result);
  }

  // As tabelas são criadas sozinhas no primeiro uso. Se falhar, tenta de novo no próximo.
  let ready = null;
  const prepareTables = () => (ready ||= pipeline(SCHEMA.map((sql) => [sql])).catch((err) => { ready = null; throw err; }));

  async function execute(sql, args) {
    await prepareTables();
    return (await pipeline([[sql, args]]))[0];
  }

  const statement = (sql, args) => ({
    bind: (...values) => statement(sql, values),
    async first() {
      const result = await execute(sql, args);
      const row = result.rows[0];
      return row ? Object.fromEntries(result.cols.map((col, i) => [col.name, decode(row[i])])) : null;
    },
    async run() {
      const result = await execute(sql, args);
      return { meta: { changes: result.affected_row_count } };
    },
  });

  return { prepare: (sql) => statement(sql, []) };
}
