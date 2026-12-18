# OpenCode Go Usage

Plugin para o [OpenCode](https://opencode.ai) que mostra o consumo das cotas do plano **OpenCode Go**:

- limite de **5 horas** (rolling);
- limite **semanal**;
- limite **mensal**;
- percentual usado, status (`ok` / `limite atingido`), horário de reset e vencimento da assinatura;
- seção **Free (hoje)** com contagem local de chamadas aos modelos gratuitos e reset diário (00:00 UTC).

Fonte dos dados: endpoint oficial `https://opencode.ai/inference/go/v1/usage`, consultado pelo servidor do OpenCode com a credencial ativa da integração `opencode-go`. A chave nunca é enviada para a interface, não é gravada em disco pelo plugin e só é usada na chamada para `opencode.ai`.

## Onde aparece

| Superfície | O que mostra |
| --- | --- |
| **OpenCode Desktop** | Pill `Go 16%` (maior percentual entre 5h, semana e mês) acima do composer. Clique para abrir as três barras, o vencimento da assinatura, a seção **Free (hoje)**, atualizar ou abrir o Console. |
| **Comando** | `/quota` no composer ou **OpenCode Go: uso e limites** na paleta de comandos. |
| **TUI** | Indicador no rodapé (`Go 16% · 5h 82% · 7d 32%`). `/go-quota` (alias `/quota`) abre o detalhe, incluindo o vencimento da assinatura e o uso free local. |
| **Agente** | Ferramenta `quota.get`, útil para perguntas como "quanto de cota eu usei?". |
| **RPC** | Método `go-usage.get`, para outros plugins ou clientes. |

## Requisitos

- OpenCode **2.6.x** (V2) com suporte a plugins GUI (`plugin.toml`, contrato 1.15+).
- Conta **OpenCode Go** conectada (`/connect` → OpenCode).

## Instalação

Clone dentro do diretório global de plugins:

```bash
git clone https://github.com/viniciussralves/opencode-go-usage.git \
  ~/.config/opencode/plugins/opencode-go-usage

cd ~/.config/opencode/plugins/opencode-go-usage
npm install
```

A parte GUI é um plugin Psychoscript carregado diretamente de `gui/plugin.toml`; não há etapa de build nem bundle `.cjs`.

Garanta que o plugin esteja no `~/.config/opencode/opencode.json`:

```json
{
  "plugins": ["./plugins/opencode-go-usage"]
}
```

Recarregue a janela do OpenCode Desktop (`Cmd+R` no macOS ou `Ctrl+R` no Windows/Linux) ou reinicie o app. O OpenCode também descobre plugins automaticamente em `~/.config/opencode/plugins/`, mas a entrada explícita garante o carregamento da parte GUI no Desktop.

## Uso

- **Desktop**: o pill fica acima do composer. Clique nele para ver o detalhe, a data de vencimento da assinatura, o botão **Atualizar** e **Abrir Console** para o [Console do OpenCode](https://opencode.ai/console/go).
- **Comando**: digite `/quota` no composer.
- **TUI**: o rodapé mostra o resumo; `/go-quota` abre o detalhe (incluindo o vencimento da assinatura).
- **Agente**: peça "quanto de cota eu usei?"; o agente chama `quota.get`.

O servidor mantém um cache de 20 segundos para a consulta de cota (inclusive respostas de erro) e um cache separado de 65 segundos para a varredura de uso free, um pouco acima do intervalo de polling de 60 s do Desktop e da TUI. O botão **Atualizar**, `/go-quota` e a ferramenta `quota.get` forçam uma consulta e uma varredura novas.

## Como funciona

O servidor resolve a credencial ativa da integração `opencode-go` com `ctx.integration.connection.active()` / `resolve()` e faz:

```http
GET https://opencode.ai/inference/go/v1/usage
Authorization: Bearer <credencial>
User-Agent: opencode-go-usage/1.0
```

A resposta do endpoint contém os medidores `rolling`, `weekly` e `monthly`:

```json
{
  "usage": {
    "rolling": { "status": "ok", "percent": 30, "resetsAt": "2026-11-21T15:00:00.000Z" },
    "weekly":  { "status": "ok", "percent": 50, "resetsAt": "2026-11-23T00:00:00.000Z" },
    "monthly": { "status": "ok", "percent": 20, "resetsAt": "2026-12-01T00:00:00.000Z" }
  }
}
```

O plugin normaliza os dados e os expõe via RPC para o Desktop e a TUI. O Desktop usa `Server.RpcAsync("go-usage", "get", ...)` (capacidade `server-write`) e monta o pill, o popover e o diálogo com os nós `ui.*` do Psychoscript. Nenhum segredo é exposto nessas camadas.

## Estrutura

```text
.
├── server.ts            # Plugin do servidor: RPC + ferramenta quota.get + cache + fetch da API
├── free.ts              # Contagem local de uso free e detecção de limite
├── rpc.ts               # Contrato RPC (go-usage.get)
├── shared.ts            # Tipos e formatação compartilhada
├── tui.tsx              # Plugin da TUI: rodapé + /go-quota
├── gui/
│   ├── plugin.toml      # Manifesto do plugin GUI (Desktop, Psychoscript)
│   ├── init.js          # Pill, popover, diálogo e comando /quota
│   ├── format.js        # Formatação de percentual, reset e status
│   └── locales/
│       ├── en.json
│       └── br.json      # Português do Brasil (locale "br" do OpenCode)
└── package.json
```

## Desenvolvimento

Não há build: o OpenCode carrega `server.ts`, `tui.tsx` e `gui/init.js` diretamente. Após editar, recarregue o plugin em **Settings › Extensions › Plugins** (ou `Cmd+R` no Desktop); o servidor também recarrega plugins locais quando os arquivos mudam.

Para validar o contrato RPC enquanto o servidor roda:

```bash
opencode api post /api/rpc/go-usage/get --data '{"input":{"refresh":true}}'
```

Os testes unitários usam o runner nativo do Node (Node 24+):

```bash
npm test
```

## Limitações

- O endpoint de uso do Go exige uma conexão OpenCode Go ativa. Sem ela, o plugin mostra `Go —` e a mensagem de erro retornada pelo servidor; a seção **Free (hoje)** continua aparecendo.
- O OpenCode não expõe endpoint de cota do free. O plugin mostra uma **contagem local** das requisições aos modelos `opencode` gratuitos desde 00:00 UTC, o próximo reset nesse horário e se uma sessão recente recebeu recusa de limite free (`provider.free-limit` ou `provider.go-active`, esta última usada pelo Console quando o workspace tem OpenCode Go ativo). A contagem não inclui outros clientes/dispositivos e o limite diário não é divulgado pelo OpenCode.
- A contagem free soma mensagens `assistant` em modelos gratuitos do provider `opencode` (inclusive em sessões filhas de subagentes), exceto as recusas de limite; mensagens abortadas ou com outros erros entram como chamada. Em sessões forkadas, as mensagens copiadas do pai não são recontadas.
- Em uma sessão compactada durante o dia, `session.context` devolve apenas a janela a partir da última compactação; chamadas free feitas antes da compactação não entram na contagem.
- A varredura considera no máximo as **50 sessões atualizadas mais recentemente** no dia (sessões filhas de subagentes contam nesse limite). Com mais de 50 sessões atualizadas no dia, a contagem pode ficar menor que o real.
- O endpoint retorna percentuais normalizados da cota do plano; o plugin não converte para dólares porque o limite mensal varia por modelo e plano.
- O vencimento da assinatura é derivado do reset do limite mensal (`monthly.resetsAt`), que acompanha o ciclo de cobrança. Em planos de 3, 6 ou 12 meses, o endpoint não informa o fim do termo contratado, apenas o reset mensal da cota.
- A API de plugins GUI do Desktop é experimental e pode mudar entre versões do OpenCode; o formato antigo baseado em bundle `.cjs` não é mais carregado pelo Desktop.

## Licença

MIT. Veja [LICENSE](LICENSE).
