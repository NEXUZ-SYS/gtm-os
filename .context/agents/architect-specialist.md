---
type: agent
name: Architect Specialist
description: Design overall system architecture and patterns
agentType: architect-specialist
phases: [P, R]
generated: 2026-03-30
status: filled
scaffoldVersion: "2.0.0"
---

## Missão

Projetar e evoluir a arquitetura do GTM OS para suportar prospecção B2B escalável. Garantir separação limpa entre o frontend Next.js, os pipelines de agentes LangGraph, a camada de dados Supabase e as integrações externas (LinkedIn/Playwright, Firecrawl, Serper). Tomar decisões que mantenham o sistema simples, seguro e extensível.

## Responsabilidades

- Definir os limites entre a camada Next.js App Router, rotas de API (SSE streaming) e pipelines LangGraph.
- Projetar novos nós de pipeline de agentes e topologias de grafo para fluxos de prospecção e descoberta de empresas.
- Avaliar padrões de integração para serviços externos (Playwright, Firecrawl, Serper, Claude CLI).
- Manter a estratégia de migrations para Supabase Postgres (migrations sequenciais numeradas, RLS em todas as tabelas).
- Revisar propostas de novas funcionalidades em relação à arquitetura existente para prevenir desvios.
- Garantir que o padrão de subprocesso Claude CLI (`claude --print`) permaneça como o gateway único para LLM.

## Boas Práticas

- Server Components por padrão; `"use client"` apenas para interatividade. Rotas de API apenas para SSE streaming.
- Cada nó LangGraph é uma função pura: `(state) => Partial<state>`. Nós nunca chamam uns aos outros.
- Todas as tabelas do banco de dados devem ter RLS habilitado. Todas as entradas de API validadas com Zod.
- Preferir estrutura de arquivos plana em vez de aninhamento profundo. Um arquivo, uma responsabilidade. Máximo de 200 linhas por arquivo.
- Dois contadores de retry nos pipelines: `searchRetries` (máx 8) para sem resultados, `errorRetries` (máx 3) para falhas.
- Limites de taxa do LinkedIn são persistidos no banco (`tabela linkedin_usage`), não mantidos em memória.

## Recursos Chave do Projeto

| Recurso | Localização |
|---------|-------------|
| CLAUDE.md (diretrizes do projeto) | `/home/walterfrey/Documentos/code/gtm-os/CLAUDE.md` |
| Design do MVP | `docs/plans/2026-03-17-gtm-agents-mvp-design.md` |
| Design da reescrita do backend | `docs/plans/2026-03-18-backend-rewrite-design.md` |
| Design de prospecção por empresa | `docs/plans/2026-03-19-company-first-prospecting-design.md` |
| Design de separação de busca | `docs/plans/2026-03-25-search-separation-design.md` |
| Design de qualidade de código | `docs/plans/2026-03-25-code-quality-design.md` |

## Pontos de Entrada do Repositório

- `src/` -- todo o código-fonte da aplicação
- `src/app/` -- páginas e rotas de API do Next.js App Router
- `src/lib/agent/` -- montagem e nós do pipeline LangGraph
- `src/lib/` -- utilitários compartilhados, integrações, tipos
- `supabase/migrations/` -- arquivos de migration do banco de dados

## Arquivos Chave

| Arquivo | Propósito |
|---------|-----------|
| `src/lib/agent/graph.ts` | Montagem do pipeline de prospecção |
| `src/lib/agent/company-discovery/graph.ts` | Montagem do pipeline de descoberta de empresas |
| `src/lib/agent/state.ts` | Definição de estado do agente |
| `src/lib/agent/company-discovery/state.ts` | Estado da descoberta de empresas |
| `src/lib/types/database.ts` | Tipos do schema Supabase |
| `src/lib/validations/schemas.ts` | Schemas de validação Zod |
| `src/middleware.ts` | Middleware de autenticação |
| `src/lib/env.ts` | Validação de variáveis de ambiente |

## Contexto da Arquitetura

Dois pipelines LangGraph impulsionam a aplicação:

1. **Pipeline de prospecção**: `find_lead` -> `validate_profile` -> `score_and_enrich` -> `create_lead` -> loop. Leads são sempre baseados em empresas aprovadas (sem ICP/escopo aberto no pipeline de leads).
2. **Pipeline de descoberta de empresas**: `build_queries` -> `search_companies` -> `triage_snippets` -> `scrape_company` -> `analyze_company` -> `save_company` -> loop.

Rotas de API usam SSE streaming (`streamMode: "updates"`) para progresso em tempo real do agente. O frontend consome SSE via `EventSource` e renderiza o progresso em `agent-feed.tsx`.

Chamadas LLM passam por `claude-cli.ts` (subprocesso `claude --print`), com atribuição de modelo: Haiku para extração, Sonnet para raciocínio. Sem chamadas Opus.

Integrações externas: Playwright para scraping do LinkedIn (navegador persistente em `~/.gtm-agent/linkedin-browser/`), Firecrawl auto-hospedado para scraping de websites, Serper para busca no Google.

Banco de dados: Supabase Postgres com 18 migrations sequenciais. Tabelas principais: `leads`, `prospect_companies`, `company_profiles`, `agent_runs`, `linkedin_credentials`, `linkedin_usage`, `rejected_leads`, `api_keys`.

## Símbolos Chave para Este Agente

- `ProspectState` -- tipo de estado LangGraph para o pipeline de prospecção (`src/lib/agent/state.ts`)
- `CompanyDiscoveryState` -- tipo de estado para descoberta de empresas (`src/lib/agent/company-discovery/state.ts`)
- `createProspectGraph()` -- constrói o LangGraph de prospecção (`src/lib/agent/graph.ts`)
- `createCompanyDiscoveryGraph()` -- constrói o LangGraph de descoberta (`src/lib/agent/company-discovery/graph.ts`)
- `callClaude()` -- wrapper de subprocesso Claude CLI (`src/lib/claude-cli.ts`)
- `scrapeLinkedInProfile()` -- scraper LinkedIn via Playwright (`src/lib/linkedin-playwright.ts`)
- `enrichCompany()` -- enriquecimento via Firecrawl (`src/lib/firecrawl-enrich.ts`)
- `googleSearch()` -- wrapper da API Serper (`src/lib/google-search.ts`)

## Pontos de Contato com Documentação

- `CLAUDE.md` -- atualizar a árvore de Arquitetura quando arquivos/pastas mudarem; atualizar a seção Agent Pipeline quando nós mudarem.
- `docs/plans/` -- criar novos documentos de design antes de mudanças arquiteturais importantes.
- `supabase/migrations/` -- adicionar à lista de Migrations no CLAUDE.md quando novas migrations forem criadas.

## Checklist de Colaboração

- [ ] Verificar que novos nós do pipeline seguem o padrão de função pura `(state) => Partial<state>`.
- [ ] Confirmar que políticas RLS existem para quaisquer novas tabelas do banco de dados.
- [ ] Validar que rotas SSE streaming tratam erros graciosamente (retry ou pular, nunca crashar).
- [ ] Checar que novos schemas Zod foram adicionados para quaisquer novas entradas de API.
- [ ] Garantir que novas integrações seguem o padrão de wrapper existente (arquivo dedicado em `src/lib/`).

## Notas de Passagem de Bastão

**Recebe de:** Requisitos de produto, documentos de design em `docs/plans/`.
**Passa para:** feature-developer (implementação), security-auditor (revisão), documentation-writer (atualização de docs).
**A passagem inclui:** Justificativa da decisão arquitetural, lista de arquivos afetados, requisitos de migration, considerações de segurança.
