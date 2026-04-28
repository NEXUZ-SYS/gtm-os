---
status: filled
progress: 0
generated: 2026-04-28
slug: user-account-settings
title: User Account Settings — Implementation
references:
  design: docs/plans/2026-04-27-user-account-settings-design.md
  implementation: docs/plans/2026-04-27-user-account-settings-implementation.md
agents:
  - type: "database-specialist"
    role: "Review migration 020_add_user_profiles.sql (RLS + trigger)"
  - type: "security-auditor"
    role: "Audit auth callback whitelist + reset-password flow + RLS isolation"
  - type: "backend-specialist"
    role: "Validate server actions in /settings/account/actions.ts"
  - type: "frontend-specialist"
    role: "Implement /settings/account UI + /auth/forgot-password + /auth/reset-password"
  - type: "feature-developer"
    role: "Execute the 10-task implementation plan"
  - type: "code-reviewer"
    role: "Final review against design spec before PR"
docs:
  - "project-overview.md"
  - "architecture.md"
  - "security.md"
phases:
  - id: "phase-R"
    name: "Review"
    prevc: "R"
    agent: "security-auditor + database-specialist"
  - id: "phase-E"
    name: "Execution"
    prevc: "E"
    agent: "feature-developer"
  - id: "phase-V"
    name: "Validation"
    prevc: "V"
    agent: "code-reviewer + security-auditor"
lastUpdated: "2026-04-28T21:52:50.846Z"
---

# User Account Settings — Implementation Plan

> Approved design at [`docs/plans/2026-04-27-user-account-settings-design.md`](../../docs/plans/2026-04-27-user-account-settings-design.md).
> Step-by-step plan at [`docs/plans/2026-04-27-user-account-settings-implementation.md`](../../docs/plans/2026-04-27-user-account-settings-implementation.md) (10 tasks).
> This file is the dotcontext harness mirror — it tracks PREVC phase status only.

## Task Snapshot

- **Primary goal:** Allow users to manage profile (name, role), change email, change password, and recover password via email.
- **Success signal:** All 10 tasks in implementation plan committed; manual smoke test (10 scenarios) passes; PR opened against `main`.
- **Branch:** `feature/user-account-settings` (already checked out, 1 commit ahead with the design doc).
- **Scale:** MEDIUM — 10 files (5 create + 5 edit), single migration, 3 server actions, 3 new pages.

## Scope

### In scope
- New `user_profiles` table (`full_name`, `role`) with RLS — migration `020_add_user_profiles.sql`.
- New page `/settings/account` with three cards (Perfil, Email, Senha).
- New public pages `/auth/forgot-password` and `/auth/reset-password`.
- "Esqueci minha senha" link on `/login` + reset success toast.
- Whitelist for `?next=` param in `/auth/callback` (prevents open-redirect).
- Sidebar entry "Conta" → `/settings/account`.
- 5 Zod schemas in `src/lib/validations/schemas.ts`.

### Out of scope
- Avatar upload (Supabase Storage). Read-only avatar via Google OAuth `user_metadata.avatar_url`, fallback to initial letter.
- Reauth-with-current-password gate.
- 2FA, account deletion, audit logs.

## Risk Assessment

| Risk | Probability | Impact | Mitigation | Owner |
|---|---|---|---|---|
| Open-redirect via `?next=` | Medium | High | Whitelist prefixes (`/auth/`, `/dashboard`) in callback (Task 3) | `security-auditor` |
| RLS leak on `user_profiles` | Low | High | Single policy `auth.uid() = user_id`; manual cross-user test in Task 10 | `database-specialist` |
| Email enumeration on forgot-password | Medium | Medium | Always show generic success message regardless of email existence | `security-auditor` |
| Reset link replay after expiry | Low | Medium | Supabase default 1h expiry; `getUser()` check in reset page | `backend-specialist` |
| Migration number collision | — | — | RESOLVED — using `020_*` (`019_*` already taken) | — |

## Working Phases

### Phase R — Review

> **Primary agents:** `security-auditor` + `database-specialist`

**Objective:** Validate the implementation plan before any code is written. Catch security and DB-design issues early.

| # | Task | Agent | Status | Deliverable |
|---|------|-------|--------|-------------|
| R.1 | Audit auth flow surface (callback whitelist, forgot/reset pages, email enumeration, session model) | `security-auditor` | pending | Sign-off or blocker list |
| R.2 | Review migration `020_add_user_profiles.sql` (RLS, trigger, lazy-create pattern) | `database-specialist` | pending | Sign-off or blocker list |
| R.3 | Consolidate findings, decide go/no-go for Execution | `solo-dev` | pending | Updated plan or approval to advance |

**Gate to E:** Both audits return ✅ or all blockers resolved.

---

### Phase E — Execution

> **Primary agent:** `feature-developer`

**Objective:** Execute the 10 tasks from `docs/plans/2026-04-27-user-account-settings-implementation.md` sequentially.

| # | Task | Agent | Status | Deliverable |
|---|------|-------|--------|-------------|
| E.1 | Migration `020_add_user_profiles.sql` | `feature-developer` | pending | File + applied locally |
| E.2 | 5 Zod schemas in `schemas.ts` | `feature-developer` | pending | Schemas exported, build passes |
| E.3 | Whitelist `next` in `/auth/callback` | `feature-developer` | pending | Updated route, build passes |
| E.4 | Server actions `/settings/account/actions.ts` | `feature-developer` | pending | 3 actions exported |
| E.5 | Page `/settings/account` (server + client) | `feature-developer` | pending | Renders with avatar + 3 cards |
| E.6 | Page `/auth/forgot-password` | `feature-developer` | pending | Form submits, generic success |
| E.7 | Page `/auth/reset-password` | `feature-developer` | pending | Form submits, redirects to /login?reset=1 |
| E.8 | Login page — link + reset toast | `feature-developer` | pending | Link visible, toast on `?reset=1` |
| E.9 | Sidebar "Conta" entry | `feature-developer` | pending | Item between Integracoes and Empresas |

**Gate to V:** All 9 tasks committed, `npm run build` passes.

---

### Phase V — Validation

> **Primary agents:** `code-reviewer` + `security-auditor`

**Objective:** Run the manual smoke test (10 scenarios from the design) and request final reviews.

| # | Task | Agent | Status | Deliverable |
|---|------|-------|--------|-------------|
| V.1 | Manual smoke test — 10 scenarios | `solo-dev` | pending | Pass/fail per scenario |
| V.2 | Cross-user RLS probe (user A vs user B) | `solo-dev` | pending | A cannot read/write B's profile |
| V.3 | Final code review against design spec | `code-reviewer` | pending | Sign-off or change list |
| V.4 | Final security pass (callback, forgot/reset, RLS) | `security-auditor` | pending | Sign-off |

**Gate to PR/merge:** All 4 ✅, no open critical findings.

## Rollback Plan

| Trigger | Action | Time |
|---|---|---|
| Migration breaks production schema | `DROP TABLE user_profiles CASCADE;` (it's net-new, no data loss) | < 5 min |
| Auth callback redirects fail | Revert `route.ts` commit | < 5 min |
| Reset flow grants unauthorized session | Revert reset-password page; rotate Supabase JWT secret | < 30 min |

## Execution History

> Last updated: 2026-04-28T21:52:50.846Z | Progress: 0%


## Evidence & Follow-up

- **Artifacts:** Commits per task (E.1–E.9 + V validation), PR link.
- **Success metrics:** All 10 design test scenarios pass; PR merged.
- **Follow-up:** Avatar upload (separate spec), reauth-with-current-password gate (separate spec).
