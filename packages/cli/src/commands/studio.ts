/**
 * `eamilos studio` — open the local graph and skill authoring surface.
 *
 * The command starts the Studio server on a loopback port and prints the URL. It does not open a browser itself:
 * on a headless host — which is where an orchestration tool usually runs — there is nothing to open, and printing
 * the URL is the honest behaviour. `--json` gives the port for scripting.
 */
import { StudioServer } from '../core/graph/studio/StudioServer.js';

export interface StudioCommandOptions {
  readonly port?: string;
  readonly json?: boolean;
}

export async function studioServe(options: StudioCommandOptions = {}): Promise<void> {
  const port = options.port === undefined ? 4317 : Number.parseInt(options.port, 10);
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new Error(`invalid port: ${options.port}`);
  }

  const server = new StudioServer({ port });
  const bound = await server.listen();
  const url = `http://127.0.0.1:${bound}/`;

  if (options.json) {
    console.log(JSON.stringify({ url, port: bound }, null, 2));
  } else {
    console.log('EamilOS Studio');
    console.log(`  ${url}`);
    console.log('  Loopback only. Ctrl-C to stop.');
    console.log('  Graphs and skills are shared with the CLI: the same stores back both.');
  }

  // Keep the process alive until interrupted; the server holds the handle.
  await new Promise<void>((resolve) => {
    const shutdown = (): void => {
      void server.close().then(() => resolve());
    };
    process.once('SIGINT', shutdown);
    process.once('SIGTERM', shutdown);
  });
}
