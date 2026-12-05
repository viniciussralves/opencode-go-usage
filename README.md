# OpenCode Go Usage

Plugin para o [OpenCode](https://opencode.ai) que mostra o consumo das cotas do plano **OpenCode Go**:

- limite de **5 horas** (rolling);
- limite **semanal**;
- limite **mensal**;
- percentual usado, status (`ok` / `limite atingido`) e horário de reset.

Fonte dos dados: endpoint oficial `https://opencode.ai/inference/go/v1/usage`, consultado pelo servidor do OpenCode com a credencial ativa da integração `opencode-go`. A chave nunca é enviada para a interface, não é gravada em disco pelo plugin e só é usada na chamada para `opencode.ai`.

## Onde aparece

| Superfície | O que mostra |
| --- | --- |
| **OpenCode Desktop** | Pill `Go 16%` acima do composer. Clique para abrir as três barras, atualizar ou abrir o Console. |
| **Comando** | `/quota` no composer ou **OpenCode Go: uso e limites** na paleta de comandos. |
| **TUI** | Indicador no rodapé (`Go 16% · 5h 82% · 7d 32%`). `/go-quota` (alias `/quota`) abre o detalhe. |
| **Agente** | Ferramenta `quota.get`, útil para perguntas como "quanto de cota eu usei?". |
| **RPC** | Método `go-usage.get`, para outros plugins ou clientes. |

## Requisitos

- OpenCode **2.4.x** (V2) com suporte a plugins.
- Conta **OpenCode Go** conectada (`/connect` → OpenCode).

## Instalação

Clone dentro do diretório global de plugins:

```bash
git clone https://github.com/viniciussralves/opencode-go-usage.git \
  ~/.config/opencode/plugins/opencode-go-usage

cd ~/.config/opencode/plugins/opencode-go-usage
npm install
npm run build
```

O bundle `gui-experimental.cjs` já vem commitado. `npm run build` só é necessário se você alterar `src/gui.tsx` ou as dependências compartilhadas.

Garanta que o plugin esteja no `~/.config/opencode/opencode.json`:

```json
{
  "plugins": ["./plugins/opencode-go-usage"]
}
```

Recarregue a janela do OpenCode Desktop (`Cmd+R` no macOS ou `Ctrl+R` no Windows/Linux) ou reinicie o app. O OpenCode também descobre plugins automaticamente em `~/.config/opencode/plugins/`, mas a entrada explícita garante o carregamento da parte GUI no Desktop.

## Uso

- **Desktop**: o pill fica acima do composer. Clique nele para ver o detalhe; use **Atualizar** para forçar uma consulta e **Abrir Console** para o [Console do OpenCode](https://opencode.ai/console/go).
- **Comando**: digite `/quota` no composer.
- **TUI**: o rodapé mostra o resumo; `/go-quota` abre o detalhe.
- **Agente**: peça "quanto de cota eu usei?"; o agente chama `quota.get`.

O servidor mantém um cache de 20 segundos para evitar consultas repetidas. O botão **Atualizar** e a ferramenta `quota.get` forçam uma consulta nova.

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

O plugin normaliza os dados e os expõe via RPC para o Desktop e a TUI. Nenhum segredo é exposto nessa camada.

## Estrutura

```text
.
├── server.ts            # Plugin do servidor: RPC + ferramenta quota.get + fetch da API
├── rpc.ts               # Contrato RPC (go-usage.get)
├── shared.ts            # Tipos e formatação compartilhada
├── tui.tsx              # Plugin da TUI: rodapé + /go-quota
├── src/gui.tsx          # Plugin da GUI do Desktop
├── gui-experimental.cjs # Bundle CJS gerado por `npm run build`
├── vite.config.ts       # Build da GUI
└── package.json
```

## Desenvolvimento

```bash
npm install
npm run build     # gera gui-experimental.cjs na raiz
npm run watch     # rebuild contínuo enquanto edita src/gui.tsx
```

O OpenCode recarrega plugins locais quando os arquivos mudam. Se a GUI não atualizar, recarregue a janela do Desktop.

## Limitações

- O endpoint de uso do Go exige uma conexão OpenCode Go ativa. Sem ela, o plugin mostra `Go —` e a mensagem de erro retornada pelo servidor.
- O endpoint retorna percentuais normalizados da cota do plano; o plugin não converte para dólares porque o limite mensal varia por modelo e plano.
- A API de plugins GUI do Desktop é experimental e pode mudar entre versões do OpenCode.

## Licença

MIT. Veja [LICENSE](LICENSE).
