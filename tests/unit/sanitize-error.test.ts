// tests/unit/sanitize-error.test.ts
import { describe, it, expect } from 'vitest';
import { sanitizeErrorMessage } from '@/lib/agent/sanitize-error';

describe('sanitizeErrorMessage', () => {
  it('redacts URLs', () => {
    expect(sanitizeErrorMessage('failed at https://internal.x/y'))
      .toContain('[url]');
  });
  it('redacts tokens and keys (multiple variants)', () => {
    expect(sanitizeErrorMessage('Authorization: Bearer abc.def.ghi')).toContain('[redacted]');
    expect(sanitizeErrorMessage('cookie=session.abc123')).toContain('[redacted]');
    expect(sanitizeErrorMessage('api_key=XYZ789')).toContain('[redacted]');
  });
  it('redacts UUIDs', () => {
    expect(sanitizeErrorMessage('run 550e8400-e29b-41d4-a716-446655440000 failed'))
      .toContain('[uuid]');
  });
  it('redacts FS paths (posix and windows)', () => {
    expect(sanitizeErrorMessage('ENOENT /home/user/.gtm-agent/cookies.json')).toContain('[path]');
    expect(sanitizeErrorMessage('not found C:\\Users\\foo\\bar')).toContain('[path]');
  });
  it('redacts emails', () => {
    expect(sanitizeErrorMessage('contact lead@acme.com failed')).toContain('[email]');
  });
  it('redacts IPs (literal, not URL)', () => {
    expect(sanitizeErrorMessage('connection refused 192.168.1.5:5432')).toContain('[ip]');
  });
  it('truncates long messages', () => {
    expect(sanitizeErrorMessage('x'.repeat(500)).length).toBe(200);
  });
  it('handles non-Error inputs', () => {
    expect(sanitizeErrorMessage(undefined)).toBe('Unknown error');
    expect(sanitizeErrorMessage(null)).toBe('Unknown error');
    expect(sanitizeErrorMessage(42)).toBe('42');
  });
  it('uses .message not .stack', () => {
    const e = new Error('clean msg');
    e.stack = 'Error: clean msg\n    at /home/walterfrey/secret/file.ts:42';
    expect(sanitizeErrorMessage(e)).toBe('clean msg');
    // Stack content never appears
    expect(sanitizeErrorMessage(e)).not.toContain('walterfrey');
  });
});
