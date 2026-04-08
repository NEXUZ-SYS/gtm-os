---
type: doc
name: architecture
description: System architecture, layers, patterns, and design decisions
category: architecture
generated: 2026-04-07
status: filled
scaffoldVersion: "2.0.0"
---

# Arquitetura

## Camadas

O GTM OS segue uma arquitetura em camadas construida sobre o Next.js 14 App Router.

### Camada de Apresentacao

- **Paginas** (`src/app/(app)/`): Server Components por padrao; `"use client"` apenas para paginas interativas.
- **Componentes** (`src/components/`): Primitivos shadcn/ui em `ui/`, componentes de dominio no nivel superior (ex.: `pipeline-kanban.tsx`, `contacts-table.tsx`).
- **Layout**: `src/app/(app)/layout.tsx` fornece o shell autenticado da aplicacao; `src/components/app-shell.tsx` + `sidebar.tsx` gerenciam a navegacao.

### Camada de API

Endpoints de streaming SSE para operacoes de agente de longa duracao:

| Rota | Finalidade |
|------|-----------|
| `api/prospect/` | Stream SSE do pipeline de prospecao |
| `api/companies/discover/` | Stream SSE do pipeline de descoberta de empresas |
| `api/leads/from-linkedin/` | Stream SSE de criacao de leads via URL do LinkedIn |
| `api/enrich/` | Enriquecimento de empresas |
| `api/chat/parse/` | Parsing de linguagem natural |
| `api/linkedin/login/` | Abre navegador para login manual no LinkedIn |
| `api/linkedin/status/` | Verifica status da sessao do LinkedIn |
| `api/companies/autofill/` | Autopreenchimento de empresas |
| `api/auth/callback/` | Callback de OAuth do Supabase |

Server Actions (arquivos `actions.ts` colocalizados com as paginas) tratam mutacoes padrao.

### Camada de Agente

Dois pipelines LangGraph.js orquestram fluxos de trabalho de IA em multiplas etapas:

**Pipeline de Prospecao** (`src/lib/agent/graph.ts`):
```
find_lead -> validate_profile -> score_and_enrich -> create_lead -> loop
```

**Pipeline de Descoberta de Empresas** (`src/lib/agent/company-discovery/graph.ts`):
```
build_queries -> search_companies -> triage_snippets -> scrape_company -> analyze_company -> save_company -> loop
```

Cada no e uma funcao pura `(state) => Partial<state>`. Os nos nunca chamam uns aos outros; o grafo gerencia a orquestracao. O streaming usa `streamMode: "updates"`.

### Camada de Integracao

- **LLM**: Subprocesso Claude Code CLI (`src/lib/claude-cli.ts`) -- `claude --print` com custo zero de API. Haiku para extracao, Sonnet para raciocinio.
- **Busca**: Serper Google Search API (`src/lib/google-search.ts`).
- **LinkedIn**: Playwright com navegador persistente em `~/.gtm-agent/linkedin-browser/` (`src/lib/linkedin-playwright.ts`). Rate limits persistidos na tabela `linkedin_usage` do banco.
- **Enriquecimento**: Firecrawl self-hosted em `http://localhost:3002` (`src/lib/firecrawl-enrich.ts`).

### Camada de Dados

- **Banco de Dados**: Supabase (Postgres) com Row Level Security em todas as tabelas.
- **Autenticacao**: Supabase Auth com refresh de sessao via middleware (`src/middleware.ts`).
- **Tipos**: `src/lib/types/database.ts` para tipos do schema do Supabase.
- **Validacao**: Schemas Zod em `src/lib/validations/schemas.ts` como fonte unica de verdade.

## Decisoes de Design Chave

1. **Claude CLI ao inves de API**: Chamadas LLM usam subprocesso `claude --print`, evitando totalmente a cobranca de API.
2. **SSE para execucoes de agente**: Pipelines de longa duracao transmitem progresso via Server-Sent Events em vez de WebSockets, mantendo a infraestrutura simples.
3. **Server Components por padrao**: JavaScript no cliente apenas onde a interatividade exige.
4. **RLS em todo lugar**: Seguranca do banco de dados aplicada no nivel do Postgres, nao no codigo da aplicacao.
5. **Navegador LinkedIn persistente**: Reutiliza sessoes de login entre reinicializacoes, evitando fluxos de autenticacao repetidos.
6. **Duas estrategias de retry**: `searchRetries` (max 8) para resultados vazios vs `errorRetries` (max 3) para falhas.
7. **Deduplicacao de leads rejeitados**: Leads rejeitados salvos no banco para que execucoes subsequentes os pulem automaticamente.
8. **Prospecao a partir de empresas**: Leads sempre baseados em empresas pre-aprovadas do pipeline de descoberta.
