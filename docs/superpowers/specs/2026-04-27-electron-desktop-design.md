---
title: GTM OS Desktop (Electron) — Design
status: DRAFT (in-progress brainstorming)
created: 2026-04-27
last_updated: 2026-04-27
scale: LARGE
phase: PREVC Planning (paused mid-brainstorming after Section 1/5)
---

# GTM OS Desktop (Electron) — Design

> **Status:** Rascunho em progresso. Brainstorming pausado após apresentação da Seção 1 de 5. Aprovações de seção ainda pendentes para continuar até gerar plano de implementação.

## Decisões já tomadas

### Escopo de público
- **Uso pessoal apenas** (single user — você).
- Pode assumir Claude CLI já instalado e logado.
- Pode assumir Docker disponível para Firecrawl.
- Supabase **cloud** continua (sem migração para SQLite local).

### Motivações
- **A) Conveniência de janela** — app dedicado com atalho/ícone, sem precisar de terminal aberto + tab no navegador.
- **C) Agente em background** — fechar a janela e o pipeline LangGraph continuar rodando, com notificação OS quando terminar.

### OS targets
- **Linux apenas por agora**, especificamente `.deb` para Pop!_OS.
- Multi-platform (macOS, Windows) **deferido** — reconsiderar depois de validar conceito.

### Approach selecionada
**Approach 2 — Production embed**: Electron main process spawna Next.js production server (`next build` com `output: 'standalone'`) como child_process. BrowserWindow aponta para `http://localhost:<porta-aleatória>`. Background daemon "grátis" porque o Next.js server vive no main process, não no renderer.

Approaches descartadas:
- **Approach 1 (thin wrapper)** — descartada porque viola motivação C (agente morre quando dev server cai).
- **Approach 3 (two-process split com daemon separado)** — descartada por YAGNI severo no escopo pessoal; reconsiderar se algum dia for distribuição pública.

### Arquitetura de alto nível

```
┌─ Electron Main Process (PID 1) ──────────────────────────────────┐
│  • Bootstrapping, single-instance lock, IPC, tray, notifications │
│  • Owns: BrowserWindow, child_process Next.js, Realtime listener │
│  ├─→ child_process: Next.js Standalone Server (PID 2)            │
│  │     • next build com output:'standalone'                       │
│  │     • Roda LangGraph + Playwright + Claude CLI subprocess     │
│  │     • Escuta em http://localhost:<porta-aleatória>            │
│  └─→ BrowserWindow (renderer)                                     │
│        • Carrega http://localhost:<porta>                         │
│        • Pode fechar/reabrir sem afetar PID 1 ou PID 2           │
└──────────────────────────────────────────────────────────────────┘
```

### Reuso (parte do app que não muda)

- 100% do app Next.js existente
- `src/lib/claude-cli.ts` — subprocess wrapper continua igual
- `src/lib/linkedin-playwright.ts` + `~/.gtm-agent/linkedin-browser/` — caminho persistente continua
- Toda lógica LangGraph (`src/lib/agent/**`)
- Supabase auth (com ajuste para OAuth callback via custom protocol — ver Seção 3 quando retomarmos)
- Estrutura de tabelas: `agent_runs.log` já é a fonte da verdade que vamos usar para resumir runs em background

### Componentes novos a criar

- `electron/main.ts` — bootstrapping, single-instance lock, lifecycle do server, handlers IPC
- `electron/tray.ts` — ícone tray (status de runs ativas, clique reabre janela)
- `electron/notifications.ts` — Electron Notification API; trigger via Supabase Realtime listener em `agent_runs.status`
- `electron/preload.ts` — bridge segura entre renderer e main (contextIsolation + IPC tipado)
- `electron-builder.json` — config `.deb` com Pop!_OS target
- `next.config.js` — adicionar `output: 'standalone'`
- Endpoint `/api/health` (novo, trivial) para health check no startup
- Refactor pequeno em handlers SSE (`/api/prospect/route.ts` etc) — tornar `controller.enqueue` tolerante a stream fechado

---

## Seção 1/5 — Modelo de processos e ciclo de vida ✅ APRESENTADA (aprovação pendente)

### Estrutura de processos

Decidido: child_process para Next.js (não embed) — mantém Electron leve, isolamento melhor, kill/restart limpo.

### Sequência de startup

1. **Single-instance lock** — `app.requestSingleInstanceLock()`. Se segunda instância: foca a janela existente e sai.
2. **Carregar config** — `~/.gtm-agent/desktop-config.json` (porta preferida, autostart on/off, última posição da janela).
3. **Detectar pré-requisitos** — Claude CLI no PATH, Docker rodando, Firecrawl em `localhost:3002`. Se faltar: dialog modal nativo com instruções e botão "Tentar novamente".
4. **Spawn Next.js standalone** — `node server.js` (output do `next build`) com porta aleatória via `portfinder`; capturar stdout/stderr para `~/.gtm-agent/desktop.log` (rotação por tamanho).
5. **Aguardar health check** — poll `GET http://localhost:<porta>/api/health` até 200 OK ou timeout 15s.
6. **Iniciar Supabase Realtime listener** no main (subscribe em `agent_runs` mudanças de status).
7. **Criar tray icon** com menu (Status, Reabrir, Sair).
8. **Abrir BrowserWindow** apontando para `http://localhost:<porta>`.

### Sequência de shutdown

- **Fechar janela (X)** → `event.preventDefault()` + `window.hide()`. Tray continua. Runs continuam.
- **Quit via tray ou `Cmd+Q`** → confirmar dialog se houver runs ativas ("Você tem 2 runs em andamento. Sair vai cancelá-las.") → kill do child Next.js → `app.quit()`.
- **Crash do child Next.js** → main detecta `exit` event, mostra dialog "Servidor caiu", oferece restart. Runs em andamento ficam órfãs no DB com `status='running'` (reconciliação no próximo startup — detalhar na Seção 2).

### Tray icon

- Ícone neutro quando ocioso, com badge "●" quando há runs ativas.
- Menu: "Abrir GTM OS" / "Status (N runs ativas)" / "Logs" / "Sair".
- Clique simples no ícone → toggle window show/hide.

### Auto-launch on boot

`app.setLoginItemSettings({ openAtLogin: <bool> })` exposto em `/settings/integrations` (adicionar nova seção "Aplicativo").

---

## Pendências para retomar

### Seções não apresentadas

- **Seção 2/5 — Isolamento window/server e persistência de runs em background**
  - Como SSE handlers tolerantes a client disconnect mantêm o LangGraph rodando
  - Reconciliação de runs órfãs no startup (status='running' sem PID associado)
  - Reconnect: query `agent_runs WHERE status='running'` e replay do log
  - Cancelar uma run ativa do tray menu

- **Seção 3/5 — Notificações, OAuth callback, detecção de pré-requisitos**
  - Supabase Realtime listener no main → trigger `new Notification(...)` quando status muda para `done`/`failed`
  - Custom protocol `gtmos://` para OAuth callback do Supabase (registrar via `app.setAsDefaultProtocolClient`)
  - UX da detecção de Claude CLI / Docker / Firecrawl no startup

- **Seção 4/5 — Build, packaging e dev workflow**
  - `next.config.js` com `output: 'standalone'`
  - `electron-builder.json` com target `.deb`, ícone, metadata
  - Bundle size esperado e o que vai dentro do `.deb`
  - Dev workflow: `npm run electron:dev` (next dev + electron com hot reload do renderer)
  - Qual versão do Electron, qual versão do electron-builder, e como CI gera o `.deb` (ou se é local apenas)
  - Como Playwright Chromium é distribuído (bundlado no .deb vs baixado on first run via `playwright install`)

- **Seção 5/5 — Segurança e estratégia de testes**
  - `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`
  - Preload bridge tipado e validação de mensagens IPC
  - Como `.env.local` é lido em runtime quando empacotado no `.deb` (não vai ser bundlado — provavelmente em `~/.config/gtm-os/.env`)
  - Estratégia de testes: como testar Electron + Next.js (smoke test do startup, mock do main para testes de renderer, etc.)
  - Sem framework de testes hoje no projeto — esta é uma boa oportunidade para introduzir Vitest + Playwright para E2E?

### Próximos passos depois de aprovar todas as seções

1. Revisar spec inteira (self-review por placeholders, contradições, escopo).
2. Pedir ao usuário para revisar o documento.
3. Invocar `superpowers:writing-plans` → gera plano de implementação com TDD ordering.
4. Validar test-first ordering (Step 5.5 do prevc-planning).
5. Salvar plano em `.context/plans/` (Lite mode handoff).
6. Gate check da Planning phase → avançar para Review (R).

### Como retomar

Em uma nova sessão, basta dizer "retomar planning do desktop electron" ou similar. Eu vou:
1. Ler este arquivo (`docs/superpowers/specs/2026-04-27-electron-desktop-design.md`).
2. Confirmar que decisões já tomadas continuam válidas (perguntar se algo mudou).
3. Pedir aprovação da Seção 1 (que já foi apresentada).
4. Continuar para Seção 2.

### Pontos abertos que talvez precisem refinamento

- O usuário usou `.env.local` na sessão (IDE abriu o arquivo) — pode haver intenção de revisar como secrets são lidos no Electron empacotado. Levar isso na Seção 5.
- Não decidimos ainda se vamos introduzir framework de testes nesta entrega ou deixar para depois — risco de inflar escopo. Tendência: smoke test E2E mínimo via Playwright (já é dependência) e adiar Vitest unitário.
