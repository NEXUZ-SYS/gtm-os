# User Account Settings — Design

**Status:** approved (design only) — implementation deferred
**Date:** 2026-04-27
**Author:** brainstorm session w/ Carol

## Goal

Allow logged-in users to manage their own account: change profile data (name, role), change login email, change password, and (when locked out) recover password via email link.

## In scope

1. New page `/settings/account` with three cards (Perfil, Email, Senha).
2. New public pages `/auth/forgot-password` and `/auth/reset-password`.
3. "Esqueci minha senha" link on `/login`.
4. New `user_profiles` table (one row per user) with `full_name`, `role`.
5. Avatar shown read-only from Google OAuth `user_metadata.avatar_url`; fallback to first letter of `full_name` (or email).
6. New sidebar entry "Conta" → `/settings/account`.

## Out of scope

- Avatar upload (Supabase Storage). Future iteration.
- Reauth-with-current-password gate (decision: trust session).
- 2FA / MFA.
- Account deletion.
- Phone, timezone, locale.
- Custom transactional email service. Emails go through Supabase's built-in templates (configured in Supabase dashboard, not in this repo).

## Architecture

### File layout

**New:**
- `src/app/(app)/settings/account/page.tsx` — server component. Fetches `auth.user` and `user_profiles` row (upserts default if missing). Renders 3 cards.
- `src/app/(app)/settings/account/actions.ts` — server actions: `updateProfile`, `updateEmail`, `updatePassword`.
- `src/app/auth/forgot-password/page.tsx` — public, client component. Single form (email) → `supabase.auth.resetPasswordForEmail(email, { redirectTo: \`${origin}/auth/callback?next=/auth/reset-password\` })`. Always shows generic success message ("Se existir uma conta para este email, enviamos um link") to avoid email enumeration.
- `src/app/auth/reset-password/page.tsx` — public, client component. Reads session via `supabase.auth.getUser()`; if no session, shows error ("Link expirado ou inválido"). Otherwise form with `password` + `confirm` → `auth.updateUser({ password })`. On success redirects to `/login` with a success flash, then signs out so user logs in with new password.
- `supabase/migrations/019_add_user_profiles.sql` — see Data model.

**Edited:**
- `src/app/login/page.tsx` — add link "Esqueci minha senha" → `/auth/forgot-password` below the password field. Read `?reset=1` query param on mount and show toast "Senha redefinida — entre com a nova senha".
- `src/app/auth/callback/route.ts` — accept optional `?next=<path>` query param; after successful `exchangeCodeForSession`, redirect to `next` if it starts with `/auth/` or `/dashboard` (whitelist), otherwise default `/dashboard`.
- `src/components/sidebar.tsx` — add nav item `{ name: "Conta", href: "/settings/account", icon: User }` under "Integrações".
- `src/lib/validations/schemas.ts` — add `userProfileSchema`, `emailChangeSchema`, `passwordChangeSchema`, `forgotPasswordSchema`, `resetPasswordSchema` (see Validation).
- `src/middleware.ts` — confirm matcher excludes `/auth/forgot-password` and `/auth/reset-password` from auth-required paths (current matcher already covers `/auth/*` callback semantics; verify and extend if needed).

## Data model

`supabase/migrations/019_add_user_profiles.sql`:

```sql
create table user_profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  full_name text not null,
  role text,
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);

alter table user_profiles enable row level security;

create policy "Users can manage own user_profiles"
  on user_profiles for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

create trigger user_profiles_updated_at
  before update on user_profiles
  for each row execute function update_updated_at_column();
```

(Reuses `update_updated_at_column()` already defined in `001_initial_schema.sql`.)

**Lazy create:** the page does an `upsert` with `full_name` defaulting to the local-part of the email if the row doesn't exist yet. Same pattern `company_profiles` uses.

## UI: `/settings/account`

Three vertically stacked `<Card>`s, identical layout to `/settings`:

### Card 1 — Perfil

- Avatar (left): 64×64 round.
  - If `user.user_metadata.avatar_url` exists → `<img>` with that URL (next/image with `unoptimized` to avoid configuring remote patterns).
  - Else → colored circle with first letter of `full_name` (or email).
- Form (right):
  - `full_name` — required, max 100 chars
  - `role` — optional, max 100 chars (placeholder: "Ex.: Head of Sales")
  - "Salvar" button → `updateProfile` server action

### Card 2 — Email

- Read-only field showing current `user.email`
- Input `new_email` — required, valid email, must differ from current
- Helper text: "Você receberá um link de confirmação no novo email. O email atual continua válido até a confirmação."
- "Alterar email" button → `updateEmail` server action
- After success: toast "Confirme no seu novo email para concluir a troca."

### Card 3 — Senha

- Input `new_password` — min 8 chars
- Input `confirm_password` — must match
- "Alterar senha" button → `updatePassword` server action
- After success: toast "Senha alterada."

All 3 forms are independent (separate `<form>` tags, separate actions). Errors render inline below each form using existing project pattern (red text). Success states use the existing `useToast` hook.

## UI: `/auth/forgot-password`

- Centered card, identical visual style to `/login`.
- Header: "Recuperar senha"
- Single field: `email`
- Button: "Enviar link"
- After submit: replace form with success message "Se existir uma conta para este email, enviamos um link de recuperação. Verifique sua caixa de entrada." (Same message regardless of whether email exists.)
- Link below: "Voltar ao login" → `/login`

## UI: `/auth/reset-password`

- On mount: `supabase.auth.getUser()`. If no user → show error card "Link inválido ou expirado" with link to `/auth/forgot-password`.
- If user present → render form:
  - `new_password` (min 8)
  - `confirm_password` (must match)
  - Button "Definir nova senha"
- On success: `await supabase.auth.signOut()` → `router.push('/login?reset=1')`.
- Login page reads `?reset=1` and shows toast "Senha redefinida. Entre com a nova senha."

## UI: `/login` changes

- Below the password field, before the submit button: small right-aligned link "Esqueci minha senha" → `/auth/forgot-password`. Only visible in login mode (not signup).
- On mount: if `searchParams.reset === "1"`, show success toast.

## UI: sidebar

Insert between "Integrações" and "Empresas":

```ts
{ name: "Conta", href: "/settings/account", icon: User },
```

`User` icon imported from `lucide-react`.

## Server actions

All in `src/app/(app)/settings/account/actions.ts`. All `"use server"`. All return `{ ok: true }` or throw with a friendly Portuguese message.

### `updateProfile(formData)`

1. `userProfileSchema.safeParse({ full_name, role })`
2. Get current user; 401 if none
3. `supabase.from('user_profiles').upsert({ user_id, full_name, role: role || null }, { onConflict: 'user_id' })`
4. `revalidatePath('/settings/account')`

### `updateEmail(formData)`

1. `emailChangeSchema.safeParse({ new_email })`
2. Get current user; 401 if none
3. If `new_email === user.email` → throw "Use um email diferente do atual"
4. `supabase.auth.updateUser({ email: new_email })` — Supabase handles confirmation email
5. Throw with `error.message` if fails (e.g., email already in use)
6. `revalidatePath('/settings/account')`

### `updatePassword(formData)`

1. `passwordChangeSchema.safeParse({ new_password, confirm_password })` (zod refine for match)
2. Get current user; 401 if none
3. `supabase.auth.updateUser({ password: new_password })`
4. Throw with `error.message` if fails
5. `revalidatePath('/settings/account')`

Forgot/reset flows use **client-side** Supabase calls directly (not server actions) because they need to operate before a session exists / inside the recovery session.

## Validation (`src/lib/validations/schemas.ts`)

```ts
export const userProfileSchema = z.object({
  full_name: z.string().min(1, "Nome é obrigatório").max(100),
  role: z.string().max(100).optional().or(z.literal("")),
});

export const emailChangeSchema = z.object({
  new_email: z.string().email("Email inválido"),
});

export const passwordChangeSchema = z.object({
  new_password: z.string().min(8, "Senha deve ter ao menos 8 caracteres"),
  confirm_password: z.string(),
}).refine((d) => d.new_password === d.confirm_password, {
  message: "Senhas não conferem",
  path: ["confirm_password"],
});

export const forgotPasswordSchema = z.object({
  email: z.string().email("Email inválido"),
});

export const resetPasswordSchema = passwordChangeSchema; // alias
```

## Auth & RLS notes

- `user_profiles` RLS allows only `auth.uid() = user_id`. No service-role usage.
- `auth.users` mutations (`updateUser` for email/password) inherently scoped to current session.
- Reset-password page operates inside Supabase's recovery session (created by `exchangeCodeForSession` in `/auth/callback`); no special handling needed beyond extending callback to honor `next` query param.
- Password reset link expiration is governed by Supabase project settings (default 1h).

## Error handling & UX

- Server actions throw → caller catches and renders inline error (existing pattern in `/settings/page.tsx`).
- Toasts via existing `useToast` hook for success.
- Network errors fall through with generic "Tente novamente" message.
- Invalid recovery link → reset page shows clear error + link to request new one.

## Manual test plan

1. **Profile update:** open `/settings/account`, change name and role, save → reload, values persist.
2. **Avatar fallback:** sign up via email/password (no Google), confirm avatar shows initial letter; sign in via Google, confirm Google avatar shown.
3. **Email change:** request change to a new address, observe Supabase confirmation email (Inbucket / real inbox), click link, verify email updated in `auth.users`.
4. **Email change — duplicate:** try changing to an email already in use → error shown.
5. **Password change (logged in):** change password, log out, log in with new password.
6. **Forgot password — happy path:** from `/login` click "Esqueci minha senha", submit existing email, click link in email, set new password, redirected to `/login` with toast, log in with new password.
7. **Forgot password — unknown email:** generic success message shown (no enumeration).
8. **Forgot password — expired link:** wait > 1h or alter token, click link, see "Link inválido ou expirado".
9. **RLS:** with two test users, confirm user A cannot read/write user B's `user_profiles` row (via Supabase studio or API probe).
10. **Sidebar:** "Conta" appears, navigates to `/settings/account`, active state highlights correctly.

## Files touched (checklist)

**Create:**
- [ ] `supabase/migrations/019_add_user_profiles.sql`
- [ ] `src/app/(app)/settings/account/page.tsx`
- [ ] `src/app/(app)/settings/account/actions.ts`
- [ ] `src/app/auth/forgot-password/page.tsx`
- [ ] `src/app/auth/reset-password/page.tsx`

**Edit:**
- [ ] `src/app/login/page.tsx` (forgot-password link, reset toast)
- [ ] `src/app/auth/callback/route.ts` (`next` query param)
- [ ] `src/components/sidebar.tsx` (add "Conta")
- [ ] `src/lib/validations/schemas.ts` (5 schemas)
- [ ] `src/middleware.ts` (verify matcher)

## Open questions / future

- Avatar upload via Supabase Storage (`avatars` bucket, public read, owner-only write).
- Reauth-with-current-password gate (toggleable per user later).
- Email-change notification to old address (set "Secure email change" in Supabase dashboard).
- Account deletion / data export (LGPD-friendly).
- Audit log of email/password changes.
