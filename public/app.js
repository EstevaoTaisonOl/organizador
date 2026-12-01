const $ = (sel) => document.querySelector(sel);
const viewport = $('#viewport');
const world = $('#world');
const board = $('#board');
const svg = $('#edges');
const drawer = $('#drawer');

const CARD_W = 300, GAP_X = 90, GAP_Y = 22, GROUP_GAP = 110, PAD = 26;
const AREA_PAD = 26, AREA_GAP = 100;
const PRIO = { alta: 0, media: 1, baixa: 2 };

let tasks = [];
let snapshot = '';
let project = null;
let view = localStorage.getItem('visao') === 'mapa' ? 'mapa' : 'agora';
let camera = { x: 0, y: 0, z: 1 };
let positions = new Map(); // id -> {x, y, w, h}
let groupOffsets = new Map(); // projeto -> deslocamento vertical do grupo no mapa
let busy = false;          // arrastando: não redesenhar
let fitted = false;
let selected = new Set();  // ids selecionados no mapa
let spaceDown = false;

// Cria elementos usando sempre texto puro (nada do que vem das tarefas vira HTML).
function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k in el) el[k] = v;
    else el.setAttribute(k, v);
  }
  el.append(...children.flat().filter((c) => c !== null && c !== false && c !== undefined));
  return el;
}

function toast(message) {
  $('#toast').textContent = message;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => { $('#toast').textContent = ''; }, 4500);
}

async function api(method, url, body) {
  try {
    const res = await fetch(url, {
      method,
      headers: method === 'GET' ? {} : { 'Content-Type': 'application/json' },
      body: method === 'GET' ? undefined : JSON.stringify(body || {}),
    });
    if (res.status === 401) { showLogin(); return null; }
    const data = await res.json();
    if (!res.ok) throw new Error(data.erro);
    return data;
  } catch (err) {
    toast(err instanceof TypeError ? 'Sem conexão. A janela do organizador está aberta?' : err.message);
    return null;
  }
}

async function load(force) {
  if (busy || !$('#login').hidden || document.hidden && !force) return;
  const data = await api('GET', '/api/tarefas');
  if (!data || busy) return;
  // O dia entra na comparação para os prazos virarem "atrasada" sem recarregar.
  const next = today() + JSON.stringify(data);
  if (next === snapshot && !force) return;
  // Compara com o que estava na tela: vale para o botão e para quando o Claude conclui.
  const before = new Map(snapshot ? tasks.map((t) => [t.id, t]) : []);
  const finished = data.filter((t) => t.status === 'feito' && before.has(t.id) && before.get(t.id).status !== 'feito');
  const unlocked = data.filter((t) => t.status !== 'feito' && !t.bloqueada && before.get(t.id)?.bloqueada);
  // Tarefas em que o Claude começou, perguntou ou terminou agora: o card chama atenção uma vez.
  const changed = data.filter((t) => claudeState(t) && before.size && claudeState(t) !== (before.has(t.id) ? claudeState(before.get(t.id)) : null));
  snapshot = next;
  tasks = data;
  // Concluiu: primeiro a festa no card onde ele está; a tela se reorganiza depois.
  if (finished.length) celebrate(finished, unlocked);
  else if (!partyTimer) render();
  for (const t of changed) $(`.card[data-id="${t.id}"]`)?.classList.add('claude-arrives');
  // Quando ele para, avisa também fora do card, que pode não estar na tela.
  const stopped = changed.find((t) => claudeState(t) !== 'trabalhando');
  if (stopped) toast(`${CLAUDE_STATES[claudeState(stopped)].label}: ${fullName(stopped)}`);
  if (openId !== null) showDetails(openId);
  if (!fitted && view === 'mapa') fit();
}

async function change(method, url, body) {
  const result = await api(method, url, body);
  await load(true);
  return result;
}
const patch = (id, body) => change('PATCH', `/api/tarefas/${id}`, body);

/* ---------- conta (só no modo online) ---------- */

function showLogin() {
  if (!$('#login').hidden) return;
  // Sem login, nada das tarefas fica na tela.
  tasks = [];
  snapshot = '';
  clearTimeout(partyTimer);
  partyTimer = null;
  closeDrawer();
  $('#connect-dialog').close();
  $('#github-dialog').close();
  $('#rules-dialog').close();
  rules = [];
  github ={ modo: 'online', github: null };
  render();
  $('#login-team').replaceChildren(...[1, 2, 0, 5, 3].map((shape, i) => bicho(shape, CORES[i], 'a_fazer', 'big')));
  $('#login').hidden = false;
}

// No modo local não existe /api/eu, e a área da conta continua escondida.
async function loadAccount() {
  const res = await fetch('/api/eu').catch(() => null);
  if (!res?.ok) return;
  $('#user').textContent = (await res.json()).login;
  $('#account').hidden = false;
}

/* ---------- como conectar o MCP no Claude ---------- */

let claude = { conectado: false, conversas: 0, ultimoUso: null };

function ago(iso) {
  const minutes = Math.floor((Date.now() - new Date(iso)) / 60000);
  if (minutes < 1) return 'agora há pouco';
  if (minutes < 60) return `há ${minutes} min`;
  if (minutes < 24 * 60) return `há ${Math.floor(minutes / 60)} h`;
  return `em ${new Date(iso).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })}`;
}

function claudeDetail() {
  return [
    claude.conversas > 1 ? `${claude.conversas} ${github.modo === 'online' ? 'autorizações' : 'conversas abertas'}` : null,
    claude.ultimoUso ? `último uso ${ago(claude.ultimoUso)}` : 'ainda não usou o organizador',
  ].filter(Boolean).join(' · ');
}

// O botão do topo fica verde quando o Claude está conectado.
async function loadClaude() {
  if (document.hidden || !$('#login').hidden) return;
  const res = await fetch('/api/claude').catch(() => null);
  claude = res?.ok ? await res.json() : { conectado: false, conversas: 0, ultimoUso: null };
  const button = $('#connect');
  button.classList.toggle('connected', claude.conectado);
  button.textContent = claude.conectado ? 'Claude conectado' : 'Conectar Claude';
  button.title = claude.conectado ? `Claude conectado · ${claudeDetail()}` : 'Como conectar o Claude';
  const banner = $('.claude-status');
  if (banner) banner.replaceWith(claudeBanner());
}

// Aviso no alto da janela de conexão.
function claudeBanner() {
  return h('div', { className: `claude-status ${claude.conectado ? 'on' : ''}`, role: 'status' },
    bicho(1, claude.conectado ? CORES[5] : '#6b665f', claude.conectado ? 'festa' : 'feito', 'medium'),
    h('div', {},
      h('strong', {}, claude.conectado ? 'Claude conectado' : 'Claude não conectado agora'),
      h('span', {}, claude.conectado ? claudeDetail()
        : `Abra uma conversa nova no Claude para ele aparecer aqui${claude.ultimoUso ? ` · último uso ${ago(claude.ultimoUso)}` : ''}.`)));
}

const connectDialog = $('#connect-dialog');

// O que o Claude precisa saber para usar o organizador do jeito certo.
const CLAUDE_PROMPT = `Salve as instruções abaixo no seu arquivo CLAUDE.md global (~/.claude/CLAUDE.md), sem apagar o que já existe nele, para valerem em todas as conversas. Se você não tiver acesso a arquivos, apenas siga nesta conversa.

## Organizador de tarefas (MCP "organizador")

Cadastro
- Antes de cadastrar, use listar_tarefas para não duplicar. Sempre informe o projeto, com o mesmo nome que já existe.
- Não invente prazos, passos nem dependências. Os cards das regras são criados sozinhos: não os cadastre.

Quando eu pedir um trabalho para você fazer
1. Ache a tarefa correspondente. Se não existir, cadastre.
2. Antes de começar, mude para status "fazendo".
3. Antes de me fazer uma pergunta ou pedir autorização e encerrar a resposta, envie estado_claude "pergunta" e escreva a pergunta, curta, em nota_claude.
4. Quando eu responder e você voltar ao trabalho, envie estado_claude "trabalhando".
5. Quando acabar o trabalho e o git push ainda não tiver sido feito, deixe em "fazendo", envie estado_claude "terminou" e diga em nota_claude o que falta.
6. Antes de encerrar qualquer resposta, confira se o estado da tarefa corresponde à situação real. Ela não pode ficar como "trabalhando" se você parou.

Quando conta como feita
- Tarefa com código só vira "feito" depois que o git push der certo. Envie em "push" o hash do commit enviado.
- Nunca invente um hash. Só faça commit ou push com a minha autorização.
- Use sem_push "usuario_terminou" apenas se eu disser que terminei, e "sem_codigo" apenas se a tarefa não mexer em código.
- Nunca conclua um teste ou registro que não foi feito.

Se a ferramenta atualizar_tarefa não tiver o campo estado_claude, me avise: a conversa precisa ser reaberta ou o organizador precisa ser atualizado.`;

const teach = () => h('section', { className: 'teach' },
  h('h3', {}, 'Depois de conectar, ensine o seu Claude'),
  h('p', {}, 'Copie e envie numa conversa nova. Assim ele mantém os cards atualizados do jeito certo.'),
  snippet('Prompt para o Claude', CLAUDE_PROMPT));

// Um trecho para copiar, com o nome de onde colar e o botão.
function snippet(where, text) {
  const copy = h('button', { type: 'button', className: 'copy' }, 'Copiar');
  const code = h('code', {}, text);
  copy.onclick = async () => {
    try {
      await navigator.clipboard.writeText(text);
      copy.textContent = 'Copiado ✓';
      copy.classList.add('done');
    } catch {
      getSelection().selectAllChildren(code);
      copy.textContent = 'Aperte Ctrl+C';
    }
    setTimeout(() => { copy.textContent = 'Copiar'; copy.classList.remove('done'); }, 2000);
  };
  return h('div', { className: 'snippet' }, h('div', { className: 'snippet-bar' }, h('span', {}, where), copy), code);
}

const strong = (text) => h('b', {}, text);

// Cada passo tem o seu bichinho e o número.
function steps(list) {
  const looks = [[1, 3], [2, 1], [5, 2], [3, 4]]; // [formato, cor]
  return h('ol', { className: 'steps-list' }, list.map(({ title, text, extra }, i) => {
    const [shape, color] = looks[i % looks.length];
    return h('li', {},
      h('div', { className: 'step-slime' }, bicho(shape, CORES[color], 'a_fazer', 'medium'), h('span', {}, String(i + 1))),
      h('div', { className: 'step-body' }, h('h3', {}, title), text ? h('p', {}, text) : null, extra || null));
  }));
}

function localGuides() {
  const path = github.mcpPath;
  // Sem o caminho, é melhor avisar do que mostrar um comando quebrado.
  if (!path) {
    const warning = () => h('p', { className: 'notice' }, 'O organizador foi atualizado. Feche a janela preta dele, abra de novo o “Abrir Organizador” e aperte F5.');
    return [['Claude Code', warning], ['App do Claude', warning]];
  }
  const desktop = JSON.stringify({ mcpServers: { organizador: { command: 'node', args: [path] } } }, null, 2);
  return [
    ['Claude Code', () => steps([
      { title: 'Rode no PowerShell', text: 'Vale para o terminal e para a aba Code do app.', extra: snippet('PowerShell', `claude mcp add --scope user organizador -- node "${path}"`) },
      { title: 'Confira', text: ['Deve aparecer ', strong('Connected'), '. Se disser que “organizador” já existe, você já está conectado.'], extra: snippet('PowerShell', 'claude mcp get organizador') },
      { title: 'Abra uma conversa nova', text: 'O Claude só enxerga o organizador em conversas abertas depois de conectar.' },
    ])],
    ['App do Claude', () => steps([
      { title: 'Abra a configuração', text: ['No app, vá em ', strong('Configurações → Desenvolvedor → Editar configuração'), '.'] },
      { title: 'Cole no arquivo', text: 'Se já houver outros servidores, acrescente só o item “organizador” dentro de “mcpServers”.', extra: snippet('Arquivo de configuração', desktop) },
      { title: 'Reinicie o app', text: 'Feche por completo e abra de novo.' },
    ])],
  ];
}

function onlineGuides() {
  const url = `${location.origin}/mcp`;
  return [
    ['claude.ai e celular', () => steps([
      { title: 'Abra os conectores', text: 'Nas configurações do Claude, adicione um conector personalizado.' },
      { title: 'Cole este endereço', extra: snippet('Endereço do conector', url) },
      { title: 'Entre e permita', text: ['Entre com o GitHub e clique em ', strong('Permitir'), '.'] },
    ])],
    ['Claude Code', () => steps([
      { title: 'Se já usava o local, remova', text: 'Os dois têm o mesmo nome. Pule se nunca conectou.', extra: snippet('Terminal', 'claude mcp remove --scope user organizador') },
      { title: 'Rode este comando', extra: snippet('Terminal', `claude mcp add --transport http --scope user organizador ${url}`) },
      { title: 'Entre e permita', text: ['O navegador abre: entre com o GitHub e clique em ', strong('Permitir'), '. Depois abra uma conversa nova.'], extra: snippet('Terminal', 'claude mcp login organizador') },
    ])],
  ];
}

$('#connect').onclick = async () => {
  await loadGithub();
  await loadClaude();
  const online = github.modo === 'online';
  const guides = online ? onlineGuides() : localGuides();
  const content = h('div', { className: 'guide' });
  const tabs = guides.map(([label, build], i) => h('button', {
    type: 'button', role: 'tab',
    onclick: () => {
      tabs.forEach((tab, j) => tab.setAttribute('aria-selected', String(i === j)));
      content.replaceChildren(build());
    },
  }, label));

  const main = mainProject();
  const disconnect = async () => {
    if (!confirm('Desconectar todos os Claudes desta conta? Para voltar a usar, será preciso conectar de novo.')) return;
    if (await api('POST', '/api/desconectar-claude')) toast('Claudes desconectados.');
  };

  // A turma no topo: a do meio é maior e faz festa.
  const crew = h('div', { className: 'crew', 'aria-hidden': 'true' },
    [[2, 1], [7, 4], [0, 0], [5, 2], [3, 3]].map(([shape, color], i) => bicho(shape, CORES[color], i === 2 ? 'festa' : 'a_fazer', 'big')));

  const happy = h('div', { className: 'say' },
    bicho(1, CORES[5], 'festa', 'medium'),
    h('div', {},
      h('span', { className: 'label' }, 'Depois é só falar'),
      h('p', {}, `“${main ? `No ${main}` : 'No trabalho'}, tenho que verificar os dados das metas.”`)));

  connectDialog.replaceChildren(
    h('button', { type: 'button', className: 'icon close', onclick: () => connectDialog.close(), 'aria-label': 'Fechar', title: 'Fechar' }, '✕'),
    h('header', { className: 'connect-hero' }, crew,
      h('span', { className: 'label' }, 'MCP do organizador'),
      h('h2', {}, 'Conectar o Claude'),
      h('p', {}, 'Faça uma vez só. Depois ele cadastra e conclui suas tarefas por você.')),
    claudeBanner(),
    h('div', { className: 'connect-tabs', role: 'tablist' }, tabs),
    content,
    teach(),
    happy,
    h('p', { className: 'footnote' }, online
      ? h('button', { type: 'button', className: 'quiet danger', onclick: disconnect }, 'Desconectar todos os Claudes')
      : 'O claude.ai no navegador e o celular não alcançam o organizador local; para isso é preciso publicar o modo online.'));
  tabs[0].click();
  connectDialog.showModal();
  connectDialog.scrollTop = 0;
};
$('#logout').onclick = async () => {
  if (await api('POST', '/api/sair')) location.reload();
};

/* ---------- GitHub: projetos ---------- */

let github = { modo: 'local', configurado: false, github: null };
const githubDialog = $('#github-dialog');

async function loadGithub() {
  const data = await api('GET', '/api/github');
  if (!data) return;
  github = data;
  const total = data.github?.projetos.length;
  $('#github-label').textContent = data.github ? `Projetos (${total + (data.meus?.length || 0)})` : 'Entrar com GitHub';
  showImport();
}

function showGithub(...content) {
  githubDialog.replaceChildren(
    h('button', { type: 'button', className: 'icon close', onclick: () => githubDialog.close(), 'aria-label': 'Fechar', title: 'Fechar' }, '✕'),
    ...content);
  if (!githubDialog.open) {
    githubDialog.showModal();
    githubDialog.scrollTop = 0;
  }
}

// Leva o navegador ao GitHub; ele volta para cá já com os projetos.
async function goToGithub() {
  if (github.modo === 'online') return location.assign('/entrar');
  const result = await api('POST', '/api/github/conectar');
  if (!result) return;
  if (result.url) return location.assign(result.url);
  const form = h('form', { method: 'post', action: result.action, hidden: true },
    h('input', { type: 'hidden', name: 'manifest', value: result.manifest }));
  document.body.append(form);
  form.submit();
}

// Topo das janelas: a turma, um rótulo e o título.
const projectsHero = (label, title, text) => h('header', { className: 'projects-hero' },
  h('div', { className: 'crew', 'aria-hidden': 'true' },
    [[2, 1], [0, 0], [7, 3]].map(([shape, color]) => bicho(shape, CORES[color], 'a_fazer', 'big'))),
  h('span', { className: 'label' }, label),
  h('h2', {}, title),
  h('p', {}, text));

function githubFirstTime() {
  showGithub(
    projectsHero('Seus repositórios viram projetos', 'Entrar com GitHub',
      'Só na primeira vez, o GitHub pede duas confirmações: criar o seu app e escolher os repositórios. O app lê apenas os nomes, não o código.'),
    h('button', { type: 'button', className: 'primary wide', onclick: goToGithub }, 'Continuar no GitHub'));
}

const mainProject = () => github.meus?.find((p) => p.principal)?.nome;

// Cada projeto tem sua gosma: a mesma cor dos cards, ou uma própria se ainda não tem tarefa.
function projectLook(name) {
  const seed = [...name].reduce((sum, c) => sum + c.charCodeAt(0), 0);
  return { shape: seed, color: tasks.some((t) => t.projeto === name) ? colorOf(name) : CORES[seed % CORES.length] };
}
const openCount = (name) => tasks.filter((t) => t.projeto === name && t.status !== 'feito').length;

async function updateProject(url, body) {
  if (!(await api('POST', url, body))) return;
  await loadGithub();
  const scroll = githubDialog.scrollTop;
  githubProjects();
  githubDialog.scrollTop = scroll;
}

function projectTile(name, detail, { main = false, mine = false, size = 'tiny' } = {}) {
  const { shape, color } = projectLook(name);
  const open = openCount(name);
  const icon = (text, title, onclick, cls = '') => h('button', { type: 'button', className: `icon ${cls}`, title, 'aria-label': `${title}: ${name}`, onclick }, text);
  const el = h('article', { className: `project-tile${main ? ' main' : ''}${open ? ' busy' : ''}` },
    bicho(shape, color, 'a_fazer', size),
    h('div', { className: 'info' },
      h('strong', { title: name }, name),
      h('small', { title: detail }, detail),
      main || open ? h('div', { className: 'badges' },
        main ? h('span', { className: 'badge star' }, '★ Principal') : null,
        open ? h('span', { className: 'badge' }, `${open} em aberto`) : null) : null),
    h('div', { className: 'tile-actions' },
      h('button', { type: 'button', className: 'add', onclick: () => { githubDialog.close(); openDrawer(null, name); } }, '+ Tarefa'),
      icon(main ? '★' : '☆', main ? 'Deixar de ser o principal' : 'Tornar principal',
        () => updateProject('/api/projetos', { nome: name, principal: !main }), main ? 'on' : ''),
      mine ? icon('✕', 'Tirar dos meus projetos (as tarefas continuam)', () => updateProject('/api/projetos/remover', { nome: name })) : null));
  el.style.setProperty('--color', color);
  return el;
}

// Projetos cadastrados à mão, como um da empresa que o GitHub não mostra.
function myProjects() {
  const input = h('input', { type: 'text', placeholder: 'Nome de um projeto, como o da empresa', maxLength: 60, 'aria-label': 'Nome do novo projeto' });
  const mine = [...(github.meus || [])].sort((a, b) => b.principal - a.principal);
  return h('section', { className: 'projects-block' },
    h('h3', { className: 'label' }, 'Meus projetos'),
    mine.map((p) => projectTile(p.nome, p.principal ? 'O Claude usa quando você fala do trabalho' : 'Cadastrado por você',
      { main: p.principal, mine: true, size: p.principal ? 'big' : 'medium' })),
    h('form', {
      className: 'add-project',
      onsubmit: (e) => { e.preventDefault(); if (input.value.trim()) updateProject('/api/projetos', { nome: input.value, ...(mainProject() ? {} : { principal: true }) }); },
    }, input, h('button', { type: 'submit', className: 'primary' }, 'Adicionar')));
}

function githubProjects() {
  const { conta, projetos } = github.github;
  const registered = new Set((github.meus || []).map((p) => p.nome.toLowerCase()));
  // Quem já está em "Meus projetos" não se repete; os com tarefa em aberto vêm primeiro.
  const repos = projetos.filter((r) => !registered.has(r.nome.toLowerCase())).sort((a, b) => openCount(b.nome) - openCount(a.nome));
  const count = h('span', {}, String(repos.length));
  const list = h('div', { className: 'project-grid' });
  const fill = (q) => {
    const found = repos.filter((r) => `${r.nome} ${r.descricao}`.toLowerCase().includes(q.toLowerCase()));
    list.replaceChildren(...(found.length
      ? found.map((r) => projectTile(r.nome, [r.contribuiu ? `Contribuição em ${r.dono}` : null, r.privado ? 'Privado' : 'Público', r.descricao || null].filter(Boolean).join(' · ')))
      : [h('p', { className: 'projects-empty' }, projetos.length ? 'Nenhum projeto com esse nome.' : 'Nenhum repositório. No GitHub, instale o app nos repositórios que quer ver.')]));
  };
  fill('');
  showGithub(
    projectsHero('Onde está cada tarefa', 'Projetos', 'A estrela marca o projeto principal.'),
    myProjects(),
    h('section', { className: 'projects-block' },
      h('h3', { className: 'label' }, 'Do GitHub', count),
      h('p', { className: 'account' }, `Conta ${conta}`),
      h('input', { type: 'search', placeholder: 'Buscar projeto…', 'aria-label': 'Buscar projeto', oninput: (e) => fill(e.target.value) }),
      list),
    h('button', { type: 'button', className: 'wide', onclick: goToGithub }, 'Atualizar lista do GitHub'));
}

$('#github').onclick = async () => {
  await loadGithub();
  if (github.github) githubProjects();
  else if (github.modo === 'local' && !github.configurado) githubFirstTime();
  else goToGithub();
};

// Na volta do GitHub, já mostra os projetos.
async function afterGithub() {
  await loadGithub();
  if (new URLSearchParams(location.search).get('github') !== 'ok') return;
  history.replaceState(null, '', location.pathname);
  if (github.github) githubProjects();
}

/* ---------- regras ---------- */

let rules = [];
const rulesDialog = $('#rules-dialog');

async function loadRules() {
  const data = await api('GET', '/api/regras');
  if (!data) return false;
  rules = data;
  const active = rules.filter((r) => r.ativa).length;
  $('#rules').textContent = active ? `Regras (${active})` : 'Regras';
  return true;
}

function showRules(...content) {
  rulesDialog.replaceChildren(
    h('button', { type: 'button', className: 'icon close', onclick: () => rulesDialog.close(), 'aria-label': 'Fechar', title: 'Fechar' }, '✕'),
    ...content);
  if (!rulesDialog.open) rulesDialog.showModal();
  rulesDialog.scrollTop = 0;
}

// Desenho da regra: Tarefa → card → card.
function flow(cards) {
  const chip = (text, cls = '') => h('span', { className: `chip ${cls}` }, text);
  return h('div', { className: 'flow' }, chip('Qualquer tarefa nova', 'first'),
    cards.flatMap((c) => [h('i', {}, '→'), chip(c)]));
}

async function ruleList() {
  await loadRules();
  const change_ = async (method, url, body) => { if (await api(method, url, body)) ruleList(); };
  showRules(
    h('header', { className: 'rules-hero' },
      h('div', { className: 'crew', 'aria-hidden': 'true' }, [[3, 3], [1, 0], [2, 1]].map(([shape, color]) => bicho(shape, CORES[color], 'a_fazer', 'big'))),
      h('span', { className: 'label' }, 'O que vale sempre'),
      h('h2', {}, 'Regras'),
      h('p', {}, 'O organizador cria os cards sozinho em toda tarefa nova. Você também pode pedir uma regra ao Claude.')),
    rules.length ? h('div', { className: 'rule-list' }, rules.map((r) => h('article', { className: `rule ${r.ativa ? '' : 'off'}` },
      h('div', { className: 'rule-head' },
        h('div', {}, h('h3', {}, r.nome), h('small', {}, `${r.projeto ? `Só no ${r.projeto}` : 'Todos os projetos'}${r.ativa ? '' : ' · pausada'}`)),
        h('label', { className: 'switch', title: r.ativa ? 'Pausar' : 'Ativar' },
          h('input', { type: 'checkbox', checked: r.ativa, 'aria-label': `Regra ${r.nome} ativa`, onchange: (e) => change_('POST', '/api/regras', { id: r.id, ativa: e.target.checked }) }))),
      r.cards.length ? flow(r.cards) : null,
      r.texto ? h('p', { className: 'rule-text' }, h('b', {}, 'Para o Claude: '), r.texto) : null,
      h('div', { className: 'rule-actions' },
        h('button', { type: 'button', onclick: () => ruleForm(r) }, 'Editar'),
        h('button', { type: 'button', className: 'quiet danger', onclick: () => { if (confirm(`Excluir a regra “${r.nome}”? Os cards já criados continuam.`)) change_('DELETE', `/api/regras/${r.id}`); } }, 'Excluir')))))
      : h('p', { className: 'rules-empty' }, 'Nenhuma regra ainda. Exemplo: depois de cada tarefa, criar “Testar” e “Registrar em protocolo”.'),
    h('button', { type: 'button', className: 'primary wide', onclick: () => ruleForm(null) }, '+ Nova regra'));
}

function ruleForm(rule) {
  const base = rule || { nome: '', projeto: mainProject() || '', cards: [], texto: '' };
  const field = (label, control, help) => h('label', { className: 'field' }, h('span', { className: 'label' }, label), control, help ? h('small', {}, help) : null);
  const nome = h('input', { type: 'text', value: base.nome, required: true, maxLength: 80, placeholder: 'Ex.: Regras da empresa' });
  const names = [...new Set(['', base.projeto, ...(github.meus || []).map((p) => p.nome), ...tasks.map((t) => t.projeto)])];

  // Projetos como botões, no lugar da caixa de seleção do navegador.
  const scopes = names.map((n) => h('input', { type: 'radio', name: 'escopo', value: n, checked: n === base.projeto }));
  const projeto = h('div', { className: 'scope' }, names.map((n, i) => h('label', {}, scopes[i], h('span', {}, n || 'Todos os projetos'))));
  const scope = () => scopes.find((i) => i.checked)?.value || '';

  // Os cards da regra em uma lista: um campo por card, na ordem.
  const sequence = h('div', { className: 'sequence' });
  const preview = h('div', {});
  const parsed = () => [...sequence.querySelectorAll('input')].map((i) => i.value.trim()).filter(Boolean);
  const draw = () => preview.replaceChildren(...(parsed().length ? [flow(parsed())] : []));
  const examples = ['Testar', 'Registrar em protocolo'];
  const renumber = () => [...sequence.children].forEach((row, i) => { row.querySelector('b').textContent = String(i + 1); });
  const addCard = (value = '') => {
    const input = h('input', { type: 'text', value, maxLength: 120, placeholder: `Ex.: ${examples[sequence.children.length % examples.length]}`, oninput: draw });
    const row = h('div', {}, h('b', {}), input,
      h('button', { type: 'button', className: 'icon', title: 'Tirar este card', 'aria-label': 'Tirar este card', onclick: () => { row.remove(); renumber(); draw(); } }, '✕'));
    input.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter') return;
      e.preventDefault();
      if (input.value.trim() && sequence.children.length < 10) addCard().focus();
    });
    sequence.append(row);
    renumber();
    return input;
  };
  (base.cards.length ? base.cards : ['']).forEach(addCard);
  draw();

  const texto = h('textarea', { value: base.texto, placeholder: 'Ex.: Sempre pergunte o prazo das tarefas do trabalho.', maxLength: 1000, rows: 3 });
  const block = (label, help, ...content) => h('section', { className: 'field' }, h('span', { className: 'label' }, label), ...content, help ? h('small', {}, help) : null);
  const error = h('p', { className: 'error', role: 'alert' });

  showRules(h('form', {
    className: 'rule-form',
    onsubmit: async (e) => {
      e.preventDefault();
      const saved = await api('POST', '/api/regras', { ...(rule ? { id: rule.id } : {}), nome: nome.value, projeto: scope(), cards: parsed(), texto: texto.value });
      if (!saved) { error.textContent = $('#toast').textContent; return; }
      ruleList();
    },
  },
    h('div', { className: 'form-hero' },
      bicho(3, CORES[3], 'a_fazer', 'big'),
      h('div', {}, h('h2', {}, rule ? 'Editar regra' : 'Nova regra'), h('p', {}, 'O que sempre precisa acontecer?'))),
    field('Nome', nome),
    block('Vale para', null, projeto),
    block('Depois de cada tarefa, criar', 'Cada card só libera quando o anterior for concluído.',
      sequence,
      h('button', { type: 'button', className: 'add-card', onclick: () => { if (sequence.children.length < 10) addCard().focus(); } }, '+ Adicionar card')),
    preview,
    field('Orientação para o Claude (opcional)', texto),
    error,
    h('div', { className: 'main-actions' },
      h('button', { type: 'submit', className: 'primary' }, 'Salvar regra'),
      h('button', { type: 'button', onclick: ruleList }, 'Cancelar'))));
}

$('#rules').onclick = async () => { await loadGithub(); ruleList(); };

/* ---------- datas e ordem ---------- */

function today(offset = 0) {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}
const localDay = (iso) => {
  const d = new Date(iso);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
};
const isLate = (t) => t.status !== 'feito' && t.prazo && t.prazo < today();

function dueLabel(t) {
  if (!t.prazo) return null;
  const [, m, d] = t.prazo.split('-');
  if (t.status === 'feito') return { text: `${d}/${m}`, cls: '' };
  if (isLate(t)) return { text: `Atrasada · ${d}/${m}`, cls: 'late' };
  if (t.prazo === today()) return { text: 'Para hoje', cls: 'today' };
  if (t.prazo === today(1)) return { text: 'Amanhã', cls: '' };
  return { text: `${d}/${m}`, cls: '' };
}

const byUrgency = (a, b) =>
  (a.prazo || '9999').localeCompare(b.prazo || '9999') || PRIO[a.prioridade] - PRIO[b.prioridade] || a.id - b.id;

/* ---------- bichinhos ---------- */

// A cor segue a ordem em que os projetos foram criados.
function colorOf(name) {
  const names = [...new Set([...tasks].sort((a, b) => a.id - b.id).map((t) => t.projeto))];
  return CORES[Math.max(0, names.indexOf(name)) % CORES.length];
}
// Em listas, "Testar" sozinho não diz de quê: acrescenta a tarefa de origem.
const fullName = (t) => (t.sobre ? `${t.titulo} (de “${t.sobre}”)` : t.titulo);
const oneProject = () => (project && !project.startsWith('@') ? project : null);
// Em que pé o Claude está numa tarefa em andamento (null: a tarefa não é dele).
const claudeState = (t) => (t.status === 'fazendo' && t.iniciadaPor === 'claude' ? t.claudeEstado || 'trabalhando' : null);
const CLAUDE_STATES = {
  trabalhando: { cls: 'claude-working', label: 'Claude está trabalhando' },
  pergunta: { cls: 'claude-pergunta', label: 'Claude fez uma pergunta' },
  terminou: { cls: 'claude-terminou', label: 'Terminou · falta git push' },
};
function claudeBadge(state, className) {
  return h('span', { className, role: 'status' }, claudeMark(), CLAUDE_STATES[state].label,
    state === 'trabalhando' ? h('span', { className: 'dots', 'aria-hidden': 'true' }, h('i'), h('i'), h('i')) : null);
}
const stateOf = (t) => (t.status === 'feito' ? 'feito' : t.bloqueada ? 'travada' : t.status);

/* ---------- comemoração, dentro do próprio card ---------- */

const PARTIES = ['pulo', 'giro', 'queda'];
const PARTY_MS = 2100;
let partyCount = 0;
let partyTimer = null; // enquanto roda, a tela espera para mover o card
let landing = null;    // o que animar quando o card chegar no lugar novo

const cardOf = (id) => $(`.card[data-id="${id}"]`);

function partyOn(el, t) {
  const color = colorOf(t.projeto);
  const random = (min, max) => min + Math.random() * (max - min);
  const old = el.querySelector('.head > .avatar');
  const slime = bicho(t.id - 1, color, 'festa', 'big');

  // Respingos saem de trás da gosma.
  const burst = h('span', { className: 'burst' }, Array.from({ length: 18 }, (_, i) => {
    const angle = (i / 18) * Math.PI * 2 + random(-0.2, 0.2);
    const distance = random(45, 115);
    const drop = h('i');
    for (const [name, value] of Object.entries({
      '--x': `${Math.cos(angle) * distance}px`, '--y': `${Math.sin(angle) * distance - 18}px`,
      '--size': `${random(5, 13)}px`, '--spin': `${random(-180, 180)}deg`,
      '--delay': `${random(0.35, 0.5)}s`, '--color': i % 5 === 0 ? 'var(--cream)' : color,
    })) drop.style.setProperty(name, value);
    return drop;
  }));
  // O ponto de partida dos respingos é o centro da gosma dentro do card.
  burst.style.left = `${old.offsetLeft + old.clientWidth / 2 || 46}px`;
  burst.style.top = `${old.offsetTop + old.clientHeight / 2 || 46}px`;

  el.classList.add('party', PARTIES[partyCount++ % PARTIES.length]);
  old.replaceWith(slime);
  el.append(burst, t.concluidaPor === 'claude'
    ? h('span', { className: 'stamp claude' }, claudeMark(), 'Claude concluiu!')
    : h('span', { className: 'stamp' }, 'Feito!'));
}

function celebrate(finished, unlocked) {
  clearTimeout(partyTimer);
  const here = finished.filter((t) => cardOf(t.id));
  for (const t of here) partyOn(cardOf(t.id), t);
  landing = { finished: finished.map((t) => t.id), unlocked: unlocked.map((t) => t.id), partied: here.map((t) => t.id) };
  partyTimer = setTimeout(land, here.length ? PARTY_MS : 0);
}

// Depois da festa o card vai para o lugar novo, e o que foi liberado acende.
function land() {
  clearTimeout(partyTimer);
  partyTimer = null;
  const { finished, unlocked, partied } = landing;
  landing = null;
  render();
  for (const id of finished) {
    // Se o card não estava na tela antes, a festa acontece no lugar novo.
    if (!partied.includes(id)) {
      const t = tasks.find((x) => x.id === id);
      if (t && cardOf(id)) partyOn(cardOf(id), t);
    } else cardOf(id)?.classList.add('arrive');
  }
  for (const id of unlocked) {
    const el = cardOf(id);
    if (!el) continue;
    el.classList.add('freed');
    el.append(h('span', { className: 'stamp' }, 'Liberada!'));
    setTimeout(() => { el.classList.remove('freed'); el.querySelector('.stamp')?.remove(); }, 3200);
  }
}

/* ---------- topo ---------- */

function renderHeader() {
  $('#date').textContent = new Date().toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' });
  for (const b of document.querySelectorAll('#views button')) b.setAttribute('aria-selected', String(b.dataset.view === view));

  const names = [...new Set(tasks.map((t) => t.projeto))].sort();
  const areas = areaNames();
  if (project && !names.includes(project) && !areas.some((a) => `@${a}` === project)) project = null;
  const chip = (label, value) => {
    const el = h('button', {
      type: 'button', className: project === value ? 'on' : '',
      onclick: () => { project = value; render(); if (view === 'mapa') fit(); },
    }, value && !value.startsWith('@') ? h('i') : null, label);
    if (value?.startsWith('@')) el.classList.add('area-chip');
    else if (value) el.style.setProperty('--color', colorOf(value));
    return el;
  };
  $('#projects').replaceChildren(...(names.length > 1
    ? [chip('Tudo', null), ...areas.map((a) => chip(`▣ ${a}`, `@${a}`)), ...names.map((n) => chip(n, n))] : []));
}

/* ---------- cards ---------- */

// "Antes: X" e "Libera: Y": o mesmo que as setas mostram, em palavras.
function link(label, other) {
  return h('button', { type: 'button', className: 'link', onclick: () => goTo(other.id) }, h('b', {}, label), ` ${other.titulo}`);
}

function card(t, { size = 'medium', first = false } = {}) {
  const state = stateOf(t);
  const inMap = view === 'mapa';
  const due = dueLabel(t);
  const doneSteps = t.passos.filter((s) => s.feito).length;
  const label = { feito: 'Feita', travada: 'Travada', fazendo: 'Fazendo', a_fazer: 'Pode fazer' }[state];

  const projectName = h('span', { className: 'project' }, t.projeto);
  projectName.style.setProperty('--color', colorOf(t.projeto));

  const el = h('article', { className: `card ${state}${first ? ' first' : ''}`, tabIndex: 0, title: 'Clique para ver e editar' },
    first ? h('p', { className: 'label start' }, 'Comece por esta') : null,
    h('div', { className: 'head' },
      // Parado (perguntou ou terminou), o bichinho para de se esticar.
      bicho(t.id - 1, colorOf(t.projeto), state === 'fazendo' && ['pergunta', 'terminou'].includes(claudeState(t)) ? 'a_fazer' : state, size),
      h('div', {},
        h('h4', {}, t.titulo),
        t.sobre ? h('p', { className: 'about-task', title: t.sobre }, h('span', {}, 'Tarefa: '), t.sobre) : null,
        h('p', { className: 'meta' },
          // No mapa não há colunas, então a situação aparece escrita no card.
          projectName,
          inMap ? h('b', {}, label) : null,
          due ? h('span', { className: due.cls }, due.text) : null,
          t.prioridade === 'alta' && t.status !== 'feito' ? h('span', { className: 'late' }, 'Prioridade alta') : null,
          t.regra ? h('span', { className: 'by-rule', title: `Criado pela regra “${t.regra}”` }, '↻ Regra') : null,
          ))));

  // Enquanto o Claude está numa tarefa, o card dele se destaca de longe. A etiqueta fica
  // por cima da borda: não muda o tamanho do card nem empurra os outros.
  const claudeNow = claudeState(t);
  if (claudeNow) {
    el.classList.add('claude-live', CLAUDE_STATES[claudeNow].cls);
    el.append(claudeBadge(claudeNow, 'working-tag'));
    if (t.claudeNota) el.append(h('p', { className: 'claude-note' }, t.claudeNota));
  }

  // Marca d'água em tudo que o Claude criou.
  if (t.criadaPor === 'claude') {
    el.classList.add('made-by-claude');
    el.title = 'Criada pelo Claude. Clique para ver e editar';
    el.prepend(h('span', { className: 'watermark', role: 'img', 'aria-label': 'Criada pelo Claude' }, claudeMark(), h('span', {}, 'Claude')));
  }

  if (t.passos.length && state !== 'feito') {
    const bar = h('div', { className: 'bar' }, h('i'));
    bar.firstChild.style.width = (doneSteps / t.passos.length) * 100 + '%';
    // A lista só abre na tarefa em andamento, e fora do mapa: lá os cards ficam compactos.
    el.append(h('div', { className: 'steps' },
      h('div', { className: 'more' }, `${doneSteps} de ${t.passos.length} passos`),
      bar,
      state === 'fazendo' && !inMap ? t.passos.map((s, i) => h('label', { className: s.feito ? 'ok' : '' },
        h('input', {
          type: 'checkbox', checked: s.feito,
          onchange: (e) => patch(t.id, { passos: t.passos.map((p, j) => (j === i ? { ...p, feito: e.target.checked } : p)) }),
        }),
        h('span', {}, s.texto))) : null));
  }

  if (!inMap && state !== 'feito') {
    const before = t.faltam.map((id) => tasks.find((x) => x.id === id)).filter(Boolean);
    const after = tasks.filter((x) => x.status !== 'feito' && x.dependeDe.includes(t.id));
    const links = [
      ...before.map((x) => link('Antes:', x)),
      ...after.map((x) => link('Libera:', x)),
    ];
    if (links.length) el.append(h('div', { className: 'links' }, links));
  }
  if (t.aguardando && state !== 'feito') el.append(h('p', { className: 'why' }, `Aguardando: ${t.aguardando}`));

  if (state === 'feito' && t.concluidaEm) {
    const when = new Date(t.concluidaEm);
    const day = localDay(t.concluidaEm) === today() ? 'hoje' : when.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' });
    const time = when.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
    el.append(t.concluidaPor === 'claude'
      ? h('p', { className: 'finished claude' }, claudeMark(), `Concluída pelo Claude ${day} às ${time}${t.push ? ` · push ${t.push.slice(0, 7)}` : ''}`)
      : h('p', { className: 'finished' }, `✓ Concluída ${day} às ${time}`));
  }

  const button = (text, status, cls = '') =>h('button', { type: 'button', className: cls, onclick: () => patch(t.id, { status }) }, text);
  const buttons = state === 'feito' ? [button('Reabrir', 'a_fazer')]
    : state === 'fazendo' ? [button('Concluir', 'feito', 'primary'), button('Pausar', 'a_fazer')]
    : state === 'travada' ? [] : [button('Começar', 'fazendo'), button('Concluir', 'feito')];
  if (buttons.length) el.append(h('div', { className: 'actions' }, buttons));

  el.dataset.id = t.id;
  if (inMap) {
    el.classList.toggle('selected', selected.has(t.id));
    el.append(h('i', { className: 'port', title: 'Puxe até a tarefa que vem depois desta' }));
    el.addEventListener('pointerdown', (e) => startCard(e, t, el));
    el.addEventListener('pointerenter', () => !busy && highlight(t.id));
    el.addEventListener('pointerleave', () => !busy && highlight(null));
  } else {
    el.addEventListener('pointerdown', (e) => startBoardDrag(e, t, el));
    el.addEventListener('click', (e) => { if (!justDragged && !e.target.closest('button, label, input')) openDrawer(t); });
  }
  el.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target === el) openDrawer(t); });
  return el;
}

/* ---------- visão "Agora": colunas ---------- */

// A ordem que você escolheu arrastando vale mais; o resto segue por prazo e prioridade.
const byBoard = (a, b) => (a.ordem ?? 1e9) - (b.ordem ?? 1e9) || byUrgency(a, b);

const COLUMNS = [
  { key: 'fazendo', title: 'Fazendo', note: 'Em andamento', empty: 'Arraste uma tarefa para cá, ou clique em “Começar”.', size: 'big' },
  { key: 'a_fazer', title: 'Pode fazer', note: 'Nada impede', empty: 'Nenhuma tarefa liberada.' },
  { key: 'travada', title: 'Travadas', note: 'Falta algo antes', empty: 'Nada travado.' },
  { key: 'feito', title: 'Feitas hoje', note: 'Já era', empty: 'Ainda nenhuma hoje.' },
];

function columnTasks(key, list) {
  const showOld = $('#search').value.trim();
  return list
    .filter((t) => stateOf(t) === key && (key !== 'feito' || showOld || localDay(t.concluidaEm) === today()))
    .sort(byBoard);
}

function renderBoard(list) {
  const doing = columnTasks('fazendo', list);
  const ready = columnTasks('a_fazer', list);
  board.replaceChildren(...COLUMNS.map((c) => {
    const items = columnTasks(c.key, list);
    const section = h('section', {},
      h('h3', {}, c.title, h('span', {}, String(items.length))),
      h('p', { className: 'note' }, c.note),
      items.length
        ? items.map((t) => card(t, { size: c.size, first: !doing.length && t === ready[0] }))
        : h('p', { className: 'none' }, c.empty));
    section.dataset.column = c.key;
    return section;
  }));
  // No celular aparece uma coluna por vez; as abas escolhem qual.
  boardTab ||= doing.length ? 'fazendo' : 'a_fazer';
  $('#columns').replaceChildren(...COLUMNS.map((c) => {
    const tab = h('button', { type: 'button', onclick: () => { showColumn(c.key); board.scrollTop = 0; } },
      h('b', {}, String(columnTasks(c.key, list).length)), c.key === 'feito' ? 'Feitas' : c.title);
    tab.dataset.column = c.key;
    return tab;
  }));
  showColumn(boardTab);
}

let boardTab = null;

function showColumn(key) {
  boardTab = key;
  for (const s of board.children) s.classList.toggle('current', s.dataset.column === key);
  for (const b of $('#columns').children) b.setAttribute('aria-pressed', String(b.dataset.column === key));
}

/* ---------- arrastar nas colunas ---------- */

let justDragged = false; // para o clique que vem depois de arrastar não abrir a ficha

// O que acontece se soltar a tarefa na coluna: texto de recusa, ou null se pode.
function dropRefusal(t, target) {
  const from = stateOf(t);
  if (from === target) return null;
  const missing = t.faltam.map((id) => tasks.find((x) => x.id === id)).filter(Boolean);
  if (from === 'travada' && missing.length && target !== 'travada') return `Primeiro conclua: ${missing.map(fullName).join(', ')}.`;
  if (target === 'travada' && from === 'feito' && !t.faltam.length) return 'Reabra a tarefa antes de marcar que está esperando algo.';
  return null;
}

function startBoardDrag(e, t, el) {
  // No toque, arrastar continua rolando a tela.
  if (e.button !== 0 || e.pointerType === 'touch' || e.target.closest('button, label, input')) return;
  e.preventDefault();
  const rect = el.getBoundingClientRect();
  const grab = { x: e.clientX - rect.left, y: e.clientY - rect.top };
  const start = { x: e.clientX, y: e.clientY };
  const marker = h('div', { className: 'drop-line' });
  let ghost = null;
  let target = null; // { section, before }

  const clear = () => {
    for (const s of board.children) s.classList.remove('drop-ok', 'drop-no');
    marker.remove();
  };
  let shown = ''; // o destino desenhado agora; a tela só muda quando ele muda
  const move = (m) => {
    if (!ghost) {
      if (Math.hypot(m.clientX - start.x, m.clientY - start.y) < 6) return;
      ghost = el.cloneNode(true);
      ghost.classList.add('drag-ghost');
      ghost.style.width = rect.width + 'px';
      for (const animation of ghost.querySelectorAll('animate')) animation.remove();
      document.body.append(ghost);
      el.classList.add('drag-source');
      document.body.classList.add('dragging');
    }
    // "transform" move sem recalcular a página inteira.
    ghost.style.transform = `translate3d(${m.clientX - grab.x}px, ${m.clientY - grab.y}px, 0) rotate(2.5deg)`;

    // Perto das bordas, o quadro rola sozinho.
    const area = board.getBoundingClientRect();
    if (m.clientY > area.bottom - 50) board.scrollTop += 18;
    if (m.clientY < area.top + 50) board.scrollTop -= 18;
    if (m.clientX > area.right - 50) board.scrollLeft += 18;
    if (m.clientX < area.left + 50) board.scrollLeft -= 18;

    target = null;
    const section = [...board.children].find((s) => {
      const r = s.getBoundingClientRect();
      // Vale a faixa inteira da coluna, até o pé da tela.
      return m.clientX >= r.left && m.clientX <= r.right && m.clientY >= area.top && m.clientY <= area.bottom;
    });
    if (!section) {
      clear();
      shown = '';
      return;
    }
    const refused = dropRefusal(t, section.dataset.column);
    const others = [...section.querySelectorAll('.card')].filter((c) => c !== el);
    const before = others.find((c) => { const r = c.getBoundingClientRect(); return m.clientY < r.top + r.height / 2; });
    target = { section, before: before ? Number(before.dataset.id) : null, refused };
    const key = `${section.dataset.column}:${target.before}`;
    if (key === shown) return;
    shown = key;
    clear();
    section.classList.add(refused ? 'drop-no' : 'drop-ok');
    if (refused) return;
    if (before) before.before(marker);
    else if (others.length) others[others.length - 1].after(marker);
    else section.append(marker);
  };

  drag(move, (up) => {
    if (!ghost) return; // foi só um clique
    justDragged = true;
    setTimeout(() => { justDragged = false; }, 0);
    ghost.remove();
    el.classList.remove('drag-source');
    document.body.classList.remove('dragging');
    clear();
    if (up.type !== 'pointerup' || !target) return;
    if (target.refused) return toast(target.refused);
    dropTask(t, target.section.dataset.column, target.before);
  });
}

async function dropTask(t, column, beforeId) {
  const from = stateOf(t);
  const changes = {};
  if (from !== column) {
    if (column === 'travada') {
      const reason = await askText('O que está travando?', `“${fullName(t)}” vai para Travadas.`, 'Ex.: resposta de alguém');
      if (!reason) return;
      Object.assign(changes, { aguardando: reason, status: 'a_fazer' });
    } else {
      if (from === 'travada') {
        if (!(await ask('Liberar esta tarefa?', `Ela está esperando: ${t.aguardando}.`, 'Já pode', 'go'))) return;
        changes.aguardando = '';
      }
      changes.status = column;
    }
  }

  // Ordem da coluna de destino, contando também o que um filtro esteja escondendo.
  const ids = columnTasks(column, tasks).map((x) => x.id).filter((id) => id !== t.id);
  const at = beforeId === null ? ids.length : ids.indexOf(beforeId);
  ids.splice(at < 0 ? ids.length : at, 0, t.id);

  // O card vai para o lugar na hora; a gravação acontece por trás.
  const el = cardOf(t.id);
  const section = board.querySelector(`[data-column="${column}"]`);
  if (el && section) {
    section.querySelector('.none')?.remove();
    const next = beforeId === null ? null : section.querySelector(`.card[data-id="${beforeId}"]`);
    if (next) next.before(el);
    else section.append(el);
    el.classList.add('dropped');
  }

  busy = true; // as duas gravações aparecem juntas
  const changed = Object.keys(changes).length ? await api('PATCH', `/api/tarefas/${t.id}`, changes) : true;
  if (changed) await api('POST', '/api/ordem', { ids });
  busy = false;
  await load(true);
}

// Pergunta com um campo de texto. Devolve o texto, ou '' se cancelar.
function askText(title, text, placeholder) {
  return new Promise((resolve) => {
    const input = h('input', { type: 'text', placeholder, maxLength: 200, required: true, 'aria-label': title });
    const dialog = h('dialog', { className: 'ask' });
    let value = '';
    const form = h('form', { onsubmit: (e) => { e.preventDefault(); value = input.value.trim(); if (value) dialog.close(); } },
      input,
      h('div', { className: 'main-actions' },
        h('button', { type: 'button', onclick: () => dialog.close() }, 'Cancelar'),
        h('button', { type: 'submit', className: 'primary' }, 'Travar')));
    dialog.append(bicho(1, CORES[0], 'travada', 'medium'), h('h2', {}, title), h('p', {}, text), form);
    dialog.addEventListener('close', () => { resolve(value); dialog.remove(); });
    document.body.append(dialog);
    dialog.showModal();
    input.focus();
  });
}

/* ---------- visão "Mapa": organização automática ---------- */

// Organização automática de um conjunto de cards, a partir do zero. Cada sequência
// ligada por setas ocupa a própria faixa, com quem depende mais à direita.
function arrange(items, heights) {
  const local = new Map();
  const ids = new Map(items.map((t) => [t.id, t]));
  const neighbors = new Map(items.map((t) => [t.id, []]));
  for (const t of items) {
    for (const d of t.dependeDe) {
      if (!ids.has(d)) continue;
      neighbors.get(t.id).push(d);
      neighbors.get(d).push(t.id);
    }
  }

  const memo = new Map();
  const depth = (t) => {
    if (!memo.has(t.id)) memo.set(t.id, Math.max(0, ...t.dependeDe.filter((d) => ids.has(d)).map((d) => depth(ids.get(d)) + 1)));
    return memo.get(t.id);
  };

  // Cada card vai para perto de quem depende dele, para a seta não passar por trás de outros.
  const column = new Map(items.map((t) => [t.id, depth(t)]));
  for (const t of [...items].sort((a, b) => depth(b) - depth(a))) {
    const next = items.filter((x) => x.dependeDe.includes(t.id)).map((x) => column.get(x.id));
    if (next.length) column.set(t.id, Math.min(...next) - 1);
  }

  let bottom = 0;
  const seen = new Set();
  for (const first of items) {
    if (seen.has(first.id) || !neighbors.get(first.id).length) continue;
    const chain = [first.id];
    seen.add(first.id);
    for (let i = 0; i < chain.length; i++) {
      for (const n of neighbors.get(chain[i])) {
        if (!seen.has(n)) { seen.add(n); chain.push(n); }
      }
    }
    const top = bottom;
    const columnY = [];
    for (const id of chain.sort((a, b) => column.get(a) - column.get(b) || a - b)) {
      const col = column.get(id);
      const y = columnY[col] ?? top;
      local.set(id, { x: col * (CARD_W + GAP_X), y });
      columnY[col] = y + heights.get(id) + GAP_Y;
      bottom = Math.max(bottom, columnY[col]);
    }
  }

  // Tarefas soltas formam uma grade abaixo das sequências.
  const loose = items.filter((t) => !neighbors.get(t.id).length);
  const gridY = Array(Math.min(3, loose.length)).fill(bottom);
  for (const t of loose) {
    const col = gridY.indexOf(Math.min(...gridY));
    local.set(t.id, { x: col * (CARD_W + GAP_X), y: gridY[col] });
    gridY[col] += heights.get(t.id) + GAP_Y;
  }
  return local;
}

// Cada projeto vira um grupo.
function layout(list, heights) {
  const result = new Map();
  const groups = new Map();
  for (const t of [...list].sort(byUrgency)) {
    if (!groups.has(t.projeto)) groups.set(t.projeto, []);
    groups.get(t.projeto).push(t);
  }

  // Cada grupo é montado sozinho (a partir do zero) e depois empilhado pelo tamanho
  // real, então um projeto nunca cai em cima de outro, mesmo com cards arrastados.
  const offsets = new Map(); // projeto -> quanto o grupo foi deslocado
  let nextTop = 0;
  // Projetos do mesmo grupo maior ficam juntos.
  const areaName = (name) => groups.get(name)[0].grupo || '';
  const ordered = [...groups.keys()].sort((a, b) => (areaName(a) || a).localeCompare(areaName(b) || b) || a.localeCompare(b));
  let previousArea = null;
  for (const name of ordered) {
    const items = groups.get(name);
    // Ao entrar ou sair de um grupo maior, sobra espaço para a moldura e o nome dele.
    const area = areaName(name);
    if (previousArea !== null && area !== previousArea) nextTop += AREA_GAP;
    previousArea = area;
    const placed = items.filter((t) => t.posicao).map((t) => ({ id: t.id, x: t.posicao.x, y: t.posicao.y, h: heights.get(t.id) }));
    const rest = items.filter((t) => !t.posicao);
    if (rest.length) {
      const auto = arrange(rest, heights);
      // Com cards arrastados no grupo, os novos entram logo abaixo deles, alinhados à esquerda.
      const dx = placed.length ? Math.min(...placed.map((p) => p.x)) : 0;
      const dy = placed.length ? Math.max(...placed.map((p) => p.y + p.h)) + GAP_Y : 0;
      for (const t of rest) {
        const p = auto.get(t.id);
        placed.push({ id: t.id, x: p.x + dx, y: p.y + dy, h: heights.get(t.id) });
      }
    }

    // Um card pode crescer (ao começar ou liberar): quem ficaria por baixo desce um pouco.
    const settled = [];
    for (const p of placed.sort((a, b) => a.y - b.y || a.x - b.x)) {
      let hit;
      while ((hit = settled.find((o) => Math.abs(o.x - p.x) < CARD_W && p.y < o.y + o.h && p.y + p.h > o.y))) p.y = hit.y + hit.h + 12;
      settled.push(p);
    }

    const minY = Math.min(...placed.map((p) => p.y));
    const shift = nextTop - minY;
    for (const p of placed) result.set(p.id, { x: p.x, y: p.y + shift });
    offsets.set(name, shift);
    nextTop = Math.max(...placed.map((p) => p.y + p.h)) + shift + GROUP_GAP;
  }
  return { positions: result, offsets };
}

function visibleTasks() {
  const q = $('#search').value.trim().toLowerCase();
  const showDone = view === 'agora' || $('#show-done').checked;
  return tasks.filter((t) =>
    // O filtro é um projeto, ou um grupo maior (começa com "@").
    (!project || (project.startsWith('@') ? t.grupo === project.slice(1) : t.projeto === project)) &&
    (showDone || t.status !== 'feito') &&
    (!q || `${t.titulo} ${t.sobre} ${t.descricao} ${t.projeto}${t.passos.map((s) => s.texto).join(' ')}`.toLowerCase().includes(q)));
}

function renderMap(list) {
  const els = new Map(list.map((t) => [t.id, card(t)]));
  $('#cards').replaceChildren(...els.values());
  const heights = new Map(list.map((t) => [t.id, els.get(t.id).offsetHeight]));
  const arranged = layout(list, heights);
  groupOffsets = arranged.offsets;

  positions = new Map();
  for (const t of list) {
    const p = arranged.positions.get(t.id);
    positions.set(t.id, { x: p.x, y: p.y, w: CARD_W, h: heights.get(t.id) });
    place(els.get(t.id), p);
  }
  drawGroups();
  drawEdges();
}

function render() {
  document.body.dataset.view = view;
  renderHeader();
  const list = visibleTasks();
  const scroll = [board.scrollLeft, board.scrollTop];
  // Só a visão aberta fica na tela, para cada tarefa existir uma vez só.
  if (view === 'agora') {
    $('#cards').replaceChildren();
    renderBoard(list);
    [board.scrollLeft, board.scrollTop] = scroll;
  } else {
    board.replaceChildren();
    renderMap(list);
  }
  $('#empty').hidden = list.length > 0;
  board.classList.toggle('blank', !list.length);
  $('#empty h2').textContent = tasks.length ? 'Nenhuma tarefa neste filtro' : 'Nada por aqui ainda';
  showImport();
}

// Só no modo online e numa conta ainda sem tarefas.
function showImport() {
  $('#import').hidden = tasks.length > 0 || github.modo !== 'online';
}

function place(el, p) {
  el.style.left = p.x + 'px';
  el.style.top = p.y + 'px';
}

function drawGroups() {
  const boxes = new Map();
  for (const t of visibleTasks()) {
    const p = positions.get(t.id);
    if (!p) continue;
    const b = boxes.get(t.projeto) || { x1: Infinity, y1: Infinity, x2: -Infinity, y2: -Infinity };
    boxes.set(t.projeto, { x1: Math.min(b.x1, p.x), y1: Math.min(b.y1, p.y), x2: Math.max(b.x2, p.x + p.w), y2: Math.max(b.y2, p.y + p.h) });
  }
  const frame = (className, name, x1, y1, x2, y2) => {
    const el = h('div', { className }, h('span', {}, name));
    Object.assign(el.style, { left: x1 + 'px', top: y1 + 'px', width: x2 - x1 + 'px', height: y2 - y1 + 'px' });
    return el;
  };

  // Os grupos maiores envolvem as caixas (e os nomes) dos projetos deles.
  const areas = new Map();
  for (const [name, b] of boxes) {
    const area = tasks.find((t) => t.projeto === name)?.grupo;
    if (!area) continue;
    const a = areas.get(area) || { x1: Infinity, y1: Infinity, x2: -Infinity, y2: -Infinity };
    areas.set(area, {
      x1: Math.min(a.x1, b.x1 - PAD - AREA_PAD), y1: Math.min(a.y1, b.y1 - PAD - 32 - 14),
      x2: Math.max(a.x2, b.x2 + PAD + AREA_PAD), y2: Math.max(a.y2, b.y2 + PAD + AREA_PAD),
    });
  }

  $('#groups').replaceChildren(
    ...[...areas].map(([name, a]) => frame('area', name, a.x1, a.y1, a.x2, a.y2)),
    ...[...boxes].map(([name, b]) => {
      const el = frame('group', name, b.x1 - PAD, b.y1 - PAD, b.x2 + PAD, b.y2 + PAD);
      el.style.setProperty('--color', colorOf(name));
      return el;
    }));
}

/* ---------- grupos maiores ---------- */

const areaNames = () => [...new Set(tasks.map((t) => t.grupo).filter(Boolean))].sort();

function groupDialog(editing) {
  document.querySelector('dialog.grouping')?.remove();
  const dialog = h('dialog', { className: 'grouping' });
  const close = () => dialog.close();
  dialog.addEventListener('close', () => dialog.remove());
  const projects = [...new Set([...tasks.map((t) => t.projeto), ...(github.meus || []).map((p) => p.nome)])].sort();
  const current = (name) => tasks.find((t) => t.projeto === name)?.grupo || '';

  const name = h('input', { type: 'text', value: editing || '', placeholder: 'Ex.: Trabalho', maxLength: 60, required: true, 'aria-label': 'Nome do grupo' });
  const checks = projects.map((p) => h('input', { type: 'checkbox', value: p, checked: Boolean(editing) && current(p) === editing }));
  const error = h('p', { className: 'error', role: 'alert' });
  const send = async (nome, projetos) => {
    busy = true;
    const saved = await api('POST', '/api/grupos', { nome, projetos, antigo: editing || '' });
    // As posições arrastadas continuam valendo dentro de cada projeto.
    busy = false;
    if (!saved) { error.textContent = $('#toast').textContent; return; }
    if (project?.startsWith('@')) project = null;
    close();
    await load(true);
    if (view === 'mapa') fit();
  };

  const others = areaNames().filter((a) => a !== editing);
  dialog.append(
    h('button', { type: 'button', className: 'icon close', onclick: close, 'aria-label': 'Fechar', title: 'Fechar' }, '✕'),
    h('div', { className: 'form-hero' }, bicho(2, CORES[2], 'a_fazer', 'big'),
      h('div', {}, h('h2', {}, editing ? 'Editar grupo' : 'Novo grupo'), h('p', {}, 'Um grupo maior que envolve vários projetos.'))),
    others.length ? h('div', { className: 'field' }, h('span', { className: 'label' }, 'Editar um que já existe'),
      h('div', { className: 'scope' }, others.map((a) => h('button', { type: 'button', onclick: () => groupDialog(a) }, a)))) : '',
    h('form', {
      className: 'group-form',
      onsubmit: (e) => {
        e.preventDefault();
        const chosen = checks.filter((c) => c.checked).map((c) => c.value);
        if (!chosen.length) { error.textContent = 'Escolha ao menos um projeto.'; return; }
        send(name.value.trim(), chosen);
      },
    },
      h('label', { className: 'field' }, h('span', { className: 'label' }, 'Nome do grupo'), name),
      h('div', { className: 'field' }, h('span', { className: 'label' }, 'Projetos que entram'),
        h('div', { className: 'deps' }, projects.length
          ? projects.map((p, i) => h('label', {}, checks[i], h('span', {}, current(p) && current(p) !== editing ? `${p} (hoje em ${current(p)})` : p)))
          : h('span', { className: 'none' }, 'Ainda não há projetos.'))),
      error,
      editing ? h('button', { type: 'button', className: 'quiet danger', onclick: () => send(editing, []) }, 'Desfazer este grupo (nada é apagado)') : null,
      h('div', { className: 'main-actions' },
        h('button', { type: 'submit', className: 'primary' }, 'Salvar grupo'),
        h('button', { type: 'button', onclick: close }, 'Cancelar'))));
  document.body.append(dialog);
  dialog.showModal();
}

/* ---------- setas ---------- */

function s(tag, attrs) {
  const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  return el;
}

function curve(x1, y1, x2, y2, dir1 = 1, dir2 = -1) {
  const bend = Math.max(50, Math.abs(x2 - x1) / 2);
  return `M${x1},${y1} C${x1 + dir1 * bend},${y1} ${x2 + dir2 * bend},${y2} ${x2},${y2}`;
}

function arrowPath(a, b) {
  const y1 = a.y + a.h / 2, y2 = b.y + b.h / 2;
  if (b.x > a.x + a.w) return curve(a.x + a.w, y1, b.x - 3, y2, 1, -1);
  if (a.x > b.x + b.w) return curve(a.x, y1, b.x + b.w + 3, y2, -1, 1);
  // Um em cima do outro: liga por cima/baixo.
  const down = b.y > a.y;
  const sx = a.x + a.w / 2, sy = down ? a.y + a.h : a.y;
  const ex = b.x + b.w / 2, ey = down ? b.y - 3 : b.y + b.h + 3;
  const mid = (sy + ey) / 2;
  return `M${sx},${sy} C${sx},${mid} ${ex},${mid} ${ex},${ey}`;
}

function marker(id, color) {
  const m = s('marker', { id, viewBox: '0 0 10 10', refX: 8, refY: 5, markerWidth: 7, markerHeight: 7, orient: 'auto-start-reverse' });
  const tip = s('path', { d: 'M0,0 L10,5 L0,10 z' });
  tip.style.fill = color;
  m.append(tip);
  return m;
}

function drawEdges() {
  const defs = s('defs', {});
  defs.append(marker('tip-pending', 'var(--beige)'), marker('tip-done', 'var(--green)'));
  const parts = [defs];
  for (const t of tasks) {
    for (const dep of t.dependeDe) {
      const a = positions.get(dep), b = positions.get(t.id);
      if (!a || !b) continue;
      const state = t.faltam.includes(dep) ? 'pending' : 'done';
      const d = arrowPath(a, b);
      const g = s('g', { 'data-from': dep, 'data-to': t.id });
      const hit = s('path', { d, class: 'hit' });
      hit.addEventListener('click', () => {
        const from = tasks.find((x) => x.id === dep);
        if (confirm(`Remover a seta?\n\n“${t.titulo}” deixa de depender de “${from.titulo}”.`)) {
          patch(t.id, { depende_de: t.dependeDe.filter((x) => x !== dep) });
        }
      });
      g.append(hit, s('path', { d, class: `edge ${state}`, 'marker-end': `url(#tip-${state})` }));
      parts.push(g);
    }
  }
  svg.replaceChildren(...parts);
}

// Ao passar o mouse no mapa, apaga o que não tem ligação com o card.
function highlight(id) {
  const keep = new Set();
  const current = tasks.find((t) => t.id === id);
  if (current) {
    const walk = (start, next) => {
      const queue = [start];
      while (queue.length) {
        const n = queue.pop();
        keep.add(n);
        queue.push(...next(n).filter((x) => !keep.has(x)));
      }
    };
    walk(id, (n) => tasks.find((t) => t.id === n)?.dependeDe || []);
    walk(id, (n) => tasks.filter((t) => t.dependeDe.includes(n)).map((t) => t.id));
  }
  const active = keep.size > 1;
  for (const el of document.querySelectorAll('.card')) el.classList.toggle('dim', active && !keep.has(Number(el.dataset.id)));
  for (const g of svg.querySelectorAll('g')) {
    g.style.opacity = active && !(keep.has(Number(g.dataset.from)) && keep.has(Number(g.dataset.to))) ? 0.15 : 1;
  }
}

/* ---------- câmera do mapa ---------- */

function applyCamera() {
  world.style.transform = `translate(${camera.x}px, ${camera.y}px) scale(${camera.z})`;
}

function zoom(factor, cx = viewport.clientWidth / 2, cy = viewport.clientHeight / 2) {
  const z = Math.min(2, Math.max(0.25, camera.z * factor));
  camera.x = cx - ((cx - camera.x) * z) / camera.z;
  camera.y = cy - ((cy - camera.y) * z) / camera.z;
  camera.z = z;
  applyCamera();
}

function fit() {
  const all = [...positions.values()];
  if (!all.length) { camera = { x: 60, y: 90, z: 1 }; return applyCamera(); }
  fitted = true;
  // Com grupos maiores, a moldura de fora também precisa caber.
  const frame = [...positions.keys()].some((id) => tasks.find((t) => t.id === id)?.grupo) ? AREA_PAD : 0;
  const x1 = Math.min(...all.map((p) => p.x)) - PAD - frame, y1 = Math.min(...all.map((p) => p.y)) - PAD - 26 - (frame ? 56 : 0);
  const x2 = Math.max(...all.map((p) => p.x + p.w)) + PAD + frame, y2 = Math.max(...all.map((p) => p.y + p.h)) + PAD + frame;
  const w = viewport.clientWidth - 60, ht = viewport.clientHeight - 110;
  // Não reduz demais: com muitas tarefas é melhor navegar do que não conseguir ler.
  const z = Math.max(0.55, Math.min(1, w / (x2 - x1), ht / (y2 - y1)));
  const wide = (x2 - x1) * z > w, tall = (y2 - y1) * z > ht;
  camera = {
    x: wide ? 30 - x1 * z : (viewport.clientWidth - (x1 + x2) * z) / 2,
    y: tall ? 30 - y1 * z : (viewport.clientHeight - (y1 + y2) * z) / 2 - 20,
    z,
  };
  applyCamera();
}

// Leva até o card, tirando os filtros se ele estiver escondido.
function goTo(id) {
  if (!$(`.card[data-id="${id}"]`)) {
    $('#search').value = '';
    $('#show-done').checked = true;
    project = null;
    render();
  }
  const el = $(`.card[data-id="${id}"]`);
  if (!el) return;
  if (view === 'agora') {
    showColumn(el.closest('section').dataset.column);
    el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  } else {
    const p = positions.get(id);
    camera.z = Math.max(camera.z, 0.9);
    camera.x = viewport.clientWidth / 2 - (p.x + p.w / 2) * camera.z;
    camera.y = viewport.clientHeight / 2 - (p.y + p.h / 2) * camera.z;
    applyCamera();
  }
  el.classList.remove('flash');
  void el.offsetWidth;
  el.classList.add('flash');
}

function toWorld(e) {
  const r = viewport.getBoundingClientRect();
  return { x: (e.clientX - r.left - camera.x) / camera.z, y: (e.clientY - r.top - camera.y) / camera.z };
}

// Enquanto algo é arrastado, as gosmas param de se mexer: sobra fôlego para o movimento.
function rest(on) {
  if (document.body.classList.contains('moving') === on) return;
  document.body.classList.toggle('moving', on);
  for (const el of document.querySelectorAll('svg.avatar')) {
    if (on) el.pauseAnimations();
    else el.unpauseAnimations();
  }
}

function drag(onMove, onEnd) {
  busy = true;
  let latest = null;
  let frame = 0;
  // O mouse avisa muito mais vezes do que a tela desenha: processa uma vez por quadro.
  const flush = () => {
    cancelAnimationFrame(frame);
    frame = 0;
    if (!latest) return;
    const event = latest;
    latest = null;
    onMove(event);
  };
  const move = (e) => {
    if (e.buttons) rest(true);
    latest = e;
    frame ||= requestAnimationFrame(flush);
  };
  const end = (e) => {
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', end);
    window.removeEventListener('pointercancel', end);
    flush();
    rest(false);
    busy = false;
    onEnd(e);
  };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', end);
  window.addEventListener('pointercancel', end);
}

/* ---------- seleção como no Windows ---------- */

function select(ids) {
  selected = new Set(ids);
  for (const el of document.querySelectorAll('#cards .card')) el.classList.toggle('selected', selected.has(Number(el.dataset.id)));
}

function startPan(e) {
  const start = { x: e.clientX - camera.x, y: e.clientY - camera.y };
  viewport.classList.add('panning');
  drag(
    (m) => { camera.x = m.clientX - start.x; camera.y = m.clientY - start.y; applyCamera(); },
    () => viewport.classList.remove('panning'));
}

// Caixa de seleção: pega todo card em que ela encostar. Com Ctrl ou Shift, soma à seleção.
function startBox(e) {
  const before = e.ctrlKey || e.metaKey || e.shiftKey ? [...selected] : [];
  const origin = toWorld(e);
  const r = viewport.getBoundingClientRect();
  const from = { x: e.clientX - r.left, y: e.clientY - r.top };
  const box = h('div', { className: 'marquee' });
  viewport.append(box);
  select(before);
  highlight(null);
  drag((m) => {
    const x = m.clientX - r.left, y = m.clientY - r.top;
    Object.assign(box.style, {
      left: Math.min(x, from.x) + 'px', top: Math.min(y, from.y) + 'px',
      width: Math.abs(x - from.x) + 'px', height: Math.abs(y - from.y) + 'px',
    });
    const now = toWorld(m);
    const x1 = Math.min(origin.x, now.x), x2 = Math.max(origin.x, now.x);
    const y1 = Math.min(origin.y, now.y), y2 = Math.max(origin.y, now.y);
    const inside = [...positions].filter(([, p]) => p.x < x2 && p.x + p.w > x1 && p.y < y2 && p.y + p.h > y1).map(([id]) => id);
    select([...before, ...inside]);
  }, () => box.remove());
}

/* ---------- toque: um dedo move a tela, dois dão zoom, um toque abre o card ---------- */

const fingers = new Map(); // pointerId -> posição na tela
let tap = null; // { id, x, y }: continua valendo enquanto o dedo não anda

// O centro dos dedos e a distância entre eles, dentro do mapa.
function pinch() {
  const r = viewport.getBoundingClientRect();
  const [a, b = a] = [...fingers.values()];
  return { x: (a.x + b.x) / 2 - r.left, y: (a.y + b.y) / 2 - r.top, d: Math.hypot(a.x - b.x, a.y - b.y) };
}

function startTouch(e) {
  if (e.isPrimary) fingers.clear();
  fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  const el = e.target.closest('.card');
  tap = fingers.size === 1 && el && !e.target.closest('button, label, input')
    ? { id: Number(el.dataset.id), x: e.clientX, y: e.clientY } : null;
}

function moveTouch(e) {
  if (!fingers.has(e.pointerId)) return;
  if (tap && Math.hypot(e.clientX - tap.x, e.clientY - tap.y) < 8) return;
  tap = null;
  const before = pinch();
  fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  const now = pinch();
  camera.x += now.x - before.x;
  camera.y += now.y - before.y;
  if (before.d && now.d) zoom(now.d / before.d, now.x, now.y);
  else applyCamera();
}

function endTouch(e) {
  if (!fingers.delete(e.pointerId)) return;
  const t = tap && e.type === 'pointerup' && tasks.find((x) => x.id === tap.id);
  tap = null;
  // Espera o "click" do toque passar, para ele não cair no painel que vai abrir.
  if (t) setTimeout(() => openDrawer(t), 50);
}

window.addEventListener('pointermove', moveTouch);
window.addEventListener('pointerup', endTouch);
window.addEventListener('pointercancel', endTouch);

// Botão direito, botão do meio ou Espaço + arrastar movem a tela.
viewport.addEventListener('pointerdown', (e) => {
  if (e.pointerType === 'touch') return startTouch(e);
  const pan = e.button === 1 || e.button === 2 || (e.button === 0 && spaceDown);
  if (!pan && (e.button !== 0 || e.target.closest('.card, .hit'))) return;
  e.preventDefault();
  if (pan) startPan(e);
  else startBox(e);
});

/* ---------- menu do botão direito ---------- */

const menu = h('div', { id: 'menu', role: 'menu', hidden: true });
document.body.append(menu);
let rightDown = null; // onde o botão direito foi apertado

function closeMenu() { menu.hidden = true; }

function openMenu(x, y, title, items) {
  menu.replaceChildren(
    title ? h('p', {}, title) : '',
    ...items.map((item) => h('button', {
      type: 'button', role: 'menuitem', className: item.danger ? 'danger' : '',
      onclick: () => { closeMenu(); item.run(); },
    }, h('i', {}, item.icon), item.label)));
  menu.hidden = false;
  // Não deixa o menu sair da tela.
  menu.style.left = `${Math.max(8, Math.min(x, innerWidth - menu.offsetWidth - 8))}px`;
  menu.style.top = `${Math.max(8, Math.min(y, innerHeight - menu.offsetHeight - 8))}px`;
  menu.querySelector('button').focus({ preventScroll: true });
}

async function deleteTasks(ids) {
  const list = ids.map((id) => tasks.find((t) => t.id === id)).filter(Boolean);
  if (!list.length) return;
  const extra = tasks.filter((x) => ids.includes(x.origem) && x.status === 'a_fazer' && !ids.includes(x.id)).length;
  const ok = await ask(
    list.length > 1 ? `Excluir ${list.length} tarefas?` : 'Excluir esta tarefa?',
    [list.length > 1 ? 'Elas saem de vez.' : `“${fullName(list[0])}” sai de vez.`,extra ? `Os ${extra} cards de regra ainda não começados saem junto.` : ''].join(' '));
  if (!ok) return;
  busy = true;
  // Do mais novo para o mais antigo: os cards de regra saem antes da tarefa que os criou.
  for (const id of [...ids].sort((a, b) => b - a)) await api('DELETE', `/api/tarefas/${id}`);
  busy = false;
  closeDrawer();
  select([]);
  await load(true);
}

// Pergunta bonita no lugar da caixa do navegador.
function ask(title, text, yes = 'Excluir', tone = 'delete') {
  return new Promise((resolve) => {
    const dialog = h('dialog', { className: 'ask' });
    const answer = (value) => { dialog.dataset.answer = value ? 'sim' : ''; dialog.close(); };
    const cancel = h('button', { type: 'button', onclick: () => answer(false) }, 'Cancelar');
    dialog.append(
      bicho(1, CORES[0], 'travada', 'medium'),
      h('h2', {}, title),
      h('p', {}, text),
      h('div', { className: 'main-actions' }, cancel, h('button', { type: 'button', className: tone === 'delete' ? 'delete' : 'primary', onclick: () => answer(true) }, yes)));
    dialog.addEventListener('close', () => { resolve(dialog.dataset.answer === 'sim'); dialog.remove(); });
    document.body.append(dialog);
    dialog.showModal();
    cancel.focus();
  });
}

function newTask(projectName_) {
  openDrawer(null, projectName_);
}

function cardMenu(e, t) {
  const many = view === 'mapa' && selected.has(t.id) && selected.size > 1 ? [...selected] : null;
  if (many) {
    return openMenu(e.clientX, e.clientY, `${many.length} selecionadas`, [
      { icon: '✕', label: `Excluir ${many.length} tarefas`, danger: true, run: () => deleteTasks(many) },
    ]);
  }
  const set = (status) => patch(t.id, { status });
  const state = stateOf(t);
  openMenu(e.clientX, e.clientY, fullName(t), [
    { icon: '◉', label: 'Abrir', run: () => openDrawer(t) },
    { icon: '✎', label: 'Editar', run: () => showForm(t) },
    state === 'a_fazer' ? { icon: '▶', label: 'Começar', run: () => set('fazendo') } : null,
    state === 'fazendo' ? { icon: '❚❚', label: 'Pausar', run: () => set('a_fazer') } : null,
    state === 'a_fazer' || state === 'fazendo' ? { icon: '✓', label: 'Concluir', run: () => set('feito') } : null,
    state === 'feito' ? { icon: '↺', label: 'Reabrir', run: () => set('a_fazer') } : null,
    { icon: '✕', label: 'Excluir', danger: true, run: () => deleteTasks([t.id]) },
  ].filter(Boolean));
}

// Fora de um card: criar. No mapa, dentro da faixa de um projeto, já cria nele.
function emptyMenu(e) {
  let inside = null;
  if (view === 'mapa' && viewport.contains(e.target)) {
    const p = toWorld(e);
    for (const name of new Set(visibleTasks().map((t) => t.projeto))) {
      const boxes = visibleTasks().filter((t) => t.projeto === name).map((t) => positions.get(t.id)).filter(Boolean);
      if (p.y >= Math.min(...boxes.map((b) => b.y)) - PAD * 2 && p.y <= Math.max(...boxes.map((b) => b.y + b.h)) + PAD) inside = name;
    }
  }
  const target = inside || oneProject() || mainProject();
  const insideArea = inside && tasks.find((t) => t.projeto === inside)?.grupo;
  openMenu(e.clientX, e.clientY, null, [
    { icon: '+', label: target ? `Nova tarefa em ${target}` : 'Nova tarefa', run: () => newTask(target) },
    insideArea ? { icon: '▢', label: `Editar o grupo ${insideArea}`, run: () => groupDialog(insideArea) } : null,
    { icon: '▢', label: 'Novo grupo de projetos', run: () => groupDialog(null) },
    view === 'mapa' ? { icon: '▣', label: 'Selecionar tudo', run: () => select(positions.keys()) } : null,
    view === 'mapa' ? { icon: '⤢', label: 'Enquadrar', run: fit } : null,
    view === 'mapa' ? { icon: '☷', label: 'Reorganizar', run: () => $('#tidy').click() } : null,
  ].filter(Boolean));
}

// Vale na tela inteira. Em campos de texto, links, janelas e no painel fica o menu do navegador.
document.addEventListener('contextmenu', (e) => {
  if (menu.contains(e.target)) return e.preventDefault();
  if (e.target.closest('input, textarea, a, dialog, #drawer, #login')) return;
  e.preventDefault();
  // Se arrastou com o botão direito, era para mover a tela, não abrir o menu.
  const dragged = rightDown && Math.hypot(e.clientX - rightDown.x, e.clientY - rightDown.y) > 6;
  rightDown = null;
  if (dragged) return;
  const el = e.target.closest('.card');
  const t = el && tasks.find((x) => x.id === Number(el.dataset.id));
  if (t) cardMenu(e, t);
  else emptyMenu(e);
});

document.addEventListener('pointerdown', (e) => {
  if (e.button === 2) rightDown = { x: e.clientX, y: e.clientY };
  if (!menu.contains(e.target)) closeMenu();
}, true);
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeMenu(); });
document.addEventListener('wheel', closeMenu, { passive: true });
window.addEventListener('resize', closeMenu);

const typing = (el) => el.closest?.('input, textarea, select, button');
document.addEventListener('keydown', (e) => {
  if (view !== 'mapa' || typing(e.target)) return;
  if (e.code === 'Space') {
    e.preventDefault();
    spaceDown = true;
    viewport.classList.add('can-pan');
  } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a') {
    e.preventDefault();
    select(positions.keys());
  }
});
function releaseSpace() {
  spaceDown = false;
  viewport.classList.remove('can-pan');
}
document.addEventListener('keyup', (e) => { if (e.code === 'Space') releaseSpace(); });
window.addEventListener('blur', releaseSpace);

viewport.addEventListener('wheel', (e) => {
  e.preventDefault();
  const r = viewport.getBoundingClientRect();
  zoom(Math.exp(-e.deltaY * 0.0012), e.clientX - r.left, e.clientY - r.top);
}, { passive: false });

function startCard(e, t, el) {
  if (e.pointerType === 'touch') return; // no toque, quem cuida é o mapa
  if (e.button !== 0 || spaceDown || e.target.closest('button, label, input')) return;
  e.preventDefault();
  if (e.target.classList.contains('port')) return startLink(t);
  // Ctrl ou Shift + clique marca e desmarca.
  if (e.ctrlKey || e.metaKey || e.shiftKey) {
    return select(selected.has(t.id) ? [...selected].filter((id) => id !== t.id) : [...selected, t.id]);
  }
  if (!selected.has(t.id)) select([]);

  const origin = toWorld(e);
  // Arrastar um card selecionado leva todos os selecionados juntos.
  const group = (selected.has(t.id) ? [...selected] : [t.id])
    .filter((id) => positions.has(id))
    .map((id) => ({ id, p: positions.get(id), el: id === t.id ? el : $(`#cards .card[data-id="${id}"]`) }))
    .map((item) => ({ ...item, start: { x: item.p.x, y: item.p.y } }));
  let moved = false;
  const start0 = { ...positions.get(t.id) }; // onde o card pego estava
  drag((m) => {
    const now = toWorld(m);
    const dx = now.x - origin.x, dy = now.y - origin.y;
    if (!moved && Math.hypot(dx, dy) * camera.z < 5) return;
    moved = true;
    const [sx, sy] = snap(t.id, start0.x + dx, start0.y + dy, group);
    for (const item of group) {
      item.p.x = Math.round(item.start.x + sx - start0.x);
      item.p.y = Math.round(item.start.y + sy - start0.y);
      place(item.el, item.p);
    }
    drawGroups();
    drawEdges();
  }, async (up) => {
    if (!moved) {
      if (up.type === 'pointerup') { select([]); openDrawer(t); }
      return;
    }
    slideToFreeSpot(group);
    await savePositions(t.id, group.map((item) => item.id));
  });
}

// Se o que você arrastou caiu em cima de outro card, é ele que desliza para o espaço
// livre mais próximo (para cima ou para baixo). Os outros não saem do lugar.
function slideToFreeSpot(moving) {
  const projectOf = (id) => tasks.find((x) => x.id === id)?.projeto;
  const ids = new Set(moving.map((m) => m.id));
  const still = [...positions].filter(([id]) => !ids.has(id)).map(([id, p]) => ({ project: projectOf(id), p }));
  // Pares (arrastado, parado) do mesmo projeto que estão na mesma faixa horizontal.
  const pairs = moving.flatMap((m) => still
    .filter((s) => s.project === projectOf(m.id) && Math.abs(s.p.x - m.p.x) < CARD_W)
    .map((s) => [m.p, s.p]));
  const free = (d) => pairs.every(([a, b]) => a.y + d >= b.y + b.h || a.y + d + a.h <= b.y);
  const options = [0, ...pairs.flatMap(([a, b]) => [b.y + b.h + 12 - a.y, b.y - 12 - a.h - a.y])];
  const shift = options.filter(free).sort((a, b) => Math.abs(a) - Math.abs(b))[0] || 0;
  if (!shift) return;
  for (const item of moving) {
    item.p.y += shift;
    place(item.el, item.p);
  }
}

// Encaixa o card no alinhamento dos vizinhos (ou numa grade de 10 px).
function snap(id, x, y, moving) {
  const still = [...positions].filter(([other]) => other !== id && !moving.some((m) => m.id === other)).map(([, p]) => p);
  const near = (value, list) => {
    const best = list.reduce((a, b) => (Math.abs(b - value) < Math.abs(a - value) ? b : a), Infinity);
    return Math.abs(best - value) <= 18 ? best : Math.round(value / 10) * 10;
  };
  return [near(x, still.map((p) => p.x)), near(y, still.map((p) => p.y))];
}

// Ao mover um card, todos os cards daquele projeto são fixados onde estão. Se só o
// arrastado fosse salvo, a organização automática empurraria os outros para baixo.
async function savePositions(anchorId, movedIds) {
  const projectOf = (id) => tasks.find((x) => x.id === id)?.projeto;
  const projects = new Set(movedIds.map(projectOf));
  const list = [...positions]
    .filter(([id]) => projects.has(projectOf(id)))
    .map(([id, p]) => ({ id, x: Math.round(p.x), y: Math.round(p.y - (groupOffsets.get(projectOf(id)) || 0)) }));
  const before = positions.get(anchorId).y;
  busy = true;
  await api('POST', '/api/posicoes', { posicoes: list });
  busy = false;
  await load(true);
  // Compensa o reposicionamento do grupo, para o card continuar onde você soltou.
  const after = positions.get(anchorId);
  if (after) {
    camera.y += (before - after.y) * camera.z;
    applyCamera();
  }
}

function startLink(from) {
  const a = positions.get(from.id);
  const line = s('path', { class: 'edge draft' });
  svg.append(line);
  highlight(null);
  drag((m) => {
    const p = toWorld(m);
    line.setAttribute('d', curve(a.x + a.w, a.y + a.h / 2, p.x, p.y));
  }, (up) => {
    line.remove();
    const target = document.elementFromPoint(up.clientX, up.clientY)?.closest('.card');
    const to = target && tasks.find((t) => t.id === Number(target.dataset.id));
    if (to && to.id !== from.id) patch(to.id, { depende_de: [...to.dependeDe, from.id] });
  });
}

/* ---------- painel: ficha da tarefa e edição ---------- */

let openId = null; // tarefa mostrada na ficha (null = fechado ou editando)

function showPanel(...content) {
  drawer.replaceChildren(...content.filter(Boolean));
  drawer.hidden = false;
}

function closeDrawer() {
  drawer.hidden = true;
  openId = null;
  markOpen();
}

function markOpen() {
  for (const el of document.querySelectorAll('.card')) el.classList.toggle('open', Number(el.dataset.id) === openId);
}

function openDrawer(t, newProject) {
  if (t) showDetails(t.id);
  else showForm(null, newProject);
}

const panelTop = (left) => h('div', { className: 'panel-top' },
  left,
  h('button', { type: 'button', className: 'icon', onclick: closeDrawer, title: 'Fechar', 'aria-label': 'Fechar' }, '✕'));

// Quem criou, iniciou e concluiu.
function history(t) {
  const line = (what, iso, by) => {
    if (!iso) return null;
    const when = new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
    const claudeDid = by === 'claude';
    return h('li', { className: claudeDid ? 'claude' : '' },
      claudeDid ? claudeMark() : h('i'),
      h('span', {}, `${what}${claudeDid ? ' pelo Claude' : ''}`),
      h('small', {}, when));
  };
  return h('ul', { className: 'history' },
    line('Criada', t.criadaEm, t.criadaPor),
    t.status === 'a_fazer' ? null : line('Iniciada', t.iniciadaEm, t.iniciadaPor),
    line('Concluída', t.concluidaEm, t.concluidaPor));
}

const section = (title, extra, ...content) =>h('section', { className: 'block' },
  h('h3', { className: 'label' }, title, extra ? h('span', {}, extra) : null), ...content);

function showDetails(id) {
  const t = tasks.find((x) => x.id === id);
  if (!t) return closeDrawer();
  // Ao atualizar sozinho, não perde o que está sendo digitado nem a rolagem.
  const same = openId === id && !drawer.hidden;
  const previous = same ? drawer.querySelector('.add-step') : null;
  const draft = previous?.value || '';
  const typingStep = previous && document.activeElement === previous;
  const scroll = same ? drawer.scrollTop : 0;
  openId = id;

  const state = stateOf(t);
  const color = colorOf(t.projeto);
  const due = dueLabel(t);
  const label = { feito: 'Feita', travada: 'Travada', fazendo: 'Fazendo', a_fazer: 'Pode fazer' }[state];
  const done = t.passos.filter((p) => p.feito).length;

  const addStep = h('input', { type: 'text', className: 'add-step', placeholder: '+ Adicionar passo e apertar Enter', maxLength: 300, value: draft });
  drawer.onsubmit = async (e) => {
    e.preventDefault();
    const texto = addStep.value.trim();
    if (!texto) return;
    addStep.value = '';
    await patch(t.id, { passos: [...t.passos, { texto, feito: false }] });
  };

  const bar = h('div', { className: 'bar' }, h('i'));
  bar.firstChild.style.width = (t.passos.length ? (done / t.passos.length) * 100 : 0) + '%';

  const related = (other) => h('button', {
    type: 'button', className: 'related',
    onclick: () => { goTo(other.id); showDetails(other.id); },
  }, bicho(other.id - 1, colorOf(other.projeto), stateOf(other), 'tiny'),
    h('span', {}, other.titulo, h('small', {}, other.status === 'feito' ? 'Já feita' : other.bloqueada ? 'Travada' : 'Em aberto')));

  const before = t.dependeDe.map((d) => tasks.find((x) => x.id === d)).filter(Boolean);
  const after = tasks.filter((x) => x.dependeDe.includes(t.id));

  const set = (status) => patch(t.id, { status });
  const action = (text, onclick, cls = '') => h('button', { type: 'button', className: cls, onclick }, text);
  // Ao concluir, a ficha fecha para a animação aparecer no card.
  const finish = () => { closeDrawer(); goTo(t.id); set('feito'); };
  const actions = state === 'feito' ? [action('Reabrir', () => set('a_fazer'), 'primary')]
    : state === 'fazendo' ? [action('Concluir', finish, 'primary'), action('Pausar', () => set('a_fazer'))]
    : state === 'travada' ? []
    : [action('Começar', () => set('fazendo'), 'primary'), action('Concluir', finish)];

  const name = h('span', { className: 'tag project-tag' }, t.projeto);
  name.style.setProperty('--color', color);
  const hero = h('div', { className: 'hero' },
    bicho(t.id - 1, color, state, 'big'),
    h('h2', {}, t.titulo),
    t.sobre ? h('p', { className: 'about-task' }, h('span', {}, 'Tarefa: '), t.sobre) : null,
    h('div', { className: 'tags' },
      name,
      due ? h('span', { className: `tag ${due.cls}` }, due.text) : null,
      t.prioridade === 'alta' ? h('span', { className: 'tag late' }, 'Prioridade alta') : null,
      t.regra ? h('span', { className: 'tag' }, `↻ Regra: ${t.regra}`) : null));
  hero.style.setProperty('--color', color);

  showPanel(
    panelTop(claudeState(t) && !t.bloqueada
      ? claudeBadge(claudeState(t), `pill claude ${CLAUDE_STATES[claudeState(t)].cls}`)
      : h('span', { className: `pill ${state}` }, label)),
    hero,
    t.descricao ? h('p', { className: 'about' }, t.descricao) : null,
    claudeState(t) && t.claudeNota ? h('p', { className: 'waiting' }, h('b', {}, claudeState(t) === 'pergunta' ? 'Pergunta do Claude: ' : 'Do Claude: '), t.claudeNota) : null,
    t.push ? h('p', { className: 'about' }, `Enviado com git push: ${t.push.slice(0, 7)}`) : null,
    t.aguardando && state !== 'feito' ? h('p', { className: 'waiting' }, h('b', {}, 'Aguardando '), t.aguardando) : null,
    section('Passos', t.passos.length ? `${done} de ${t.passos.length}` : null,
      t.passos.length ? bar : null,
      h('div', { className: 'checklist' }, t.passos.map((p, i) => h('label', { className: p.feito ? 'ok' : '' },
        h('input', {
          type: 'checkbox', checked: p.feito,
          onchange: (e) => patch(t.id, { passos: t.passos.map((s, j) => (j === i ? { ...s, feito: e.target.checked } : s)) }),
        }),
        h('span', {}, p.texto)))),
      addStep),
    before.length ? section('Vem antes', null, before.map(related)) : null,
    after.length ? section('Libera depois', null, after.map(related)) : null,
    section('Histórico', null, history(t)),
    h('div', { className: 'panel-foot' },
      actions.length ? h('div', { className: 'main-actions' }, actions) : h('p', { className: 'locked' }, 'Termine o que vem antes para liberar.'),
      action('Editar tarefa', () => showForm(t), 'quiet')));

  drawer.scrollTop = scroll;
  if (typingStep) addStep.focus();
  markOpen();
}

function showForm(t, newProject) {
  openId = null;
  markOpen();
  const isNew = !t;
  const base = t || { titulo: '', descricao: '', projeto: newProject || oneProject() || mainProject() || 'Geral', prioridade: 'media', prazo: null, status: 'a_fazer', aguardando: '', passos: [], dependeDe: [] };
  const field = (label, control) => h('label', { className: 'field' }, h('span', { className: 'label' }, label), control);
  // Botões lado a lado no lugar de uma caixa de seleção.
  const segmented = (label, name, options, value) => {
    const inputs = options.map(([v]) => h('input', { type: 'radio', name, value: v, checked: v === value }));
    const el = h('div', { className: 'field' }, h('span', { className: 'label' }, label),
      h('div', { className: 'segmented' }, options.map(([, text], i) => h('label', {}, inputs[i], h('span', {}, text)))));
    return { el, value: () => inputs.find((i) => i.checked)?.value || value };
  };
  const stepsText = (list) => list.map((p) => `${p.feito ? '[x] ' : ''}${p.texto}`).join('\n');
  const parseSteps = (value) => value.split('\n').filter((l) => l.trim()).map((l) => {
    const m = l.trim().match(/^\[(x| )?\]\s*(.*)$/i);
    return m ? { texto: m[2], feito: m[1]?.toLowerCase() === 'x' } : { texto: l.trim(), feito: false };
  });

  const titulo = h('input', { type: 'text', className: 'title-input', value: base.titulo, required: true, maxLength: 200, placeholder: 'O que precisa ser feito?' });
  const descricao = h('textarea', { value: base.descricao, placeholder: 'Detalhes (opcional)' });
  const projeto = h('input', { type: 'text', value: base.projeto, maxLength: 60 });
  projeto.setAttribute('list', 'project-names');
  const prioridade = segmented('Prioridade', 'prioridade', [['alta', 'Alta'], ['media', 'Média'], ['baixa', 'Baixa']], base.prioridade);
  const status = segmented('Situação', 'status', [['a_fazer', 'A fazer'], ['fazendo', 'Fazendo'], ['feito', 'Feita']], base.status);
  const prazo = h('input', { type: 'date', value: base.prazo || '' });
  const aguardando = h('input', { type: 'text', value: base.aguardando, placeholder: 'Ex.: resposta de alguém', maxLength: 200 });
  const passos = h('textarea', { value: stepsText(base.passos), placeholder: 'Um passo por linha' });
  const others = tasks.filter((x) => x.id !== base.id && (x.status !== 'feito' || base.dependeDe.includes(x.id)));
  const checks = others.map((x) => h('input', { type: 'checkbox', value: x.id, checked: base.dependeDe.includes(x.id) }));
  const projectNames = [...new Set([...(github.meus || []).map((p) => p.nome), ...tasks.map((x) => x.projeto),...(github.github?.projetos.map((r) => r.nome) || [])])];

  const useRules = h('input', { type: 'checkbox', checked: true });
  const read = () => ({
    ...(isNew ? { sem_regras: !useRules.checked } : {}),
    titulo: titulo.value.trim(), descricao: descricao.value.trim(), projeto: projeto.value.trim() || 'Geral',
    prioridade: prioridade.value(), prazo: prazo.value || null, status: status.value(),
    aguardando: aguardando.value.trim(), passos: parseSteps(passos.value),
    depende_de: checks.filter((c) => c.checked).map((c) => Number(c.value)),
  });
  const initial = read();
  const back = () => (isNew ? closeDrawer() : showDetails(base.id));

  showPanel(
    panelTop(h('h2', { className: 'form-title' }, isNew ? 'Nova tarefa' : 'Editar tarefa')),
    titulo,
    descricao,
    field('Projeto', projeto),
    h('datalist', { id: 'project-names' }, projectNames.map((n) => h('option', { value: n }))),
    prioridade.el,
    status.el,
    field('Prazo', prazo),
    field('Passos', passos),
    field('Aguardando algo de fora?', aguardando),
    h('div', { className: 'field' }, h('span', { className: 'label' }, 'Só dá para fazer depois de'),
      h('div', { className: 'deps' }, others.length
        ? others.map((x, i) => h('label', {}, checks[i], h('span', {}, fullName(x))))
        : h('span', { className: 'none' }, 'Nenhuma outra tarefa em aberto.'))),
    isNew && rules.some((r) => r.ativa && r.cards.length)
      ? h('label', { className: 'use-rules' }, useRules, h('span', {}, 'Criar também os cards das regras do projeto'))
      : null,
    isNew ? null : h('button', {
      type: 'button', className: 'quiet danger',
      onclick: async () => {
        await deleteTasks([base.id]);
      },
    }, 'Excluir tarefa'),
    h('div', { className: 'panel-foot' }, h('div', { className: 'main-actions' },
      h('button', { type: 'submit', className: 'primary' }, 'Salvar'),
      h('button', { type: 'button', onclick: back }, 'Cancelar'))));

  drawer.onsubmit = async (e) => {
    e.preventDefault();
    const values = read();
    // Ao editar, envia só o que mudou, para não desfazer algo que o Claude alterou nesse meio-tempo.
    const body = isNew ? values : Object.fromEntries(Object.entries(values).filter(([k, v]) => JSON.stringify(v) !== JSON.stringify(initial[k])));
    const finishing = body.status === 'feito' && !isNew;
    if (finishing) closeDrawer();
    const saved = await (isNew ? change('POST', '/api/tarefas', body) : patch(base.id, body));
    if (!saved) return;
    if (isNew) { closeDrawer(); goTo(saved.id); }
    else if (!finishing) showDetails(base.id);
  };
  drawer.scrollTop = 0;
  if (isNew) titulo.focus();
}

/* ---------- trazer as tarefas do modo local (só no online) ---------- */

$('#import').onclick = () => $('#import-file').click();
$('#import-file').onchange = async (e) => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  let data;
  try { data = JSON.parse(await file.text()); }
  catch { data = null; }
  // Confere antes de enviar: outro arquivo da pasta "dados" tem a chave do app do GitHub.
  if (!Array.isArray(data?.tarefas)) return toast('Escolha o arquivo “tarefas.json”, na pasta “dados” do organizador.');
  const { proximoId, tarefas, meusProjetos, regras, grupos } = data;
  const total = tarefas.length;
  if (!confirm(`Enviar ${total} ${total === 1 ? 'tarefa' : 'tarefas'}, com regras, grupos e projetos, para esta conta? As regras e os grupos que já estiverem aqui serão trocados pelos do arquivo.`)) return;
  const result = await api('POST', '/api/importar', { proximoId, tarefas, meusProjetos, regras, grupos });
  if (!result) return;
  await Promise.all([loadGithub(), loadRules()]);
  await load(true);
  if (view === 'mapa') fit();
  toast('Tarefas trazidas.');
};

/* ---------- tema claro e escuro ---------- */

// No celular, o "⋯" abre as opções que não cabem no topo.
function showMore(open) {
  $('header').classList.toggle('open', open);
  $('#more').setAttribute('aria-expanded', String(open));
}
$('#more').addEventListener('click', () => showMore(!$('header').classList.contains('open')));
document.addEventListener('click', (e) => { if (!e.target.closest('#more')) showMore(false); });

function setTheme(theme) {
  document.documentElement.dataset.theme = theme;
  $('#theme').textContent = theme === 'claro' ? '☾ Escuro' : '☀ Claro';
}
$('#theme').onclick = () => {
  const next = document.documentElement.dataset.theme === 'claro' ? 'escuro' : 'claro';
  localStorage.setItem('tema', next);
  setTheme(next);
};
setTheme(localStorage.getItem('tema') === 'escuro' ? 'escuro' : 'claro');

/* ---------- controles ---------- */

const refit = () => { render(); if (view === 'mapa') fit(); };
for (const button of document.querySelectorAll('#views button')) {
  button.onclick = () => {
    view = button.dataset.view;
    selected.clear();
    localStorage.setItem('visao', view);
    refit();
  };
}
// Com um grupo só, o botão já abre a edição dele.
$('#grouping').onclick = () => groupDialog(areaNames().length === 1 ? areaNames()[0] : null);
$('#new').onclick =() => openDrawer(null);
$('#search').oninput = refit;
$('#show-done').onchange = refit;
$('#zoom-in').onclick = () => zoom(1.2);
$('#zoom-out').onclick = () => zoom(1 / 1.2);
$('#fit').onclick = fit;
$('#tidy').onclick = async () => {
  if (tasks.some((t) => t.posicao) && !confirm('Desfazer as posições que você arrastou e reorganizar tudo?')) return;
  await change('POST', '/api/reorganizar');
  fit();
};
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') { closeDrawer(); select([]); } });
document.addEventListener('visibilitychange', () => { if (!document.hidden) load(); });

$('#empty-team').replaceChildren(...[1, 2, 0, 5, 3].map((shape, i) => bicho(shape, CORES[i], 'a_fazer', 'big')));

document.body.dataset.view = view;
loadAccount();
afterGithub();
loadRules();
loadClaude();
setInterval(loadClaude, ['localhost', '127.0.0.1'].includes(location.hostname) ? 5000 : 30000);
document.addEventListener('visibilitychange', loadClaude);
load(true);
// Pega o que o Claude cadastrou sem precisar recarregar.
// Online o intervalo é maior para economizar o plano gratuito; com a aba escondida, não busca.
const online = !['localhost', '127.0.0.1'].includes(location.hostname);
setInterval(() => load(), online ? 10000 : 2000);
