---
type: doc
name: tooling
description: Scripts, IDE settings, automation, and developer productivity tips
category: tooling
generated: 2026-04-07
status: filled
scaffoldVersion: "2.0.0"
---

# Ferramentas

## Scripts NPM

```bash
npm run dev          # Inicia o servidor de desenvolvimento Next.js (hot reload)
npm run build        # Build de producao (verificacao de tipos + compilacao)
npm run start        # Serve o build de producao
npm run lint         # Executa o ESLint
```

## Servicos Externos

### Firecrawl (Enriquecimento de Empresas)

Self-hosted via Docker. Converte sites de empresas em markdown limpo para analise com Claude.

```bash
docker compose -f docker-compose.firecrawl.yml up -d
```

Roda em `http://localhost:3002` por padrao. Sobrescreva com a variavel de ambiente `FIRECRAWL_URL`.

### Navegador LinkedIn

Playwright com perfil Chromium persistente. Dados de sessao em `~/.gtm-agent/linkedin-browser/`.

```bash
# Primeiro login
npx playwright open --user-data-dir="$HOME/.gtm-agent/linkedin-browser" https://www.linkedin.com/login
```

Apos fazer login uma vez, a sessao persiste entre reinicializacoes da aplicacao. Se expirar durante a prospecao, a aplicacao lanca `LinkedInAuthError` e exibe um modal de re-login no frontend.

### Supabase

Banco de dados + autenticacao. Migracoes em `supabase/migrations/` (2 arquivos: schema inicial consolidado + rastreamento de prospecao). Para desenvolvimento local, use o Supabase CLI ou um projeto hospedado.

### Serper API

API de busca do Google. A chave de API e armazenada criptografada no banco de dados, gerenciada pela pagina de Integracoes em `/settings/integrations`.

## Claude Code CLI

A inferencia LLM roda via subprocesso `claude --print` (`src/lib/claude-cli.ts`). Isso fornece chamadas de IA com custo zero durante desenvolvimento e producao.

Atribuicao de modelos:
- **Haiku**: Tarefas de extracao (dork queries, parsing de busca, enriquecimento, construcao de queries de descoberta)
- **Sonnet**: Tarefas de raciocinio (triagem, pontuacao, analise de perfil, analise de empresa)

## Dependencias Principais

| Pacote | Finalidade |
|--------|-----------|
| `@langchain/langgraph` | Orquestracao de pipeline de agentes |
| `@langchain/core` | Abstracoes base do LangChain |
| `@supabase/ssr` | Cliente Supabase server-side para Next.js |
| `playwright` | Automacao de navegador para LinkedIn |
| `zod` | Validacao de schema em tempo de execucao |
| `@dnd-kit/*` | Drag-and-drop para pipeline Kanban |
| `xlsx` | Parsing de CSV/XLSX para importacao em lote de empresas |
| `next` | Framework React (App Router) |
| `tailwindcss` | CSS utilitario |

## Convencoes de Organizacao de Arquivos

- Componentes especificos de pagina colocalizados com as paginas em `src/app/(app)/`.
- Componentes compartilhados em `src/components/`.
- Primitivos de UI (shadcn/ui) em `src/components/ui/`.
- Nos de agente em `src/lib/agent/nodes/` e `src/lib/agent/company-discovery/nodes/`.
- Um arquivo, uma responsabilidade. Dividir arquivos acima de 200 linhas.
