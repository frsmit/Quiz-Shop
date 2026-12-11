import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS } from '../src/shared/constants';
import { migrateSettings } from '../src/background/settings';

let local: Record<string, unknown>;

beforeEach(() => {
  local = {};
  vi.stubGlobal('chrome', {
    storage: {
      local: {
        get: vi.fn(async (key: string) => ({ [key]: local[key] })),
        set: vi.fn(async (items: Record<string, unknown>) => void Object.assign(local, items)),
      },
    },
  });
});

afterEach(() => vi.unstubAllGlobals());

describe('migrateSettings', () => {
  it('moves the old default backend port to 9090', async () => {
    const migrated = await migrateSettings({ ...DEFAULT_SETTINGS, backendUrl: 'http://127.0.0.1:3000' });
    expect(migrated.backendUrl).toBe('http://127.0.0.1:9090');
    expect(DEFAULT_SETTINGS.backendUrl).toBe('http://127.0.0.1:9090');
  });

  it('leaves a backend the user chose alone', async () => {
    const shared = { ...DEFAULT_SETTINGS, backendUrl: 'http://192.168.1.20:3000' };
    expect(await migrateSettings(shared)).toEqual(shared);
  });

  it('runs once, so port 3000 chosen afterwards is kept', async () => {
    await migrateSettings(DEFAULT_SETTINGS);
    const chosen = { ...DEFAULT_SETTINGS, backendUrl: 'http://127.0.0.1:3000' };
    expect(await migrateSettings(chosen)).toEqual(chosen);
  });
});
