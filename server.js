// Site do organizador. Só responde neste computador (127.0.0.1).
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { exec } = require('node:child_process');
const store = require('./lib/store');
const github = require('./lib/github');
const presence = require('./lib/presence');

const PORT = Number(process.env.PORT) || 4317;
const URL_SITE = `http://localhost:${PORT}`;
const PUBLIC = {
  '/': ['index.html', 'text/html'],
  '/style.css': ['style.css', 'text/css'],
  '/app.js': ['app.js', 'text/javascript'],
  '/bichos.js': ['bichos.js', 'text/javascript'],
  '/avatars.js': ['avatars.js', 'text/javascript'],
  '/fonts/InterVariable.woff2': ['fonts/InterVariable.woff2', 'font/woff2'],
};

function json(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
}

function body(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.setEncoding('utf8');
    req.on('data', (c) => { data += c; if (data.length > 200000) req.destroy(); });
    req.on('end', () => {
      try { resolve(data ? JSON.parse(data) : {}); } catch { reject(new Error('JSON inválido')); }
    });
    req.on('error', reject);
  });
}

const server = http.createServer(async (req, res) => {
  // Impede que outros sites abertos no navegador leiam ou alterem as tarefas.
  const hosts = [`localhost:${PORT}`, `127.0.0.1:${PORT}`];
  if (!hosts.includes(req.headers.host)) return json(res, 403, { erro: 'Host não permitido' });
  if (req.method !== 'GET') {
    const origin = req.headers.origin;
    if (origin && !hosts.includes(origin.replace(/^http:\/\//, ''))) return json(res, 403, { erro: 'Origem não permitida' });
    if (!String(req.headers['content-type']).startsWith('application/json')) return json(res, 415, { erro: 'Envie JSON' });
  }

  const { pathname } = new URL(req.url, URL_SITE);
  try {
    if (req.method === 'GET' && PUBLIC[pathname]) {
      const [file, type] = PUBLIC[pathname];
      const full = path.join(__dirname, 'public', file);
      if (!fs.existsSync(full)) return json(res, 404, { erro: 'Não encontrado' });
      res.writeHead(200, {
        'Content-Type': type.startsWith('text/') ? `${type}; charset=utf-8` : type,
        'Cache-Control': 'no-store',
        'Content-Security-Policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:",
      });
      return res.end(fs.readFileSync(full));
    }
    if (pathname === '/api/github' && req.method === 'GET') return json(res, 200, { modo: 'local', mcpPath: path.join(__dirname, 'mcp.js'), configurado: Boolean(config()),github: store.github(), meus: store.projects() });
    if (pathname === '/api/projetos' && req.method === 'POST') return json(res, 200, store.saveProject(await body(req)));
    if (pathname === '/api/projetos/remover' && req.method === 'POST') return json(res, 200, store.removeProject((await body(req)).nome));
    if (pathname === '/api/github/conectar' && req.method === 'POST') return json(res, 200, connectGithub());
    if ((pathname === '/github/criado' || pathname === '/github/callback') && req.method === 'GET') {
      try {
        const location = await githubReturn(pathname, new URL(req.url, URL_SITE).searchParams);
        res.writeHead(302, { Location: location, 'Cache-Control': 'no-store' });
        return res.end();
      } catch (err) {
        return failurePage(res, err.message);
      }
    }
    if (pathname === '/api/claude' && req.method === 'GET') return json(res, 200, presence.status());
    if (pathname === '/api/regras' && req.method === 'GET') return json(res, 200, store.rules());
    if (pathname === '/api/regras' && req.method === 'POST') return json(res, 200, store.saveRule(await body(req)));
    const ruleMatch = pathname.match(/^\/api\/regras\/(\d+)$/);
    if (ruleMatch && req.method === 'DELETE') return json(res, 200, store.removeRule(ruleMatch[1]));
    if (pathname === '/api/tarefas' && req.method === 'GET') return json(res, 200, store.list());
    if (pathname === '/api/tarefas' && req.method === 'POST') return json(res, 201, store.createMany([await body(req)])[0]);
    if (pathname === '/api/posicoes' && req.method === 'POST') return json(res, 200, store.setPositions((await body(req)).posicoes));
    if (pathname === '/api/grupos' && req.method === 'POST') return json(res, 200, store.saveGroup(await body(req)));
    if (pathname === '/api/ordem' && req.method === 'POST') return json(res, 200, store.setOrder((await body(req)).ids));
    if (pathname === '/api/reorganizar' && req.method === 'POST') { store.resetPositions(); return json(res, 200, {}); }
    const match = pathname.match(/^\/api\/tarefas\/(\d+)$/);
    if (match && req.method === 'PATCH') return json(res, 200, store.update(match[1], await body(req)));
    if (match && req.method === 'DELETE') return json(res, 200, store.remove(match[1]));
    json(res, 404, { erro: 'Não encontrado' });
  } catch (err) {
    json(res, 400, { erro: err.message });
  }
});

/* ---------- entrar com o GitHub no modo local, em um clique ---------- */

// Na primeira vez o GitHub cria o app a partir do "manifest" abaixo (você só
// confirma lá). O token do GitHub nunca é gravado: serve para buscar os projetos
// uma vez e é descartado. A chave do seu app fica só em dados/github.json.
const CONFIG = path.join(path.dirname(store.FILE), 'github.json');
let pending = null; // login em andamento, iniciado por um clique neste site

function config() {
  try {
    const data = JSON.parse(fs.readFileSync(CONFIG, 'utf8'));
    return data.clientId && data.clientSecret && data.slug ? data : null;
  } catch { return null; }
}

function newFlow() {
  pending = { state: crypto.randomBytes(24).toString('base64url'), expires: Date.now() + 15 * 60000, askedInstall: false };
  return pending;
}

const installUrl = (app) => `https://github.com/apps/${encodeURIComponent(app.slug)}/installations/new?state=${pending.state}`;

function authorizeUrl(app) {
  const url = new URL('https://github.com/login/oauth/authorize');
  url.search = new URLSearchParams({ client_id: app.clientId, redirect_uri: `${URL_SITE}/github/callback`, state: pending.state });
  return url.href;
}

function connectGithub() {
  newFlow();
  const app = config();
  if (app) return { url: authorizeUrl(app) };
  return {
    action: `https://github.com/settings/apps/new?state=${pending.state}`,
    manifest: JSON.stringify({
      name: `Organizador ${crypto.randomBytes(3).toString('hex')}`,
      description: 'Meu organizador de tarefas: lê só os nomes dos repositórios.',
      url: URL_SITE,
      redirect_url: `${URL_SITE}/github/criado`,
      callback_urls: [`${URL_SITE}/github/callback`],
      public: false,
      request_oauth_on_install: true,
      default_permissions: { metadata: 'read' }, // sem acesso ao código
      default_events: [],
    }),
  };
}

async function githubFetch(url, options) {
  const res = await fetch(url, { method: 'POST', ...options, headers: { Accept: 'application/json', 'Content-Type': 'application/json', 'User-Agent': 'organizador' } })
    .catch(() => { throw new Error('Não consegui falar com o GitHub. Verifique a internet.'); });
  return res.json().catch(() => ({}));
}

// Devolve o endereço para onde o navegador deve ir em seguida.
async function githubReturn(pathname, query) {
  const code = query.get('code') || '';
  const state = query.get('state');
  const expired = !pending || Date.now() > pending.expires;
  // Depois de instalar o app o GitHub pode voltar sem "state"; se vier, tem que ser o nosso.
  const wrongState = pathname === '/github/criado' ? state !== pending?.state : state !== null && state !== pending?.state;
  if (expired || wrongState || !/^[\w-]+$/.test(code)) throw new Error('Esse pedido de login expirou. Volte ao organizador e clique de novo.');

  if (pathname === '/github/criado') {
    const data = await githubFetch(`https://api.github.com/app-manifests/${code}/conversions`);
    if (!data.client_id || !data.client_secret || !data.slug) throw new Error('O GitHub não concluiu a criação do app. Tente de novo.');
    const app = { clientId: data.client_id, clientSecret: data.client_secret, slug: data.slug };
    fs.mkdirSync(path.dirname(CONFIG), { recursive: true });
    fs.writeFileSync(CONFIG, JSON.stringify(app, null, 2));
    pending.askedInstall = true;
    return installUrl(app); // escolher os repositórios
  }

  const app = config();
  if (!app) throw new Error('O app do GitHub ainda não foi criado. Clique em “Entrar com GitHub”.');
  const data = await githubFetch('https://github.com/login/oauth/access_token', {
    body: JSON.stringify({ client_id: app.clientId, client_secret: app.clientSecret, code, redirect_uri: `${URL_SITE}/github/callback` }),
  });
  if (!data.access_token) throw new Error('O login não foi autorizado no GitHub.');
  const user = await github.get(data.access_token, '/user');
  const projetos = await github.fetchRepos(data.access_token);
  // Entrou, mas o app ainda não foi instalado em nenhum repositório: leva até a escolha.
  if (!projetos.length && !pending.askedInstall) {
    pending.askedInstall = true;
    return installUrl(app);
  }
  store.setGithub({ conta: user.login, projetos, atualizado: new Date().toISOString() });
  pending = null;
  return '/?github=ok';
}

function failurePage(res, message) {
  const safe = message.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
  res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Security-Policy': "default-src 'self'" });
  res.end(`<!doctype html><meta charset="utf-8"><title>GitHub</title><link rel="stylesheet" href="/style.css"><body class="plain"><main class="sheet"><h1>Não deu para entrar</h1><p>${safe}</p><p><a href="/">Voltar ao organizador</a></p></main>`);
}

function openBrowser() {
  if (process.argv.includes('--abrir')) exec(`start "" "${URL_SITE}"`);
}

server.on('error', (err) => {
  if (err.code !== 'EADDRINUSE') throw err;
  console.log(`A porta ${PORT} já está em uso (o organizador provavelmente já está aberto).`);
  openBrowser();
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`Organizador rodando em ${URL_SITE}`);
  console.log('Deixe esta janela aberta (pode minimizar).');
  openBrowser();
});
