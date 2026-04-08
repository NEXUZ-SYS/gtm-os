---
slug: routing
category: architecture
generatedAt: 2026-03-30T19:23:12.546Z
relevantFiles:
  - src/app/api/chat
  - src/app/api/companies
  - src/app/api/enrich
  - src/app/api/leads
  - src/app/api/linkedin
  - src/app/api/prospect
  - src/app/api/chat/parse
  - src/app/api/companies/autofill
  - src/app/api/companies/discover
  - src/app/api/enrich/route.ts
---

# How does routing work?

## Routing

### Next.js App Router

Routes are defined by the folder structure in `app/`:

- `app/page.tsx` → `/`
- `app/about/page.tsx` → `/about`
- `app/blog/[slug]/page.tsx` → `/blog/:slug`

### Detected Route Files
