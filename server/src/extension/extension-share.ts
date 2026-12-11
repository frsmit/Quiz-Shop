/**
 * Shares the built extension (extension/dist) with other computers on the
 * network, so the one machine that builds it can update everyone else.
 *
 *   GET /api/extension/version   which build is on offer
 *   GET /api/extension/download  that build as a ZIP
 *   GET /api/extension/updater   a Windows script that installs or updates it
 *
 * These need no access key, by design: a computer installing the extension
 * for the first time does not have one yet, and the build holds nothing
 * secret - no keys are ever compiled into the extension. Source maps are
 * left out of the download to keep it small.
 */
import { readFile, readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import type { RequestHandler, Router } from 'express';
import { HttpError } from '../middleware/error-handler.js';
import { createZip } from './zip.js';
import type { ZipEntry } from './zip.js';
import { isSafeBackendUrl, updaterScript } from './updater-script.js';

/** The repository's extension/dist, from both src/extension and dist/extension. */
export const DEFAULT_EXTENSION_DIR = fileURLToPath(new URL('../../../extension/dist', import.meta.url));

export interface ExtensionBuild {
  buildId: string;
  builtAt: string;
  /** The manifest's version, e.g. 0.1.0. */
  version: string;
}

/** Written into the download, so a first install already knows its backend. */
export const SHARED_BACKEND_FILE = 'shared-backend.json';

export class ExtensionShare {
  /** Keyed by build and backend URL; a build is only a few hundred KB zipped. */
  private readonly zips = new Map<string, Buffer>();

  constructor(private readonly dir: string = DEFAULT_EXTENSION_DIR) {}

  /** The build on offer, or null when there is none (never built, or Docker). */
  async build(): Promise<ExtensionBuild | null> {
    try {
      const info = JSON.parse(await readFile(path.join(this.dir, 'build-info.json'), 'utf8')) as Partial<ExtensionBuild>;
      const manifest = JSON.parse(await readFile(path.join(this.dir, 'manifest.json'), 'utf8')) as { version?: unknown };
      if (typeof info.buildId !== 'string' || typeof info.builtAt !== 'string') return null;
      return {
        buildId: info.buildId,
        builtAt: info.builtAt,
        version: typeof manifest.version === 'string' ? manifest.version : '0.0.0',
      };
    } catch {
      return null;
    }
  }

  async zip(backendUrl: string): Promise<{ build: ExtensionBuild; data: Buffer }> {
    const build = await this.requireBuild();
    const key = `${build.buildId}|${backendUrl}`;
    const cached = this.zips.get(key);
    if (cached) return { build, data: cached };

    const entries = await this.collect(this.dir, '');
    entries.push({
      name: SHARED_BACKEND_FILE,
      data: Buffer.from(`${JSON.stringify({ backendUrl }, null, 2)}\n`),
    });

    // A rebuild that finished while the files were being read would mix two
    // builds; refuse rather than hand out a broken extension.
    const after = await this.build();
    if (after?.buildId !== build.buildId) {
      throw new HttpError(503, 'extension_rebuilding', 'The extension is being rebuilt. Try again in a moment.');
    }

    const data = createZip(entries);
    if (this.zips.size >= 4) this.zips.clear();
    this.zips.set(key, data);
    return { build, data };
  }

  private async requireBuild(): Promise<ExtensionBuild> {
    const build = await this.build();
    if (!build) {
      throw new HttpError(
        404,
        'extension_unavailable',
        'This backend has no extension build to share. Build it with "npm run build".',
      );
    }
    return build;
  }

  private async collect(dir: string, prefix: string): Promise<ZipEntry[]> {
    const entries: ZipEntry[] = [];
    for (const item of await readdir(dir, { withFileTypes: true })) {
      const full = path.join(dir, item.name);
      const name = prefix ? `${prefix}/${item.name}` : item.name;
      if (item.isDirectory()) {
        entries.push(...(await this.collect(full, name)));
      } else if (item.isFile() && !item.name.endsWith('.map') && item.name !== SHARED_BACKEND_FILE) {
        const [data, info] = await Promise.all([readFile(full), stat(full)]);
        entries.push({ name, data, modified: info.mtime });
      }
    }
    return entries;
  }
}

/** The URL this request reached the backend at, as the other computer sees it. */
function backendUrlOf(req: express.Request): string {
  const url = `${req.protocol}://${req.get('host') ?? ''}`;
  if (!isSafeBackendUrl(url)) {
    throw new HttpError(400, 'bad_request', 'Unrecognised Host header.');
  }
  return url;
}

export function extensionRouter(share: ExtensionShare, limiter: RequestHandler): Router {
  const router = express.Router();
  router.use(limiter);

  router.get('/version', async (_req, res) => {
    const build = await share.build();
    if (!build) {
      throw new HttpError(404, 'extension_unavailable', 'This backend has no extension build to share.');
    }
    res.set('Cache-Control', 'no-store').json({ data: build });
  });

  router.get('/download', async (req, res) => {
    const { build, data } = await share.zip(backendUrlOf(req));
    res
      .set({
        'Content-Type': 'application/zip',
        'Content-Disposition': `attachment; filename="quiz-assistant-extension-${build.buildId}.zip"`,
        'Cache-Control': 'no-store',
      })
      .send(data);
  });

  router.get('/updater', (req, res) => {
    res
      .set({
        'Content-Type': 'application/octet-stream',
        'Content-Disposition': 'attachment; filename="Update Quiz Assistant.bat"',
        'Cache-Control': 'no-store',
      })
      .send(updaterScript(backendUrlOf(req)));
  });

  return router;
}
