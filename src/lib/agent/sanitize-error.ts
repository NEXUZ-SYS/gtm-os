// src/lib/agent/sanitize-error.ts
//
// IMPORTANT: only operates on error.message (never .stack). Stack traces leak
// FS paths, internal module structure, and have no business in user-visible
// summaries.

const URL_RE = /https?:\/\/[^\s)]+/g;
const TOKEN_RE = /(token|key|secret|password|bearer|api[_-]?key|cookie)[=:\s]+[A-Za-z0-9._\-+/=]+/gi;
const UUID_RE = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi;
// Posix and Windows absolute paths
const PATH_RE = /(?:\/(?:home|Users|opt|var|tmp|etc|usr|root)\/[\w./-]+|[A-Z]:\\[\w\\.-]+)/g;
// IPv4 with optional port (literal, not part of URL — URL regex catches those first)
const IP_RE = /\b\d{1,3}(?:\.\d{1,3}){3}(?::\d+)?\b/g;
const EMAIL_RE = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/gi;

export function sanitizeErrorMessage(raw: unknown, maxLen = 200): string {
  // CRITICAL: use .message only. Never .stack — exposes FS layout.
  const s = raw instanceof Error
    ? raw.message
    : raw == null ? 'Unknown error' : String(raw);

  return s
    .replace(URL_RE, '[url]')
    .replace(EMAIL_RE, '[email]')
    .replace(TOKEN_RE, '[redacted]')
    .replace(UUID_RE, '[uuid]')
    .replace(PATH_RE, '[path]')
    .replace(IP_RE, '[ip]')
    .slice(0, maxLen);
}
