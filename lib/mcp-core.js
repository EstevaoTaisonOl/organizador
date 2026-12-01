// As ferramentas que o Claude usa. Servem ao MCP local (mcp.js) e ao online (cloud/worker.mjs).
const AUTOR = 'claude';

const campos = {
  titulo: { type: 'string', description: 'Título curto, começando com um verbo.' },
  descricao: { type: 'string', description: 'Detalhes e contexto.' },
  projeto: { type: 'string', description: 'De qual projeto é a tarefa. Se a conversa é sobre um projeto de código, use o nome do repositório ou da pasta (ex.: "GrockBot"). Senão, a área (ex.: "Trabalho", "Casa"). Se o usuário disser o nome do projeto (ex.: "é no Axis"), use-o direto, mesmo que não esteja em nenhuma lista nem no GitHub: não peça confirmação. Se ele falar do trabalho sem citar projeto e houver um projeto principal, use o principal. Reaproveite os nomes que já existem; só pergunte se não der para saber.' },
  prioridade: { type: 'string', enum: ['alta', 'media', 'baixa'] },
  prazo: { type: 'string', description: 'Data AAAA-MM-DD. Use "" para remover. Só preencha se o usuário indicar prazo.' },
  status: { type: 'string', enum: ['a_fazer', 'fazendo', 'feito'] },
  push: { type: 'string', description: 'Obrigatório para status "feito" quando há código: hash do commit já enviado com git push. Confira que o push deu certo antes; nunca invente o hash.' },
  sem_push: { type: 'string', enum: ['usuario_terminou', 'sem_codigo'], description: 'Só para concluir sem push: "usuario_terminou" se o próprio usuário disse que terminou; "sem_codigo" se a tarefa não mexe em código. Código seu ainda sem push não se encaixa em nenhum dos dois.' },
  aguardando: { type: 'string', description: 'De quem ou do que a tarefa está esperando, se for algo externo. "" quando liberar.' },
  passos: {
    type: 'array',
    description: 'Checklist da tarefa. Ao atualizar, a lista enviada substitui a anterior.',
    items: {
      type: 'object',
      properties: { texto: { type: 'string' }, feito: { type: 'boolean' } },
      required: ['texto'],
    },
  },
};

const tools = [
  {
    name: 'adicionar_tarefas',
    description: 'Cadastra uma ou mais tarefas no organizador do usuário. Antes, use listar_tarefas para não duplicar e para reaproveitar nomes de projeto. Sempre informe o projeto. Se uma tarefa só pode começar depois de outra, ligue com depende_de (vira uma seta no mapa). Não invente prazos, passos ou dependências que o usuário não disse. Os cards exigidos pelas regras (como teste ou registro) são criados automaticamente pelo organizador: NÃO os cadastre você mesmo.',
    inputSchema: {
      type: 'object',
      properties: {
        tarefas: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              ...campos,
              apelido: { type: 'string', description: 'Nome temporário para outra tarefa deste mesmo envio citar em depende_de.' },
              depende_de: { type: 'array', items: { type: ['integer', 'string'] }, description: 'Ids existentes ou apelidos deste envio.' },
              sem_regras: { type: 'boolean', description: 'true só se o usuário pedir para esta tarefa não gerar os cards das regras.' },
            },
            required: ['titulo', 'projeto'],
          },
        },
      },
      required: ['tarefas'],
    },
  },
  {
    name: 'listar_regras',
    description: 'Lista as regras do organizador (as automáticas e as orientações escritas). Consulte antes de cadastrar tarefas e antes de criar ou alterar uma regra.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'salvar_regra',
    description: 'Cria uma regra (sem id) ou altera uma existente (com id; envie só o que muda). Use quando o usuário pedir algo que vale sempre ("toda tarefa precisa de teste", "regra da empresa"). Se você notar um padrão, sugira a regra e só crie depois que ele concordar. Os "cards" são criados automaticamente pelo organizador depois de cada tarefa nova, na ordem da lista.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'integer' },
        nome: { type: 'string', description: 'Nome curto da regra.' },
        projeto: { type: 'string', description: 'Projeto em que a regra vale. "" vale para todos.' },
        cards: { type: 'array', items: { type: 'string' }, description: 'Cards criados depois de cada tarefa, em ordem. Ex.: ["Testar", "Registrar em protocolo"]. Cada card leva só esse nome; o organizador mostra à parte a qual tarefa ele pertence.' },
        texto: { type: 'string', description: 'Orientação escrita para você seguir ao cadastrar ou atualizar tarefas.' },
        ativa: { type: 'boolean' },
      },
    },
  },
  {
    name: 'excluir_regra',
    description: 'Apaga uma regra. Use só se o usuário pedir. Cards que ela já criou continuam. Para pausar, use salvar_regra com ativa false.',
    inputSchema: { type: 'object', properties: { id: { type: 'integer' } }, required: ['id'] },
  },
  {
    name: 'listar_projetos',
    description: 'Lista os repositórios do GitHub do usuário e os projetos já usados nas tarefas. Use antes de cadastrar, para escrever o nome do projeto exatamente igual.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'salvar_projeto',
    description: 'Cadastra um projeto do usuário, define qual é o principal ou tira da lista (remover: true; as tarefas continuam). Use só quando ele pedir.',
    inputSchema: {
      type: 'object',
      properties: { nome: { type: 'string' }, principal: { type: 'boolean' }, remover: { type: 'boolean' } },
      required: ['nome'],
    },
  },
  {
    name: 'salvar_grupo',
    description: 'Junta projetos num grupo maior (ex.: "Trabalho"), que envolve eles no mapa. A lista substitui a do grupo; lista vazia desfaz. Use só quando o usuário pedir.',
    inputSchema: {
      type: 'object',
      properties: { nome: { type: 'string' }, projetos: { type: 'array', items: { type: 'string' } } },
      required: ['nome', 'projetos'],
    },
  },
  {
    name: 'listar_tarefas',
    description: 'Lista resumida das tarefas, com id, status e o que está bloqueado. Use para responder "o que falta fazer?" e para achar o id. Descrição e passos só vêm quando você passa o "id": faça isso antes de alterar os passos de uma tarefa, porque a lista enviada substitui a anterior.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'integer', description: 'Mostra só esta tarefa, com todos os detalhes.' },
        incluir_feitas: { type: 'boolean', description: 'Padrão: false.' },
        projeto: { type: 'string' },
      },
    },
  },
  {
    name: 'atualizar_tarefa',
    description: 'Altera uma tarefa. Você pode iniciar (status "fazendo"), pausar ou reabrir ("a_fazer") e concluir ("feito"), marcar passos e mudar título, projeto, prazo, prioridade ou dependências. Envie só o que muda. Se você mesmo vai fazer uma tarefa da lista nesta conversa, inicie antes de começar e conclua só depois de realmente terminar e fazer o git push; nunca conclua um teste ou registro que não foi feito. O site mostra que foi você.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'integer' },
        ...campos,
        estado_claude: { type: 'string', enum: ['trabalhando', 'pergunta', 'terminou'], description: 'Aparece no card de uma tarefa "fazendo" em que você trabalha. Antes de encerrar sua resposta, atualize: "pergunta" se vai esperar uma resposta ou autorização do usuário; "terminou" se acabou o trabalho mas falta o git push. Ao voltar a trabalhar, "trabalhando".' },
        nota_claude: { type: 'string', description: 'Com "pergunta": a pergunta, curta (obrigatório). Com "terminou": resumo curto do que falta.' },
        depende_de: { type: 'array', items: { type: 'integer' }, description: 'Substitui a lista de dependências.' },
      },
      required: ['id'],
    },
  },
  {
    name: 'excluir_tarefa',
    description: 'Apaga uma tarefa de vez. Use só se o usuário pedir para apagar; se ele terminou a tarefa, use atualizar_tarefa com status "feito".',
    inputSchema: { type: 'object', properties: { id: { type: 'integer' } }, required: ['id'] },
  },
];

function describe(t, today) {
  const nomes = { a_fazer: 'a fazer', fazendo: 'fazendo', feito: 'feito' };
  let out = `#${t.id} [${nomes[t.status]}] ${t.titulo} (${t.projeto}, prioridade ${t.prioridade}`;
  if (t.prazo) out += `, prazo ${t.prazo}${t.status !== 'feito' && t.prazo < today ? ' ATRASADA' : ''}`;
  out += ')';
  if (t.regra) out += `\n  criado automaticamente pela regra "${t.regra}", referente à tarefa #${t.origem} "${t.sobre}"`;
  if (t.faltam?.length) out += `\n  bloqueada: falta concluir ${t.faltam.map((i) => '#' + i).join(', ')}`;
  if (t.aguardando && t.status !== 'feito') out += `\n  aguardando: ${t.aguardando}`;
  if (t.dependeDe.length) out += `\n  depende de: ${t.dependeDe.map((i) => '#' + i).join(', ')}`;
  if (t.descricao) out += `\n  descrição: ${t.descricao}`;
  for (const s of t.passos) out += `\n  [${s.feito ? 'x' : ' '}] ${s.texto}`;
  return out;
}

/* ---------- lista resumida (economiza tokens) ---------- */

const LEGENDA = '▶ fazendo, ✓ feita, sem marca: a fazer. "→" são cards de regra em sequência: cada um espera o anterior.';
const MARCA = { a_fazer: '', fazendo: '▶ ', feito: '✓ ' };

// Só o que foge do normal aparece. "parent" evita repetir a prioridade herdada.
function extras(t, today, { inChain = false, parent = null } = {}) {
  const out = [];
  if (t.prioridade !== (parent?.prioridade || 'media')) out.push(`prioridade ${t.prioridade}`);
  if (t.prazo) out.push(`prazo ${t.prazo}${t.status !== 'feito' && t.prazo < today ? ' ATRASADA' : ''}`);
  if (!inChain && t.faltam?.length) out.push(`espera ${t.faltam.map((i) => '#' + i).join(' ')}`);
  if (t.aguardando && t.status !== 'feito') out.push(`aguardando: ${t.aguardando}`);
  if (t.status === 'fazendo' && ['pergunta', 'terminou'].includes(t.claudeEstado)) {
    out.push(`${t.claudeEstado === 'pergunta' ? 'você perguntou' : 'terminada, falta git push'}${t.claudeNota ? `: ${t.claudeNota}` : ''}`);
  }
  if (t.passos.length) out.push(`passos ${t.passos.filter((s) => s.feito).length}/${t.passos.length}`);
  if (t.descricao) out.push('tem descrição');
  return out.length ? ` [${out.join('; ')}]` : '';
}

const short = (t, today, options) => `${MARCA[t.status]}#${t.id} ${t.titulo}${extras(t, today, options)}`;

// Agrupa por projeto; os cards de regra de uma tarefa viram uma linha só.
function summary(tasks, all, today) {
  const byId = new Map(all.map((t) => [t.id, t]));
  // Entra na sequência só quem segue a ordem original: depende da tarefa ou do card anterior dela.
  const inChain = (t) => Boolean(t.regra) && t.dependeDe.length === 1 &&
    (t.dependeDe[0] === t.origem || byId.get(t.dependeDe[0])?.origem === t.origem);
  const projects = new Map();
  for (const t of tasks) {
    if (!projects.has(t.projeto)) projects.set(t.projeto, { plain: [], chains: new Map() });
    const group = projects.get(t.projeto);
    if (!inChain(t)) group.plain.push(t);
    else group.chains.set(t.origem, [...(group.chains.get(t.origem) || []), t]);
  }

  const lines = [];
  for (const [name, { plain, chains }] of projects) {
    const area = all.find((t) => t.projeto === name)?.grupo;
    lines.push(`## ${area ? `${area} / ` : ''}${name}`);
    const chainLine = (origin) => {
      let text = '';
      let previous = null;
      for (const card of chains.get(origin).sort((a, b) => a.id - b.id)) {
        // O primeiro card mostrado precisa dizer se ainda espera alguém que não está na linha.
        const first = previous === null || card.dependeDe[0] !== previous;
        const waits = first && card.dependeDe[0] !== origin && card.faltam?.length ? ` (espera #${card.faltam.join(' #')})` : '';
        text += ` → ${short(card, today, { inChain: true, parent: byId.get(origin) })}${waits}`;
        previous = card.id;
      }
      return text;
    };
    for (const t of plain) {
      lines.push(short(t, today));
      if (chains.has(t.id)) {
        lines.push(` ${chainLine(t.id)}`);
        chains.delete(t.id);
      }
    }
    // Cards cuja tarefa de origem não está na lista (por exemplo, já concluída).
    for (const [origin, cards] of chains) {
      const parent = byId.get(origin);
      const state = parent ? { a_fazer: 'a fazer', fazendo: 'fazendo', feito: 'feita' }[parent.status] : 'apagada';
      lines.push(`de #${origin} "${cards[0].sobre}" (${state}):${chainLine(origin)}`);
    }
  }
  return lines.join('\n');
}

function describeRule(r) {
  let out = `Regra ${r.id}${r.ativa ? '' : ' (pausada)'}: ${r.nome} — ${r.projeto ? `projeto ${r.projeto}` : 'todos os projetos'}`;
  if (r.cards.length) out += `\n  depois de cada tarefa nova, cria em sequência: ${r.cards.join(' → ')}`;
  if (r.texto) out += `\n  orientação: ${r.texto}`;
  return out;
}

// "store" tem list/createMany/update/remove, síncronos (arquivo) ou assíncronos (banco).
async function call(name, args, store, today) {
  if (name === 'adicionar_tarefas') {
    // Tudo que passa pelo MCP fica marcado como feito pelo Claude.
    const ids = new Set((await store.createMany(args.tarefas, AUTOR)).map((t) => t.id));
    const all = await store.list();
    return `Cadastrado (→ = criados pela regra):\n${summary(all.filter((t) => ids.has(t.id)), all, today)}`;
  }
  if (name === 'listar_regras') {
    const rules = await store.rules();
    return rules.length ? rules.map(describeRule).join('\n') : 'Nenhuma regra cadastrada.';
  }
  if (name === 'salvar_regra') return `Regra salva (vale para as próximas tarefas):\n${describeRule(await store.saveRule(args))}`;
  if (name === 'excluir_regra') return `Regra excluída: ${(await store.removeRule(args.id)).nome}`;
  if (name === 'listar_projetos') {
    const github = await store.github();
    const used = [...new Set((await store.list()).map((t) => t.projeto))];
    const repos = github?.projetos.map((r) => `- ${r.nome}${r.descricao ? `: ${r.descricao}` : ''}`) || [];
    const mine = (await store.projects()).map((p) => `- ${p.nome}${p.principal ? ' (PRINCIPAL: o projeto do dia a dia no trabalho)' : ''}`);
    return [
      mine.length ? `Projetos cadastrados pelo usuário:\n${mine.join('\n')}` : 'Nenhum projeto cadastrado à mão.',
      repos.length ? `Repositórios do GitHub:\n${repos.join('\n')}` : 'Os projetos do GitHub ainda não foram importados (botão no site).',
      `Projetos já usados nas tarefas: ${used.join(', ') || 'nenhum'}`,
    ].join('\n\n');
  }
  if (name === 'salvar_projeto') {
    if (args.remover) {
      const found = (await store.projects()).find((p) => p.nome.toLowerCase() === String(args.nome).toLowerCase());
      if (!found) throw new Error(`"${args.nome}" não está nos projetos cadastrados.`);
      await store.removeProject(found.nome);
      return `Projeto tirado da lista: ${found.nome} (as tarefas continuam).`;
    }
    const saved = await store.saveProject({ nome: args.nome, principal: args.principal });
    return `Projeto salvo: ${saved.nome}${saved.principal ? ' (principal)' : ''}`;
  }
  if (name === 'salvar_grupo') {
    const saved = await store.saveGroup({ nome: args.nome, projetos: args.projetos });
    return saved.projetos.length ? `Grupo ${saved.nome}: ${saved.projetos.join(', ')}` : `Grupo desfeito: ${saved.nome}`;
  }
  if (name === 'listar_tarefas') {
    const all = await store.list();
    if (args.id !== undefined) {
      const one = all.find((t) => t.id === Number(args.id));
      if (!one) throw new Error(`Não existe tarefa com id ${args.id}.`);
      return `Hoje é ${today}.\n${describe(one, today)}`;
    }
    const tasks = all.filter((t) =>
      (args.incluir_feitas || t.status !== 'feito') &&
      (!args.projeto || t.projeto.toLowerCase() === String(args.projeto).toLowerCase()));
    return `Hoje é ${today}.\n${tasks.length ? `${LEGENDA}\n${summary(tasks, all, today)}` : 'Nenhuma tarefa.'}`;
  }
  if (name === 'atualizar_tarefa') {
    const { id, ...changes } = args;
    delete changes.posicao;
    const blockedBefore = new Set((await store.list()).filter((t) => t.bloqueada).map((t) => t.id));
    await store.update(id, changes, AUTOR);
    const all = await store.list();
    const task = all.find((t) => t.id === Number(id));
    const freed = all.filter((t) => blockedBefore.has(t.id) && !t.bloqueada && t.status !== 'feito' && t.id !== task.id);
    const estado = { a_fazer: 'a fazer', fazendo: 'fazendo', feito: 'feita' }[task.status];
    return `Atualizado (${estado}): ${short(task, today)} · ${task.projeto}` +
      (freed.length ? `\nLiberou: ${freed.map((t) => `#${t.id} ${t.titulo}`).join(', ')}` : '');
  }
  if (name === 'excluir_tarefa') {
    return `Excluída: ${(await store.remove(args.id)).titulo}`;
  }
  throw new Error(`Ferramenta desconhecida: ${name}`);
}

// Responde uma mensagem JSON-RPC. Devolve null quando é notificação (sem resposta).
async function handle(request, store, today) {
  if (!request || typeof request !== 'object' || Array.isArray(request)) {
    return { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Pedido inválido' } };
  }
  const { id, method, params = {} } = request;
  if (id === undefined) return null;
  const reply = (body) => ({ jsonrpc: '2.0', id, ...body });

  if (method === 'initialize') {
    // O Claude já começa a conversa sabendo qual é o projeto principal.
    const main = (await store.projects()).find((p) => p.principal);
    const about = main ? ` O projeto principal dele é "${main.nome}" (o do trabalho, em que mexe todo dia): quando falar do trabalho sem citar projeto, use esse.` : '';
    const rules = (await store.rules()).filter((r) => r.ativa);
    const ruleNotes = rules.length ? `\nRegras do usuário (siga as orientações; os cards são automáticos):\n${rules.map(describeRule).join('\n')}` : '';
    return reply({ result: {
      protocolVersion: params.protocolVersion || '2025-06-18',
      capabilities: { tools: {} },
      serverInfo: { name: 'organizador', version: '1.1.0' },
      instructions: 'Organizador de tarefas do usuário. Quando ele contar o que precisa fazer, cadastre aqui, sempre dizendo de qual projeto é. Um projeto citado por ele vale mesmo que não esteja em nenhuma lista. Quando disser que terminou algo, marque como feito. Você também pode iniciar, pausar, concluir e reabrir tarefas.'
        + ' Quando você mesmo trabalhar numa tarefa: inicie-a ("fazendo") antes de começar; antes de encerrar a resposta, informe em estado_claude se parou com uma "pergunta" ou se "terminou" e falta o git push; ao retomar, volte para "trabalhando".'
        + ' Tarefa com código só é "feito" depois do git push, com o hash em "push". Isso não autoriza fazer push sem o usuário permitir.' + about + ruleNotes,
    } });
  }
  if (method === 'ping') return reply({ result: {} });
  if (method === 'tools/list') return reply({ result: { tools } });
  if (method === 'tools/call') {
    try {
      const text = await call(params.name, params.arguments || {}, store, today);
      return reply({ result: { content: [{ type: 'text', text }] } });
    } catch (err) {
      return reply({ result: { content: [{ type: 'text', text: `Erro: ${err.message}` }], isError: true } });
    }
  }
  return reply({ error: { code: -32601, message: `Método não suportado: ${method}` } });
}

module.exports = { handle };
