# User Account Settings — Implementation Plan

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Implement the approved [user account settings design](./2026-04-27-user-account-settings-design.md) — `/settings/account` page with profile/email/password cards, plus public `/auth/forgot-password` and `/auth/reset-password` flows.

**Architecture:** Migration first (data backbone) → schemas (validation) → callback whitelist (security) → server actions → UI pages → entry-points (login link, sidebar).

**Tech Stack:** Next.js 14 (App Router), TypeScript, Zod, Supabase Auth, shadcn/ui, Tailwind CSS.

## Design corrections applied

The design references the codebase as it was originally inspected. Three small adjustments are baked into this plan:

1. **Migration filename:** `020_add_user_profiles.sql` (not `019_*` — that number is already taken by `019_add_company_prospecting_tracking.sql`).
2. **Trigger function name:** the shared trigger function is `update_updated_at()` (defined in `001_initial_schema.sql:178`), not `update_updated_at_column()`.
3. **`/auth/callback`:** already accepts `?next=`. Task 3 only adds the **whitelist** to prevent open-redirect.

---

### Task 1: Create `user_profiles` migration

**Files:**
- Create: `supabase/migrations/020_add_user_profiles.sql`

**Step 1: Write migration**

```sql
-- 020_add_user_profiles.sql
-- One-row-per-user profile (full_name, role) backing /settings/account.

CREATE TABLE IF NOT EXISTS user_profiles (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  full_name text NOT NULL CHECK (length(full_name) <= 100),
  role text CHECK (role IS NULL OR length(role) <= 100),
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now()
);

ALTER TABLE user_profiles ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users can manage own user_profiles"
  ON user_profiles FOR ALL
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

CREATE TRIGGER user_profiles_updated_at
  BEFORE UPDATE ON user_profiles
  FOR EACH ROW EXECUTE FUNCTION update_updated_at();
```

**Step 2: Apply locally**

Run via Supabase CLI or paste into Studio SQL editor.

```bash
supabase db push   # if using local Supabase CLI
```

Expected: table created, RLS enabled, trigger attached. Verify in Studio → Table editor.

**Step 3: Commit**

```bash
git add supabase/migrations/020_add_user_profiles.sql
git commit -m "feat(db): add user_profiles table with RLS"
```

---

### Task 2: Add Zod schemas

**Files:**
- Modify: `src/lib/validations/schemas.ts`

**Step 1: Append schemas**

At the end of the file (before the `export type` block), add:

```ts
// --- User account settings ---

export const userProfileSchema = z.object({
  full_name: z.string().min(1, "Nome é obrigatório").max(100),
  role: z.string().max(100).optional().or(z.literal("")),
});

export const emailChangeSchema = z.object({
  new_email: z.string().email("Email inválido"),
});

export const passwordChangeSchema = z
  .object({
    new_password: z.string().min(8, "Senha deve ter ao menos 8 caracteres"),
    confirm_password: z.string(),
  })
  .refine((d) => d.new_password === d.confirm_password, {
    message: "Senhas não conferem",
    path: ["confirm_password"],
  });

export const forgotPasswordSchema = z.object({
  email: z.string().email("Email inválido"),
});

export const resetPasswordSchema = passwordChangeSchema;
```

Add the corresponding type exports next to the existing block at the bottom:

```ts
export type UserProfileInput = z.infer<typeof userProfileSchema>;
export type EmailChangeInput = z.infer<typeof emailChangeSchema>;
export type PasswordChangeInput = z.infer<typeof passwordChangeSchema>;
export type ForgotPasswordInput = z.infer<typeof forgotPasswordSchema>;
```

**Step 2: Verify build**

```bash
npm run build
```
Expected: PASS — schemas are isolated additions, no consumer yet.

**Step 3: Commit**

```bash
git add src/lib/validations/schemas.ts
git commit -m "feat(validations): add user account settings schemas"
```

---

### Task 3: Whitelist `next` param in `/auth/callback`

**Files:**
- Modify: `src/app/auth/callback/route.ts`

**Step 1: Add whitelist guard**

Replace the body so `next` is only honored when it strictly matches an allow-listed path. Strict path boundaries on `/dashboard` (avoid `/dashboardevil` matching) plus defense-in-depth filters for traversal/backslash/non-absolute paths.

> **Review note (R.1 — security-auditor):** the original draft used `raw.startsWith("/dashboard")` which would match `/dashboardevil`. Tightened below.

```ts
import { createClient } from "@/lib/supabase/server";
import { NextResponse } from "next/server";

function safeNext(raw: string | null): string {
  if (!raw) return "/dashboard";
  // Defense-in-depth: only same-origin absolute paths; reject traversal/backslash.
  if (!raw.startsWith("/")) return "/dashboard";
  if (raw.includes("\\") || raw.includes("..")) return "/dashboard";
  // Strict allow-list with path boundaries.
  if (raw === "/dashboard" || raw.startsWith("/dashboard/")) return raw;
  if (raw.startsWith("/auth/")) return raw;
  return "/dashboard";
}

export async function GET(request: Request) {
  const { searchParams, origin } = new URL(request.url);
  const code = searchParams.get("code");
  const next = safeNext(searchParams.get("next"));

  if (code) {
    const supabase = await createClient();
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (!error) {
      return NextResponse.redirect(`${origin}${next}`);
    }
  }

  return NextResponse.redirect(`${origin}/login?error=auth`);
}
```

**Step 2: Verify build**

```bash
npm run build
```
Expected: PASS.

**Step 3: Commit**

```bash
git add src/app/auth/callback/route.ts
git commit -m "fix(auth): whitelist next redirect targets in oauth callback"
```

---

### Task 4: Server actions for `/settings/account`

**Files:**
- Create: `src/app/(app)/settings/account/actions.ts`

**Step 1: Implement actions**

```ts
"use server";

import { createClient } from "@/lib/supabase/server";
import { revalidatePath } from "next/cache";
import {
  userProfileSchema,
  emailChangeSchema,
  passwordChangeSchema,
} from "@/lib/validations/schemas";

async function requireUser() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) throw new Error("Sessão expirada — faça login novamente");
  return { supabase, user };
}

export async function updateProfile(formData: FormData) {
  const parsed = userProfileSchema.safeParse({
    full_name: formData.get("full_name"),
    role: formData.get("role"),
  });
  if (!parsed.success) {
    throw new Error(parsed.error.issues[0]?.message ?? "Dados inválidos");
  }

  const { supabase, user } = await requireUser();
  const { error } = await supabase.from("user_profiles").upsert(
    {
      user_id: user.id,
      full_name: parsed.data.full_name,
      role: parsed.data.role || null,
    },
    { onConflict: "user_id" }
  );
  if (error) throw new Error(error.message);

  revalidatePath("/settings/account");
  return { ok: true };
}

export async function updateEmail(formData: FormData) {
  const parsed = emailChangeSchema.safeParse({
    new_email: formData.get("new_email"),
  });
  if (!parsed.success) {
    throw new Error(parsed.error.issues[0]?.message ?? "Email inválido");
  }

  const { supabase, user } = await requireUser();
  if (parsed.data.new_email === user.email) {
    throw new Error("Use um email diferente do atual");
  }

  const { error } = await supabase.auth.updateUser({
    email: parsed.data.new_email,
  });
  if (error) {
    // Log original server-side; return a generic message to avoid leaking
    // whether the new email is already registered (R.1 finding L1).
    console.error("[updateEmail] supabase error:", error.message);
    throw new Error("Não foi possível alterar o email. Verifique e tente novamente.");
  }

  revalidatePath("/settings/account");
  return { ok: true };
}

export async function updatePassword(formData: FormData) {
  const parsed = passwordChangeSchema.safeParse({
    new_password: formData.get("new_password"),
    confirm_password: formData.get("confirm_password"),
  });
  if (!parsed.success) {
    throw new Error(parsed.error.issues[0]?.message ?? "Senha inválida");
  }

  const { supabase } = await requireUser();
  const { error } = await supabase.auth.updateUser({
    password: parsed.data.new_password,
  });
  if (error) throw new Error(error.message);

  revalidatePath("/settings/account");
  return { ok: true };
}
```

**Step 2: Verify build**

```bash
npm run build
```
Expected: PASS — actions reference table and schemas that exist.

**Step 3: Commit**

```bash
git add src/app/\(app\)/settings/account/actions.ts
git commit -m "feat(account): add server actions for profile/email/password"
```

---

### Task 5: `/settings/account` page

**Files:**
- Create: `src/app/(app)/settings/account/page.tsx`

**Step 1: Build page**

Server component that:
1. Fetches `auth.user`.
2. Upserts a default `user_profiles` row if missing (full_name = email local-part).
3. Reads the row.
4. Renders three cards.

Component-level details:

- Imports `Card`, `CardHeader`, `CardTitle`, `CardContent`, `Input`, `Label`, `Button` from shadcn/ui.
- Avatar block: if `user.user_metadata.avatar_url` → `<img src={url} className="h-16 w-16 rounded-full object-cover" />`. Else → colored initials circle (first letter of `full_name` or `user.email`).
- Each card has its own `<form action={serverAction}>` with `useToast` wrapper via a small `"use client"` child component if needed for inline error/success display. (Pattern: same as `src/app/(app)/settings/integrations/client.tsx`.)
- Match the visual style of `src/app/(app)/settings/integrations/page.tsx`.

Pseudo-structure:

```tsx
import { createClient } from "@/lib/supabase/server";
import { redirect } from "next/navigation";
import { AccountClient } from "./client";

export default async function AccountPage() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  // Lazy-create fallback chain (R.2 finding M1):
  // 1. Google OAuth's user_metadata.full_name when available
  // 2. Email local-part
  // 3. Generic "Usuário"
  const metaFullName = (user.user_metadata?.full_name as string | undefined)?.trim();
  const fallbackName =
    metaFullName ||
    user.email?.split("@")[0] ||
    "Usuário";

  // ignoreDuplicates: true → INSERT ... ON CONFLICT DO NOTHING.
  // Existing rows are NEVER overwritten. DO NOT change this without redesigning
  // the lazy-create contract — it would clobber user-edited names.
  const { data: profile } = await supabase
    .from("user_profiles")
    .upsert(
      { user_id: user.id, full_name: fallbackName },
      { onConflict: "user_id", ignoreDuplicates: true }
    )
    .select("full_name, role")
    .single();

  const display = profile ?? { full_name: fallbackName, role: null };
  const avatarUrl = (user.user_metadata?.avatar_url as string | undefined) ?? null;

  return <AccountClient user={user} profile={display} avatarUrl={avatarUrl} />;
}
```

Create sibling `client.tsx` (`"use client"`) with the three cards, each form wired to its server action via a small async submit handler that:
- Calls the action,
- Catches thrown errors and displays inline,
- On success shows toast (`useToast`).

**Step 2: Verify dev server**

```bash
npm run dev
```
Navigate to `/settings/account`. Verify:
- Page renders with avatar (initial letter or Google avatar).
- Profile values populate; saving "Perfil" persists across reload.
- Email/password forms render (test in Task 10).

**Step 3: Commit**

```bash
git add src/app/\(app\)/settings/account/
git commit -m "feat(account): add /settings/account page with profile/email/password cards"
```

---

### Task 6: `/auth/forgot-password` page

**Files:**
- Create: `src/app/auth/forgot-password/page.tsx`

**Step 1: Build page**

`"use client"`. Single-card layout matching `/login`'s visuals.

```tsx
"use client";

import { useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { forgotPasswordSchema } from "@/lib/validations/schemas";
import Link from "next/link";

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState("");
  const [submitted, setSubmitted] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);

    const parsed = forgotPasswordSchema.safeParse({ email });
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? "Email inválido");
      return;
    }

    setLoading(true);
    const supabase = createClient();
    const origin = window.location.origin;
    await supabase.auth.resetPasswordForEmail(parsed.data.email, {
      redirectTo: `${origin}/auth/callback?next=/auth/reset-password`,
    });
    // Always show generic success — avoid email enumeration.
    setSubmitted(true);
    setLoading(false);
  }

  // ... card UI: form when !submitted, success message when submitted, "Voltar ao login" link.
}
```

Generic success message (regardless of whether email exists): "Se existir uma conta para este email, enviamos um link de recuperação."

**Step 2: Verify dev server**

Navigate to `/auth/forgot-password`. Submit a fake email — should show the same success message as a real one.

**Step 3: Commit**

```bash
git add src/app/auth/forgot-password/page.tsx
git commit -m "feat(auth): add forgot-password page"
```

---

### Task 7: `/auth/reset-password` page

**Files:**
- Create: `src/app/auth/reset-password/page.tsx`

**Step 1: Build page**

`"use client"`. On mount, call `supabase.auth.getUser()`. If no user → error card with link back to `/auth/forgot-password`. Otherwise render password form.

```tsx
"use client";

import { useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { resetPasswordSchema } from "@/lib/validations/schemas";
import { useRouter } from "next/navigation";

export default function ResetPasswordPage() {
  const router = useRouter();
  const [ready, setReady] = useState<"loading" | "ok" | "invalid">("loading");
  const [newPwd, setNewPwd] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    const supabase = createClient();
    supabase.auth.getUser().then(({ data }) => {
      setReady(data.user ? "ok" : "invalid");
    });
  }, []);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);

    const parsed = resetPasswordSchema.safeParse({
      new_password: newPwd,
      confirm_password: confirm,
    });
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? "Senha inválida");
      return;
    }

    setLoading(true);
    const supabase = createClient();
    const { error: updErr } = await supabase.auth.updateUser({
      password: parsed.data.new_password,
    });
    if (updErr) {
      setError(updErr.message);
      setLoading(false);
      return;
    }
    await supabase.auth.signOut();
    router.push("/login?reset=1");
  }

  // ... UI: loading spinner, invalid card, or form.
}
```

**Step 2: Verify dev server**

Until forgot-password flow is wired (Task 8) test by visiting `/auth/reset-password` while logged in — should show the form. Logged out → invalid card.

**Step 3: Commit**

```bash
git add src/app/auth/reset-password/page.tsx
git commit -m "feat(auth): add reset-password page"
```

---

### Task 8: Login page — forgot-password link + reset toast

**Files:**
- Modify: `src/app/login/page.tsx`

**Step 1: Add forgot-password link**

Below the password field (login mode only — hide in signup mode), add a small right-aligned link:

```tsx
<div className="flex justify-end">
  <Link href="/auth/forgot-password" className="text-xs text-slate-500 hover:text-slate-800">
    Esqueci minha senha
  </Link>
</div>
```

**Step 2: Read `?reset=1` and show toast**

If the page is a server component, gate the toast through a small client child that reads `useSearchParams()` on mount. If already client, read `searchParams.reset === "1"` and call `useToast` once on mount.

Toast text: "Senha redefinida. Entre com a nova senha."

**Step 3: Verify dev server**

- `/login` shows the link, signup mode hides it.
- `/login?reset=1` shows the toast once.
- Clicking the link goes to `/auth/forgot-password`.

**Step 4: Commit**

```bash
git add src/app/login/page.tsx
git commit -m "feat(login): add forgot-password link and reset success toast"
```

---

### Task 9: Sidebar — add "Conta" item

**Files:**
- Modify: `src/components/sidebar.tsx`

**Step 1: Insert nav item**

Add `User` to the `lucide-react` import. Insert between "Integracoes" (line 23) and "Empresas" (line 24):

```ts
{ name: "Conta", href: "/settings/account", icon: User },
```

**Step 2: Verify dev server**

Sidebar shows "Conta" between "Integracoes" and "Empresas". Navigation works. Active state highlights when on `/settings/account`.

**Step 3: Commit**

```bash
git add src/components/sidebar.tsx
git commit -m "feat(sidebar): add Conta entry pointing to /settings/account"
```

---

### Task 10: Manual smoke test

Run through the design's [test plan](./2026-04-27-user-account-settings-design.md#manual-test-plan) (10 scenarios). Notes:

1. **Profile update** — ✅ PASSED 2026-04-29 — save persists across reload; toast confirms (after Toaster was mounted in root layout — root cause: `<Toaster />` was never imported anywhere).
2. **Avatar fallback** — ✅ PASSED 2026-04-29 — initial-letter circle for email/password user; Google avatar for OAuth user (verified visually in `/settings/account`).
3. **Email change** — ✅ PASSED 2026-04-29 — Secure email change ON: confirmation emails arrive in BOTH old and new addresses; clicking both links commits the change; logged-out user can sign in with the new email.
4. **Email change duplicate** — ✅ PASSED 2026-04-29 — Supabase returns error, generic Portuguese message surfaced inline ("Não foi possível alterar o email...") to avoid enumeration.
5. **Password change while logged in** — ✅ PASSED 2026-04-29 — current-password gate works; confirmation dialog blocks accidental dismissal; signOut + redirect to `/login?password_changed=1` with confirmation toast; new password works on subsequent login.
6. **Forgot password happy path** — 🟡 PARTIAL 2026-04-29 — UI flow validated (link visible on /login, generic success message shown, console error logging in place). Email delivery deferred: default Supabase SMTP rate-limited during testing. Re-validate after configuring custom SMTP (Resend/SendGrid).
7. **Forgot password unknown email** — ⏸ deferred with #6 (same email-delivery dependency; UI behavior identical to #6 since the message is generic).
8. **Forgot password expired link** — ⏸ deferred with #6 (needs a real email to be sent first).
9. **RLS isolation** — ✅ PASSED 2026-04-29 — verified via SQL probe (Supabase CLI `db query` with `SET LOCAL ROLE authenticated` + forged `request.jwt.claims`). Tests across walter@ vs giu.soares@: SELECT cross-user → 0 rows; UPDATE cross-user → 0 rows affected (RETURNING); INSERT with victim's `user_id` → error 42501 `new row violates row-level security policy`; DELETE cross-user → 0 rows affected; positive control (victim reads own row) → 1 row. Policy "Users can manage own user_profiles" with `auth.uid() = user_id` on both USING and WITH CHECK is correctly enforced.
10. **Sidebar** — ✅ PASSED 2026-04-29 — "Conta" entry visible between Integracoes and Empresas, navigates to `/settings/account` correctly.

Document any deviations as follow-up issues. Once all 10 pass, mark the design's checklist boxes and move on.

**Optional finalization commit** (CLAUDE.md):

If migration count or Key Files list changes are needed:
- Add migration `019` → bump count and append `020_add_user_profiles.sql` description.
- Add this implementation plan to Key Files.

```bash
git add CLAUDE.md
git commit -m "docs: register user account settings implementation"
```

---

## Launch prerequisites (R.1 finding M2 + V.3 WARN #2)

Before merging to `main`, the project owner must enable the following in the Supabase dashboard:

- **Auth → Email → Secure email change.** Requires the user to confirm from BOTH the old and new addresses before the change takes effect. This is the compensating control for not requiring reauth-with-current-password — without it, a stolen session token can be used to lock the legitimate owner out by changing their recovery email.
- **Auth → Password → Sign out other sessions on password change.** When a password is changed, all other refresh tokens for the user are revoked. Without this, a stolen refresh token survives a password change and the attacker remains authenticated.
- (Optional, recommended) **Auth → Password → HaveIBeenPwned breach-list check.** Free, server-side. Blocks known-leaked passwords without UX impact.

Document the dashboard state in the PR description (screenshot or note: "Secure email change: ENABLED, Sign out other sessions: ENABLED").

## Known follow-ups (post-merge)

Tracked from V phase reviews — not blocking this PR but worth opening separate issues:

- **V.3 WARN #5 — `/auth/reset-password` recovery-only enforcement.** A logged-in non-recovery session reaching `/auth/reset-password` is treated the same as a recovery session. Properly differentiating requires either implicit-flow hash tokens (incompatible with current PKCE callback) or a server-issued recovery marker cookie. Mirrors the existing "trust session" choice on `/settings/account` Senha card. Comment is in `src/app/auth/reset-password/page.tsx`.
- **V.4 F2 — Server actions rate limiting.** `updateProfile`, `updateEmail`, `updatePassword` skip `checkRateLimit(user.id)`. Supabase Auth handles `updateUser` server-side, but `updateProfile` writes Postgres directly. Add rate limit after `requireUser()` call. Risk is low (RLS-scoped, length-limited).
- **V.4 F3 — `updatePassword` re-throws raw Supabase error.** Asymmetric with `updateEmail` hardening. Mirror the `console.error` + generic message pattern.
- **V.3 nice-to-haves:** collapse SELECT into upsert (one round-trip), `useRef` for password form reset, clear `?reset=1` from URL after toast, typed `AuthError` class, update CLAUDE.md migration count to include 020.
- **Custom SMTP for password recovery emails.** Default Supabase SMTP rate-limited during smoke test of #6/#7/#8. Configure Resend/SendGrid in Supabase Dashboard → Settings → Auth → SMTP, then re-run scenarios 6-8 to mark them PASSED.

## Rollout

- Single feature branch `feature/user-account-settings` (already checked out).
- Push when Task 10 is green.
- Open PR referencing both design and implementation plans.
- Confirm "Secure email change" is enabled in Supabase before merging.
