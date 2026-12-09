import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

type HeaderRule = { source: string; headers: Array<{ key: string; value: string }> };
const config = JSON.parse(readFileSync(resolve(process.cwd(), 'vercel.json'), 'utf8')) as {
  headers: HeaderRule[];
  redirects: unknown[];
  rewrites: unknown[];
};
const all = config.headers.find((rule) => rule.source === '/(.*)');
const header = (key: string): string | undefined => all?.headers.find((entry) => entry.key === key)?.value;

describe('vercel.json security response headers', () => {
  it('pins the exact header set (a new or removed header is a deliberate change)', () => {
    expect(all?.headers.map((entry) => entry.key).sort()).toEqual([
      'Content-Security-Policy-Report-Only',
      'Permissions-Policy',
      'Referrer-Policy',
      'X-Content-Type-Options',
      'X-Frame-Options'
    ]);
    expect(header('X-Content-Type-Options')).toBe('nosniff');
    expect(header('Referrer-Policy')).toBe('strict-origin-when-cross-origin');
    expect(header('X-Frame-Options')).toBe('SAMEORIGIN');
    expect(header('Permissions-Policy')).toBe('camera=(), microphone=(), geolocation=(), payment=(), usb=()');
  });

  it('never enforces a CSP in this lane: report-only only', () => {
    expect(header('Content-Security-Policy')).toBeUndefined();
    const csp = header('Content-Security-Policy-Report-Only') ?? '';
    for (const directive of ["default-src 'self'", "object-src 'none'", "base-uri 'self'", "frame-ancestors 'self'", "worker-src 'self' blob:"]) {
      expect(csp).toContain(directive);
    }
    expect(csp).toContain('https://bxtcuhkotumitoqtrcej.supabase.co');
    expect(csp).toContain('wss://bxtcuhkotumitoqtrcej.supabase.co');
    expect(csp).toContain('https://account.fawxzzy.com');
    expect(csp).not.toMatch(/unsafe-eval|\*\s|;\s*$/);
  });

  it('does not set cache headers (release.json / index.html keep Vercel defaults) and keeps redirects and rewrites', () => {
    expect(config.headers).toHaveLength(1);
    expect(all?.headers.some((entry) => /^cache-control$/i.test(entry.key))).toBe(false);
    expect(config.redirects).toHaveLength(1);
    expect(config.rewrites).toHaveLength(3);
  });
});
