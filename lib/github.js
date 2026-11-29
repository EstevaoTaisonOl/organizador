// Lê os repositórios da conta para usar como projetos. Só nomes e dados básicos.
async function get(token, path) {
  const res = await fetch(`https://api.github.com${path}`, {
    headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'User-Agent': 'organizador' },
  });
  if (!res.ok) throw Object.assign(new Error(`O GitHub respondeu ${res.status} ao buscar os projetos.`), { status: res.status });
  return res.json();
}

async function pages(token, path, pick) {
  const all = [];
  for (let page = 1; page <= 5; page++) {
    const items = pick(await get(token, `${path}${path.includes('?') ? '&' : '?'}per_page=100&page=${page}`));
    all.push(...items);
    if (items.length < 100) break;
  }
  return all;
}

// Repositórios de outras pessoas em que a conta tem pull requests ou commits.
// A busca do GitHub não exige permissão extra, mas só alcança o que é público
// (ou onde o app está instalado) e os resultados mais recentes.
async function fetchContributed(token) {
  const { login } = await get(token, '/user');
  const author = encodeURIComponent(`author:${login}`);
  const searches = [
    async () => (await get(token, `/search/issues?q=${author}+is%3Apr&sort=updated&per_page=100`)).items.map((item) => {
      const [dono, nome] = item.repository_url.split('/').slice(-2);
      return { name: nome, owner: { login: dono }, pushed_at: item.updated_at };
    }),
    async () => (await get(token, `/search/commits?q=${author}&sort=author-date&per_page=100`)).items.map((item) => (
      { ...item.repository, pushed_at: item.commit.author.date })),
  ];
  // Se uma busca falhar (limite de uso, por exemplo), o resto continua valendo.
  const results = await Promise.allSettled(searches.map((search) => search()));
  return results.flatMap((r) => (r.status === 'fulfilled' ? r.value : []));
}

async function fetchRepos(token) {
  let repos;
  try {
    // GitHub App: devolve os repositórios em que o app foi instalado.
    const installations = await pages(token, '/user/installations', (body) => body.installations);
    repos = [];
    for (const { id } of installations) {
      repos.push(...await pages(token, `/user/installations/${id}/repositories`, (body) => body.repositories));
    }
  } catch (err) {
    if (err.status !== 403) throw err;
    // OAuth App comum, sem permissões extras: só os repositórios públicos.
    repos = await pages(token, '/user/repos?sort=pushed', (body) => body);
  }
  const newestFirst = (list) => list.sort((a, b) => String(b.pushed_at).localeCompare(String(a.pushed_at)));
  const format = (r, contribuiu) => ({
    nome: String(r.name).slice(0, 60),
    dono: String(r.owner?.login || ''),
    descricao: String(r.description || '').slice(0, 200),
    privado: Boolean(r.private),
    contribuiu,
  });
  // O projeto é identificado pelo nome: os seus vêm primeiro e nomes repetidos aparecem uma vez.
  const byName = new Map();
  for (const r of [...newestFirst(repos).map((x) => format(x, false)), ...newestFirst(await fetchContributed(token)).map((x) => format(x, true))]) {
    const key = r.nome.toLowerCase();
    if (!byName.has(key)) byName.set(key, r);
  }
  return [...byName.values()];
}

module.exports = { get, fetchRepos };
