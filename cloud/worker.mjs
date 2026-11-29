// Modo online (Vercel + Turso, pela api/index.mjs; também roda na Cloudflare). O GitHub identifica cada pessoa,
// no site e no Claude. Cada conta só enxerga as próprias tarefas.
import core from '../lib/core.js';
import mcp from '../lib/mcp-core.js';
import github_ from '../lib/github.js';

const DAY = 86400;
const SESSION_TTL = 30 * DAY;
const ACCESS_TTL = 3600;
const REFRESH_TTL = 60 * DAY;
const CODE_TTL = 300;

const now = () => Math.floor(Date.now() / 1000);
const encoder = new TextEncoder();

/* ---------- utilidades ---------- */

const base64url = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const fromBase64url = (value) => Uint8Array.from(atob(value.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
const random = () => base64url(crypto.getRandomValues(new Uint8Array(32)));
const sha256 = async (value) => base64url(await crypto.subtle.digest('SHA-256', encoder.encode(value)));

const escapeHtml = (value) => String(value).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function json(body, status = 200, headers = {}) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers } });
}

function redirect(location, cookies = []) {
  const headers = new Headers({ Location: location, 'Cache-Control': 'no-store' });
  for (const c of cookies) headers.append('Set-Cookie', c);
  return new Response(null, { status: 302, headers });
}

function page(title, body, status = 200) {
  return new Response(
    `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escapeHtml(title)}</title><link rel="stylesheet" href="/style.css"></head><body class="plain"><main class="sheet"><h1>${escapeHtml(title)}</h1>${body}</main></body></html>`,
    { status, headers: {
      'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store',
      'Content-Security-Policy': "default-src 'self'; frame-ancestors 'none'", 'X-Frame-Options': 'DENY',
    } });
}

async function readText(request, max = 200000) {
  const body = await request.text();
  if (body.length > max) throw new Error('Pedido grande demais');
  return body;
}
async function readJson(request, max) {
  const body = await readText(request, max);
  try { return JSON.parse(body || '{}'); }
  catch { throw new Error('JSON inválido'); }
}

/* ---------- cookies assinados ---------- */

const cookieOf = (request, name) =>
  (request.headers.get('Cookie') || '').split(/;\s*/).find((c) => c.startsWith(name + '='))?.slice(name.length + 1);

// "__Host-" só vale com HTTPS, sem Domain e com Path=/.
const makeCookie = (name, value, maxAge) => `${name}=${value}; Path=/; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=Lax`;

async function hmacKey(env) {
  if (!env.SESSION_SECRET || env.SESSION_SECRET.length < 32) throw new Error('SESSION_SECRET ausente ou curto demais');
  return crypto.subtle.importKey('raw', encoder.encode(env.SESSION_SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
}

// "uso" impede que um valor assinado para uma coisa seja aceito em outra.
async function sign(env, use, data, ttl) {
  const payload = base64url(encoder.encode(JSON.stringify({ ...data, use, exp: now() + ttl })));
  const mac = await crypto.subtle.sign('HMAC', await hmacKey(env), encoder.encode(payload));
  return `${payload}.${base64url(mac)}`;
}

async function verify(env, use, value) {
  const [payload, mac] = String(value || '').split('.');
  if (!payload || !mac) return null;
  try {
    const ok = await crypto.subtle.verify('HMAC', await hmacKey(env), fromBase64url(mac), encoder.encode(payload));
    if (!ok) return null;
    const data = JSON.parse(new TextDecoder().decode(fromBase64url(payload)));
    return data.use === use && data.exp > now() ? data : null;
  } catch { return null; }
}

/* ---------- quem pode entrar ---------- */

// ALLOWED_GITHUB: nomes de usuário separados por vírgula. Vazio = ninguém entra.
function allowed(env, login) {
  const list = String(env.ALLOWED_GITHUB || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
  return list.includes('*') || list.includes(String(login).toLowerCase());
}

async function userById(env, id) {
  const user = await env.DB.prepare('SELECT id, login FROM usuarios WHERE id = ?').bind(id).first();
  return user && allowed(env, user.login) ? user : null;
}

async function sessionUser(request, env) {
  const session = await verify(env, 'sessao', cookieOf(request, '__Host-sessao'));
  return session ? userById(env, session.uid) : null;
}

/* ---------- login com GitHub ---------- */

// Só volta para caminhos deste próprio site.
const safePath = (value) => (/^\/(?![\/\\])[^\s\\]*$/.test(value || '') ? value : '/');

async function startLogin(url, env) {
  const state = random();
  const saved = await sign(env, 'login', { state, back: safePath(url.searchParams.get('voltar')) }, 600);
  const target = new URL('https://github.com/login/oauth/authorize');
  target.search = new URLSearchParams({
    client_id: env.GITHUB_CLIENT_ID,
    redirect_uri: `${url.origin}/auth/github/callback`,
    state,
    allow_signup: 'false',
  });
  // Sem "scope". Com um GitHub App, o acesso é o do próprio app (somente "Metadata": nomes, sem código).
  return redirect(target.href, [makeCookie('__Host-login', saved, 600)]);
}

async function finishLogin(request, url, env) {
  const saved = await verify(env, 'login', cookieOf(request, '__Host-login'));
  const code = url.searchParams.get('code');
  if (!saved || !code || url.searchParams.get('state') !== saved.state) {
    return page('Não deu para entrar', '<p>O pedido de login expirou. <a href="/entrar">Tentar de novo</a></p>', 400);
  }
  const tokenResponse = await fetch('https://github.com/login/oauth/access_token', {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify({
      client_id: env.GITHUB_CLIENT_ID, client_secret: env.GITHUB_CLIENT_SECRET,
      code, redirect_uri: `${url.origin}/auth/github/callback`,
    }),
  });
  const { access_token: githubToken } = await tokenResponse.json();
  if (!githubToken) return page('Não deu para entrar', '<p>O GitHub recusou o login. <a href="/entrar">Tentar de novo</a></p>', 400);

  const userResponse = await fetch('https://api.github.com/user', {
    headers: { Authorization: `Bearer ${githubToken}`, Accept: 'application/vnd.github+json', 'User-Agent': 'organizador' },
  });
  const github = await userResponse.json();
  if (!userResponse.ok || !Number.isInteger(github.id)) return page('Não deu para entrar', '<p>Não consegui ler sua conta do GitHub.</p>', 502);
  if (!allowed(env, github.login)) {
    return page('Conta sem acesso', `<p>A conta <b>${escapeHtml(github.login)}</b> não está liberada neste organizador.</p>`, 403);
  }
  // O número da conta é o identificador: continua o mesmo se o nome de usuário mudar.
  await env.DB.prepare('INSERT INTO usuarios (id, login, dados, versao) VALUES (?, ?, ?, 0) ON CONFLICT(id) DO UPDATE SET login = excluded.login')
    .bind(github.id, github.login, JSON.stringify(core.emptyDb())).run();

  // Aproveita o login para atualizar a lista de projetos. Se falhar, o login continua valendo.
  try {
    const projetos = await github_.fetchRepos(githubToken);
    await storeFor(env, github.id).setGithub({ conta: github.login, projetos, atualizado: new Date().toISOString() });
  } catch (err) {
    console.log('Não atualizei os projetos:', err.message);
  }

  const session = await sign(env, 'sessao', { uid: github.id }, SESSION_TTL);
  return redirect(saved.back, [makeCookie('__Host-sessao', session, SESSION_TTL), makeCookie('__Host-login', '', 0)]);
}

/* ---------- tarefas de uma conta ---------- */

function storeFor(env, userId) {
  const load = () => env.DB.prepare('SELECT dados, versao FROM usuarios WHERE id = ?').bind(userId).first();
  // Se site e Claude salvarem juntos, quem chegou depois relê e refaz a mudança.
  async function transaction(change) {
    for (let attempt = 0; attempt < 8; attempt++) {
      const row = await load();
      const db = JSON.parse(row.dados);
      const result = change(db);
      const saved = await env.DB.prepare('UPDATE usuarios SET dados = ?, versao = versao + 1 WHERE id = ? AND versao = ?')
        .bind(JSON.stringify(db), userId, row.versao).run();
      if (saved.meta.changes === 1) return result;
    }
    throw new Error('Muitas mudanças ao mesmo tempo. Tente de novo.');
  }
  return {
    list: async () => core.view(JSON.parse((await load()).dados)),
    createMany: (items, autor) => transaction((db) => core.createMany(db, items, autor)),
    update: (id, changes, autor) => transaction((db) => core.update(db, id, changes, autor)),
    remove: (id) => transaction((db) => core.remove(db, id)),
    setPositions: (list) => transaction((db) => core.setPositions(db, list)),
    saveGroup: (input) => transaction((db) => core.saveGroup(db, input)),
    setOrder: (ids) =>transaction((db) => core.setOrder(db, ids)),
    resetPositions: () =>transaction((db) => { core.resetPositions(db); return {}; }),
    projects: async () => JSON.parse((await load()).dados).meusProjetos || [],
    saveProject: (input) => transaction((db) => core.saveProject(db, input)),
    removeProject: (name) => transaction((db) => core.removeProject(db, name)),
    rules: async () => JSON.parse((await load()).dados).regras || [],
    saveRule: (input) => transaction((db) => core.saveRule(db, input)),
    removeRule: (id) => transaction((db) => core.removeRule(db, id)),
    importData: (input) => transaction((db) => core.importData(db, input)),
    github: async () => JSON.parse((await load()).dados).github || null,
    setGithub: (value) => transaction((db) => { db.github = value; }),
  };
}

async function api(request, url, env) {
  const user = await sessionUser(request, env);
  if (!user) return json({ erro: 'Faça login', entrar: '/entrar' }, 401);
  if (request.method !== 'GET') {
    // Impede que outro site use o seu login.
    if (request.headers.get('Origin') !== url.origin) return json({ erro: 'Origem não permitida' }, 403);
    if (!String(request.headers.get('Content-Type')).startsWith('application/json')) return json({ erro: 'Envie JSON' }, 415);
  }
  const store = storeFor(env, user.id);
  const path = url.pathname;
  if (path === '/api/eu' && request.method === 'GET') return json({ login: user.login });
  if (path === '/api/importar' && request.method === 'POST') return json(await store.importData(await readJson(request, 2_000_000)));
  if (path === '/api/github' && request.method === 'GET') return json({ modo: 'online', github: await store.github(), meus: await store.projects() });
  if (path === '/api/projetos' && request.method === 'POST') return json(await store.saveProject(await readJson(request)));
  if (path === '/api/projetos/remover' && request.method === 'POST') return json(await store.removeProject((await readJson(request)).nome));
  if (path === '/api/claude' && request.method === 'GET') {
    // Online, "conectado" é ter uma autorização ainda válida.
    const row = await env.DB.prepare("SELECT COUNT(*) AS total FROM tokens WHERE usuario = ? AND tipo = 'renovacao' AND expira > ?").bind(user.id, now()).first();
    return json({ conectado: row.total > 0, conversas: row.total, ultimoUso: null });
  }
  if (path === '/api/regras' && request.method === 'GET') return json(await store.rules());
  if (path === '/api/regras' && request.method === 'POST') return json(await store.saveRule(await readJson(request)));
  const ruleMatch = path.match(/^\/api\/regras\/(\d+)$/);
  if (ruleMatch && request.method === 'DELETE') return json(await store.removeRule(ruleMatch[1]));
  if (path === '/api/tarefas' && request.method === 'GET') return json(await store.list());
  if (path === '/api/tarefas' && request.method === 'POST') return json((await store.createMany([await readJson(request)]))[0], 201);
  if (path === '/api/posicoes' && request.method === 'POST') return json(await store.setPositions((await readJson(request)).posicoes));
  if (path === '/api/grupos' && request.method === 'POST') return json(await store.saveGroup(await readJson(request)));
  if (path === '/api/ordem' && request.method === 'POST') return json(await store.setOrder((await readJson(request)).ids));
  if (path === '/api/reorganizar' && request.method === 'POST') return json(await store.resetPositions());
  if (path === '/api/sair' && request.method === 'POST') return json({}, 200, { 'Set-Cookie': makeCookie('__Host-sessao', '', 0) });
  if (path === '/api/desconectar-claude' && request.method === 'POST') {
    await env.DB.prepare('DELETE FROM tokens WHERE usuario = ?').bind(user.id).run();
    await env.DB.prepare('DELETE FROM codigos WHERE usuario = ?').bind(user.id).run();
    return json({});
  }
  const match = path.match(/^\/api\/tarefas\/(\d+)$/);
  if (match && request.method === 'PATCH') return json(await store.update(match[1], await readJson(request)));
  if (match && request.method === 'DELETE') return json(await store.remove(match[1]));
  return json({ erro: 'Não encontrado' }, 404);
}

/* ---------- OAuth do MCP: é assim que o Claude entra com a sua conta ---------- */

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'Authorization, Content-Type, Mcp-Protocol-Version, Mcp-Session-Id',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Expose-Headers': 'WWW-Authenticate',
};
const oauthError = (error, description, status = 400) => json({ error, error_description: description }, status, CORS);

// Aceita HTTPS, ou HTTP apenas para o próprio computador (Claude Code).
function validRedirect(value) {
  try {
    const u = new URL(value);
    if (u.hash || u.username || u.password) return false;
    return u.protocol === 'https:' || (u.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname));
  } catch { return false; }
}

async function registerClient(request, env) {
  const body = await readJson(request);
  const uris = body.redirect_uris;
  if (!Array.isArray(uris) || !uris.length || uris.length > 10 || !uris.every((u) => typeof u === 'string' && u.length < 500 && validRedirect(u))) {
    return oauthError('invalid_redirect_uri', 'redirect_uris inválido');
  }
  const id = random();
  const name = String(body.client_name || 'Aplicativo sem nome').slice(0, 80);
  await env.DB.prepare('INSERT INTO clientes (id, nome, redirects, criado) VALUES (?, ?, ?, ?)').bind(id, name, JSON.stringify(uris), now()).run();
  return json({
    client_id: id, client_name: name, redirect_uris: uris,
    token_endpoint_auth_method: 'none', grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'],
  }, 201, CORS);
}

async function authorizeParams(params, env) {
  const client = await env.DB.prepare('SELECT id, nome, redirects FROM clientes WHERE id = ?').bind(params.get('client_id') || '').first();
  const redirectUri = params.get('redirect_uri') || '';
  // Endereço de retorno precisa ser idêntico ao registrado; senão não redirecionamos para lugar nenhum.
  if (!client || !JSON.parse(client.redirects).includes(redirectUri)) return null;
  if (params.get('response_type') !== 'code' || params.get('code_challenge_method') !== 'S256' || !/^[\w-]{43,128}$/.test(params.get('code_challenge') || '')) return null;
  return { client, redirectUri, challenge: params.get('code_challenge'), state: params.get('state') || '' };
}

const invalidRequest = () => page('Pedido inválido', '<p>Esse pedido de conexão não é válido. Tente conectar de novo pelo Claude.</p>', 400);

// Tela de autorização: sempre pergunta antes de dar acesso às tarefas.
async function showConsent(url, env, request) {
  const data = await authorizeParams(url.searchParams, env);
  if (!data) return invalidRequest();
  const user = await sessionUser(request, env);
  if (!user) return redirect(`/entrar?voltar=${encodeURIComponent(url.pathname + url.search)}`);
  const approval = await sign(env, 'consentimento', { uid: user.id, client: data.client.id, redirect: data.redirectUri, challenge: data.challenge, state: data.state }, 600);
  const target = new URL(data.redirectUri);
  return page('Conectar ao organizador',
    `<p><b>${escapeHtml(data.client.nome)}</b> quer ver, criar, alterar e apagar as tarefas da conta <b>${escapeHtml(user.login)}</b>.</p>` +
    `<p>Depois de permitir, você volta para <b>${escapeHtml(target.host)}</b>. Só permita se foi você que começou esta conexão agora.</p>` +
    `<form method="post" action="/oauth/authorize"><input type="hidden" name="pedido" value="${escapeHtml(approval)}">` +
    '<button class="primary" name="resposta" value="sim">Permitir</button> <button name="resposta" value="nao">Cancelar</button></form>');
}

async function decideConsent(request, url, env) {
  const origin = request.headers.get('Origin');
  const form = new URLSearchParams(await readText(request, 10000));
  const user = await sessionUser(request, env);
  const approval = await verify(env, 'consentimento', form.get('pedido'));
  if (origin !== url.origin || !user || !approval || approval.uid !== user.id) return invalidRequest();

  const target = new URL(approval.redirect);
  if (approval.state) target.searchParams.set('state', approval.state);
  if (form.get('resposta') !== 'sim') {
    target.searchParams.set('error', 'access_denied');
    return redirect(target.href);
  }
  const code = random();
  await env.DB.prepare('INSERT INTO codigos (hash, cliente, usuario, redirect, desafio, expira) VALUES (?, ?, ?, ?, ?, ?)')
    .bind(await sha256(code), approval.client, user.id, approval.redirect, approval.challenge, now() + CODE_TTL).run();
  target.searchParams.set('code', code);
  return redirect(target.href);
}

async function issueTokens(env, client, userId) {
  const access = random(), refresh = random();
  const insert = 'INSERT INTO tokens (hash, tipo, cliente, usuario, expira) VALUES (?, ?, ?, ?, ?)';
  await env.DB.prepare('DELETE FROM tokens WHERE expira < ?').bind(now()).run();
  await env.DB.prepare(insert).bind(await sha256(access), 'acesso', client, userId, now() + ACCESS_TTL).run();
  await env.DB.prepare(insert).bind(await sha256(refresh), 'renovacao', client, userId, now() + REFRESH_TTL).run();
  return json({ access_token: access, token_type: 'Bearer', expires_in: ACCESS_TTL, refresh_token: refresh }, 200, CORS);
}

async function token(request, env) {
  const form = new URLSearchParams(await readText(request, 10000));
  const client = form.get('client_id') || '';
  if (form.get('grant_type') === 'authorization_code') {
    // Apaga e lê num passo só: cada código vale uma única vez.
    const row = await env.DB.prepare('DELETE FROM codigos WHERE hash = ? RETURNING cliente, usuario, redirect, desafio, expira')
      .bind(await sha256(form.get('code') || '')).first();
    const verifier = form.get('code_verifier') || '';
    if (!row || row.expira < now() || row.cliente !== client || row.redirect !== form.get('redirect_uri') ||
        !/^[\w.~-]{43,128}$/.test(verifier) || (await sha256(verifier)) !== row.desafio || !(await userById(env, row.usuario))) {
      return oauthError('invalid_grant', 'Código inválido ou expirado');
    }
    return issueTokens(env, client, row.usuario);
  }
  if (form.get('grant_type') === 'refresh_token') {
    const row = await env.DB.prepare("DELETE FROM tokens WHERE hash = ? AND tipo = 'renovacao' AND cliente = ? RETURNING usuario, expira")
      .bind(await sha256(form.get('refresh_token') || ''), client).first();
    if (!row || row.expira < now() || !(await userById(env, row.usuario))) return oauthError('invalid_grant', 'Conecte de novo');
    return issueTokens(env, client, row.usuario);
  }
  return oauthError('unsupported_grant_type', 'Tipo não suportado');
}

/* ---------- MCP pela internet ---------- */

function todayIn(timeZone) {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
}

async function mcpEndpoint(request, url, env) {
  const bearer = (request.headers.get('Authorization') || '').match(/^Bearer (.+)$/i)?.[1];
  const row = bearer && await env.DB.prepare("SELECT usuario FROM tokens WHERE hash = ? AND tipo = 'acesso' AND expira > ?")
    .bind(await sha256(bearer), now()).first();
  const user = row && await userById(env, row.usuario);
  if (!user) {
    return json({ error: 'unauthorized' }, 401, {
      ...CORS, 'WWW-Authenticate': `Bearer resource_metadata="${url.origin}/.well-known/oauth-protected-resource/mcp"`,
    });
  }
  if (request.method !== 'POST') return new Response(null, { status: 405, headers: { ...CORS, Allow: 'POST' } });
  let message;
  try { message = await readJson(request); }
  catch { return json({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'JSON inválido' } }, 400, CORS); }
  const response = await mcp.handle(message, storeFor(env, user.id), todayIn(env.FUSO || 'America/Sao_Paulo'));
  return response ? json(response, 200, CORS) : new Response(null, { status: 202, headers: CORS });
}

/* ---------- rotas ---------- */

async function route(request, env) {
  const url = new URL(request.url);
  const path = url.pathname;
  const method = request.method;

  if (method === 'OPTIONS' && (path === '/mcp' || path.startsWith('/oauth/') || path.startsWith('/.well-known/'))) {
    return new Response(null, { status: 204, headers: CORS });
  }
  if (path.startsWith('/.well-known/oauth-protected-resource')) {
    return json({ resource: `${url.origin}/mcp`, authorization_servers: [url.origin], bearer_methods_supported: ['header'] }, 200, CORS);
  }
  if (path === '/.well-known/oauth-authorization-server') {
    return json({
      issuer: url.origin,
      authorization_endpoint: `${url.origin}/oauth/authorize`,
      token_endpoint: `${url.origin}/oauth/token`,
      registration_endpoint: `${url.origin}/oauth/register`,
      response_types_supported: ['code'],
      grant_types_supported: ['authorization_code', 'refresh_token'],
      code_challenge_methods_supported: ['S256'],
      token_endpoint_auth_methods_supported: ['none'],
    }, 200, CORS);
  }
  if (path === '/oauth/register' && method === 'POST') return registerClient(request, env);
  if (path === '/oauth/authorize' && method === 'GET') return showConsent(url, env, request);
  if (path === '/oauth/authorize' && method === 'POST') return decideConsent(request, url, env);
  if (path === '/oauth/token' && method === 'POST') return token(request, env);
  if (path === '/mcp') return mcpEndpoint(request, url, env);
  if (path === '/entrar' && method === 'GET') return startLogin(url, env);
  if (path === '/auth/github/callback' && method === 'GET') return finishLogin(request, url, env);
  if (path.startsWith('/api/')) return api(request, url, env);
  return env.ASSETS.fetch(request); // arquivos do site (pasta public)
}

export default {
  async fetch(request, env) {
    try {
      return await route(request, env);
    } catch (err) {
      return json({ erro: err.message }, 400);
    }
  },
};
