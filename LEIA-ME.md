# Organizador

Tem dois modos: **local** (só neste PC, explicado abaixo) e **online com login do GitHub** (veja o `PUBLICAR.md`).
Os dois guardam tarefas separadas.

## Abrir o site
Dê dois cliques em **Abrir Organizador.cmd**. O site abre em http://localhost:4317.
Deixe a janela preta aberta (pode minimizar). Precisa do Node.js instalado.

## Conectar ao Claude Code (uma vez só)
No PowerShell:

```powershell
claude mcp add --scope user organizador -- node "C:\Users\Estevao\Documents\Organizador\mcp.js"
```

Depois abra uma conversa nova. Funciona no Claude Code (terminal e aba Code do app).

Para usar no chat do app Claude para computador: Configurações > Desenvolvedor > Editar configuração,
e acrescente (se já houver outros servidores, coloque só o item `organizador` junto deles):

```json
{
  "mcpServers": {
    "organizador": {
      "command": "node",
      "args": ["C:\\Users\\Estevao\\Documents\\Organizador\\mcp.js"]
    }
  }
}
```

Reinicie o app. O claude.ai no navegador e no celular não acessa este MCP, porque ele roda só neste PC.

## Como falar com o Claude
- "No trabalho tenho que verificar os dados das metas da líder de logística no Axis, e só depois enviar o retorno."
- "O que eu tenho pra fazer hoje?"
- "Terminei de verificar as metas."

O site atualiza sozinho em poucos segundos.

## Projetos do GitHub
Clique em **Entrar com GitHub** no topo. Só na primeira vez o GitHub pede duas confirmações:
criar o seu app (**Create GitHub App**) e escolher os repositórios (**Install**). Depois é um clique.
O app lê só "Metadata" (nomes e dados básicos dos repositórios), não o código.
Também aparecem repositórios públicos de outras pessoas em que você tem commits ou pull requests
(a busca olha os 100 mais recentes de cada). Contribuições em repositórios privados de terceiros
ou de organizações não aparecem.
O token do GitHub não é salvo. A chave do app fica em `dados\github.json`: não compartilhe esse arquivo.

## Meus projetos e projeto principal
Em **Projetos**, no topo, dá para cadastrar à mão um projeto que o GitHub não mostra e marcar um como **principal**.
O Claude usa o principal quando você fala do trabalho sem citar projeto. Um projeto que você citar vale mesmo sem cadastro.

## Regras
No botão **Regras** (ou pedindo ao Claude: "toda tarefa do Axis precisa de teste") você define o que vale sempre.
- **Cards automáticos:** criados em sequência depois de cada tarefa **nova**, no site ou pelo Claude. Tarefas antigas não mudam.
- **Orientação:** um texto que o Claude lê no começo da conversa e ao consultar as regras.
- Ao excluir uma tarefa, os cards de regra dela que ninguém começou saem junto.

## As duas abas
- **Agora:** colunas Fazendo, Pode fazer, Travadas e Feitas hoje. "Antes:" é o que falta; "Libera:" é o que destrava depois.
- **Mapa:** os cards ligados por setas.

## As gosmas
São as do GrockBot (`public\avatars.js` é uma cópia). A cor mostra o projeto.
Se esticando sem parar: em andamento. Olhando para baixo: travada. Dormindo e soltando "z": feita.
Ao concluir (no site ou pelo Claude), a comemoração acontece no próprio card, e o que foi liberado acende.
Clique num card para ver a ficha da tarefa; **Editar tarefa** abre a edição.

## Marca do Claude
Enquanto o Claude trabalha numa tarefa, o card ganha borda laranja girando e a etiqueta "Claude está trabalhando".
Quando ele para, a etiqueta muda e aparece um aviso: azul em "Claude fez uma pergunta" (com a pergunta no card)
ou verde em "Terminou · falta git push". Quem informa é o próprio Claude pelo organizador; se a conversa
for interrompida, o card pode continuar como "trabalhando". Vale em conversas abertas depois desta atualização.
Na janela **Conectar Claude** há um prompt para copiar e ensinar o seu Claude a seguir essas regras.

Pelo Claude, uma tarefa só vira **Feita** com o hash do commit enviado no `git push` (aparece no card).
As exceções são quando você diz que terminou ou quando a tarefa não tem código. O organizador não consulta o Git:
ele exige o hash, mas não confere se o push aconteceu. Pelo site, você conclui quando quiser.
Cards criados pelo Claude têm uma marca d'água. O card também mostra quando foi ele quem iniciou ou concluiu,
e a ficha tem o histórico. O Claude pode iniciar, pausar, concluir, reabrir, editar e excluir tarefas,
além de gerenciar regras e seus projetos. O que foi criado antes dessa novidade não tem marca.

## Claude conectado
O botão fica verde enquanto alguma conversa do Claude está com o organizador aberto (a janela do botão mostra o último uso).
Conversas abertas antes de uma atualização só aparecem depois de reabertas.

## Arrastar na aba Agora
Soltar em **Fazendo** começa, em **Pode fazer** pausa ou reabre, em **Feitas hoje** conclui e em **Travadas** pergunta o que está travando.
Arrastar dentro da coluna muda a ordem. Tarefa que depende de outra não sai de Travadas antes da hora.

## Botão direito
Em um card: abrir, editar, começar, concluir ou excluir. Fora dos cards: nova tarefa.

## Tema
O botão no topo alterna entre claro (padrão) e escuro.

## Grupos maiores
No Mapa, o botão **Grupos** (ou o botão direito no fundo) junta projetos num grupo, como "Trabalho".
O grupo envolve os projetos no mapa e vira um filtro no topo. O Claude também pode criar. Desfazer um grupo não apaga nada.

## No mapa
- Ao mover um card, só ele sai do lugar. Se cair em cima de outro, desliza para o espaço livre mais próximo.
- Arraste no fundo para selecionar vários cards; arraste um deles para mover todos.
- **Ctrl + clique** marca ou desmarca, **Ctrl + A** seleciona tudo e **Esc** limpa.
- **Botão direito**, botão do meio ou **Espaço + arrastar** movem a tela. A rodinha dá zoom.
- **Seta pontilhada:** ainda falta concluir a tarefa de origem. **Verde:** já liberou.
- Clique num card para editar; arraste para mudar de lugar.
- Puxe a bolinha da direita de um card até o card que vem **depois** dele.
- **Reorganizar** volta tudo para a organização automática.

## Seus dados
Ficam em `dados\tarefas.json`, neste computador (a versão anterior fica em `tarefas.json.bak`).
