---
type: doc
name: development-workflow
description: Day-to-day engineering processes, branching, and contribution guidelines
category: workflow
generated: 2026-04-07
status: filled
scaffoldVersion: "2.0.0"
---

# Fluxo de Desenvolvimento

## Estrategia de Branches

- **Branch principal**: `main` -- codigo pronto para producao.
- **Branches de feature**: `feat/<descricao>`, `fix/<descricao>`, `chore/<descricao>`.
- Commits pequenos e focados. Uma feature por commit.

## Convencoes de Commit

Prefixe commits com um tipo:

- `feat:` -- nova funcionalidade
- `fix:` -- correcao de bug
- `refactor:` -- reestruturacao de codigo sem mudanca de comportamento
- `docs:` -- apenas documentacao
- `chore:` -- ferramentas, configuracao, dependencias

## Comandos de Desenvolvimento

```bash
npm run dev          # Inicia o servidor de desenvolvimento Next.js
npm run build        # Build de producao (captura erros de tipo)
npm run lint         # ESLint
```

## Configuracao de Servicos Externos

Antes de rodar a aplicacao localmente, estes servicos precisam estar disponiveis:

1. **Supabase**: Defina `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`.
2. **Firecrawl**: Execute `docker compose -f docker-compose.firecrawl.yml up -d`. Padrao em `http://localhost:3002`.
3. **Navegador LinkedIn**: Primeiro login via `npx playwright open --user-data-dir="$HOME/.gtm-agent/linkedin-browser" https://www.linkedin.com/login`.
4. **Chave de criptografia**: Defina `LINKEDIN_ENCRYPTION_KEY` para criptografia de credenciais.
5. **Chave de API Serper**: Armazenada criptografada no banco via pagina de Integracoes (`/settings/integrations`).

## Variaveis de Ambiente Obrigatorias

Definidas em `src/lib/env.ts`:

| Variavel | Obrigatoria | Observacoes |
|----------|-------------|-------------|
| `NEXT_PUBLIC_SUPABASE_URL` | Sim | URL do projeto Supabase |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Sim | Chave anonima do Supabase |
| `SUPABASE_SERVICE_ROLE_KEY` | Sim | Apenas lado servidor |
| `LINKEDIN_ENCRYPTION_KEY` | Sim | Segredo para derivacao de chave AES-256-GCM |
| `FIRECRAWL_URL` | Nao | Padrao `http://localhost:3002` |

## Migracoes de Banco de Dados

As migracoes ficam em `supabase/migrations/` (2 arquivos: `001_initial_schema.sql` consolida as 18 migracoes originais, e `019_add_company_prospecting_tracking.sql` adiciona as colunas `last_prospected_at` e `leads_generated` em `prospect_companies`).

## Documentos de Design

Documentos de design e planos de implementacao ficam em `docs/plans/`. Cada feature tem um par de documentos: design e implementacao. Consulte-os antes de modificar uma feature para entender a motivacao.

## Estilo de Codigo

- TypeScript modo estrito, sem tipos `any`.
- Apenas Tailwind CSS (sem CSS modules).
- shadcn/ui para primitivos de UI.
- Schemas Zod como fonte unica de verdade para validacao; inferir tipos com `z.infer<>`.
- Maximo 3 niveis de aninhamento. Dividir arquivos acima de 200 linhas.
