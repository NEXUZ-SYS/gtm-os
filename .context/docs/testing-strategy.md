---
type: doc
name: testing-strategy
description: Test frameworks, patterns, coverage requirements, and quality gates
category: testing
generated: 2026-04-07
status: filled
scaffoldVersion: "2.0.0"
---

# Estrategia de Testes

## Estado Atual

Nenhum framework de testes esta configurado no projeto atualmente. O `package.json` nao possui script de teste nem dependencias de teste.

## Portoes de Qualidade Existentes

Apesar de nao haver testes automatizados, o projeto garante qualidade atraves de:

1. **TypeScript modo estrito**: Captura erros de tipo em tempo de compilacao.
2. **`npm run build`**: O build de producao serve como portao de verificacao de tipos e compilacao.
3. **`npm run lint`**: ESLint captura problemas de qualidade de codigo.
4. **Validacao Zod**: Validacao de schema em tempo de execucao em todas as entradas de API impede que dados malformados cheguem a logica de negocios.
5. **Politicas RLS**: Seguranca no nivel do banco de dados testada implicitamente pelo uso normal.

## Estrategia de Testes Recomendada (Planejada)

Quando testes forem introduzidos, a seguinte abordagem se alinha com a arquitetura do projeto:

### Testes Unitarios

- **Nos de agente**: Cada no do LangGraph e uma funcao pura `(state) => Partial<state>`, tornando-os alvos ideais para testes unitarios.
- **Funcoes utilitarias**: `src/lib/encryption.ts`, `src/lib/security/rate-limit.ts`, `src/lib/utils.ts`.
- **Schemas Zod**: Validar que os schemas aceitam entradas validas e rejeitam entradas invalidas.

### Testes de Integracao

- **Rotas de API**: Testar endpoints de streaming SSE (`/api/prospect`, `/api/companies/discover`) com servicos externos mockados.
- **Server Actions**: Testar mutacoes em arquivos `actions.ts` com banco de dados de teste.
- **Supabase RLS**: Verificar que as politicas RLS restringem corretamente o acesso por usuario.

### Testes E2E

- **Playwright** (ja e uma dependencia do projeto para scraping do LinkedIn): Pode ser estendido para testes E2E baseados em navegador.
- Fluxos principais: login, descoberta de empresas, prospecao, gestao de pipeline.

### O que Nao Testar

- Primitivos shadcn/ui (testados upstream).
- Conteudo de saida do LLM (nao-deterministico). Testar que o wrapper da CLI lida com sucesso/falha, nao o conteudo.
- Respostas do Firecrawl/Serper (mockar na fronteira).
