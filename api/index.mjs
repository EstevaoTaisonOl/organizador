// Entrada na Vercel. Os arquivos de "public" são entregues direto; o resto chega aqui
// (veja vercel.json) e vai para o mesmo app do modo online.
import app from '../cloud/worker.mjs';
import { turso } from '../cloud/turso.mjs';

let db = null;

function environment() {
  // Ao ligar o banco, a Vercel pode colocar um prefixo nos nomes (o padrão dela é "STORAGE_").
  db ||= turso({
    url: process.env.TURSO_DATABASE_URL || process.env.STORAGE_TURSO_DATABASE_URL,
    token: process.env.TURSO_AUTH_TOKEN || process.env.STORAGE_TURSO_AUTH_TOKEN,
  });
  const { SESSION_SECRET, GITHUB_CLIENT_ID, GITHUB_CLIENT_SECRET, ALLOWED_GITHUB, FUSO } = process.env;
  return {
    SESSION_SECRET, GITHUB_CLIENT_ID, GITHUB_CLIENT_SECRET, ALLOWED_GITHUB, FUSO,
    DB: db,
    // Chegou aqui e não é uma rota: o arquivo não existe.
    ASSETS: { fetch: async () => new Response('Não encontrado', { status: 404 }) },
  };
}

// Devolve o pedido com o endereço que a pessoa realmente abriu.
async function original(request) {
  const url = new URL(request.url, `https://${request.headers.get('host')}`);
  url.protocol = 'https:';
  const route = url.searchParams.get('__rota');
  if (route !== null) {
    url.searchParams.delete('__rota');
    url.pathname = `/${route.replace(/^\/+/, '')}`;
  }
  const hasBody = !['GET', 'HEAD'].includes(request.method);
  return new Request(url, { method: request.method, headers: request.headers, body: hasBody ? await request.arrayBuffer() : undefined });
}

export default {
  async fetch(request) {
    try {
      return await app.fetch(await original(request), environment());
    } catch (err) {
      console.error(err);
      return Response.json({ erro: 'O servidor não está configurado. Veja o PUBLICAR.md.' }, { status: 500 });
    }
  },
};
