---
type: skill
name: Security Audit
description: Security review checklist for code and infrastructure
skillSlug: security-audit
phases: [R, V]
generated: 2026-04-22
status: filled
scaffoldVersion: "2.0.0"
---

# Security Audit

## Workflow

1. RLS sweep — `grep -r "create table" supabase/migrations/` and verify every table also has `enable row level security` + at least one policy. Any table without RLS is a P0 finding.
2. Insert-site sweep — `grep -rn "\.insert(" src/` and confirm every insert includes `user_id`. Missing `user_id` leaks writes to the wrong tenant even with RLS policies.
3. Validation sweep — `grep -rn "safeParse\|parse(" src/app/api src/app/**/actions.ts`. Every handler must parse input before touching state. Raw `req.body` or `formData` without Zod is a finding.
4. Secrets sweep — `grep -rn "process.env" src/`. Confirm every service-role / encryption / API-key read lives under `src/lib/**` in a server-only module. Any usage inside a `"use client"` file is a P0 finding.
5. Encryption integrity — `src/lib/encryption.ts` uses AES-256-GCM with a random salt per credential. Verify the salt is stored with the ciphertext, never reused, and that the master key comes from env (never hardcoded).
6. Rate limit sweep — every public route in `src/app/api/**/route.ts` must call `checkRateLimit`. Missing means DoS/cost exposure, especially for LLM-backed routes.
7. CSP review — `next.config.mjs` sets the Content-Security-Policy. Confirm no `'unsafe-inline'` in `script-src` on production builds. OAuth callback exceptions must be narrow (scheme + host, not wildcard).
8. Auth surface — middleware (`src/middleware.ts`) refreshes sessions. Confirm no route bypasses it except public paths (`/login`, `/auth/callback`).
9. Upload/webhook exposure — if an endpoint receives external payloads (none today beyond OAuth callback), verify origin/HMAC validation.
10. Dependency scan — `npm audit --production`. Triage Critical/High immediately; Moderate if the path is reachable.

## Examples

```ts
// FINDING: missing user_id on insert (P0)
await supabase.from("leads").insert({ name, email }); // ❌

// FIX
const { data: { user } } = await supabase.auth.getUser();
if (!user) throw new Error("unauthenticated");
await supabase.from("leads").insert({ name, email, user_id: user.id });
```

```ts
// FINDING: secret on client (P0)
"use client";
const apifyToken = process.env.APIFY_TOKEN; // ❌ only NEXT_PUBLIC_* reach client

// FIX: move the call server-side, expose via server action or route handler
```

```sql
-- FINDING: table without RLS (P0)
create table user_notes (id uuid primary key, user_id uuid, body text);

-- FIX
alter table user_notes enable row level security;
create policy "owner read/write" on user_notes
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
```

## Quality Bar

- Severity is assigned: P0 (data leak, auth bypass, RCE) / P1 (rate-limit gap, missing validation on privileged route) / P2 (hardening, defense-in-depth) / P3 (hygiene).
- Every P0/P1 has a reproducible path in the report, not just a theoretical concern.
- No false positives from missing context — if RLS delegates to a helper, follow the helper.
- LinkedIn credentials stay encrypted at rest. If a finding suggests decrypting them in bulk, it's out of scope without explicit user approval.
- Audit output never includes actual secret values, even redacted — reference env var names only.

## Resource Strategy

- Reference OWASP Top 10 categories when categorizing findings (A01 Broken Access Control, A03 Injection, A07 Auth Failures).
- Store audit reports under `docs/plans/YYYY-MM-DD-security-audit.md` so they're trackable in git.
- Escalate to `devflow:security-auditor` agent when the surface crosses multiple layers (auth + DB + external API).
