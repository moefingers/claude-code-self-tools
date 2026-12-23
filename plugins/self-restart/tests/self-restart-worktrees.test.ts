// readGit's `sparePaused`, which a restart's own check passes: what a paused operation in another linked worktree
// holds, and what it doesn't. A repository of fakes: no git, no disk.
import { describe, expect, test } from 'claude-code/testing'
import type { EngineInterface } from 'claude-code'
import { readGit, SPARE_MS } from '../hooks/machine'

const MAIN = 'C:/work/repo'
const COMMON = `${MAIN}/.git`

/** A linked worktree: its git folder's name (never its path's), its path, the markers in its git folder, and its faults. */
type Linked = {
  readonly name: string
  readonly path: string
  readonly markers?: readonly string[]
  /** What its `gitdir` file says in place of `<path>/.git`; null: it can't be read. */
  readonly gitdir?: string | null
  /** Its folder is gone: git can't be run there. */
  readonly gone?: true
  /** Its rebase-apply is a `git am`'s. */
  readonly am?: true
  /** Its git folder can't be listed. */
  readonly unlistable?: true
}
/** `silent`: a folder where git can't say its git folder. `slow`: how long each git run takes. `asked`: each run's arguments. */
type World = { readonly linked: readonly Linked[]; readonly main?: readonly string[]; readonly silent?: string; readonly slow?: number; readonly asked?: string[] }

const slashed = (path: string): string => path.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()
const gitDirOf = (w: Linked): string => `${COMMON}/worktrees/${w.name}`

function fake({ linked, main = [], silent, slow = 0, asked }: World): EngineInterface {
  let now = 0
  const ran = (stdout: string, exitCode = 0, stderr = '') => ({ exitCode, stdout, stderr, isStdoutTruncated: false, isStderrTruncated: false })
  const worktrees = [{ path: MAIN, gitDir: COMMON }, ...linked.map(w => ({ path: w.path, gitDir: gitDirOf(w) }))]
  const linkedAt = (dir: string): Linked | undefined => linked.find(w => slashed(gitDirOf(w)) === slashed(dir))
  return {
    clock: { now: async () => now },
    process: {
      run: async (argv: readonly string[]) => {
        now += slow
        asked?.push(argv.join(' '))
        const folder = slashed(argv[argv.indexOf('-C') + 1] ?? '')
        if (folder === silent?.toLowerCase() && argv.includes('--git-dir')) return ran('', 1, 'fatal: something else')
        if (linked.some(w => w.gone === true && slashed(w.path) === folder)) throw new Error('ENOENT: no such folder')
        const at = worktrees.filter(w => folder === slashed(w.path) || folder.startsWith(`${slashed(w.path)}/`)).sort((a, b) => b.path.length - a.path.length)[0]
        if (at === undefined) return ran('', 128, 'fatal: not a git repository')
        if (argv.includes('--git-common-dir')) return ran(`${COMMON}\n`)
        if (argv.includes('--git-dir')) return ran(`${at.gitDir}\n`)
        if (argv.includes('--show-toplevel')) return ran(`${at.path}\n`)
        if (argv.includes('worktree')) return ran(worktrees.map(w => `worktree ${w.path}\n`).join('\n'))
        return ran('')
      },
    },
    fs: {
      exists: async (path: string) => slashed(path) === slashed(`${COMMON}/worktrees`),
      list: async (path: string) => {
        const entry = (name: string, kind: 'dir' | 'file') => ({ name, kind, size: 0, mtimeMs: 0, isLink: false })
        if (slashed(path) === slashed(`${COMMON}/worktrees`)) return linked.map(w => entry(w.name, 'dir'))
        if (slashed(path) === slashed(COMMON)) return ['HEAD', ...main].map(name => entry(name, 'file'))
        const apply = linked.find(w => slashed(`${gitDirOf(w)}/rebase-apply`) === slashed(path))
        if (apply !== undefined) return [entry(apply.am === true ? 'applying' : 'rebasing', 'file')]
        const w = linkedAt(path)
        if (w === undefined || w.unlistable === true) throw new Error(`EACCES: ${path}`)
        return ['HEAD', ...(w.markers ?? [])].map(name => entry(name, 'file'))
      },
      read: async (path: string) => {
        const w = linkedAt(path.replace(/[\\/]gitdir$/, ''))
        if (w === undefined || w.gitdir === null) throw new Error(`ENOENT: ${path}`)
        return `${w.gitdir ?? `${w.path}/.git`}\n`
      },
    },
  } as unknown as EngineInterface
}

/** Git's state as a restart reads it (`sparePaused`), or as a switch does (`strict`). */
async function read(world: World, at: { start?: string; cwd?: string; trees?: readonly string[]; strict?: true } = {}) {
  const start = at.start ?? MAIN
  const git = await readGit(fake(world), { start, folders: [at.cwd ?? start], ...(at.trees === undefined ? {} : { trees: at.trees }), dirty: false, ...(at.strict === true ? {} : { sparePaused: true }) })
  return git.isReadable ? { markers: git.markers.map(m => m.replace(/: a git operation is in flight there$/, '')), spared: git.spared ?? [] } : { why: git.why }
}

const OTHER = 'C:/work/elsewhere/spot'
const SLOW = `reading git's state took more than ${SPARE_MS / 1000} seconds`
const other = (markers: readonly string[], extra: Partial<Linked> = {}): Linked => ({ name: 'feature-1', path: OTHER, markers, ...extra })
const held = (w: Linked, marker: string): string => `${marker} in ${gitDirOf(w)}`
const PAUSED = [['MERGE_HEAD', 'a merge'], ['rebase-merge', 'a rebase'], ['rebase-apply', 'a rebase'], ['CHERRY_PICK_HEAD', 'a cherry-pick'], ['REVERT_HEAD', 'a revert'], ['BISECT_LOG', 'a bisect']] as const

describe("another worktree's paused operation is left be, and named; the same read without sparePaused holds it", () => {
  for (const [marker, what] of PAUSED) {
    test(marker, async () => {
      const w = other([marker])
      expect(await read({ linked: [w] })).toEqual({ markers: [], spared: [`${what} in ${OTHER}`] })
      expect(await read({ linked: [w] }, { strict: true })).toEqual({ markers: [held(w, marker)], spared: [] })
    })
  }

  test('a gitdir file written with a relative path names the same worktree', async () => {
    const w: Linked = { name: 'near', path: `${MAIN}-near`, markers: ['MERGE_HEAD'], gitdir: '../../../../repo-near/.git' }
    expect(await read({ linked: [w] })).toEqual({ markers: [], spared: [`a merge in ${MAIN}-near`] })
  })
})

describe("the session's own worktrees hold: where it started, where it works, and one it names", () => {
  for (const [marker] of PAUSED) {
    test(marker, async () => {
      const w = other([marker])
      const said = { markers: [held(w, marker)], spared: [] }
      expect(await read({ linked: [w] }, { start: OTHER })).toEqual(said)
      expect(await read({ linked: [w] }, { cwd: OTHER })).toEqual(said)
      expect(await read({ linked: [w] }, { cwd: `${OTHER}/src/deep` })).toEqual(said)
      expect(await read({ linked: [w] }, { trees: ['c:\\work\\elsewhere\\spot'] })).toMatchObject(said)
    })
  }
})

describe('what holds in any worktree', () => {
  test('index.lock, with a paused merge elsewhere left be', async () => {
    const lock: Linked = { name: 'busy', path: 'C:/work/busy', markers: ['index.lock'] }
    const w = other(['MERGE_HEAD'])
    expect(await read({ linked: [w, lock] })).toEqual({ markers: [held(lock, 'index.lock')], spared: [`a merge in ${OTHER}`] })
  })

  test('everything in the common git folder: the main checkout mid-merge while the session is in a linked one', async () => {
    expect(await read({ linked: [other([])], main: ['MERGE_HEAD'] }, { start: OTHER })).toEqual({ markers: [`MERGE_HEAD in ${COMMON}`], spared: [] })
  })

  test('a git am, which keeps rebase-apply too', async () => {
    const w = other(['rebase-apply'], { am: true })
    expect(await read({ linked: [w] })).toEqual({ markers: [held(w, 'rebase-apply')], spared: [] })
  })

  const unknown: [string, Partial<Linked>][] = [
    ['its folder is gone', { gone: true }],
    ['its gitdir file cannot be read', { gitdir: null }],
    ['its gitdir file names no .git', { gitdir: OTHER }],
    ["its gitdir file names another worktree's folder", { gitdir: `${MAIN}/.git` }],
  ]
  for (const [name, fault] of unknown) {
    test(`a git folder whose worktree can't be told: ${name}`, async () => {
      const w = other(['MERGE_HEAD'], fault)
      expect(await read({ linked: [w] })).toEqual({ markers: [held(w, 'MERGE_HEAD')], spared: [] })
    })
  }

  test('a git folder that cannot be listed makes the state unreadable', async () => {
    expect(await read({ linked: [other(['MERGE_HEAD'], { unlistable: true })] })).toMatchObject({ why: expect.stringContaining('EACCES') })
  })

  test('once something holds, no other worktree is asked about', async () => {
    const asked: string[] = []
    const w = other(['MERGE_HEAD'])
    expect(await read({ linked: [w], main: ['MERGE_HEAD'], asked })).toEqual({ markers: [`MERGE_HEAD in ${COMMON}`, `not checked (something else already holds): ${held(w, 'MERGE_HEAD')}`], spared: [] })
    expect(asked.filter(run => run.includes('--git-dir'))).toEqual([])
  })

  test('past the time cap nothing more is asked, and the read holds, saying so', async () => {
    const asked: string[] = []
    const w = other(['MERGE_HEAD'])
    expect(await read({ linked: [w], slow: SPARE_MS + 1, asked })).toEqual({ markers: [`not checked (${SLOW}): ${held(w, 'MERGE_HEAD')}`], spared: [] })
    expect(asked).toHaveLength(1)
  })

  test('a later repository past the time cap keeps what was already found', async () => {
    const unread = `${SLOW}, so not every repository was read`
    expect(await read({ linked: [], main: ['MERGE_HEAD'], slow: SPARE_MS + 1 }, { cwd: `${MAIN}/src` })).toEqual({ markers: [`MERGE_HEAD in ${COMMON}`, unread], spared: [] })
    expect(await read({ linked: [], slow: SPARE_MS + 1 }, { cwd: `${MAIN}/src` })).toEqual({ markers: [unread], spared: [] })
  })

  test("git not answering for the session's own folder makes the state unreadable", async () => {
    expect(await read({ linked: [other(['MERGE_HEAD'])], silent: MAIN })).toMatchObject({ why: expect.stringContaining('git rev-parse --git-dir') })
  })
})
