---
title: GTM OS Desktop (Electron) — Design
status: APPROVED
created: 2026-04-27
last_updated: 2026-04-29
scale: LARGE
phase: PREVC Planning — All 5 sections approved, ready for implementation plan generation
---

# GTM OS Desktop (Electron) — Design

> **Status:** Todas as 5 seções aprovadas. Spec congelada para geração do plano de implementação via `superpowers:writing-plans`.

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

> **Nota factual:** `next.config.mjs` (ESM, não `.js`) já contém `output: "standalone"` e CSP differentiated dev/prod. Spec usa `next.config.mjs` daqui pra frente; só `outputFileTracingIncludes` é adição.

---

## Seção 1/5 — Modelo de processos e ciclo de vida ✅ APROVADA (refinada P1–P7)

### Estrutura de processos

Decidido: child_process para Next.js (não embed) — mantém Electron leve, isolamento melhor, kill/restart limpo.

### Sequência de startup

1. **Single-instance lock** — `app.requestSingleInstanceLock()`. Se segunda instância: foca a janela existente e sai.
2. **Carregar config** — `~/.gtm-agent/desktop-config.json` (porta preferida, autostart on/off, última posição da janela).
3. **Detectar pré-requisitos** — Claude CLI no PATH, Docker rodando, Firecrawl em `localhost:3002`. Se faltar: dialog modal nativo com instruções e botão "Tentar novamente".
4. **Spawn Next.js standalone** — `node server.js` (output do `next build`) com porta via `get-port` (range 30000–40000); reusar `last_port` do config se ainda livre. Capturar stdout/stderr para `~/.gtm-agent/desktop.log` com rotação dois-arquivos (10MB cap → renomeia para `desktop.log.1`, sobrescreve anterior).
5. **Aguardar health check** — poll `GET http://localhost:<porta>/api/health` a cada 250ms. Comportamento escalado:
   - **0–10s:** silencioso, BrowserWindow ainda não aberto.
   - **10–30s:** abrir BrowserWindow com splash "Iniciando servidor…" (HTML estático bundled).
   - **30s+:** dialog modal `[Continuar aguardando +30s]` | `[Ver logs]` (abre `~/.gtm-agent/desktop.log` no app padrão) | `[Sair]`.
6. **Iniciar Supabase Realtime listener** no main (subscribe em `agent_runs` mudanças de status).
7. **Criar tray icon** com menu (Status, Reabrir, Sair).
8. **Abrir BrowserWindow** apontando para `http://localhost:<porta>`.

### Sequência de shutdown

- **Fechar janela (X)** → `event.preventDefault()` + `window.hide()`. Tray continua. Runs continuam.
- **Quit via tray ou `Ctrl+Q`** → confirmar dialog se houver runs ativas ("Você tem 2 runs em andamento. Sair vai cancelá-las.") → kill do child Next.js → `app.quit()`.
- **Crash do child Next.js** → circuit breaker:
  - **Crash 1 (ou crash isolado):** auto-restart silencioso. Antes de spawn novo, chama `/api/runs/reconcile` (Seção 2/5) para marcar runs órfãs como `interrupted`. Toast no renderer "Servidor reiniciou" + entry em `desktop.log`.
  - **Crash 2 dentro de 60s:** dialog modal "Servidor caiu 2x em <60s." Botões `[Tentar restart]` | `[Ver logs]` | `[Sair]`. Sem auto-restart adicional até intervenção do usuário.

### Tray icon

- Ícone neutro quando ocioso, com badge "●" quando há runs ativas.
- Menu: "Abrir GTM OS" / "Status (N runs ativas)" / "Logs" / "Sair".
- Clique simples no ícone → toggle window show/hide.

### Auto-launch on boot

`app.setLoginItemSettings({ openAtLogin: <bool> })` exposto em `/settings/integrations` (adicionar nova seção "Aplicativo").

### Decisões de ferramental (refinos P1–P7 pós-aprovação)

| Item | Decisão |
|---|---|
| **Port discovery** | `get-port` (npm, ESM-first), range 30000–40000. Salvar `last_port` em `desktop-config.json`; reusar se ainda livre, fallback random — evita rotação de porta entre sessões e mantém cookies de sessão Supabase válidos. |
| **Log rotation** | Sem dependência externa. Dois arquivos: `desktop.log` (atual) + `desktop.log.1` (anterior). Quando `desktop.log` atinge 10MB → renomear para `.log.1` (sobrescreve antigo), criar novo `.log`. Hard cap 20MB total em disco. |
| **DevTools** | Desabilitado por default em produção. Habilita só se `process.env.GTM_OS_DEV === '1'` (atalho `Ctrl+Shift+I` registrado condicionalmente). `electron-builder` strip default. |
| **Window state** | Lib `electron-window-state` (manutenção ativa, ~5 linhas integração). Persiste `{ x, y, width, height, isMaximized }` e valida se `(x, y)` ainda está dentro de algum display ativo no restore — fallback centra na primária se monitor secundário desconectado. |
| **Health check escalation** | 30s timeout total com splash em 10s e dialog em 30s (detalhado no step 5 do startup). |
| **Crash recovery** | Circuit breaker auto-restart 1x; dialog se 2 crashes em 60s (detalhado no shutdown). |
| **Atalho de saída** | `Ctrl+Q` (Linux), não `Cmd+Q`. |

---

## Seção 2/5 — Isolamento window/server e persistência de runs em background ✅ APROVADA

> Esta seção é o que faz a motivação C funcionar de verdade. Sem ela, "rodar em background" é só promessa.

### Problema #1 — `request.signal` mata a run quando a janela fecha

**Estado atual (`src/app/api/prospect/route.ts:108`):** `signal: abortSignal` é passado para `graph.stream()`. Fechar a janela do BrowserWindow fecha a conexão SSE, dispara o abort, e o LangGraph para no meio.

**Decisão:** Stream-detached pattern.
- Remover `signal: abortSignal` do `graph.stream()` em todos os endpoints SSE (`prospect`, `companies/discover`, `leads/from-linkedin`).
- Quando `controller.close()` for chamado (cliente desconectou), o `for await` apenas para de enfileirar para o cliente — continua iterando o stream localmente até o `END` natural do graph.
- Cancelar uma run vira ação **explícita** do usuário (botão "Cancelar" no UI ou item no tray menu), nunca implícita por fechar a janela.

### Problema #2 — Log só vai pro DB no fim da run

**Estado atual:** `accumulatedLog` é variável em memória do closure SSE. `agent_runs.log` só é gravado **uma vez**, no final. Se o main crashar antes do END, log inteiro se perde.

**Decisão:** Persistência incremental via helper centralizado.
- Criar `src/lib/agent/run-logger.ts` exportando `appendLog(runId, entries)`.
- Toda vez que um nó emite `log: [...]`, aplicar `UPDATE agent_runs SET log = log || $1 WHERE id = $2`.
- Nós continuam retornando `log: [...]` no state (back-compat com testes futuros), mas o **wrapper de stream** (não os nós) é quem chama `appendLog` ao consumir cada update.
- Trade-off aceito: ~10-30 writes adicionais por run (volume desprezível).

### Problema #3 — Reconciliação de runs órfãs no startup

Crash do main / kill -9 / queda de luz deixa registros `agent_runs` em `status='running'` sem processo associado.

**Decisão:** Endpoint `/api/runs/reconcile` chamado pelo Electron main no startup, antes de abrir a janela.

```sql
UPDATE agent_runs
SET status = 'interrupted',
    finished_at = NOW(),
    log = log || jsonb_build_array(jsonb_build_object(
      'step', 'system',
      'message', 'Run interrompida (app reiniciado)',
      'timestamp', NOW()::text
    ))
WHERE user_id = $userId
  AND status = 'running'
  AND started_at < NOW() - INTERVAL '10 seconds';
```

- **Migration nova:** `021_add_interrupted_status.sql` — adiciona `'interrupted'` ao CHECK constraint de `agent_runs.status`.
- **Por que `interrupted` e não `failed`?** Distinguir "agente quebrou por erro" de "ambiente foi reiniciado". UI pode exibir "Interrompido — app foi fechado" e oferecer botão de re-rodar manualmente.
- **Por que `started_at < NOW() - 10s`?** Defesa em profundidade contra a (improvável) condição de corrida onde duas instâncias estejam ativas simultaneamente apesar do single-instance lock.
- **Re-run automático?** Não no MVP — botão manual em `run-detail.tsx` que dispara nova run com mesmos parâmetros.

### Problema #4 — Reconnect: janela reabriu, run continua. Como o UI sabe?

**Decisão (3 camadas):**

**a) Lista de runs ativas no startup do renderer.**
- Endpoint novo `GET /api/runs/active` → `SELECT id, started_at, log FROM agent_runs WHERE user_id=X AND status='running'`.
- `AppShell` (ou similar) chama no mount; renderiza badge no header (ex.: "🔄 1 run ativa") e oferece reabrir o feed clicando.

**b) Realtime substitui SSE como mecanismo principal de feed.**
- Componente `agent-feed.tsx` migra de `EventSource` (SSE) para `supabase.channel(...)` escutando `postgres_changes` em `agent_runs.log` filtrado por `id`.
- Diff entre log antigo e novo no payload → append dos novos entries no feed.
- **SSE desaparece** dos endpoints — `route.ts` vira POST simples que dispara o graph (fire-and-forget no background) e retorna `{ runId }`. O cliente não escuta mais o stream HTTP; escuta o Realtime.
- **Implicação:** o handler POST não precisa mais manter o `for await` ativo. Ele dispara a execução do graph como **promise não-aguardada** (com try/catch + log no DB no fim) e retorna o runId imediatamente.

**c) Listener no Electron main para notificações OS.**
- Mesmo padrão Realtime, mas dentro do main (não no renderer). Escuta mudanças em `agent_runs.status`. Quando muda para `completed` / `failed` / `interrupted` → dispara `new Notification(...)`. Detalhes na Seção 3.

### Problema #5 — Cancelar run ativa

**Decisão:** Dois mecanismos combinados — DB como fonte da verdade, AbortController como otimização.

**Endpoint `POST /api/runs/:id/cancel`:**
1. `UPDATE agent_runs SET status='cancelled', finished_at=NOW() WHERE id=:id AND user_id=:userId AND status='running'`.
2. Verifica se há `AbortController` registrado no Map em memória do main process do Next (`globalThis.__activeRuns: Map<string, AbortController>`); se sim, chama `.abort()` para corte imediato.
3. Cada nó do graph, no início da execução, checa `isCancelled(runId)` (cache de ~2s contra o DB) e dá early-return se cancelada — fallback para o caso do AbortController estar ausente (ex.: main do Next reiniciou e perdeu o map).

**Latência aceita do cancelamento via fallback:** o cache de 2s + a duração do nó atual determinam quando o trabalho efetivamente para. Nós Sonnet (`triage_snippets`, `score_and_enrich`, `analyze_company`) podem rodar 30s+. Pior caso: cancel demora até ~30s para "parar de fazer trabalho útil", embora o **estado da run no DB** (`status='cancelled'`) seja imediato (UI reflete na hora). Aceitável no MVP — `AbortController` cobre o caminho rápido em 99% dos casos.

**Tray menu:** item "Runs ativas (N)" abre submenu com cada run ativa e ação "Cancelar" → IPC do renderer-tray para o main do Electron → fetch interno para `POST /api/runs/:id/cancel`.

### Problema #6 — Múltiplas runs simultâneas

**Decisão:** Throttle de 1 run por vez no MVP, garantido por **partial unique index no DB** (não SELECT-then-INSERT, que tem race condition):

```sql
-- Migration 023_add_running_unique_index.sql (NOVA)
CREATE UNIQUE INDEX one_running_run_per_user
ON agent_runs (user_id)
WHERE status = 'running';
```

Endpoints de pipeline tentam INSERT direto. Se já há run `running` para esse `user_id`, INSERT falha com erro de unique violation (`23505`):

```ts
const { data, error } = await supabase
  .from('agent_runs')
  .insert({ user_id: userId, status: 'running', /* ... */ })
  .select()
  .single();

if (error?.code === '23505') {
  return new Response("Já existe uma run em andamento. Aguarde ou cancele.", { status: 409 });
}
```

**Por que não SELECT count + INSERT:** dois requests simultâneos (clique duplo, double-mount em StrictMode dev) podem ambos passar o `count=0` e ambos fazer INSERT — bypass do throttle. Partial unique index resolve no DB.

UI exibe mensagem 409 clara. Tray badge "🔄 1 run ativa" reforça o estado. Pós-MVP (YAGNI): pool de browsers Playwright + queue para paralelizar.

### Versão dos endpoints

**Decisão:** Mudança em loco. Sem `/api/v2/`, sem `/api/legacy/`. Projeto pessoal, sem consumidores externos da v1.

### Resumo das mudanças concretas no código

| Arquivo | Mudança |
|---|---|
| `src/app/api/prospect/route.ts` | Remover `signal: abortSignal`; fire-and-forget graph; throttle 1 run; retornar `{ runId }` apenas |
| `src/app/api/companies/discover/route.ts` | Idem (espelho) |
| `src/app/api/leads/from-linkedin/route.ts` | Idem (espelho) — converter para fire-and-forget também. Modal usa Realtime para feedback (consistência > otimização de 5-10s) |
| `src/lib/agent/run-logger.ts` | **NOVO** — `appendLog(runId, entries)` + `isCancelled(runId)` com cache |
| `src/lib/agent/active-runs.ts` | **NOVO** — `Map<runId, AbortController>` global do main do Next |
| `src/app/api/runs/reconcile/route.ts` | **NOVO** — chamado pelo Electron main no startup |
| `src/app/api/runs/active/route.ts` | **NOVO** — lista runs `status='running'` para o renderer |
| `src/app/api/runs/[id]/cancel/route.ts` | **NOVO** — marca cancelled + aborta via Map |
| `src/components/agent-feed.tsx` | Migrar SSE → Supabase Realtime channel |
| `src/components/app-shell.tsx` | Badge de runs ativas no header (chama `/api/runs/active` no mount) |
| `supabase/migrations/021_add_interrupted_status.sql` | **NOVO** — adiciona `'interrupted'` ao CHECK constraint |
| `supabase/migrations/023_add_running_unique_index.sql` | **NOVO** — partial unique index para garantir throttle 1 run |
| Cada nó em `src/lib/agent/nodes/*.ts` | Adicionar `if (await isCancelled(runId)) return state` no topo |
| `src/components/run-detail.tsx` | Adicionar botão "Re-rodar" para `failed`/`interrupted` (dispara POST com mesmos parâmetros) |

---

## Seção 3/5 — Notificações OS, autenticação no Electron, detecção de pré-requisitos ✅ APROVADA

> Esta é a seção que **fecha** a motivação C: "fechar a janela e ser notificado quando a run terminar". Sem 3.1, motivação C é só promessa silenciosa.

### 3.1 — Notificações OS quando a run termina

**Mecanismo:** Supabase Realtime listener **dentro do main process do Electron** (Node, não no renderer), filtrando `agent_runs` por `user_id` em mudanças de coluna `status`.

**Trigger:** quando `status` muda de `running` para qualquer terminal (`completed` / `failed` / `cancelled` / `interrupted`) → `new Notification({ title, body, icon, urgency }).show()`.

**Problema do corpo da notificação:** o `log` JSONB tem entradas verbosas; não dá para fazer summary on-the-fly em uma notificação OS. Preciso de campo dedicado.

**Decisão — adicionar `agent_runs.summary JSONB`:**
- **Migration nova:** `022_add_run_summary.sql` — coluna `summary JSONB DEFAULT '{}'::jsonb`.
- Populada pelo END node do graph antes de marcar `status='completed'` (ou pelo error handler em `failed`).
- Schema discriminado por `kind`:
  ```ts
  type RunSummary =
    | { kind: 'prospect'; leadsCreated: number; rejected: number; companiesProcessed: number }
    | { kind: 'discovery'; companiesApproved: number; companiesRejected: number }
    | { kind: 'linkedin'; leadsCreated: number };
  ```
- Em erro: `{ errorMessage: string, lastStep: string }` mesclado.

**Templates da notificação (PT-BR):**

| Status | Title | Body |
|---|---|---|
| `completed` (prospect) | GTM OS — Prospecção concluída | `{leadsCreated} leads criados, {rejected} rejeitados` |
| `completed` (discovery) | GTM OS — Descoberta concluída | `{companiesApproved} empresas aprovadas` |
| `failed` | GTM OS — Run falhou | `Erro em "{lastStep}": {errorMessage}` |
| `cancelled` | GTM OS — Run cancelada | (sem body) |
| `interrupted` | GTM OS — Run interrompida | App reiniciou com run em andamento |

**Click handler:** notificação clicada → IPC para o main → `BrowserWindow.show()` + envio de `'navigate'` ao renderer com payload `'/runs/:id'`.

**Urgência (Linux):** `urgency: 'critical'` para `failed` (notificação persiste até o usuário clicar). Default para os demais.

**Fallback para daemons sem suporte a click (notify-osd):**

`notify-osd` (default em algumas versões antigas do Ubuntu/Pop!_OS) **não dispara o evento `click`** das `Notification`s — clicks viram no-op silencioso. Usuários do GNOME Shell, `dunst`, `mako` têm click funcional.

**Mitigação (sempre ativa, independente do daemon):**
- Tray icon (Seção 1/5) ganha **badge de "runs terminadas não lidas"** — incrementa a cada terminal status, decrementa a cada visit a `/runs/:id`.
- Tray menu mostra item "Última run: ✅ Concluída — 5 leads (clique para abrir)" como atalho garantido.
- Notificação OS continua sendo enviada (não custa nada e funciona em daemons modernos), mas o **caminho garantido** de feedback é o tray badge + menu.

Isto fecha motivação C mesmo em ambientes com daemon sem click event.

**Toggle no `/settings/integrations`:** seção "Aplicativo" ganha "Notificar quando run terminar" (default `true`) e "Notificação persistente em falhas" (default `true`).

### 3.2 — Autenticação no Electron: deferir OAuth, usar sessão persistente do Supabase

**Estado atual:** `/login` usa Supabase email/password (não OAuth Google/GitHub no MVP atual).

**Decisão — DEFERIR custom protocol; usar `partition: 'persist:gtm-os'` no BrowserWindow:**

Por quê:
- Não há uso de OAuth social hoje. `/login` é email/password.
- BrowserWindow com `webPreferences: { partition: 'persist:gtm-os' }` mantém cookies de sessão Supabase entre reinícios do app — login uma vez, vale por meses (refresh tokens).
- Custom protocol adiciona: registro `.desktop` no `.deb`, parsing de URL, validação de `state` CSRF, handling de `second-instance` event vs `open-url` event, edge cases multi-OS. **YAGNI severo** para single-user que já usa email/password.

**Pointer para adicionar OAuth no futuro:**
- 5–10 linhas em `electron/main.ts`: `app.setAsDefaultProtocolClient('gtmos')` + handler em `app.on('open-url', ...)` + `app.on('second-instance', ...)` (Windows recebe URL via `process.argv`).
- `electron-builder.json`: adicionar `protocols: [{ name: 'GTM OS', schemes: ['gtmos'] }]`.
- Supabase Dashboard: adicionar redirect URL `gtmos://auth/callback`.
- Endpoint novo `/api/auth/callback-electron` para receber tokens do main e popular sessão no renderer via cookie.

**Recovery de senha:** mantido via web (link de email abre `https://app.dominio/auth/reset-password?token=X` no browser do sistema — usuário redefine, volta ao app, loga com nova senha). Friction aceitável para fluxo raro.

### 3.3 — Detecção de pré-requisitos no startup

**Sequenciamento (entre o single-instance lock e o spawn do Next.js — refina o step 3 da Seção 1/5):**

```
[1] Lock instância única
[2] Carregar config
[3] Check Claude CLI         → dialog se faltar (sem auto-fix)
[4] Check Docker             → dialog se faltar (sem auto-fix)
[5] Check Firecrawl          → AUTO-START se faltar; dialog só se start falhar
[6] Spawn Next.js standalone
[7] Health check (com escalation 10s/30s — Seção 1/5)
[8] Realtime listener + tray + window
```

**a) Claude CLI** (`which claude` via subprocess):
- **Falha:** dialog modal "Claude CLI não encontrado. GTM OS depende dele para todas as operações de IA." Botões: `[Abrir guia de instalação]` (link `https://docs.claude.com/...`) | `[Tentar novamente]` | `[Sair]`.
- **Sem auto-fix:** instalação requer login e configuração; não automatizar.

**b) Docker** (`docker info` via subprocess, timeout 3s):
- **Falha:** dialog "Docker não está rodando. Firecrawl precisa do Docker para fazer scraping." Botões: `[Tentar novamente]` | `[Continuar sem Firecrawl]` (modo degradado — discovery/enrich falham com erro claro) | `[Sair]`.
- **Sem auto-start:** `systemctl start docker` requer sudo; complica demais. Usuário sobe manualmente.
- "Continuar sem Firecrawl" inclui aviso permanente no header até reiniciar.

**c) Firecrawl em `localhost:3002`** (`fetch('http://localhost:3002/v1/scrape')` com timeout 2s — endpoint real, `/health` não existe no Firecrawl self-hosted):
- **Se OK:** seguir.
- **Se falha + Docker disponível:** **AUTO-START** silencioso. `child_process.spawn('docker', ['compose', '-f', firecrawlComposePath, 'up', '-d'])`. Mostrar splash "Iniciando Firecrawl…" durante até 30s, com poll de health a cada 2s. Se subir, seguir. Se 30s sem subir, dialog com erro do `docker compose logs`.
- **`firecrawlComposePath`:** caminho bundled no `.deb` em `/opt/gtm-os/resources/docker-compose.firecrawl.yml` (via `electron-builder.json` → `extraResources`).

**Estado degradado mid-session:** se Firecrawl/Docker caírem **depois** do startup OK, **não** fazer dialog modal — deixar errors fluírem pelos endpoints existentes com toast/banner no UI. Re-check periódico no main + tray amarelo é YAGNI MVP.

### 3.4 — Resumo concreto de mudanças no código

| Arquivo | Mudança |
|---|---|
| `electron/main.ts` | Sequência startup com prereq checks; criar BrowserWindow com `partition: 'persist:gtm-os'` |
| `electron/notifications.ts` | **NOVO** — Supabase Realtime listener + `Notification` API + click → IPC navigate |
| `electron/prereq-checks.ts` | **NOVO** — `checkClaudeCli()`, `checkDocker()`, `checkFirecrawl()` |
| `electron/firecrawl-bootstrap.ts` | **NOVO** — `startFirecrawl()` (spawn `docker compose up -d` + poll health 30s) |
| `supabase/migrations/022_add_run_summary.sql` | **NOVO** — coluna `agent_runs.summary JSONB DEFAULT '{}'::jsonb` |
| `src/lib/agent/graph.ts` (END nodes das 3 pipelines) | Popular `summary` antes de `status='completed'`/`failed` |
| `src/app/(app)/settings/integrations/` | Toggles "Notificar runs", "Persistente em falhas" (default `true` ambos) |
| `electron-builder.json` | `extraResources`: copiar `docker-compose.firecrawl.yml` para `/opt/gtm-os/resources/` |
| `electron/preload.ts` | Expor `onNavigate(callback)` no contextBridge para receber IPC do click de notificação |

### 3.5 — Itens explicitamente deferidos

- **OAuth social via custom protocol `gtmos://`** — adicionar quando/se decidir adicionar Google/GitHub login (pointer em 3.2).
- **Auto-start de Docker** — sem solução boa sem sudo; usuário sobe manualmente.
- **Re-check periódico de Firecrawl/Docker mid-session + tray status amarelo** — errors fluem pelo UI normal.

---

## Seção 4/5 — Build, packaging, CI e dev workflow ✅ APROVADA

### 4.1 — `next.config.mjs`: adicionar tracing de Playwright

`next.config.mjs` já tem `output: "standalone"` e CSP. Adicionamos só o tracing manual de Playwright (binários nativos não detectados pelo tracing automático):

```js
// next.config.mjs (delta — só os campos novos)
const nextConfig = {
  output: "standalone",  // já existe
  experimental: {
    outputFileTracingIncludes: {
      '**': ['./node_modules/playwright-core/**/*', './node_modules/playwright/**/*'],
    },
  },
  // ... headers() existente continua igual
};
```

`next build` produz `.next/standalone/server.js` autônomo (~100MB). É o que o Electron main spawna como child process.

**Nota sobre static assets:** Next.js standalone **não** copia `.next/static/` nem `public/` automaticamente — precisamos copiar como step do build (ver scripts em 4.6).

### 4.2 — Estrutura nova de arquivos

```
gtm-os/
├── electron/
│   ├── main.ts                # Bootstrapping + lifecycle (Seção 1/5)
│   ├── preload.ts             # IPC bridge (Seção 5/5)
│   ├── tray.ts                # Tray icon + menu (Seção 1/5)
│   ├── notifications.ts       # Realtime listener + Notification API (Seção 3/5)
│   ├── prereq-checks.ts       # Claude CLI / Docker / Firecrawl (Seção 3/5)
│   ├── firecrawl-bootstrap.ts # Auto-start Firecrawl (Seção 3/5)
│   ├── server-spawn.ts        # Spawn Next.js standalone + circuit breaker (Seção 1/5)
│   ├── window-state.ts        # Wrapper electron-window-state (Seção 1/5)
│   ├── log.ts                 # Rotação 10MB / dois arquivos (Seção 1/5)
│   ├── config.ts              # ~/.gtm-agent/desktop-config.json
│   ├── splash.html            # HTML estático "Iniciando servidor…"
│   └── tsconfig.json          # CommonJS, target node20, separado do app
├── build/
│   └── icon.png               # 512×512, ícone do app
├── .github/workflows/
│   └── release.yml            # Build .deb + GitHub Release em tag v*
├── electron-builder.json
└── docker-compose.firecrawl.yml  # já existe; vira extraResource
```

### 4.3 — `electron-builder.json`

```json
{
  "appId": "com.gtm-os.desktop",
  "productName": "GTM OS",
  "directories": {
    "output": "dist-electron",
    "buildResources": "build"
  },
  "asar": true,
  "files": [
    "electron/dist/**/*",
    ".next/standalone/**/*",
    "package.json",
    "!**/.env*",
    "!**/.git",
    "!**/*.test.{ts,tsx}",
    "!**/.history",
    "!**/.next/cache"
  ],
  "asarUnpack": [
    ".next/standalone/**/*"
  ],
  "extraResources": [
    { "from": "docker-compose.firecrawl.yml", "to": "firecrawl/docker-compose.yml" },
    { "from": "node_modules/playwright-core/.local-browsers", "to": "playwright-browsers" }
  ],
  "linux": {
    "target": ["deb"],
    "category": "Office",
    "icon": "build/icon.png",
    "executableName": "gtm-os"
  },
  "deb": {
    "depends": ["libnotify4", "libgtk-3-0", "libnss3"]
  }
}
```

**Notas:**
- **`asar: true` + `asarUnpack` para o standalone** — `node` (subprocess) não consegue executar arquivos dentro de `app.asar`. `asarUnpack` mantém `.next/standalone/**` em `Resources/app.asar.unpacked/`, acessível via `process.resourcesPath + '/app.asar.unpacked/.next/standalone/server.js'`.
- **Static assets co-locados:** `.next/static/` e `public/` precisam estar dentro de `.next/standalone/` (copiados pelo build script — ver 4.6) para o standalone server resolvê-los.
- **Sem `docker.io | docker-ce` em `depends`** — usuários com Docker Desktop ou Docker via apt da Docker Inc. não satisfazem essa dep e o `.deb` recusaria instalar. A detecção de runtime em 3.3 cobre.
- `.env*` explicitamente excluído. Carregamento de envs em produção fica para Seção 5/5.
- Playwright browsers via `extraResources` — `PLAYWRIGHT_BROWSERS_PATH` apontado para `process.resourcesPath + '/playwright-browsers'` no spawn do Next.js child.

### 4.4 — Bundle size esperado

| Componente | Compactado (.deb) | Instalado |
|---|---|---|
| Electron runtime + Chromium | ~50MB | ~180MB |
| Next.js standalone + node_modules tracing | ~30MB | ~100MB |
| Playwright Chromium bundled | ~50MB | ~170MB |
| Assets (ícones, splash, docker-compose.yml) | <1MB | <2MB |
| **Total `.deb`** | **~130MB** | **~450MB** |

**Decisão: bundlar Chromium do Playwright no `.deb`.** Uso pessoal, instalação rara, vale +50MB pra eliminar 90s+ de "baixando Chromium" no primeiro launch e ter versão de Chromium fixa no commit do `package-lock.json`.

### 4.5 — Versões e novas dependências

| Pacote | Versão alvo | Tipo |
|---|---|---|
| `electron` | `^33.0.0` | devDep |
| `electron-builder` | `^25.0.0` | devDep |
| `electron-window-state` | `^5.0.3` | dep (runtime do main) |
| `get-port` | `^7.1.0` | dep |
| `concurrently` | `^9.0.0` | devDep |
| `wait-on` | `^8.0.0` | devDep |
| `cross-env` | `^7.0.3` | devDep |

Electron 33 traz Chromium 130 (recente, security patches). Drop quando 34 estabilizar.

### 4.6 — Scripts em `package.json`

```json
{
  "main": "electron/dist/main.js",
  "scripts": {
    "dev": "next dev",
    "electron:tsc": "tsc -p electron/tsconfig.json",
    "electron:tsc:watch": "tsc -p electron/tsconfig.json --watch",
    "electron:dev": "concurrently -k -n NEXT,ELECTRON-TS,ELECTRON \"next dev\" \"npm run electron:tsc:watch\" \"wait-on http://localhost:3000 && wait-on electron/dist/main.js && cross-env ELECTRON_DEV=1 electron electron/dist/main.js\"",
    "electron:prepack": "next build && cp -r public .next/standalone/ && cp -r .next/static .next/standalone/.next/",
    "electron:build": "npm run electron:prepack && npm run electron:tsc && electron-builder --linux deb",
    "build": "next build",
    "lint": "next lint"
  }
}
```

**Modo dev (`npm run electron:dev`):**
- `next dev` na porta 3000.
- TypeScript do `electron/` recompila com `--watch`.
- Electron lança quando ambos prontos (`wait-on`).
- `ELECTRON_DEV=1` no main → pula spawn de standalone, BrowserWindow aponta direto para `localhost:3000`. Hot reload do renderer via Next.js HMR.
- Mudanças em `electron/main.ts` exigem **restart manual** (Ctrl+C + re-run). Mudanças no main são raras vs constantes no renderer. Trade-off aceito vs `electronmon` (lib eventualmente trava no shutdown e fica zumbi).

**Modo build (`npm run electron:build`):**
- Sequencial: `next build` → `tsc` do electron → `electron-builder --linux deb`.
- Output: `dist-electron/gtm-os_<version>_amd64.deb`.
- Install: `sudo dpkg -i dist-electron/gtm-os_*.deb`.

### 4.7 — CI no GitHub Actions + Release com `.deb`

**Decisão:** workflow que builda `.deb` e publica como artefato em GitHub Release ao push de tag `v*`. Build local continua funcionando para desenvolvimento e testes pré-release.

**Fluxo de release:**
```bash
# Local
npm version patch          # bump em package.json + commit + tag
git push origin main --tags

# GitHub Actions
# → detecta tag v*
# → builda .deb em ubuntu-latest
# → cria Release com .deb anexado e changelog auto-gerado
```

**`.github/workflows/release.yml`:**

```yaml
name: Build & Release Desktop

on:
  push:
    tags:
      - 'v*'

permissions:
  contents: write   # criar release

jobs:
  build:
    runs-on: ubuntu-latest
    timeout-minutes: 30

    steps:
      - uses: actions/checkout@v4

      - uses: actions/setup-node@v4
        with:
          node-version: '20'
          cache: 'npm'

      - name: Install dependencies
        run: npm ci

      - name: Install Playwright Chromium
        run: npx playwright install --with-deps chromium

      - name: Build .deb
        run: npm run electron:build
        env:
          # NEXT_PUBLIC_* são baked no client bundle no build time.
          # São valores públicos por design (anon key Supabase), mas mantemos em Secrets pra higiene.
          NEXT_PUBLIC_SUPABASE_URL: ${{ secrets.NEXT_PUBLIC_SUPABASE_URL }}
          NEXT_PUBLIC_SUPABASE_ANON_KEY: ${{ secrets.NEXT_PUBLIC_SUPABASE_ANON_KEY }}

      - name: Generate SHA256
        run: cd dist-electron && sha256sum *.deb > SHA256SUMS

      - name: Create GitHub Release
        uses: softprops/action-gh-release@v2
        with:
          files: |
            dist-electron/*.deb
            dist-electron/SHA256SUMS
          generate_release_notes: true
          draft: false
          prerelease: false
```

**Notas:**
- **Runner Ubuntu** combina com Pop!_OS target (Pop é fork de Ubuntu, mesmas libs base).
- **Tag trigger só** (`v*`) — não builda em PR/push direto pra `main`. Build de Electron é caro (~10-15min), não vale rodar a cada commit.
- **`npx playwright install --with-deps chromium`** instala libs de sistema necessárias na imagem do CI antes do `electron-builder` empacotar.
- **GitHub Secrets necessários:** `NEXT_PUBLIC_SUPABASE_URL` e `NEXT_PUBLIC_SUPABASE_ANON_KEY` (valores públicos por natureza — mesmos do `.env.production`). Outros secrets (service role, Serper, etc.) **não** entram no build — ficam em runtime via `~/.config/gtm-os/.env` (Seção 5/5).
- **`SHA256SUMS`** anexado ao release para verificação manual de integridade pelo usuário.
- **`generate_release_notes: true`** auto-popula o body da release com commits desde a tag anterior — formato GitHub padrão.

**Como o usuário instala uma release:**
```bash
# 1. Baixar do GitHub Releases
wget https://github.com/<owner>/gtm-os/releases/download/v0.1.0/gtm-os_0.1.0_amd64.deb

# 2. (Opcional) verificar checksum
wget https://github.com/<owner>/gtm-os/releases/download/v0.1.0/SHA256SUMS
sha256sum -c SHA256SUMS

# 3. Instalar
sudo dpkg -i gtm-os_0.1.0_amd64.deb
sudo apt-get install -f   # resolve deps faltando, se houver
```

### 4.8 — `electron/tsconfig.json` (separado do app)

```jsonc
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "CommonJS",        // Electron main precisa CJS
    "moduleResolution": "Node",
    "outDir": "./dist",
    "rootDir": ".",
    "strict": true,
    "esModuleInterop": true,
    "skipLibCheck": true,
    "resolveJsonModule": true,
    "types": ["node", "electron"]
  },
  "include": ["**/*.ts"],
  "exclude": ["dist", "node_modules"]
}
```

Separado do `tsconfig.json` da raiz porque main é CJS (Electron requer); app Next.js é ESM/JSX. Targets diferentes; types diferentes (`electron` vs `react`/`next`).

### 4.9 — Resumo de mudanças

| Arquivo | Mudança |
|---|---|
| `next.config.mjs` | Adicionar `experimental.outputFileTracingIncludes` para Playwright (`output: "standalone"` já existe) |
| `package.json` | Adicionar `main`, scripts `electron:*`, deps de Electron |
| `electron-builder.json` | **NOVO** — config completa acima |
| `electron/tsconfig.json` | **NOVO** — config CommonJS separada |
| `electron/splash.html` | **NOVO** — splash estático "Iniciando servidor…" |
| `build/icon.png` | **NOVO** — 512×512 |
| `.github/workflows/release.yml` | **NOVO** — CI build + GitHub Release em tag `v*` |
| `.gitignore` | Adicionar `dist-electron/`, `electron/dist/` |

---

## Seção 5/5 — Segurança e estratégia de testes ✅ APROVADA

### 5.1 — Hardening do BrowserWindow

```ts
// electron/main.ts (criação do BrowserWindow)
const win = new BrowserWindow({
  ...windowState,  // x, y, width, height de electron-window-state
  webPreferences: {
    preload: path.join(__dirname, 'preload.js'),
    contextIsolation: true,
    nodeIntegration: false,
    sandbox: true,
    webSecurity: true,
    allowRunningInsecureContent: false,
    partition: 'persist:gtm-os',
  },
});

win.webContents.on('will-navigate', (event, url) => {
  const isLocal = url.startsWith(`http://localhost:${port}`) || url.startsWith('file://');
  if (!isLocal) {
    event.preventDefault();
    shell.openExternal(url);
  }
});

win.webContents.setWindowOpenHandler(({ url }) => {
  shell.openExternal(url);
  return { action: 'deny' };
});

session.fromPartition('persist:gtm-os').webRequest.onHeadersReceived((details, callback) => {
  callback({
    responseHeaders: {
      ...details.responseHeaders,
      'Content-Security-Policy': [
        `default-src 'self' http://localhost:${port}; ` +
        `connect-src 'self' http://localhost:${port} https://*.supabase.co wss://*.supabase.co; ` +
        `script-src 'self'; ` +                    // alinhado com CSP prod do Next.js
        `style-src 'self' 'unsafe-inline'; ` +      // Tailwind/shadcn precisam estilos inline
        `img-src 'self' data: https:; ` +
        `font-src 'self' data:;`
      ],
    },
  });
});
```

**Nota sobre CSP override:** o Next.js standalone já emite CSP via `headers()` em `next.config.mjs` (`script-src 'self'` em prod). O override do Electron via `webRequest.onHeadersReceived` **substitui** o header original (não combina). Mantemos os dois sincronizados — `script-src 'self'` em ambos. `style-src 'self' 'unsafe-inline'` é mantido (já está em ambos) porque Tailwind + shadcn/ui dependem.

### 5.2 — Preload bridge tipada com allowlist

```ts
// electron/preload.ts
import { contextBridge, ipcRenderer } from 'electron';

const api = {
  onNavigate: (callback: (route: string) => void) => {
    const listener = (_: unknown, route: string) => {
      if (typeof route === 'string' && route.startsWith('/') && !route.includes('://')) {
        callback(route);
      }
    };
    ipcRenderer.on('navigate', listener);
    return () => ipcRenderer.removeListener('navigate', listener);
  },

  getActiveRunsCount: (): Promise<number> => ipcRenderer.invoke('runs:getActiveCount'),

  onRunCancelled: (callback: (runId: string) => void) => {
    const listener = (_: unknown, runId: string) => {
      if (typeof runId === 'string' && /^[a-f0-9-]{36}$/.test(runId)) {
        callback(runId);
      }
    };
    ipcRenderer.on('run:cancelled', listener);
    return () => ipcRenderer.removeListener('run:cancelled', listener);
  },

  getDesktopSettings: (): Promise<DesktopSettings> => ipcRenderer.invoke('settings:get'),
  setDesktopSettings: (settings: Partial<DesktopSettings>): Promise<void> =>
    ipcRenderer.invoke('settings:set', settings),
};

contextBridge.exposeInMainWorld('electron', api);

export type ElectronAPI = typeof api;  // exportado só para tipagem
```

```ts
// src/types/electron.d.ts (NOVO)
import type { ElectronAPI } from '../../electron/preload';
declare global {
  interface Window {
    electron?: ElectronAPI;  // opcional — undefined no `next dev` em browser
  }
}
```

**Nota:** `electron/preload.ts` é compilado como CJS (Electron requer), mas `export type` é apagado em runtime, então não conflita. O TypeScript do app Next.js consegue importar a tipagem porque `tsconfig.json` da raiz inclui `electron/` no `include` — confirmar e adicionar se ausente.

**Princípios:**
- **Allowlist explícita** de canais. Renderer só consome o que está em `api`.
- **Validação no preload + main** (defesa em camadas). Preload faz checagem de shape; main usa Zod.
- `Window.electron` é **opcional** — Next.js precisa rodar em browser dev sem crashes. Componentes usam `window.electron?.onNavigate(...)`.

### 5.3 — Validação de IPC no main com Zod

```ts
// electron/main.ts
import { ipcMain } from 'electron';
import { z } from 'zod';

const SettingsSchema = z.object({
  notifyOnRunComplete: z.boolean().optional(),
  persistentNotificationOnFailure: z.boolean().optional(),
  autoLaunchOnBoot: z.boolean().optional(),
  notificationSound: z.boolean().optional(),
}).strict();

ipcMain.handle('settings:set', async (_, raw) => {
  const parsed = SettingsSchema.safeParse(raw);
  if (!parsed.success) throw new Error('Invalid settings payload');
  await saveConfig(parsed.data);
  if (parsed.data.autoLaunchOnBoot !== undefined) {
    app.setLoginItemSettings({ openAtLogin: parsed.data.autoLaunchOnBoot });
  }
});
```

Reuso do Zod (já dep do projeto, mesmo padrão dos endpoints da app).

### 5.4 — Carregamento de envs em produção

**Problema:** `.env.local` é gitignored, não pode ser bundlado no `.deb`. Mas Next.js precisa em runtime de `SUPABASE_SERVICE_ROLE_KEY`, `ENCRYPTION_KEY`, etc.

**Decisão:** `~/.config/gtm-os/.env` lido pelo main e passado como `env` no spawn do child Next.js.

```ts
// electron/server-spawn.ts
import dotenv from 'dotenv';
import path from 'path';
import os from 'os';
import fs from 'fs';
import { spawn } from 'child_process';
import { app } from 'electron';

const ENV_PATH = path.join(os.homedir(), '.config', 'gtm-os', '.env');

function loadProductionEnv(): Record<string, string> {
  if (!fs.existsSync(ENV_PATH)) return {};
  return dotenv.parse(fs.readFileSync(ENV_PATH, 'utf-8'));
}

function getStandalonePath(): string {
  // Em produção (.deb instalado): asarUnpack mantém .next/standalone fora do asar
  if (app.isPackaged) {
    return path.join(process.resourcesPath, 'app.asar.unpacked', '.next', 'standalone');
  }
  // Em dev: cwd do projeto (mas dev usa next dev na 3000, este path só é tocado se ELECTRON_DEV=0)
  return path.join(process.cwd(), '.next', 'standalone');
}

export function spawnNextServer(port: number) {
  const userEnv = loadProductionEnv();
  return spawn('node', ['server.js'], {
    cwd: getStandalonePath(),
    env: {
      ...process.env,
      ...userEnv,
      PORT: String(port),
      HOSTNAME: '127.0.0.1',
      NODE_ENV: 'production',
      PLAYWRIGHT_BROWSERS_PATH: path.join(process.resourcesPath, 'playwright-browsers'),
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}
```

**Nota sobre Supabase JS no main:** `@supabase/supabase-js` v2 ainda exporta CJS dist (`dist/main/index.js`); import direto funciona. Se versão futura virar ESM-only, fallback é dynamic import: `const { createClient } = await import('@supabase/supabase-js')`. Validar na primeira instalação rodando `npm install @supabase/supabase-js@latest`.

**Primeira execução sem env configurado:**
- Dialog "Configuração necessária" com botões `[Abrir pasta de config]` (`shell.openPath('~/.config/gtm-os/')`) | `[Ver guia]` (link pro README) | `[Sair]`.
- Usuário copia `.env.local` (dev) → `~/.config/gtm-os/.env` (prod). Documentado no README.

**Validação:** `src/lib/env.ts` (já valida com Zod no startup) detecta envs faltando → Next.js child sai com exit ≠ 0 → circuit breaker da Seção 1/5 mostra dialog com excerto do log.

**Permissões:** `chmod 600 ~/.config/gtm-os/.env` recomendado no README (consistente com `~/.ssh/config`). Não forçado pelo app.

### 5.5 — Estratégia de testes

**Estado atual:** sem framework de testes no projeto (`package.json` sem script `test`).

**Decisão para esta entrega: introduzir Vitest + Playwright E2E no MÍNIMO.**

Motivos:
- Mudanças desta release são em **fundação** (lifecycle, IPC, child process spawn, reconcile). Bug em fundação custa caro em iterações futuras.
- Playwright já é dependência (LinkedIn scraping) — custo marginal pra E2E é zero.
- Vitest é leve, drop-in pro Jest API, escolha óbvia em Next.js + TS.

Por que **mínimo**:
- Backfill de tests pra todo o app existente é fora de escopo desta release.
- Foco: smoke tests de fundação que pegam regressões catastróficas no Electron.

**Setup:**

```jsonc
// package.json devDependencies
"vitest": "^2.0.0",
"@vitest/ui": "^2.0.0",
"@playwright/test": "^1.48.0"

// scripts
"test": "vitest run",
"test:watch": "vitest",
"test:e2e": "playwright test"
```

**Estrutura:**

```
tests/
├── unit/
│   ├── run-logger.test.ts        # appendLog incremental
│   ├── is-cancelled.test.ts      # cache 2s + DB fallback
│   ├── prereq-checks.test.ts     # mocks de subprocess
│   └── reconcile.test.ts         # SQL update + 10s threshold
├── e2e/
│   ├── startup.spec.ts           # app inicia, janela aparece, /dashboard carrega
│   ├── notification.spec.ts      # mock run no DB → status='completed' → valida Notification
│   └── reconcile.spec.ts         # kill processo mid-run → reinicia → valida 'interrupted'
└── fixtures/
    └── test-supabase.ts          # cliente pra projeto Supabase de teste
```

**Cobertura alvo:**

| Tipo | Cobre | Não cobre |
|---|---|---|
| **Unit (Vitest)** | Código novo: run-logger, isCancelled, reconcile, prereq-checks | LangGraph nodes existentes, UI components |
| **E2E (Playwright)** | Startup do Electron, notificação OS, reconcile de run órfã | Pipeline full de prospecção (depende de LinkedIn live + Firecrawl) |

**Test Supabase project:** projeto Supabase **separado** (free tier) só pra testes. Migrations rodam contra ele no CI. `TRUNCATE` em `beforeEach`.

**Mocks no main:**
- `child_process.spawn` (Claude CLI, Docker, Firecrawl) — `vi.mock('child_process')`.
- Supabase Realtime — cliente fake que dispara eventos manualmente.

**CI (`.github/workflows/test.yml`, separado do `release.yml`):**

```yaml
on: [pull_request, push]
jobs:
  unit:
    runs-on: ubuntu-latest
    steps:
      - actions/checkout
      - actions/setup-node (20)
      - npm ci
      - npm run lint
      - npm run test
  e2e:
    runs-on: ubuntu-latest
    if: github.event_name == 'pull_request'
    steps:
      - ...
      - npx playwright install --with-deps chromium
      - npm run test:e2e
```

E2E só em PR (custo Electron CI ~5min). Unit em todos commits.

### 5.6 — Resumo de mudanças

| Arquivo | Mudança |
|---|---|
| `electron/main.ts` | Hardening BrowserWindow + CSP + will-navigate + IPC handlers Zod |
| `electron/preload.ts` | **NOVO** — bridge tipada com allowlist e validação de payload |
| `electron/server-spawn.ts` | `loadProductionEnv()` lendo `~/.config/gtm-os/.env` |
| `src/types/electron.d.ts` | **NOVO** — `Window.electron?` global |
| `tests/` | **NOVO** — estrutura unit + e2e |
| `vitest.config.ts` | **NOVO** |
| `playwright.config.ts` | **NOVO** (config dedicado pra tests; LinkedIn scraping continua usando launch direto) |
| `package.json` | scripts `test`, `test:watch`, `test:e2e` + devDeps Vitest |
| `.github/workflows/test.yml` | **NOVO** — unit em todos commits, E2E em PR |
| `README.md` | Seção "Setup em produção" com `~/.config/gtm-os/.env` |

### 5.7 — Itens deferidos

- **Coverage gate em CI** — adicionar quando codebase amadurecer.
- **E2E full pipeline (descoberta + prospecção)** — depende de mock de LinkedIn + Firecrawl. YAGNI fundação.
- **CSP nonce-based em script-src** — não necessário neste momento; `script-src 'self'` já bloqueia inline malicioso.
- **Code signing do `.deb`** — Linux não exige.
- **chmod 600 forçado em `~/.config/gtm-os/.env`** — usuário responsável; só recomendação no README.

---

## Próximos passos

1. ✅ Self-review da spec inteira (placeholders, contradições, escopo).
2. Usuário revisa o documento.
3. Invocar `superpowers:writing-plans` → gera plano de implementação com TDD ordering.
4. Validar test-first ordering (Step 5.5 do prevc-planning).
5. Salvar plano em `.context/plans/` (Lite mode handoff).
6. Gate check da Planning phase → avançar para Review (R).
