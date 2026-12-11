/**
 * Server entry point: configuration, startup and graceful shutdown.
 */
import { createApp } from './app.js';
import { networkInterfaces } from 'node:os';
import { getEnv, isLoopbackHost } from './config/env.js';
import { getLogger } from './config/logger.js';
import { ProviderFactory } from './providers/provider.factory.js';
import { createPersistence } from './db/persistence.js';

async function main(): Promise<void> {
  const env = getEnv();
  const log = getLogger();
  const factory = new ProviderFactory(env);

  const configured = factory.configured();
  if (configured.length === 0) {
    log.warn(
      env.ALLOW_CLIENT_AI_KEYS
        ? 'No AI provider key in .env. Enter your own key in the extension (Settings > AI provider), or add one to .env - see .env.example.'
        : 'No AI provider credentials found. Requests will fail until one is configured in .env - see .env.example.',
    );
  } else if (!configured.includes(env.AI_PROVIDER)) {
    log.warn(
      { active: env.AI_PROVIDER, configured },
      'The active provider has no credentials; requests will fail unless the client overrides the provider.',
    );
  }

  // A MONGODB_URI that is set but unreachable stops startup: silently
  // falling back to memory would lose history without anyone noticing.
  const persistence = await createPersistence(env).catch((error: unknown) => {
    throw new Error(
      `Could not connect to MongoDB (MONGODB_URI): ${error instanceof Error ? error.message : String(error)}
` +
        'Check the URI and credentials, and for Atlas that this machine is on the Network Access list. ' +
        'Unset MONGODB_URI to run without persistence.',
    );
  });

  const server = createApp({
    env,
    factory,
    store: persistence.store,
    history: persistence.history,
    persistence: persistence.status,
  }).listen(env.PORT, env.HOST, () => {
    log.info(
      {
        url: `http://${env.HOST}:${env.PORT}`,
        provider: env.AI_PROVIDER,
        configured,
        cache: persistence.status.cache,
        history: persistence.status.history,
        database: persistence.database?.db.databaseName,
      },
      'Backend listening',
    );
    if (!isLoopbackHost(env.HOST)) {
      log.info(
        { urls: networkUrls(env.HOST, env.PORT) },
        'Reachable from other machines: enter one of these as "Backend URL" in their extension, ' +
          'and API_ACCESS_KEY as its "Backend access key"',
      );
    }
  });

  const shutdown = (signal: string) => {
    log.info({ signal }, 'Shutting down');
    server.close((error) => {
      if (error) log.error({ err: error }, 'Error while closing the server');
      persistence
        .close()
        .catch((closeError: unknown) => log.error({ err: closeError }, 'Error closing MongoDB'))
        .finally(() => process.exit(error ? 1 : 0));
    });
    // Do not let a hung connection block the exit indefinitely.
    setTimeout(() => process.exit(1), 10_000).unref();
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

/**
 * The URLs another machine on the network can use to reach the backend, real
 * adapters first: Hyper-V, WSL, VirtualBox (192.168.56.0/24, even when named
 * "Ethernet N"), VMware and Docker add ones other machines cannot reach.
 */
function networkUrls(host: string, port: number): string[] {
  if (host !== '0.0.0.0' && host !== '::') return [`http://${host}:${port}`];
  const rank = (name: string, address: string): number => {
    if (/vethernet|virtual|vmware|vbox|hyper-v|wsl|docker|loopback/i.test(name)) return 2;
    if (address.startsWith('192.168.56.')) return 2;
    return /wi-?fi|wlan|wireless/i.test(name) ? 0 : 1;
  };
  return Object.entries(networkInterfaces())
    .flatMap(([name, entries]) =>
      (entries ?? [])
        .filter((entry) => entry.family === 'IPv4' && !entry.internal)
        .map((entry) => ({ address: entry.address, rank: rank(name, entry.address) })),
    )
    .sort((a, b) => a.rank - b.rank)
    .map((entry) => `http://${entry.address}:${port}`);
}

main().catch((error: unknown) => {
  // Configuration errors happen before the logger exists.
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
