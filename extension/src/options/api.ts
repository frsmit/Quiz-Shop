/** Thin wrapper over message passing, shared by the options page tabs. */
import { envelope } from '../shared/messages';
import type { UiToWorkerMessage, WorkerResponse } from '../shared/messages';
import type {
  ActivityEntry,
  ActivityStats,
  ExtensionSettings,
  RuntimeStatus,
  ServerHistoryEntry,
  ServerHistoryPage,
  ServerStats,
} from '../shared/types';

/** A server call either yields a value or a message worth showing as-is. */
export type Result<T> = { ok: true; value: T } | { ok: false; error: string };

export async function send(message: UiToWorkerMessage): Promise<WorkerResponse> {
  return (await chrome.runtime.sendMessage(envelope(message))) as WorkerResponse;
}

export async function getSettings(): Promise<ExtensionSettings | null> {
  const response = await send({ kind: 'settings:get' });
  return response.ok && response.kind === 'settings' ? response.settings : null;
}

export async function saveSettings(settings: ExtensionSettings): Promise<ExtensionSettings | null> {
  const response = await send({ kind: 'settings:save', settings });
  return response.ok && response.kind === 'settings' ? response.settings : null;
}

/**
 * A backend on another machine (one shared on the local network, say) needs
 * host access: Chrome's local-network protection can otherwise block the
 * service worker's requests to a private address. The manifest already
 * covers localhost and 127.0.0.1, and `http://*` / `https://*` are optional
 * permissions, so this prompts at most once per host. Must run from a click.
 * Resolves false only when the user declined.
 */
export async function grantBackendAccess(backendUrl: string): Promise<boolean> {
  let url: URL;
  try {
    url = new URL(backendUrl);
  } catch {
    return true; // The worker falls back to the default URL.
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return true;
  if (url.hostname === 'localhost' || url.hostname === '127.0.0.1') return true;

  // Match patterns ignore the port, so one grant covers the host.
  const origins = [`${url.protocol}//${url.hostname}/*`];
  try {
    // Already granted resolves true without a prompt.
    return await chrome.permissions.request({ origins });
  } catch {
    // An address Chrome cannot express as a pattern: let the request try anyway.
    return true;
  }
}

export async function getStatus(): Promise<RuntimeStatus | null> {
  const response = await send({ kind: 'run:get' });
  return response.ok && response.kind === 'run' ? response.status : null;
}

export async function getLog(limit?: number): Promise<ActivityEntry[]> {
  const response = await send(limit === undefined ? { kind: 'log:list' } : { kind: 'log:list', limit });
  return response.ok && response.kind === 'log' ? response.entries : [];
}

export async function getStats(): Promise<ActivityStats | null> {
  const response = await send({ kind: 'log:stats' });
  return response.ok && response.kind === 'stats' ? response.stats : null;
}

export async function getServerHistory(options: {
  limit?: number;
  before?: string;
} = {}): Promise<Result<ServerHistoryPage>> {
  const response = await send({ kind: 'history:list', ...options });
  if (response.ok && response.kind === 'history') return { ok: true, value: response.page };
  return { ok: false, error: response.ok ? 'Unexpected response.' : response.error };
}

export async function getServerStats(): Promise<Result<ServerStats>> {
  const response = await send({ kind: 'history:stats' });
  if (response.ok && response.kind === 'server-stats') return { ok: true, value: response.stats };
  return { ok: false, error: response.ok ? 'Unexpected response.' : response.error };
}

export async function clearServerHistory(): Promise<Result<number>> {
  const response = await send({ kind: 'history:clear' });
  if (response.ok && response.kind === 'history-cleared') return { ok: true, value: response.deleted };
  return { ok: false, error: response.ok ? 'Unexpected response.' : response.error };
}

/**
 * Present a server history entry in the local log's shape, so both sources
 * share one table, one filter and one search. The server only records
 * answers it produced, so the outcome is always `answered` or `cached`.
 */
export function fromServerEntry(entry: ServerHistoryEntry): ActivityEntry {
  return {
    id: `server-${entry.id}`,
    at: Date.parse(entry.createdAt),
    origin: entry.origin ?? '',
    url: '',
    title: '',
    fingerprint: '',
    type: entry.type,
    optionCount: entry.options?.length ?? 0,
    question: entry.question,
    answer: entry.answer,
    provider: entry.provider,
    model: entry.model,
    latencyMs: entry.latencyMs,
    outcome: entry.cached ? 'cached' : 'answered',
    explanation: entry.explanation,
  };
}

/** Shown when the backend is reachable but keeps no history. */
export const SERVER_HISTORY_OFF =
  'The backend is not keeping history. Set MONGODB_URI (and leave HISTORY_ENABLED on) in server/.env, then restart it.';

/** `14:02:11` for today, `21 Sep 14:02` for anything older. */
export function formatTime(at: number): string {
  const date = new Date(at);
  const today = new Date();
  const sameDay =
    date.getFullYear() === today.getFullYear() &&
    date.getMonth() === today.getMonth() &&
    date.getDate() === today.getDate();

  return sameDay
    ? date.toLocaleTimeString(undefined, { hour12: false })
    : date.toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
}

export function formatRelative(at: number | null): string {
  if (at === null) return 'never';
  const seconds = Math.round((Date.now() - at) / 1000);
  if (seconds < 60) return 'just now';
  if (seconds < 3600) return `${Math.floor(seconds / 60)} min ago`;
  if (seconds < 86_400) return `${Math.floor(seconds / 3600)} h ago`;
  return `${Math.floor(seconds / 86_400)} d ago`;
}
