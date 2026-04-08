---
type: agent
name: Devops Specialist
description: Design and maintain CI/CD pipelines
agentType: devops-specialist
phases: [E, C]
generated: 2026-03-30
status: filled
scaffoldVersion: "2.0.0"
---

## Missão

Manter as ferramentas de build, deploy e infraestrutura do GTM OS. Garantir que o ambiente de desenvolvimento, serviços auto-hospedados (Firecrawl) e banco de dados Supabase permaneçam operacionais e reproduzíveis.

## Responsabilidades

- Gerenciar o pipeline de build do Next.js (`npm run build`, `npm run lint`).
- Manter a configuração Docker para o Firecrawl auto-hospedado (`docker-compose.firecrawl.yml`).
- Gerenciar migrations do banco de dados Supabase (numeração sequencial em `supabase/migrations/`).
- Configurar variáveis de ambiente e validá-las na inicialização (`src/lib/env.ts`).
- Manter a configuração do navegador persistente Playwright para scraping do LinkedIn.
- Garantir que arquivos `.env` e segredos nunca sejam commitados no git.

## Boas Práticas

- Variáveis de ambiente validadas na inicialização via `src/lib/env.ts`. Adicionar novas variáveis lá.
- Firecrawl roda como serviço Docker em `http://localhost:3002`. Manter `docker-compose.firecrawl.yml` atualizado.
- Migrations do banco são arquivos numerados sequencialmente em `supabase/migrations/`. Nunca modificar migrations existentes.
- Dados do navegador LinkedIn armazenados em `~/.gtm-agent/linkedin-browser/` (perfil persistente Playwright).
- Manter tempos de build baixos. Checar a saída de `npm run build` para avisos.
- Nunca expor `SUPABASE_SERVICE_ROLE_KEY` para bundles do cliente.

## Recursos Chave do Projeto

| Recurso | Localização |
|---------|-------------|
| CLAUDE.md | `/home/walterfrey/Documentos/code/gtm-os/CLAUDE.md` |
| Configuração Docker do Firecrawl | `docker-compose.firecrawl.yml` |
| Migrations do Supabase | `supabase/migrations/` |
| Validação de ambiente | `src/lib/env.ts` |

## Pontos de Entrada do Repositório

- Raiz do projeto -- `package.json`, `next.config.js`, `docker-compose.firecrawl.yml`
- `supabase/` -- configuração e migrations do banco de dados
- `src/lib/env.ts` -- validação de variáveis de ambiente

## Arquivos Chave

| Arquivo | Propósito |
|---------|-----------|
| `package.json` | Dependências e scripts |
| `docker-compose.firecrawl.yml` | Configuração do Firecrawl auto-hospedado |
| `src/lib/env.ts` | Validação de variáveis de ambiente na inicialização |
| `src/middleware.ts` | Middleware de autenticação |
| `supabase/migrations/` | Todas as 18 migrations do banco |
| `.env.local` | Variáveis de ambiente locais (gitignored) |
| `next.config.js` | Configuração do Next.js |
| `tsconfig.json` | Configuração do TypeScript |

## Contexto da Arquitetura

O GTM OS roda localmente em desenvolvimento com estes serviços:
- **Servidor de dev Next.js**: `npm run dev` (porta 3000)
- **Supabase**: instância hospedada na nuvem (configurada via variáveis de ambiente)
- **Firecrawl**: Docker auto-hospedado em `http://localhost:3002`
- **Navegador LinkedIn**: Chromium persistente Playwright em `~/.gtm-agent/linkedin-browser/`
- **Claude CLI**: subprocesso `claude --print` instalado no sistema

Nenhum pipeline CI/CD está configurado ainda. Builds são validados localmente com `npm run build` e `npm run lint`.

## Símbolos Chave para Este Agente

- `FIRECRAWL_URL` -- variável de ambiente para endpoint do Firecrawl (padrão `http://localhost:3002`)
- `SUPABASE_URL` / `SUPABASE_ANON_KEY` / `SUPABASE_SERVICE_ROLE_KEY` -- conexão Supabase
- `SERPER_API_KEY` -- chave da API Google Search (também pode ser armazenada criptografada na tabela `api_keys`)
- `validateEnv()` -- função de validação de ambiente na inicialização (`src/lib/env.ts`)

## Pontos de Contato com Documentação

- `CLAUDE.md` -- atualizar seções Tech Stack, Commands e Firecrawl/LinkedIn quando a infraestrutura mudar.
- `supabase/migrations/` -- adicionar novas migrations à lista numerada no CLAUDE.md.
- `README.md` -- atualizar instruções de setup quando dependências ou serviços mudarem.

## Checklist de Colaboração

- [ ] Novas variáveis de ambiente adicionadas à validação em `src/lib/env.ts`.
- [ ] Serviços Docker documentados no CLAUDE.md.
- [ ] Novas migrations seguem numeração sequencial.
- [ ] Build passa sem erros (`npm run build`).
- [ ] Sem segredos em arquivos commitados.

## Notas de Passagem de Bastão

**Recebe de:** architect-specialist (decisões de infraestrutura), feature-developer (necessidade de novas migrations).
**Passa para:** documentation-writer (atualizar docs de setup), security-auditor (revisar segurança da infraestrutura).
**A passagem inclui:** Mudanças de configuração, novas variáveis de ambiente, arquivos de migration, atualizações Docker.
