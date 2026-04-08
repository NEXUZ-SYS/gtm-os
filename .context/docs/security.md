---
type: doc
name: security
description: Security policies, authentication, secrets management, and compliance requirements
category: security
generated: 2026-04-07
status: filled
scaffoldVersion: "2.0.0"
---

# Seguranca

## Autenticacao

- **Provedor**: Supabase Auth (suporta OAuth e email/senha).
- **Gerenciamento de sessao**: Middleware em `src/middleware.ts` atualiza sessoes a cada requisicao via `updateSession()`.
- **Rotas protegidas**: Todas as rotas em `src/app/(app)/` exigem autenticacao. Rotas publicas: `/login`, `/auth/callback`.

## Row Level Security (RLS)

Todas as tabelas do banco de dados tem RLS habilitado. Todas as consultas passam pelo cliente Supabase que aplica as politicas de RLS. A coluna `user_id` e obrigatoria em todas as insercoes.

A `SUPABASE_SERVICE_ROLE_KEY` ignora o RLS e e usada apenas no lado do servidor -- nunca exposta a componentes do cliente.

## Gerenciamento de Segredos

### Variaveis de Ambiente

Definidas e validadas na inicializacao em `src/lib/env.ts`. A aplicacao falha imediatamente se variaveis obrigatorias estiverem ausentes.

| Segredo | Armazenamento |
|---------|--------------|
| Chaves Supabase | `.env.local` (3 variaveis) |
| `LINKEDIN_ENCRYPTION_KEY` | `.env.local` |
| `FIRECRAWL_URL` | `.env.local` (opcional) |
| Chave de API Serper | Criptografada no banco (tabela `api_keys`) |
| Credenciais LinkedIn | Criptografadas no banco (tabela `linkedin_credentials`) |

### Criptografia

Credenciais armazenadas no banco de dados usam criptografia AES-256-GCM (`src/lib/encryption.ts`):
- Salt aleatorio de 16 bytes por operacao de criptografia (derivacao de chave via `scryptSync`).
- IV aleatorio de 16 bytes por operacao.
- Formato: `salt:iv:authTag:ciphertext` (codificado em hex).
- Suporte a formato legado (`iv:tag:encrypted` com salt fixo) para compatibilidade retroativa.

## Validacao de Entrada

Todas as entradas de API sao validadas com schemas Zod (`src/lib/validations/schemas.ts`). Nenhum uso direto de `request.body`.

## Rate Limiting

Rate limiter em memoria em `src/lib/security/rate-limit.ts`:
- **Janela**: 60 segundos
- **Maximo de requisicoes**: 5 por identificador por janela
- Aplicado em rotas de API, especialmente `/api/prospect`.

Rate limits especificos do LinkedIn sao persistidos na tabela `linkedin_usage` do banco de dados:
- 50 scrapes de perfil por dia
- 30 buscas por dia

## Padroes Proibidos

Estes sao aplicados por revisao de codigo e diretrizes do projeto:

- Sem `dangerouslySetInnerHTML` -- jamais.
- Sem `eval()` ou `Function()` -- jamais.
- Sem scripts inline em producao (headers CSP aplicados).
- Sem tipos `any` -- use `unknown` e faca narrowing.
- Sem segredos hardcoded -- todos os segredos em variaveis de ambiente ou armazenamento criptografado no banco.
- Sem chave `service_role` no lado do cliente.
- Sanitizar todas as entradas do usuario antes de renderizar ou consultar.
