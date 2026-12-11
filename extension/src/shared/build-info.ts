/** Which build of the extension this code was compiled in. */
export interface BuildInfo {
  buildId: string;
  /** ISO timestamp. */
  builtAt: string;
}

declare const __BUILD_INFO__: BuildInfo | undefined;

/** Replaced at build time by vite.config.ts; tests and the harness see 'dev'. */
export const BUILD_INFO: BuildInfo =
  typeof __BUILD_INFO__ !== 'undefined' ? __BUILD_INFO__ : { buildId: 'dev', builtAt: '1970-01-01T00:00:00.000Z' };
