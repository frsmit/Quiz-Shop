import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { inflateRawSync } from 'node:zlib';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { crc32 } from '../src/extension/zip.js';
import { isSafeBackendUrl, updaterScript } from '../src/extension/updater-script.js';
import { buildApp } from './helpers.js';

/** Reads back a ZIP through its central directory, checking every CRC. */
function unzip(data: Buffer): Map<string, Buffer> {
  const end = data.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  const count = data.readUInt16LE(end + 10);
  let offset = data.readUInt32LE(end + 16);
  const files = new Map<string, Buffer>();
  for (let i = 0; i < count; i += 1) {
    expect(data.readUInt32LE(offset)).toBe(0x02014b50);
    const crc = data.readUInt32LE(offset + 16);
    const size = data.readUInt32LE(offset + 20);
    const nameLength = data.readUInt16LE(offset + 28);
    const local = data.readUInt32LE(offset + 42);
    const name = data.subarray(offset + 46, offset + 46 + nameLength).toString('utf8');
    const start = local + 30 + data.readUInt16LE(local + 26) + data.readUInt16LE(local + 28);
    const content = inflateRawSync(data.subarray(start, start + size));
    expect(crc32(content)).toBe(crc);
    files.set(name, content);
    offset += 46 + nameLength;
  }
  return files;
}

/** Collect a download as raw bytes. */
function binary(res: NodeJS.ReadableStream, done: (error: Error | null, body: Buffer) => void): void {
  const chunks: Buffer[] = [];
  res.on('data', (chunk: Buffer) => chunks.push(chunk));
  res.on('end', () => done(null, Buffer.concat(chunks)));
}

let dir: string;

function writeBuild(buildId = '20261211T101500Z-abc123'): void {
  writeFileSync(path.join(dir, 'build-info.json'), JSON.stringify({ buildId, builtAt: '2026-12-11T10:15:00.000Z' }));
}

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'ext-share-'));
  mkdirSync(path.join(dir, 'icons'));
  writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify({ manifest_version: 3, version: '0.1.0' }));
  writeFileSync(path.join(dir, 'service-worker.js'), 'console.log("worker");'.repeat(50));
  writeFileSync(path.join(dir, 'service-worker.js.map'), '{"mappings":""}');
  writeFileSync(path.join(dir, 'icons', 'icon-16.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 1, 2, 3]));
  writeBuild();
});

afterEach(() => rmSync(dir, { recursive: true, force: true }));

const app = (overrides: Record<string, string> = {}) =>
  buildApp(undefined, { EXTENSION_DIST_DIR: dir, API_ACCESS_KEY: 'team-secret', ...overrides });

describe('GET /api/extension/version', () => {
  it('describes the build on offer, without an access key', async () => {
    const response = await request(app()).get('/api/extension/version').expect(200);
    expect(response.body.data).toEqual({
      buildId: '20261211T101500Z-abc123',
      builtAt: '2026-12-11T10:15:00.000Z',
      version: '0.1.0',
    });
  });

  it('says so when there is nothing built to share', async () => {
    rmSync(path.join(dir, 'build-info.json'));
    const response = await request(app()).get('/api/extension/version').expect(404);
    expect(response.body.error.code).toBe('extension_unavailable');
  });

  it('is absent when sharing is switched off', async () => {
    const response = await request(app({ EXTENSION_SHARING: 'false', API_ACCESS_KEY: '' }))
      .get('/api/extension/version')
      .expect(404);
    expect(response.body.error.code).toBe('not_found');
    // With a key set it falls through to the protected API instead.
    await request(app({ EXTENSION_SHARING: 'false' })).get('/api/extension/version').expect(401);
  });

  it('leaves the rest of the API behind the access key', async () => {
    await request(app()).get('/api/history').expect(401);
  });
});

describe('GET /api/extension/download', () => {
  it('zips the build, without source maps, and names its backend', async () => {
    const response = await request(app())
      .get('/api/extension/download')
      .set('Host', '192.168.1.20:3000')
      .buffer(true)
      .parse(binary)
      .expect(200);

    expect(response.headers['content-type']).toBe('application/zip');
    const files = unzip(response.body as Buffer);
    expect([...files.keys()].sort()).toEqual([
      'build-info.json',
      'icons/icon-16.png',
      'manifest.json',
      'service-worker.js',
      'shared-backend.json',
    ]);
    expect(files.get('service-worker.js')!.toString()).toBe('console.log("worker");'.repeat(50));
    expect(JSON.parse(files.get('shared-backend.json')!.toString())).toEqual({
      backendUrl: 'http://192.168.1.20:3000',
    });
  });
});

describe('GET /api/extension/updater', () => {
  it('serves a Windows script pointed at the address it was fetched from', async () => {
    const response = await request(app())
      .get('/api/extension/updater')
      .set('Host', '192.168.1.20:3000')
      .buffer(true)
      .parse(binary)
      .expect(200);

    const text = (response.body as Buffer).toString('utf8');
    expect(response.headers['content-disposition']).toContain('Update Quiz Assistant.bat');
    expect(text).toContain('set "BACKEND=http://192.168.1.20:3000"');
    expect(text.split('\n').every((line, i, all) => i === all.length - 1 || line.endsWith('\r'))).toBe(true);
  });

  it('refuses a Host header that could break out of the script', async () => {
    await request(app()).get('/api/extension/updater').set('Host', 'evil"&calc&"').expect(400);
  });
});

describe('isSafeBackendUrl', () => {
  it('accepts only a scheme, a host and a port', () => {
    expect(isSafeBackendUrl('http://192.168.1.20:3000')).toBe(true);
    expect(isSafeBackendUrl('https://quiz.example.com')).toBe(true);
    expect(isSafeBackendUrl('http://[::1]:3000')).toBe(true);
    for (const bad of ['http://a b', 'http://x/path', 'http://x"&calc', 'file://x', 'http://x%TEMP%']) {
      expect(isSafeBackendUrl(bad)).toBe(false);
    }
    expect(() => updaterScript('http://x"&calc')).toThrow();
  });
});
