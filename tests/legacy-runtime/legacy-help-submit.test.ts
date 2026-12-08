import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  LEGACY_HELP_RPC,
  buildLegacyHelpRpcArgs,
  resolveLegacyHelpFixtureResult,
  resolveLegacyHelpRpcResult,
  submitLegacyHelpRequest,
  type LegacyHelpRpcClient,
  type LegacyHelpRpcResponse
} from '../../src/legacy-runtime/legacyHelpSubmit';
import type { HelpSubmitPayload } from '../../src/ui/help/helpState';

/**
 * Help send path (MAZER-ONB-001 family). Mock clients only: nothing here reaches a network or a database. The RPC
 * contract is docs/ops/sql-proposals/mazer-help-notify-20261207/apply.sql (mazer_submit_help_request_v2): name, nine
 * named parameters, the two answer shapes (saved now carries a ref) and the bare error codes. v1 is never called.
 */

const PAYLOAD: HelpSubmitPayload = Object.freeze({
  p_build_id: 'abc1234',
  p_category: 'bug',
  p_email: 'player@example.com',
  p_game_mode: 'endless',
  p_message: 'The star will not open.',
  p_platform: 'ios',
  p_player_level: 12,
  p_standalone: true,
  p_viewport: '390x844'
});
const V2_KEYS = ['p_build_id', 'p_category', 'p_email', 'p_game_mode', 'p_message', 'p_platform', 'p_player_level', 'p_standalone', 'p_viewport'];

const mockClient = (response: LegacyHelpRpcResponse | (() => never)) => {
  const rpc = vi.fn(async (_name: string, _args?: Record<string, unknown>) => (
    typeof response === 'function' ? response() : response
  ));
  return { client: { rpc } as LegacyHelpRpcClient, rpc };
};

const deps = (client: LegacyHelpRpcClient | null, extra: { isOnline?: () => boolean; search?: string } = {}) => ({
  getClient: async () => client,
  isOnline: extra.isOnline ?? (() => true),
  search: extra.search ?? ''
});

describe('help RPC contract', () => {
  it('names the v2 RPC and sends exactly its nine named parameters (no user id, IP or device id)', () => {
    expect(LEGACY_HELP_RPC).toBe('mazer_submit_help_request_v2');
    const args = buildLegacyHelpRpcArgs(PAYLOAD);
    expect(Object.keys(args).sort()).toEqual(V2_KEYS);
    expect(args).toEqual({ ...PAYLOAD });
    const sql = readFileSync(resolve(process.cwd(), 'docs/ops/sql-proposals/mazer-help-notify-20261207/apply.sql'), 'utf8');
    expect(sql).toContain('mazer_submit_help_request_v2');
    for (const parameter of V2_KEYS) expect(sql, parameter).toContain(parameter);
    for (const code of ['MAZER_HELP_BAD_EMAIL', 'MAZER_HELP_MESSAGE_EMPTY', 'MAZER_HELP_MESSAGE_TOO_LONG', 'retry_after_seconds', "'ref'"]) {
      expect(sql, code).toContain(code);
    }
  });

  it('the v1 path is gone from the client (src never names it)', () => {
    const files = ['src/legacy-runtime/legacyHelpSubmit.ts', 'src/legacy-runtime/legacyHelpLauncher.ts', 'src/ui/help/helpState.ts', 'src/ui/help/helpPopup.ts', 'src/ui/help/helpMount.ts', 'src/scenes/MenuScene.ts'];
    for (const file of files) {
      expect(readFileSync(resolve(process.cwd(), file), 'utf8'), file).not.toContain('mazer_submit_help_request_v1');
    }
  });

  it('the reference comes from the RPC answer; a missing or malformed ref is null, never invented', () => {
    expect(resolveLegacyHelpRpcResult({ data: { ref: 'MZ-4K7P2X', status: 'saved' } })).toEqual({ ref: 'MZ-4K7P2X', status: 'saved' });
    expect(resolveLegacyHelpRpcResult({ data: { ref: 'mz-4k7p2x', status: 'saved' } })).toEqual({ ref: null, status: 'saved' });
    expect(resolveLegacyHelpRpcResult({ data: { status: 'saved' } })).toEqual({ ref: null, status: 'saved' });
    for (const ref of ['MZ-0O1IL0', 'MZ-123', 'XX-4K7P2X', 42, null]) {
      expect(resolveLegacyHelpRpcResult({ data: { ref, status: 'saved' } }), String(ref)).toEqual({ ref: null, status: 'saved' });
    }
  });

  it('maps the two answer shapes', () => {
    expect(resolveLegacyHelpRpcResult({ data: { ref: 'MZ-ABCDEF', status: 'saved' } })).toEqual({ ref: 'MZ-ABCDEF', status: 'saved' });
    expect(resolveLegacyHelpRpcResult({ data: { retry_after_seconds: 1500, status: 'rate_limited' } })).toEqual({ retryAfterSeconds: 1500, status: 'rate_limited' });
    expect(resolveLegacyHelpRpcResult({ data: { status: 'rate_limited' } })).toEqual({ retryAfterSeconds: 60, status: 'rate_limited' });
    expect(resolveLegacyHelpRpcResult({ data: { retry_after_seconds: 'x', status: 'rate_limited' } })).toEqual({ retryAfterSeconds: 60, status: 'rate_limited' });
  });

  it('maps the bare error codes; 22023 is told apart by the code name in the message', () => {
    expect(resolveLegacyHelpRpcResult({ error: { code: '22023', message: 'MAZER_HELP_BAD_EMAIL' } })).toEqual({ status: 'bad_email' });
    expect(resolveLegacyHelpRpcResult({ error: { code: '22023', message: 'MAZER_HELP_MESSAGE_EMPTY' } })).toEqual({ status: 'message_empty' });
    expect(resolveLegacyHelpRpcResult({ error: { code: '22001', message: 'MAZER_HELP_MESSAGE_TOO_LONG' } })).toEqual({ status: 'message_too_long' });
    expect(resolveLegacyHelpRpcResult({ error: { code: '22001', message: 'value too long' } })).toEqual({ status: 'message_too_long' });
    // Lock timeout, a deleted account whose JWT still works, anything unknown: one generic failure.
    expect(resolveLegacyHelpRpcResult({ error: { code: '55P03', message: 'lock timeout' } })).toEqual({ status: 'failed' });
    expect(resolveLegacyHelpRpcResult({ error: { code: '23503', message: 'fk' } })).toEqual({ status: 'failed' });
    expect(resolveLegacyHelpRpcResult({ error: { code: null, message: null } })).toEqual({ status: 'failed' });
  });

  it('the browser "no network" wording is offline (keep the draft, offer Try again)', () => {
    for (const message of ['TypeError: Failed to fetch', 'NetworkError when attempting to fetch resource.', 'Network request failed', 'Load failed']) {
      expect(resolveLegacyHelpRpcResult({ error: { message } }), message).toEqual({ status: 'offline' });
    }
  });

  it('an unknown or empty answer is a failure, never a false "sent"', () => {
    expect(resolveLegacyHelpRpcResult({ data: null })).toEqual({ status: 'failed' });
    expect(resolveLegacyHelpRpcResult({ data: { status: 'ok' } })).toEqual({ status: 'failed' });
    expect(resolveLegacyHelpRpcResult({})).toEqual({ status: 'failed' });
  });
});

describe('help send wrapper (mock client)', () => {
  it('calls the RPC once with the payload, signed in or not (no auth gate)', async () => {
    const { client, rpc } = mockClient({ data: { ref: 'MZ-7U5HEP', status: 'saved' } });
    await expect(submitLegacyHelpRequest(PAYLOAD, deps(client))).resolves.toEqual({ ref: 'MZ-7U5HEP', status: 'saved' });
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc).toHaveBeenCalledWith('mazer_submit_help_request_v2', buildLegacyHelpRpcArgs(PAYLOAD));
    // Signed in with nothing typed: p_email goes as null and the server uses the account email.
    const signedIn = mockClient({ data: { ref: 'MZ-7U5HEP', status: 'saved' } });
    await submitLegacyHelpRequest({ ...PAYLOAD, p_email: null }, deps(signedIn.client));
    expect(signedIn.rpc.mock.calls[0]![1]).toMatchObject({ p_email: null });
  });

  it('offline: no call at all', async () => {
    const { client, rpc } = mockClient({ data: { status: 'saved' } });
    await expect(submitLegacyHelpRequest(PAYLOAD, deps(client, { isOnline: () => false }))).resolves.toEqual({ status: 'offline' });
    expect(rpc).not.toHaveBeenCalled();
  });

  it('no client (no Supabase config) is a failure; a thrown call is mapped, never rethrown', async () => {
    await expect(submitLegacyHelpRequest(PAYLOAD, deps(null))).resolves.toEqual({ status: 'failed' });
    const thrower = mockClient(() => { throw new TypeError('Failed to fetch'); });
    await expect(submitLegacyHelpRequest(PAYLOAD, deps(thrower.client))).resolves.toEqual({ status: 'offline' });
    const other = mockClient(() => { throw new Error('boom'); });
    await expect(submitLegacyHelpRequest(PAYLOAD, deps(other.client))).resolves.toEqual({ status: 'failed' });
  });

  it('never logs the typed email or message', async () => {
    const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((level) => vi.spyOn(console, level).mockImplementation(() => {}));
    try {
      for (const response of [{ data: { status: 'saved' } }, { error: { code: '22023', message: 'MAZER_HELP_BAD_EMAIL' } }]) {
        await submitLegacyHelpRequest(PAYLOAD, deps(mockClient(response).client));
      }
      await submitLegacyHelpRequest(PAYLOAD, deps(mockClient(() => { throw new Error('boom'); }).client));
      for (const spy of spies) expect(spy).not.toHaveBeenCalled();
    } finally {
      for (const spy of spies) spy.mockRestore();
    }
  });
});

describe('help QA fixture (dev only)', () => {
  it('needs runtimeDiagnostics=1 AND helpFixture; a plain URL never takes it', () => {
    expect(resolveLegacyHelpFixtureResult('')).toBeNull();
    expect(resolveLegacyHelpFixtureResult('?helpFixture=limited')).toBeNull();
    expect(resolveLegacyHelpFixtureResult('?runtimeDiagnostics=1')).toBeNull();
    expect(resolveLegacyHelpFixtureResult('?runtimeDiagnostics=1&helpFixture=limited')).toEqual({ retryAfterSeconds: 1500, status: 'rate_limited' });
    expect(resolveLegacyHelpFixtureResult('?runtimeDiagnostics=true&helpFixture=offline')).toEqual({ status: 'offline' });
    expect(resolveLegacyHelpFixtureResult('?runtimeDiagnostics=1&helpFixture=nope')).toEqual({ ref: 'MZ-4K7P2X', status: 'saved' });
    expect(resolveLegacyHelpFixtureResult('?runtimeDiagnostics=1&helpFixture=saved')).toEqual({ ref: 'MZ-4K7P2X', status: 'saved' });
  });

  it('a fixture answers without touching the client', async () => {
    const { client, rpc } = mockClient({ data: { status: 'saved' } });
    await expect(submitLegacyHelpRequest(PAYLOAD, deps(client, { search: '?runtimeDiagnostics=1&helpFixture=failed' }))).resolves.toEqual({ status: 'failed' });
    expect(rpc).not.toHaveBeenCalled();
  });
});
