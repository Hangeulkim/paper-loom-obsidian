/**
 * Obsidian supplies a global `sleep(ms)` at runtime (declared in
 * obsidian.d.ts). Node does not, so anything throttled would hit a
 * ReferenceError under vitest instead of the behaviour it has in the app.
 */
globalThis.sleep = (ms: number): Promise<void> =>
	new Promise((resolve) => setTimeout(resolve, ms));

// Windows cannot run the Unix shebang scripts used as CLI fixtures. Keep
// the real child, streams, arguments, cancellation and exit status.
import { vi } from 'vitest';
vi.mock('node:child_process', async importOriginal => {
 const original = await importOriginal<typeof import('node:child_process')>();
 if (process.platform !== 'win32') return original;
 return {
  ...original,
  spawn(command: string, args: string[], options: import('node:child_process').SpawnOptions) {
   if (/\\paper-loom-(cli-test|account)-[^\\]+\\(CLI with spaces|cli)$/.test(command)) {
    return original.spawn(process.execPath, [command, ...args], options);
   }
   return original.spawn(command, args, options);
  },
 };
});
