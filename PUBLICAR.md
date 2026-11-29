# Colocar o organizador online (Vercel)

Depois disso ele abre em qualquer lugar, você entra com o GitHub e o Claude cadastra as tarefas na sua conta.
O que você escrever nas tarefas passa a ficar na internet: não coloque senhas nem dados de outras pessoas.

O plano gratuito da Vercel (Hobby) é voltado a uso pessoal e não comercial. Confira os termos e os limites ao criar a conta.

Rode os comandos no PowerShell, dentro da pasta do organizador:

```powershell
cd "C:\Users\Estevao\Documents\Organizador"
```

As telas da Vercel e do GitHub podem mudar um pouco; os nomes abaixo são os esperados.

## Situação em 29/11/2026
- **Já feito:** passos 1 e 3. O projeto `organizador` está ligado ao repositório `EstevaoTaisonOl/organizador`.
- **Endereço de produção:** https://organizador-six-wine.vercel.app
- **Publicar mudanças:** cada `git push` na branch `main` publica sozinho. Os comandos `vercel --prod` abaixo viram opcionais: no painel, **Deployments → Redeploy** faz o mesmo.
- **Falta:** passos 2, 4, 5 e 6. Até lá, o site responde "O servidor não está configurado".

## 1. Conta e projeto na Vercel
Crie a conta em https://vercel.com (pode entrar com o GitHub). Depois:

```powershell
npx.cmd vercel login
```

(Na primeira vez, o `npx` pergunta se pode baixar o programa oficial da Vercel. Use `npx.cmd`: neste PC o `npx` sozinho é bloqueado pelo Windows.)

```powershell
npx.cmd vercel link
```

Responda que é um projeto novo, com o nome `organizador`, na pasta atual (`./`). Não mude as outras opções.

O arquivo `.vercelignore` impede o envio da pasta `dados`, onde estão suas tarefas e a chave do app local. Não apague esse arquivo.

## 2. Banco de dados (Turso)
No painel da Vercel, abra https://vercel.com/marketplace/tursocloud, instale, crie um banco e **conecte ao projeto `organizador`**.

Em **Settings → Environment Variables** do projeto, confira se apareceram exatamente:
- `TURSO_DATABASE_URL`
- `TURSO_AUTH_TOKEN`

Os mesmos nomes com o prefixo `STORAGE_` também funcionam. As tabelas são criadas sozinhas no primeiro acesso.
Não copie nem cole esses valores em nenhum lugar: a Vercel já os entrega ao site.

## 3. Primeira publicação

```powershell
npx.cmd vercel --prod
```

Anote o endereço **de produção** (o fixo, algo como `https://organizador-algo.vercel.app`; veja em **Domains** no painel).
Use sempre esse. Os endereços de teste, com letras aleatórias, costumam pedir login da Vercel e o Claude não passa por eles.

## 4. Login pelo GitHub
Em https://github.com/settings/apps clique em **Edit** no app que o organizador criou no modo local
(se não existir, crie em https://github.com/settings/apps/new, com **Webhook** desativado e só a permissão **Metadata: Read-only**).

- Em **Callback URL**, adicione (sem apagar a que já existe) o endereço de produção com `/auth/github/callback` no final.
- Copie o **Client ID**.
- Clique em **Generate a new client secret** e deixe a página aberta para copiar.
- Em **Install App**, confira quais repositórios o app enxerga.

## 5. Chaves e quem pode entrar
Em **Settings → Environment Variables** do projeto, adicione para **Production**.
Digite os valores direto no painel; não coloque em arquivos nem mande no chat.

| Nome | Valor |
|---|---|
| `GITHUB_CLIENT_ID` | o Client ID |
| `GITHUB_CLIENT_SECRET` | o client secret (marque como **Sensitive**) |
| `SESSION_SECRET` | um valor aleatório, gerado abaixo (marque como **Sensitive**) |
| `ALLOWED_GITHUB` | seu nome de usuário do GitHub. **Só quem estiver aqui entra.** |
| `FUSO` | opcional; o padrão é `America/Sao_Paulo` |

Para gerar o `SESSION_SECRET`:

```powershell
node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"
```

As chaves só valem depois de publicar de novo:

```powershell
npx.cmd vercel --prod
```

## 6. Usar
1. Abra o endereço de produção e clique em **Entrar com GitHub**.
2. Com a conta ainda vazia, clique em **Trazer as tarefas do meu PC** e escolha `dados\tarefas.json`.
   Vão tarefas, regras, grupos e projetos cadastrados. **Não escolha o `github.json`.**
3. Clique em **Conectar Claude** e siga as instruções.
   No Claude Code é preciso remover antes o MCP local, que tem o mesmo nome.
4. Numa conversa nova do Claude, pergunte: "O que eu tenho pra fazer?"

Depois de trazer as tarefas, use só o online: o local e o online **não sincronizam**.

### Voltar para o modo local no Claude Code

```powershell
claude mcp remove --scope user organizador
```

```powershell
claude mcp add --scope user organizador -- node "C:\Users\Estevao\Documents\Organizador\mcp.js"
```

## Depois
- Mudou algo no código? Rode `npx.cmd vercel --prod` de novo.
- Perdeu o aparelho ou desconfiou de algum acesso? Use **Desconectar todos os Claudes**. Para derrubar também os logins do site, troque o `SESSION_SECRET` e publique de novo.

## Sobre os arquivos
- Vercel: `vercel.json`, `.vercelignore`, `api\index.mjs` e `cloud\turso.mjs`.
- O app do modo online é o `cloud\worker.mjs`.
- `wrangler.jsonc`, `cloud\schema.sql` e `public\_headers` são da opção antiga (Cloudflare) e não são usados pela Vercel.
