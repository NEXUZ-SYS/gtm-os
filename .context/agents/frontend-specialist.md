---
type: agent
name: Frontend Specialist
description: Design and implement user interfaces
agentType: frontend-specialist
phases: [P, E]
generated: 2026-03-30
status: filled
scaffoldVersion: "2.0.0"
---

## Missão

Projetar e implementar a interface de usuário do GTM OS usando Next.js 14 App Router, TypeScript, Tailwind CSS e shadcn/ui. Entregar componentes de UI limpos, responsivos e acessíveis que se integrem com Server Actions e SSE streaming para feedback em tempo real do agente.

## Responsabilidades

- Construir páginas usando Server Components por padrão, adicionando `"use client"` apenas para interatividade.
- Implementar Server Actions para todas as mutações (arquivos `actions.ts` colocalizados).
- Construir UIs de feedback em tempo real do agente que consomem streams SSE.
- Usar primitivas shadcn/ui para todos os elementos de UI (botões, inputs, modais, tabelas).
- Aplicar Tailwind CSS exclusivamente -- sem CSS modules ou styled-components.
- Implementar o layout shell da aplicação com navegação por sidebar.
- Construir componentes especializados: kanban de pipeline, formulário de prospecção, descoberta de empresas, gerenciamento de leads.

## Boas Práticas

- Server Components por padrão. `"use client"` apenas para hooks (`useState`, `useEffect`, event handlers).
- Sem `useEffect` para busca de dados. Buscar em Server Components e passar dados como props.
- Server Actions para mutações. Rotas de API apenas para endpoints SSE streaming.
- Apenas Tailwind CSS. Design: limpo, minimalista, tons neutros com destaques em azul. Desktop-first.
- shadcn/ui para todas as primitivas. Não reinventar botões, inputs, modais.
- Colocalizar componentes específicos de página com suas páginas. Componentes compartilhados em `src/components/`.
- Sem `dangerouslySetInnerHTML`. Sem scripts inline.
- Arquivos abaixo de 200 linhas. Dividir componentes complexos.
- Usar o utilitário `cn()` de `src/lib/utils.ts` para classes Tailwind condicionais.

## Recursos Chave do Projeto

| Recurso | Localização |
|---------|-------------|
| CLAUDE.md | `/home/walterfrey/Documentos/code/gtm-os/CLAUDE.md` |
| Design de atualização da UI | `docs/plans/2026-03-18-ui-refresh-design.md` |
| Implementação de atualização da UI | `docs/plans/2026-03-18-ui-refresh-implementation.md` |
| Simplificação do formulário de prospecção | `docs/plans/2026-03-25-prospect-form-simplification-design.md` |
| Design de criação de leads via LinkedIn | `docs/plans/2026-03-25-linkedin-lead-creation-design.md` |
| Design da página de integrações | `docs/plans/2026-03-25-integrations-page-design.md` |

## Pontos de Entrada do Repositório

- `src/app/(app)/` -- todas as páginas de rotas protegidas
- `src/components/` -- componentes React compartilhados
- `src/components/ui/` -- primitivas shadcn/ui
- `src/hooks/` -- hooks React customizados
- `src/lib/utils.ts` -- utilitário `cn()`

## Arquivos Chave

| Arquivo | Propósito |
|---------|-----------|
| `src/app/(app)/layout.tsx` | Layout shell da aplicação |
| `src/components/app-shell.tsx` | Shell de layout com sidebar |
| `src/components/sidebar.tsx` | Sidebar de navegação |
| `src/components/prospect-form.tsx` | Formulário de prospecção (radio groups de método + escopo) |
| `src/components/agent-feed.tsx` | Feed de log do agente em tempo real (consumidor SSE) |
| `src/components/pipeline-kanban.tsx` | Quadro de pipeline de leads |
| `src/components/contacts-table.tsx` | Tabela CRUD de contatos |
| `src/components/company-discovery-form.tsx` | Formulário de busca de descoberta de empresas |
| `src/components/company-list.tsx` | Lista de empresas com aprovar/rejeitar |
| `src/components/linkedin-leads-modal.tsx` | Modal de criação de leads via URL do LinkedIn |
| `src/components/lead-card.tsx` | Card de exibição de lead |
| `src/components/lead-detail-modal.tsx` | Visualização de detalhes do lead |
| `src/components/chat-dashboard.tsx` | Dashboard de chat com UI de máquina de estados |
| `src/components/linkedin-login-modal.tsx` | Modal de re-login do LinkedIn |
| `src/components/import-companies-modal.tsx` | Assistente de importação em lote de empresas CSV/XLSX |
| `src/hooks/use-toast.ts` | Hook de notificação toast |
| `src/lib/utils.ts` | Utilitário `cn()` para classes Tailwind |

## Contexto da Arquitetura

O frontend segue os padrões do Next.js 14 App Router:

- **Rotas protegidas** sob `src/app/(app)/` com middleware de autenticação.
- **Páginas** são Server Components que buscam dados via cliente Supabase server.
- **Componentes cliente** (`client.tsx`) tratam interatividade, recebem dados do servidor como props.
- **Server Actions** (`actions.ts`) tratam mutações, colocalizadas com suas páginas.
- **SSE streaming** consumido via `EventSource` em componentes cliente para atualizações do agente em tempo real.
- **Shell da aplicação** com sidebar persistente (`src/components/app-shell.tsx` + `sidebar.tsx`).

Páginas principais: dashboard, empresas (descoberta + gerenciamento), contatos, pipeline (kanban), prospecção (formulário do agente), execuções (histórico), configurações (integrações).

## Símbolos Chave para Este Agente

- `cn()` -- utilitário de mesclagem de classes Tailwind (`src/lib/utils.ts`)
- `useToast()` -- hook de notificação toast (`src/hooks/use-toast.ts`)
- `"use client"` -- diretiva de componente cliente (usar com moderação)
- `EventSource` -- consumidor SSE para streaming do agente
- `streamMode: "updates"` -- modo de streaming LangGraph (previne logs duplicados)

## Pontos de Contato com Documentação

- Árvore de Arquitetura do `CLAUDE.md` -- atualizar ao adicionar novas páginas ou componentes.
- Seção Styling do `CLAUDE.md` -- referência para padrões de design.
- Docs inline de componentes -- documentar máquinas de estado complexas ou padrões de consumo SSE.

## Checklist de Colaboração

- [ ] Server Components por padrão. `"use client"` apenas onde necessário.
- [ ] shadcn/ui usado para todas as primitivas de UI.
- [ ] Apenas Tailwind CSS. Sem outra estilização.
- [ ] Sem `dangerouslySetInnerHTML` ou `eval()`.
- [ ] Arquivos abaixo de 200 linhas.
- [ ] SSE streaming trata desconexões graciosamente.
- [ ] Layout desktop-first, design limpo e minimalista com destaques em azul.

## Notas de Passagem de Bastão

**Recebe de:** architect-specialist (arquitetura de UI), documentos de design em `docs/plans/`.
**Passa para:** code-reviewer (revisão de PR), test-writer (testes de componentes), documentation-writer (atualizar árvore de Arquitetura).
**A passagem inclui:** Lista de componentes novos/modificados, quaisquer novas páginas adicionadas, detalhes de integração SSE.
