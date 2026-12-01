// Regras das tarefas, sem nada de disco ou rede: servem ao modo local e ao online.
const STATUS = ['a_fazer', 'fazendo', 'feito'];
const PRIORIDADES = ['alta', 'media', 'baixa'];
const MAX_TAREFAS = 2000;
const ESTADOS_CLAUDE = ['trabalhando', 'pergunta', 'terminou'];
// Motivos para o Claude concluir sem informar um git push.
const SEM_PUSH = ['usuario_terminou', 'sem_codigo'];

const emptyDb = () => ({ proximoId: 1, tarefas: [] });

function text(value, max) {
  return String(value ?? '').trim().slice(0, max);
}

function validDate(value) {
  if (value === null || value === '') return null;
  const d = new Date(value + 'T00:00:00Z');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || isNaN(d) || d.toISOString().slice(0, 10) !== value) {
    throw new Error(`Prazo inválido: "${value}". Use o formato AAAA-MM-DD.`);
  }
  return value;
}

function oneOf(value, list, name) {
  if (!list.includes(value)) throw new Error(`${name} inválido: "${value}". Use: ${list.join(', ')}.`);
  return value;
}

function find(db, id) {
  const task = db.tarefas.find((t) => t.id === Number(id));
  if (!task) throw new Error(`Não existe tarefa com id ${id}.`);
  return task;
}

function steps(list) {
  if (!Array.isArray(list)) throw new Error('"passos" precisa ser uma lista.');
  return list
    .slice(0, 100)
    .map((s) => (typeof s === 'string' ? { texto: s, feito: false } : s))
    .map((s) => ({ texto: text(s?.texto, 300), feito: Boolean(s?.feito) }))
    .filter((s) => s.texto);
}

// true se "from" depende (direta ou indiretamente) de "target".
function dependsOn(db, from, target, seen = new Set()) {
  if (from === target) return true;
  if (seen.has(from)) return false;
  seen.add(from);
  const task = db.tarefas.find((t) => t.id === from);
  return Boolean(task) && task.dependeDe.some((d) => dependsOn(db, d, target, seen));
}

function setDependencies(db, task, ids) {
  if (!Array.isArray(ids)) throw new Error('"depende_de" precisa ser uma lista de ids.');
  const unique = [...new Set(ids.map(Number))];
  for (const id of unique) {
    find(db, id);
    if (dependsOn(db, id, task.id)) {
      throw new Error(`A tarefa ${task.id} não pode depender da ${id}: isso cria um ciclo.`);
    }
  }
  task.dependeDe = unique;
}

// "axis", "AXIS" e "Axis" são o mesmo projeto: vale a escrita que já é conhecida.
function projectName(db, name, current) {
  const known = [
    ...(db.meusProjetos || []).map((p) => p.nome),
    ...(db.tarefas.filter((t) => t !== current).map((t) => t.projeto)),
    ...(db.github?.projetos || []).map((p) => p.nome),
  ];
  return known.find((k) => k.toLowerCase() === name.toLowerCase()) || name;
}

// Projetos cadastrados à mão (ex.: um repositório da empresa que o GitHub não mostra).
// Só um pode ser o principal.
function saveProject(db, input) {
  const typed = text(input?.nome, 60);
  if (!typed) throw new Error('O projeto precisa de um nome.');
  db.meusProjetos ||= [];
  let item = db.meusProjetos.find((p) => p.nome.toLowerCase() === typed.toLowerCase());
  if (!item) {
    if (db.meusProjetos.length >= 100) throw new Error('Limite de 100 projetos.');
    item = { nome: projectName(db, typed), principal: false };
    db.meusProjetos.push(item);
  }
  if (input.principal !== undefined) {
    if (input.principal) for (const p of db.meusProjetos) p.principal = false;
    item.principal = Boolean(input.principal);
  }
  return item;
}

function removeProject(db, name) {
  db.meusProjetos = (db.meusProjetos || []).filter((p) => p.nome !== name);
  return {};
}

// O Claude só conclui com o commit que foi enviado no git push, ou dizendo por que não há push.
// Pelo site, quem decide é você.
function pushOf(changes, autor) {
  const hash = text(changes.push, 41).toLowerCase();
  if (hash) {
    if (!/^[0-9a-f]{7,40}$/.test(hash)) throw new Error('"push" precisa ser o hash do commit enviado, com 7 a 40 caracteres.');
    return hash;
  }
  if (autor !== 'claude') return null;
  if (changes.sem_push !== undefined) {
    oneOf(changes.sem_push, SEM_PUSH, 'sem_push');
    return null;
  }
  throw new Error('A tarefa só conta como feita depois do git push. Faça o push e envie "push" com o hash do commit. '
    + 'Se o trabalho acabou mas o push ainda não foi feito, deixe a tarefa em "fazendo" com estado_claude "terminou". '
    + 'Use "sem_push" só se o próprio usuário disse que terminou ("usuario_terminou") ou se a tarefa não mexe em código ("sem_codigo").');
}

// "autor" é quem está fazendo a mudança: 'claude' pelo MCP, ou null (você, no site).
// Ele vem de quem chama, nunca dos dados enviados.
// Grupos maiores (ex.: "Trabalho") juntam projetos. db.grupos: projeto em minúsculas -> grupo.
const groupOf = (db, projeto) => db.grupos?.[projeto.toLowerCase()] || '';

// A lista de projetos substitui a do grupo; lista vazia desfaz o grupo. "antigo" serve para renomear.
function saveGroup(db, input) {
  const typed = text(input?.nome, 60);
  if (!typed) throw new Error('O grupo precisa de um nome.');
  if (!Array.isArray(input.projetos) || input.projetos.length > 200) throw new Error('"projetos" precisa ser uma lista.');
  const old = [typed, text(input.antigo, 60)].filter(Boolean).map((n) => n.toLowerCase());
  db.grupos ||= Object.create(null);
  for (const [key, value] of Object.entries(db.grupos)) if (old.includes(value.toLowerCase())) delete db.grupos[key];
  const projects = input.projetos.map((p) => text(p, 60)).filter(Boolean).map((p) => projectName(db, p));
  for (const p of projects) db.grupos[p.toLowerCase()] = typed;
  return { nome: typed, projetos: projects };
}

function apply(db, task, changes, autor = null) {
  if (changes.titulo !== undefined) {
    const titulo = text(changes.titulo, 200);
    if (!titulo) throw new Error('A tarefa precisa de um título.');
    task.titulo = titulo;
  }
  if (changes.descricao !== undefined) task.descricao = text(changes.descricao, 4000);
  if (changes.projeto !== undefined) task.projeto = projectName(db, text(changes.projeto, 60) || 'Geral', task);
  if (changes.prioridade !== undefined) task.prioridade = oneOf(changes.prioridade, PRIORIDADES, 'Prioridade');
  if (changes.prazo !== undefined) task.prazo = validDate(changes.prazo);
  if (changes.aguardando !== undefined) task.aguardando = text(changes.aguardando, 200);
  if (changes.passos !== undefined) task.passos = steps(changes.passos);
  if (changes.depende_de !== undefined) setDependencies(db, task, changes.depende_de);
  if (changes.status !== undefined) {
    const status = oneOf(changes.status, STATUS, 'Status');
    if (status !== task.status) {
      const push = status === 'feito' ? pushOf(changes, autor) : null;
      const now = new Date().toISOString();
      task.concluidaEm = status === 'feito' ? now : null;
      task.concluidaPor = status === 'feito' ? autor : null;
      if (status === 'fazendo') Object.assign(task, { iniciadaEm: now, iniciadaPor: autor });
      if (status === 'a_fazer') Object.assign(task, { iniciadaEm: null, iniciadaPor: null });
      task.status = status;
      task.ordem = null;
      Object.assign(task, { push, claudeEstado: status === 'fazendo' && autor === 'claude' ? 'trabalhando' : null, claudeNota: '' });
    }
  }
  // O que o Claude está fazendo agora numa tarefa em andamento. Só ele informa isso.
  if (autor === 'claude' && changes.estado_claude !== undefined) {
    const estado = oneOf(changes.estado_claude, ESTADOS_CLAUDE, 'estado_claude');
    if (task.status !== 'fazendo') throw new Error('"estado_claude" só vale para tarefa em "fazendo".');
    const nota = estado === 'trabalhando' ? '' : text(changes.nota_claude, 300);
    if (estado === 'pergunta' && !nota) throw new Error('Escreva em "nota_claude" a pergunta que você fez ao usuário.');
    if (task.iniciadaPor !== 'claude') Object.assign(task, { iniciadaPor: 'claude', iniciadaEm: new Date().toISOString() });
    Object.assign(task, { claudeEstado: estado, claudeNota: nota });
  }
  if (changes.posicao !== undefined) {
    const p = changes.posicao;
    task.posicao = p && Number.isFinite(p.x) && Number.isFinite(p.y) ? { x: p.x, y: p.y } : null;
  }
}

function blank(id) {
  return {
    id, titulo: '', descricao: '', projeto: 'Geral', prioridade: 'media', prazo: null,
    status: 'a_fazer', aguardando: '', passos: [], dependeDe: [], posicao: null,
    criadaEm: new Date().toISOString(), concluidaEm: null,
  };
}

// Cria várias tarefas de uma vez. Cada item pode ter um "apelido", e outro item
// do mesmo lote pode citar esse apelido em "depende_de".
// Se der erro, quem chamou deve descartar o db (nada é salvo pela metade).
function createMany(db, items, autor = null) {
  if (!Array.isArray(items) || !items.length) throw new Error('Informe ao menos uma tarefa.');
  if (db.tarefas.length + items.length > MAX_TAREFAS) throw new Error(`Limite de ${MAX_TAREFAS} tarefas. Apague algumas antigas.`);
  const aliases = new Map();
  const created = items.map((item) => {
    const task = blank(db.proximoId++);
    task.criadaPor = autor;
    db.tarefas.push(task);
    if (item.apelido) aliases.set(String(item.apelido), task.id);
    return task;
  });
  const followUps = [];
  items.forEach((item, i) => {
    const changes = { ...item, titulo: item.titulo ?? '' };
    if (item.depende_de !== undefined) {
      if (!Array.isArray(item.depende_de)) throw new Error('"depende_de" precisa ser uma lista.');
      changes.depende_de = item.depende_de.map((ref) => {
        const id = aliases.get(String(ref)) ?? Number(ref);
        if (!Number.isInteger(id)) throw new Error(`Dependência desconhecida: "${ref}".`);
        return id;
      });
    }
    apply(db, created[i], changes, autor);
  });
  // As regras entram depois, com todas as tarefas do lote já montadas.
  items.forEach((item, i) => {
    if (!item.sem_regras) followUps.push(...applyRules(db, created[i]));
  });
  return [...created, ...followUps];
}

/* ---------- regras ---------- */

const rulesFor = (db, projeto) => (db.regras || []).filter((r) =>
  r.ativa && r.cards.length && (!r.projeto || r.projeto.toLowerCase() === projeto.toLowerCase()));

// Cria os cards que a regra exige depois de uma tarefa, em sequência:
// tarefa → primeiro card → segundo card… Esses cards não disparam regras de novo.
function applyRules(db, task) {
  const added = [];
  for (const rule of rulesFor(db, task.projeto)) {
    let previous = task.id;
    for (const name of rule.cards) {
      const card = blank(db.proximoId++);
      Object.assign(card, {
        // O card leva só o nome dele; a tarefa a que pertence aparece à parte.
        titulo: name.replaceAll('{tarefa}', task.titulo).slice(0, 200),
        criadaPor: task.criadaPor, // o card de regra nasce junto com a tarefa
        projeto: task.projeto, prioridade: task.prioridade, dependeDe: [previous], origem: task.id, sobre: task.titulo, regra: rule.nome,
      });
      db.tarefas.push(card);
      added.push(card);
      previous = card.id;
    }
  }
  return added;
}

// Cria (sem "id") ou altera uma regra. Só altera o que for enviado.
function saveRule(db, input) {
  db.regras ||= [];
  let rule = null;
  if (input.id !== undefined) {
    rule = db.regras.find((r) => r.id === Number(input.id));
    if (!rule) throw new Error(`Não existe regra com id ${input.id}.`);
  }
  const next = rule ? { ...rule } : { nome: '', projeto: '', cards: [], texto: '', ativa: true };
  if (input.nome !== undefined) next.nome = text(input.nome, 80);
  if (input.projeto !== undefined) {
    const name = text(input.projeto, 60);
    next.projeto = name && projectName(db, name);
  }
  if (input.cards !== undefined) {
    if (!Array.isArray(input.cards)) throw new Error('"cards" precisa ser uma lista de nomes.');
    next.cards = input.cards.map((c) => text(c, 120)).filter(Boolean).slice(0, 10);
  }
  if (input.texto !== undefined) next.texto = text(input.texto, 1000);
  if (input.ativa !== undefined) next.ativa = Boolean(input.ativa);
  if (!next.nome) throw new Error('A regra precisa de um nome.');
  if (!next.cards.length && !next.texto) throw new Error('A regra precisa de pelo menos um card automático ou uma orientação escrita.');
  if (rule) return Object.assign(rule, next);
  if (db.regras.length >= 30) throw new Error('Limite de 30 regras.');
  db.proximaRegra = (db.proximaRegra || 0) + 1;
  const created = { id: db.proximaRegra, ...next };
  db.regras.push(created);
  return created;
}

function removeRule(db, id) {
  const rule = (db.regras || []).find((r) => r.id === Number(id));
  if (!rule) throw new Error(`Não existe regra com id ${id}.`);
  db.regras = db.regras.filter((r) => r !== rule);
  return rule;
}

function update(db, id, changes, autor = null) {
  const task = find(db, id);
  apply(db, task, changes, autor);
  return task;
}

function remove(db, id) {
  const task = find(db, id);
  // Os cards que uma regra criou para ela, e que ninguém começou, saem junto.
  const gone = new Set(db.tarefas.filter((t) => t === task || (t.origem === task.id && t.status === 'a_fazer')).map((t) => t.id));
  db.tarefas = db.tarefas.filter((t) => !gone.has(t.id));
  for (const t of db.tarefas) t.dependeDe = t.dependeDe.filter((d) => !gone.has(d));
  return task;
}

// Salva várias posições do mapa de uma vez só.
function setPositions(db, list) {
  if (!Array.isArray(list) || list.length > MAX_TAREFAS) throw new Error('Lista de posições inválida.');
  for (const item of list) {
    const task = db.tarefas.find((t) => t.id === Number(item?.id));
    if (task) apply(db, task, { posicao: { x: item.x, y: item.y } });
  }
  return {};
}

// Ordem dos cards de uma coluna, do primeiro ao último.
function setOrder(db, ids) {
  if (!Array.isArray(ids) || ids.length > MAX_TAREFAS) throw new Error('Lista de ordem inválida.');
  ids.forEach((id, index) => {
    const task = db.tarefas.find((t) => t.id === Number(id));
    if (task) task.ordem = index;
  });
  return {};
}

function resetPositions(db) {
  for (const t of db.tarefas) t.posicao = null;
}

// Traz o conteúdo do modo local (dados\tarefas.json) para uma conta ainda sem tarefas.
// O arquivo vem de fora: cada campo é conferido antes de entrar.
function importData(db, input) {
  if (db.tarefas.length) throw new Error('Esta conta já tem tarefas. Só dá para importar numa conta sem nenhuma.');
  const list = input?.tarefas;
  if (!Array.isArray(list)) throw new Error('Esse arquivo não é o "tarefas.json" do organizador.');
  if (list.length > MAX_TAREFAS) throw new Error(`Limite de ${MAX_TAREFAS} tarefas.`);
  const moment = (v) => (typeof v === 'string' && v.length <= 40 && !isNaN(Date.parse(v)) ? v : null);
  const author = (v) => (v === 'claude' ? 'claude' : null);
  const validId = (v) => Number.isSafeInteger(v) && v > 0 && v < 1e9;
  const array = (v) => (Array.isArray(v) ? v : []);

  // Projetos, regras e grupos entram primeiro, para os nomes ficarem escritos como no arquivo.
  db.meusProjetos = [];
  for (const p of array(input.meusProjetos)) saveProject(db, { nome: p?.nome, principal: Boolean(p?.principal) });

  const ids = new Set();
  db.tarefas = list.map((item) => {
    if (!validId(item?.id) || ids.has(item.id)) throw new Error('O arquivo tem uma tarefa com número inválido ou repetido.');
    ids.add(item.id);
    const task = blank(item.id);
    Object.assign(task, {
      titulo: text(item.titulo, 200) || 'Sem título',
      descricao: text(item.descricao, 4000),
      projeto: text(item.projeto, 60) || 'Geral',
      prioridade: oneOf(item.prioridade, PRIORIDADES, 'Prioridade'),
      prazo: validDate(item.prazo ?? null),
      status: oneOf(item.status, STATUS, 'Status'),
      aguardando: text(item.aguardando, 200),
      passos: steps(item.passos ?? []),
      ordem: Number.isSafeInteger(item.ordem) ? item.ordem : null,
      criadaEm: moment(item.criadaEm) || task.criadaEm,
      concluidaEm: moment(item.concluidaEm),
      iniciadaEm: moment(item.iniciadaEm),
      criadaPor: author(item.criadaPor),
      iniciadaPor: author(item.iniciadaPor),
      concluidaPor: author(item.concluidaPor),
      claudeEstado: ESTADOS_CLAUDE.includes(item.claudeEstado) ? item.claudeEstado : null,
      claudeNota: text(item.claudeNota, 300),
      push: /^[0-9a-f]{7,40}$/.test(item.push) ? item.push : null,
    });
    if (validId(item.origem)) Object.assign(task, { origem: item.origem, sobre: text(item.sobre, 200), regra: text(item.regra, 80) });
    apply(db, task, { posicao: item.posicao ?? null });
    return task;
  });
  // As ligações só entram depois de todas as tarefas existirem; ciclos são recusados.
  list.forEach((item, i) => setDependencies(db, db.tarefas[i], array(item.dependeDe).filter((d) => ids.has(d))));
  db.proximoId = Math.max(0, ...ids, validId(input.proximoId) ? input.proximoId - 1 : 0) + 1;

  db.regras = [];
  db.proximaRegra = 0;
  for (const rule of array(input.regras)) {
    const { nome, projeto, cards, texto, ativa } = rule || {};
    saveRule(db, { nome, projeto, cards, texto, ativa });
  }

  db.grupos = {};
  for (const [project, group] of Object.entries(input.grupos || {}).slice(0, 200)) {
    const name = text(group, 60);
    if (name && project !== '__proto__') db.grupos[text(project, 60).toLowerCase()] = name;
  }
  return { tarefas: db.tarefas.length, regras: db.regras.length };
}

// Acrescenta o que é calculado: quais dependências ainda faltam.
function view(db) {
  const byId = new Map(db.tarefas.map((t) => [t.id, t]));
  return db.tarefas.map((t) => {
    const faltam = t.dependeDe.filter((d) => byId.get(d) && byId.get(d).status !== 'feito');
    const bloqueada = t.status !== 'feito' && (faltam.length > 0 || Boolean(t.aguardando));
    // Cards de regra: o título atual da tarefa de origem (ou o guardado, se ela foi apagada).
    const sobre = t.origem ? byId.get(t.origem)?.titulo || t.sobre || '' : '';
    // Uma conversa do Claude aberta há tempo pode ter gravado no formato antigo ("Testar: tarefa").
    const titulo = t.regra && sobre && t.titulo.endsWith(`: ${sobre}`) ? t.titulo.slice(0, -sobre.length - 2) : t.titulo;
    return { ...t, titulo, sobre, faltam, bloqueada, grupo: groupOf(db, t.projeto) };
  });
}

module.exports = { emptyDb, createMany, update, remove, resetPositions, setPositions, setOrder, view, saveProject, removeProject, saveGroup,saveRule, removeRule, importData };
