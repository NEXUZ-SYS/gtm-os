---
type: skill
name: Api Design
description: Design RESTful APIs following best practices
skillSlug: api-design
phases: [P, R]
generated: 2026-04-22
status: filled
scaffoldVersion: "2.0.0"
---

# API Design

## Workflow

1. Decide the handler type: **Server Action** for mutations (forms, CRUD), **Route Handler** (`src/app/api/**/route.ts`) only when streaming (SSE) or receiving external webhooks.
2. Define the input schema in `src/lib/validations/schemas.ts` with Zod, and export the inferred type (`z.infer<typeof schema>`) alongside it (pattern: `ProspectRequestInput`, `CreateLeadInput`, `CompanyDiscoveryRequestInput`).
3. For Route Handlers, validate before anything else: `const parsed = schema.safeParse(await req.json()); if (!parsed.success) return new Response(..., { status: 400 })`. Never read `req.body` without parsing.
4. Apply `checkRateLimit` from `src/lib/security/rate-limit.ts` on every public route, keyed by the authenticated user's id. Return `429` with `Retry-After` when exceeded.
5. Get the Supabase client via `createClient()` from `src/lib/supabase/server.ts`. Let RLS enforce access — never pass through service-role operations for user-owned data.
6. For SSE (prospecting, discovery, linkedin leads), return a `ReadableStream` with `text/event-stream`, and emit structured JSON events (`{type, step, payload}`) that the client's `EventSource` consumes (see `src/app/api/prospect/route.ts`).
7. Revalidate affected routes with `revalidatePath` (Server Actions) after mutations so server components refresh.
8. Add the new surface to `src/middleware.ts` only if it has custom auth requirements — by default the middleware handles session refresh for every app route.

## Examples

```ts
// Server Action — src/app/(app)/companies/actions.ts
"use server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { revalidatePath } from "next/cache";
import { CreateProspectCompanyInputSchema } from "@/lib/validations/schemas";

export async function createCompany(raw: unknown) {
  const parsed = CreateProspectCompanyInputSchema.safeParse(raw);
  if (!parsed.success) return { ok: false, error: parsed.error.flatten() };

  const supabase = createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { ok: false, error: "unauthenticated" };

  const { error } = await supabase
    .from("prospect_companies")
    .insert({ ...parsed.data, user_id: user.id });
  if (error) return { ok: false, error: error.message };

  revalidatePath("/companies");
  return { ok: true };
}
```

```ts
// SSE Route Handler — src/app/api/prospect/route.ts pattern
export async function POST(req: NextRequest) {
  const parsed = ProspectRequestInputSchema.safeParse(await req.json());
  if (!parsed.success) return Response.json({ error: parsed.error }, { status: 400 });

  const supabase = createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return new Response("unauthorized", { status: 401 });

  if (!(await checkRateLimit(user.id, "prospect"))) {
    return new Response("rate_limited", { status: 429, headers: { "Retry-After": "60" } });
  }

  const stream = new ReadableStream({
    async start(controller) {
      for await (const event of runProspectingGraph(parsed.data, user.id)) {
        controller.enqueue(`data: ${JSON.stringify(event)}\n\n`);
      }
      controller.close();
    },
  });
  return new Response(stream, { headers: { "Content-Type": "text/event-stream" } });
}
```

## Quality Bar

- Every input is Zod-parsed; no `any`, no raw `request.body`.
- Every mutation writes `user_id` so RLS can enforce isolation.
- Every public route has `checkRateLimit` unless it's read-only and idempotent.
- SSE events are JSON objects with a stable `type` discriminator so the client feed (`src/components/agent-feed.tsx`) stays backward-compatible.
- Never expose `SUPABASE_SERVICE_ROLE_KEY` to the client — all its uses live under `src/lib/**` in server-only modules.
- Errors are never leaked raw to the client: surface `error.message` only when it's already user-safe (e.g., validation).

## Resource Strategy

- Put shared schemas in `src/lib/validations/schemas.ts`, shared helpers in `src/lib/` — never duplicate a Zod schema in a handler.
- Add a new helper only when three or more endpoints need the same behavior (rate limit, auth preamble, SSE framing); otherwise inline is simpler.
- Document new endpoints in `.context/docs/architecture.md` so discoverability stays with PREVC Review phase.
