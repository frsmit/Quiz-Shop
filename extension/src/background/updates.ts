/**
 * Updates from a shared backend.
 *
 * Chrome cannot update an unpacked extension by itself, so the work is split:
 * the backend offers its build (/api/extension/*), a Windows updater script
 * copies that build over this extension's folder, and this module notices
 * both - a newer build on offer, and new files already on disk - so the popup
 * can say which step is next. Nothing here downloads or writes files.
 */
import { BUILD_INFO } from '../shared/build-info';
import type { BuildInfo } from '../shared/build-info';
import { DEFAULT_SETTINGS } from '../shared/constants';
import type { ExtensionSettings, UpdateStatus } from '../shared/types';
import { fetchSharedBuild } from './backend-client';

const LOADED_KEY = 'loadedBuild';

/**
 * The build Chrome loaded. Recorded once per load in session storage, which a
 * reload clears: a service worker restarted after an update may already be
 * running new code while the pages and content scripts Chrome loaded are
 * old, so the build this code was compiled in is not proof of what is loaded.
 */
export async function loadedBuild(): Promise<BuildInfo> {
  try {
    const stored = (await chrome.storage.session.get(LOADED_KEY))[LOADED_KEY] as BuildInfo | undefined;
    if (stored && typeof stored.buildId === 'string') return stored;
    await chrome.storage.session.set({ [LOADED_KEY]: BUILD_INFO });
  } catch {
    // No session storage (tests, very old Chrome): the compiled build will do.
  }
  return BUILD_INFO;
}

/** The build whose files are in the extension's folder right now. */
export async function buildOnDisk(): Promise<BuildInfo | null> {
  try {
    const response = await fetch(chrome.runtime.getURL('build-info.json'), { cache: 'no-store' });
    if (!response.ok) return null;
    const info = (await response.json()) as Partial<BuildInfo>;
    return typeof info.buildId === 'string' && typeof info.builtAt === 'string'
      ? { buildId: info.buildId, builtAt: info.builtAt }
      : null;
  } catch {
    return null;
  }
}

export async function checkForUpdate(settings: ExtensionSettings): Promise<UpdateStatus> {
  const running = await loadedBuild();

  const disk = await buildOnDisk();
  if (disk && disk.buildId !== running.buildId) {
    return { state: 'installed', running, latest: disk };
  }

  let latest;
  try {
    latest = await fetchSharedBuild(settings);
  } catch {
    return { state: 'unknown', running };
  }

  // Only newer builds: a backend with an older one has nothing to offer.
  const newer = latest.buildId !== running.buildId && Date.parse(latest.builtAt) > Date.parse(running.builtAt);
  if (!newer) return { state: 'current', running };

  return {
    state: 'available',
    running,
    latest: { buildId: latest.buildId, builtAt: latest.builtAt },
    updaterUrl: `${settings.backendUrl}/api/extension/updater`,
  };
}

/**
 * A copy installed from a shared backend carries that backend's address in
 * shared-backend.json. On first install it becomes the backend URL, unless
 * the user already chose one, so only the access key is left to enter.
 */
export async function adoptSharedBackend(settings: ExtensionSettings): Promise<ExtensionSettings | null> {
  if (settings.backendUrl !== DEFAULT_SETTINGS.backendUrl) return null;
  try {
    const response = await fetch(chrome.runtime.getURL('shared-backend.json'), { cache: 'no-store' });
    if (!response.ok) return null;
    const { backendUrl } = (await response.json()) as { backendUrl?: unknown };
    if (typeof backendUrl !== 'string') return null;
    const url = new URL(backendUrl);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    return { ...settings, backendUrl: url.origin };
  } catch {
    return null;
  }
}
