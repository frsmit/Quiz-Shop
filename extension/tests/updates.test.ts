import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BUILD_INFO } from '../src/shared/build-info';
import { DEFAULT_SETTINGS } from '../src/shared/constants';
import { adoptSharedBackend, checkForUpdate, loadedBuild } from '../src/background/updates';

const EXT = 'chrome-extension://abcdefghijklmnopabcdefghijklmnop';
const BACKEND = 'http://192.168.1.20:3000';

let session: Record<string, unknown>;
/** Files in the extension's folder, by name. */
let disk: Record<string, unknown>;
/** What the backend's /api/extension/version answers, or a status code. */
let shared: unknown;

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

beforeEach(() => {
  session = {};
  disk = { 'build-info.json': { buildId: BUILD_INFO.buildId, builtAt: BUILD_INFO.builtAt } };
  shared = 404;

  vi.stubGlobal('chrome', {
    runtime: { getURL: (path: string) => `${EXT}/${path}` },
    storage: {
      session: {
        get: vi.fn(async (key: string) => ({ [key]: session[key] })),
        set: vi.fn(async (items: Record<string, unknown>) => void Object.assign(session, items)),
      },
    },
  });

  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string) => {
      if (input.startsWith(`${EXT}/`)) {
        const file = disk[input.slice(EXT.length + 1)];
        return file === undefined ? new Response('', { status: 404 }) : json(file);
      }
      if (input === `${BACKEND}/api/extension/version`) {
        return typeof shared === 'number' ? json({ error: { code: 'x' } }, shared) : json({ data: shared });
      }
      throw new TypeError('Failed to fetch');
    }),
  );
});

afterEach(() => vi.unstubAllGlobals());

const settings = { ...DEFAULT_SETTINGS, backendUrl: BACKEND };

describe('loadedBuild', () => {
  it('records the build on first use and keeps it for the rest of the load', async () => {
    expect(await loadedBuild()).toEqual(BUILD_INFO);
    session.loadedBuild = { buildId: 'older', builtAt: '2026-01-01T00:00:00.000Z' };
    expect((await loadedBuild()).buildId).toBe('older');
  });
});

describe('checkForUpdate', () => {
  it('is current when the backend offers the same build', async () => {
    shared = { ...BUILD_INFO, version: '0.1.0' };
    expect((await checkForUpdate(settings)).state).toBe('current');
  });

  it('offers a newer build with the updater link', async () => {
    shared = { buildId: 'newer', builtAt: '2099-01-01T00:00:00.000Z', version: '0.1.0' };
    const status = await checkForUpdate(settings);
    expect(status.state).toBe('available');
    expect(status.latest?.buildId).toBe('newer');
    expect(status.updaterUrl).toBe(`${BACKEND}/api/extension/updater`);
  });

  it('ignores an older build on the backend', async () => {
    session.loadedBuild = { buildId: 'mine', builtAt: '2026-12-11T10:00:00.000Z' };
    disk['build-info.json'] = session.loadedBuild;
    shared = { buildId: 'theirs', builtAt: '2026-12-01T10:00:00.000Z', version: '0.1.0' };
    expect((await checkForUpdate(settings)).state).toBe('current');
  });

  it('asks for a restart once new files are on disk, without asking the backend', async () => {
    disk['build-info.json'] = { buildId: 'newer', builtAt: '2099-01-01T00:00:00.000Z' };
    const status = await checkForUpdate(settings);
    expect(status).toMatchObject({ state: 'installed', latest: { buildId: 'newer' } });
    expect(vi.mocked(fetch).mock.calls.some(([url]) => String(url).startsWith(BACKEND))).toBe(false);
  });

  it('is unknown when the backend shares no build or cannot be reached', async () => {
    expect((await checkForUpdate(settings)).state).toBe('unknown');
    expect((await checkForUpdate({ ...settings, backendUrl: 'http://10.0.0.9:3000' })).state).toBe('unknown');
  });
});

describe('adoptSharedBackend', () => {
  it('takes the backend a shared copy came from', async () => {
    disk['shared-backend.json'] = { backendUrl: BACKEND };
    expect((await adoptSharedBackend(DEFAULT_SETTINGS))?.backendUrl).toBe(BACKEND);
  });

  it('keeps a backend URL the user chose', async () => {
    disk['shared-backend.json'] = { backendUrl: BACKEND };
    expect(await adoptSharedBackend({ ...DEFAULT_SETTINGS, backendUrl: 'http://10.0.0.9:3000' })).toBeNull();
  });

  it('does nothing for a copy built locally, or an odd URL', async () => {
    expect(await adoptSharedBackend(DEFAULT_SETTINGS)).toBeNull();
    disk['shared-backend.json'] = { backendUrl: 'javascript:alert(1)' };
    expect(await adoptSharedBackend(DEFAULT_SETTINGS)).toBeNull();
  });
});
