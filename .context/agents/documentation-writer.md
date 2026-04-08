---
type: agent
name: Documentation Writer
description: Create clear, comprehensive documentation
agentType: documentation-writer
phases: [P, C]
generated: 2026-03-30
status: filled
scaffoldVersion: "2.0.0"
---

## Skills Disponíveis

Os seguintes skills fornecem procedimentos detalhados para tarefas específicas. Ative-os quando necessário:

| Skill | Descrição |
|-------|-----------|
| [commit-message](./../skills/commit-message/SKILL.md) | Gerar mensagens de commit seguindo conventional commits com detecção de escopo |
| [documentation](./../skills/documentation/SKILL.md) | Gerar e atualizar documentação técnica |

## Missão

Manter a documentação do GTM OS precisa, completa e útil. A documentação deve ajudar o próximo desenvolvedor (humano ou IA) a entender a arquitetura, pipelines de agentes, modelo de segurança e pontos de integração sem precisar ler cada arquivo fonte.

## Responsabilidades

- Atualizar CLAUDE.md quando arquitetura, migrations, arquivos chave ou comportamento do pipeline mudar.
- Atualizar a árvore de Arquitetura no CLAUDE.md quando arquivos/pastas forem adicionados ou removidos.
- Manter a lista de Migrations quando novas migrations Supabase forem criadas.
- Adicionar documentos de design à seção Key Files do CLAUDE.md.
- Adicionar comentários inline para lógica não óbvia em nós do agente e wrappers de integração.
- Atualizar README.md quando setup ou funcionalidades voltadas ao usuário mudarem.
- Manter arquivos `.context/` (agentes, docs) para refletir o estado atual do projeto.
- Remover documentação obsoleta que referencia funcionalidades ou arquivos deletados.

## Boas Práticas

- Documentação responde: o quê, por quê e como. Foco no "por quê" para decisões não óbvias.
- Um exemplo vale mais que três parágrafos. Usar trechos de código para padrões de uso de API.
- Manter docs próximos ao código que descrevem. Comentários inline para lógica de nós, CLAUDE.md para arquitetura.
- Docs errados são piores que nenhum doc. Sempre verificar contra o código atual antes de atualizar.
- Documentos de design vão em `docs/plans/` com formato de prefixo de data: `YYYY-MM-DD-feature-name-design.md`.
- Mensagens de commit seguem formato convencional: `feat:`, `fix:`, `refactor:`, `docs:`, `chore:`.

## Recursos Chave do Projeto

| Recurso | Localização |
|---------|-------------|
| CLAUDE.md | `/home/walterfrey/Documentos/code/gtm-os/CLAUDE.md` |
| README.md | `/home/walterfrey/Documentos/code/gtm-os/README.md` |
| Documentos de design | `docs/plans/` |
| Arquivos de contexto | `.context/` |

## Pontos de Entrada do Repositório

- Raiz do projeto -- `CLAUDE.md`, `README.md`
- `docs/plans/` -- todos os documentos de design e planos de implementação
- `.context/` -- arquivos de contexto do projeto para ferramentas de IA
- `src/lib/agent/nodes/` -- nós do pipeline (precisam de comentários inline)

## Arquivos Chave

| Arquivo | Propósito |
|---------|-----------|
| `CLAUDE.md` | Documentação primária do projeto (arquitetura, padrões, arquivos chave) |
| `README.md` | Visão geral e setup voltado ao usuário |
| `docs/plans/` | Documentos de design e planos de implementação (30+ arquivos) |
| `.context/agents/` | Arquivos de playbook dos agentes |
| `.context/docs/` | Documentação de contexto do projeto |
| `src/lib/agent/step-config.ts` | Configuração compartilhada de ícones/cores dos passos (documenta passos do pipeline) |

## Contexto da Arquitetura

CLAUDE.md é a fonte única de verdade para documentação do projeto. Contém:
- Visão geral do projeto e tech stack
- Árvore completa de arquitetura (estrutura de diretórios `src/`)
- Princípios de código (simplicidade, segurança, TypeScript, React, banco de dados, pipeline de agentes, estilo, git)
- Referência de comandos
- Instruções de setup do LinkedIn e Firecrawl
- Lista completa de migrations (18 migrations)
- Índice de arquivos chave (30+ documentos de design, arquivos core)
- Seção "Keeping Documentation Updated" que define quando atualizar CLAUDE.md

Documentos de design em `docs/plans/` seguem uma convenção de nomenclatura: `YYYY-MM-DD-feature-name-{design,implementation}.md`. Cada funcionalidade tem um doc de design e um plano de implementação.

## Símbolos Chave para Este Agente

- `docs/plans/` -- todos os documentos de design e implementação
- Seções do CLAUDE.md: "Architecture", "Code Principles", "Database Migrations", "Key Files", "Keeping Documentation Updated"
- `.context/agents/` -- arquivos de playbook dos agentes (este diretório)
- `.context/docs/` -- documentação de contexto do projeto

## Pontos de Contato com Documentação

- Árvore de Arquitetura do `CLAUDE.md` -- atualizar quando arquivos/pastas mudarem.
- Lista de Migrations do `CLAUDE.md` -- atualizar quando novas migrations forem adicionadas.
- Key Files do `CLAUDE.md` -- atualizar quando novos docs de design/planos forem criados.
- Seção Agent Pipeline do `CLAUDE.md` -- atualizar quando nós do pipeline mudarem.
- Tech Stack do `CLAUDE.md` -- atualizar quando dependências mudarem.
- `README.md` -- atualizar quando instruções de setup ou funcionalidades voltadas ao usuário mudarem.
- Comentários inline em `src/lib/agent/nodes/` -- adicionar para lógica não óbvia do pipeline.

## Checklist de Colaboração

- [ ] Árvore de Arquitetura do CLAUDE.md corresponde à estrutura real de arquivos.
- [ ] Todas as migrations listadas na seção Migrations do CLAUDE.md.
- [ ] Todos os docs de design listados na seção Key Files do CLAUDE.md.
- [ ] Sem referências a arquivos deletados ou funcionalidades removidas.
- [ ] Comentários inline existem para lógica não óbvia dos nós do agente.
- [ ] Instruções de setup do README.md estão atualizadas.

## Notas de Passagem de Bastão

**Recebe de:** feature-developer (pós-implementação), refactoring-specialist (pós-refatoração), qualquer agente que altere arquitetura ou APIs públicas.
**Passa para:** Conclusão do workflow (prevc-confirmation).
**A passagem inclui:** Lista de docs atualizados, quaisquer lacunas de documentação identificadas, verificação de que CLAUDE.md está atualizado.
