// tests/helpers/mock-supabase.ts
import { vi } from 'vitest';

export interface QueryResult<T = unknown> {
  data: T | null;
  error: { code?: string; message?: string } | null;
}

export interface MockSupabaseOptions {
  user?: { id: string; email?: string } | null;
  /** Map of table name → terminal call result (single/select/etc) */
  tables?: Record<string, QueryResult | ((args: unknown) => QueryResult)>;
}

/**
 * Creates a Supabase client mock with a chainable proxy.
 * Every chain call returns a Proxy that resolves to the table's configured result
 * when awaited (acts as terminal `.single()`, `.select()`, or final `.eq()`).
 */
export function mockSupabaseClient(opts: MockSupabaseOptions = {}) {
  const { user = null, tables = {} } = opts;

  // Pragmatic typing for the chainable proxy. Test helper — `any` is acceptable
  // here in exchange for a permissive API that callers can use without ceremony.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  function makeChain(tableName: string): any {
    const result = tables[tableName];
    const value = typeof result === 'function' ? result : () => result ?? { data: null, error: null };

    const handler: ProxyHandler<object> = {
      get(_target, prop: string | symbol) {
        if (prop === 'then') {
          // makes the chain awaitable
          return (resolve: (v: QueryResult) => void) => resolve(value(undefined));
        }
        return vi.fn().mockReturnValue(new Proxy({}, handler));
      },
    };

    return new Proxy({}, handler);
  }

  return {
    auth: {
      getUser: vi.fn().mockResolvedValue({ data: { user } }),
    },
    from: vi.fn((table: string) => makeChain(table)),
    rpc: vi.fn().mockResolvedValue({ data: null, error: null }),
    channel: vi.fn().mockReturnValue({
      on: vi.fn().mockReturnThis(),
      subscribe: vi.fn().mockReturnThis(),
    }),
    removeChannel: vi.fn(),
  };
}
