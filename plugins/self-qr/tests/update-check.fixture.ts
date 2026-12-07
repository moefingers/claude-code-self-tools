// What the shared update-check test (tests/update-check.test.ts, a copy of shared/tests/update-check.test.ts)
// needs of this plugin: its name, a call of one of its tools that answers the same each time, and
// what that call reads beneath the plugin beyond the update check's own.
import type { On } from 'claude-code'

export const PLUGIN = 'self-qr'
export const CALL = { tool: 'mcp__self-qr__qr_show', kind: 'text', text: 'hello', png: 'never' } as const

/** The call places its row, which a surface draws; with png never, it reads nothing else and writes nothing. */
export function world(on: On): void {
  on('ui.place', (_, e) => ({ value: { isPlaced: true as const, requestId: e.id } }))
}
