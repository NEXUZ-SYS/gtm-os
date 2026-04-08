---
type: doc
name: glossary
description: Project terminology, type definitions, domain entities, and business rules
category: glossary
generated: 2026-04-07
status: filled
scaffoldVersion: "2.0.0"
---

# Glossario

## Entidades de Dominio

**Lead**: Um contato qualificado (pessoa) associado a uma empresa. Armazenado na tabela `leads`. Possui pontuacao, dados de perfil do LinkedIn e estagio no pipeline.

**Prospect Company**: Uma empresa descoberta ou adicionada manualmente como alvo potencial. Armazenada em `prospect_companies`. Deve ser aprovada antes que leads sejam gerados a partir dela.

**Company Profile**: Dados enriquecidos da empresa incluindo setor, numero de funcionarios, stack tecnologico, produtos e status de contratacao. Construido a partir do scraping de sites via Firecrawl + analise com Claude.

**Agent Run**: Uma execucao unica de um pipeline LangGraph. Registrada em `agent_runs` com logs passo a passo completos para observabilidade.

**Rejected Lead**: Um lead que falhou na validacao ou teve pontuacao abaixo do limite. Salvo em `rejected_leads` para deduplicacao entre execucoes -- execucoes subsequentes pulam esses automaticamente.

**Segment**: Conceito legado de agrupamento. `segment_id` e anulavel em leads (migracao `012`). Segments foram removidos da UI; parametros de prospecao sao passados inline.

## Estagios do Pipeline

Leads percorrem um pipeline Kanban:
- **New** -- lead recem-criado
- **Contacted** -- abordagem enviada
- **Replied** -- prospecto respondeu
- **Meeting** -- reuniao agendada
- **Won** / **Lost** -- resultados finais

## Conceitos de Prospecao

**Method**: Como os leads sao encontrados.
- `full` -- Google Search + LinkedIn + enriquecimento via Firecrawl
- `linkedin_direct` -- apenas LinkedIn + Firecrawl (pula o Google)

**Scope**: De onde os leads sao buscados.
- `companies` -- da lista de empresas aprovadas
- `icp` -- dos tipos de empresa do ICP + regiao alvo

**Dork Query**: Uma consulta de busca no Google construida a partir de templates (sem LLM) para encontrar perfis do LinkedIn correspondentes a cargos-alvo em empresas especificas.

**Company People Search**: Quando uma empresa tem `linkedin_url`, o agente busca na pagina de pessoas da empresa no LinkedIn (`/company/{slug}/people/?keywords={role}`) antes de recorrer a busca generica no LinkedIn.

## Termos Tecnicos

**RLS (Row Level Security)**: Controle de acesso no nivel do Postgres garantindo que usuarios so possam acessar seus proprios dados. Aplicado em todas as tabelas.

**Claude CLI**: O subprocesso `claude --print` usado para inferencia LLM com custo zero de API. Wrapper em `src/lib/claude-cli.ts`.

**Haiku / Sonnet**: Niveis de modelo do Claude. Haiku lida com tarefas de extracao (parsing, construcao de queries). Sonnet lida com tarefas de raciocinio (pontuacao, analise, triagem).

**SSE (Server-Sent Events)**: Protocolo de streaming usado pelas rotas de API de agente para enviar atualizacoes de progresso em tempo real ao frontend.

**Firecrawl**: Web scraper self-hosted que converte sites em markdown limpo. Usado para enriquecimento de empresas.

**Persistent Browser**: Instancia Chromium do Playwright com `userDataDir` em `~/.gtm-agent/linkedin-browser/` que mantem as sessoes de login do LinkedIn entre reinicializacoes.

## Tabelas do Banco de Dados (Principais)

| Tabela | Finalidade |
|--------|-----------|
| `leads` | Contatos qualificados com pontuacoes e estagio no pipeline |
| `prospect_companies` | Empresas-alvo (aprovadas/rejeitadas), rastreia `last_prospected_at` e `leads_generated` |
| `agent_runs` | Historico de execucao de pipelines e logs |
| `rejected_leads` | Leads que falharam na validacao (para deduplicacao) |
| `linkedin_credentials` | Dados de autenticacao criptografados do LinkedIn |
| `linkedin_usage` | Contadores persistentes de rate limit (50 scrapes/dia, 30 buscas/dia) |
| `api_keys` | Chaves de API criptografadas (ex.: Serper) |
