---
type: skill
name: Commit Message
description: Generate commit messages following conventional commits with scope detection
skillSlug: commit-message
phases: [E, C]
generated: 2026-04-22
status: filled
scaffoldVersion: "2.0.0"
---

# Commit Message

## Workflow

1. Inspect the staged diff (`git diff --cached --stat`). If the change touches more than one concern, split into multiple commits instead of one omnibus message.
2. Pick the type from the repo's conventional set: `feat`, `fix`, `refactor`, `docs`, `chore` (no `perf`/`test`/`style` unless explicitly needed — they're rare here).
3. Derive scope from the dominant path:
   - `src/lib/agent/**` → no scope or `agent`
   - `src/app/(app)/<page>/` → the page name
   - `src/app/api/<route>/` → `api/<route>`
   - `supabase/migrations/` → `db`
   - `.context/` → `docs` type with no scope
4. Write the subject in imperative mood, present tense, ≤ 72 chars, lowercase start, no trailing period. Describe the outcome, not the mechanism.
5. Body (optional) explains *why* when the diff isn't self-evident. Reference files only when they're non-obvious. No attribution to tools or assistants unless the user asked.
6. Never commit `.env`, `.env.local`, credentials, or the `_browser_profile/` directory. Confirm `.gitignore` still covers them if you added related files.

## Examples

```
feat: add Apify actor for LinkedIn people search

Replaces Playwright-based scraping with Apify actor runs for
searchPeople and searchCompanyPeople. Keeps direct-profile path
on Playwright until actor coverage is validated.
```

```
fix: handle LinkedIn session expiration mid-run

Previously a LinkedInAuthError crashed the graph; now it bubbles
to the SSE stream as a re-login event so the frontend modal can
catch it without aborting the run.
```

```
refactor(agent): extract rejected-leads check into find-lead

Moves the cross-run dedup query out of the graph transition and
into the node, simplifying the conditional edge.
```

```
docs: sync .context/ skills with current stack
```

## Quality Bar

- One logical change per commit. If the subject needs "and", split it.
- Subject ≤ 72 chars, body wrapped at ~72.
- `fix:` implies a defect that existed before the commit — don't use it for routine edits.
- `refactor:` means behavior-preserving; if tests or snapshots change meaning, it's `feat` or `fix`.
- Never amend pushed commits. When a hook fails, fix and create a new commit.
- Never commit `docs: update .context/**` together with code — keep context refreshes separate so they're easy to revert.

## Resource Strategy

- Keep git history as the source of truth for "what changed". Don't mirror commit bodies into plan files — plans describe intent, commits describe delivery.
- When a commit resolves a bug discovered in a `runs/agent_runs` trace, reference the run pattern in the body, not the specific run id (those are user-scoped and rotate).
