---
type: doc
name: project-overview
description: High-level overview of the project, its purpose, and key components
category: overview
generated: 2026-04-07
status: filled
scaffoldVersion: "2.0.0"
---

# Visao Geral do Projeto

## O que e o GTM OS?

GTM OS (Go-to-Market Operating System) e uma plataforma de prospecao B2B com inteligencia artificial. Ele automatiza o processo de encontrar empresas-alvo, identificar tomadores de decisao, validar seus perfis no LinkedIn, pontua-los e criar leads qualificados -- tudo por meio de pipelines de agentes com LangGraph.

## Problema que Resolve

A prospecao B2B manual e lenta e repetitiva: pesquisar no Google, vasculhar o LinkedIn, avaliar o fit de empresas e registrar contatos. O GTM OS automatiza todo esse fluxo de trabalho mantendo o humano no controle para aprovacao de empresas e revisao de leads.

## Principais Capacidades

1. **Descoberta de Empresas**: Encontra automaticamente empresas que correspondem ao ICP usando Google Search + analise de sites via Firecrawl + pontuacao com Claude.
2. **Prospecao de Leads**: Para empresas aprovadas, encontra tomadores de decisao via LinkedIn, valida seus perfis, pontua o fit e cria leads.
3. **Integracao com LinkedIn**: Scraping direto via Playwright com sessoes de navegador persistentes. Sem dependencia de APIs de terceiros do LinkedIn.
4. **Gestao de Pipeline**: Quadro Kanban para acompanhar leads por estagios (Novo, Contatado, Respondeu, Reuniao, Ganho/Perdido).
5. **Custo Zero de LLM**: Toda a inferencia de IA roda via subprocesso Claude Code CLI (`claude --print`), sem cobranca de API.

## Stack Tecnologico

| Camada | Tecnologia |
|--------|------------|
| Frontend | Next.js 14 (App Router), TypeScript, Tailwind CSS, shadcn/ui |
| Agente | LangGraph.js com subprocesso Claude Code CLI |
| Busca | Serper (Google Search API) |
| LinkedIn | Playwright (navegador persistente, scraping direto) |
| Enriquecimento | Firecrawl (self-hosted via Docker, website-to-markdown) |
| Banco de Dados | Supabase (Postgres + Auth + RLS) |
| Validacao | Zod |
| Criptografia | AES-256-GCM com salt aleatorio por credencial |

## Repositorio

- **Nome do pacote**: `gtm-agent`
- **GitHub**: `github.com/ohcarioca/gtm-agents`
- **Ponto de entrada**: `src/app/` (Next.js App Router)
- **Pipelines de agente**: `src/lib/agent/` (prospecao) e `src/lib/agent/company-discovery/` (descoberta)

## Estado Atual

O MVP esta funcional com:
- Dois pipelines de agente completos (prospecao + descoberta de empresas)
- CRUD completo para empresas, contatos e leads
- Scraping do LinkedIn com persistencia de sessao e rate limiting
- Enriquecimento de empresas via Firecrawl
- Pagina de integracoes para gerenciamento de chaves de API
- Nenhum framework de testes configurado ainda (planejado)
