// What the shared update-check test (tests/update-check.test.ts, a copy of shared/tests/update-check.test.ts)
// needs of this plugin: its name, a call of one of its tools that answers the same each time, and
// what that call reads beneath the plugin beyond the update check's own.
import type { On } from 'claude-code'

export const PLUGIN = 'self-flush'
export const CALL = { tool: 'mcp__self-flush__flush_file_cache' } as const

/**
 * The session runs on Windows, with plenty of memory free: the tool then does nothing and says so, the same each time, and
 * starts no flush.
 */
export function world(on: On): void {
  on('session.info', () => ({ value: { transcriptPath: '', platform: 'windows' as const, isHosted: false } }))
  on('command.register', (_, e) => ({ value: { command: e.name } }))
  on('process.run', () => ({ value: { exitCode: 0, stdout: '{"freeMb":20000,"cacheMb":4000,"totalMb":32768}\r\n', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }))
}
