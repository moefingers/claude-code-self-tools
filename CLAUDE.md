# Building in this repository

- **CI:** the Linux job runs only self-secret's tests. Windows `node scripts/test-all.mjs` is the gate for every other plugin. Before every push, run `claude plugin validate plugins/<p> --strict` for each plugin whose hooks or tests changed; with `--strict` it also fails on a type error in the plugin's test files.
- **Validate and the type check never run the code.** So:
  - A regex built from a string uses JavaScript's syntax: flags go in the second argument, never an inline `(?m)`.
  - A `.ts` file that a `scripts/*.test.mjs` loads under plain Node imports only types, or files named with their extension.
  - Anything a hooks module computes when it loads is trivially safe, or computed lazily: one throw there unloads every hook of the plugin.
- **Test a check as an exported pure function, or through the engine's own events** (`session.start`, `tool.call`). A hooks function called directly with the test kit's `$` can return before the code it means to test. A row that passes only on reasoning is not proof.
- **Fixing a failure that stopped a test file or a hooks module from loading** can bring up new failures in the same run that the first one hid. Read the whole log of the next run before pushing again.
- **Many tests pin source text.** Before committing, Grep `scripts/` and every `tests/` folder for each changed line's text. A new line between two pinned lines breaks an adjacency check: move the line, don't loosen the test. Some tests count how often a script reads a folder or calls a function: Grep for each one your change reads or calls again, and reuse the first read instead of raising the count. In a test, read a script's version from the script, never as a fixed number.
- **Never change the `type` or `multiple` of a released `userConfig` option.** Claude Code doesn't load a plugin whose stored option isn't of its manifest's type, so the change stops the whole plugin for whoever set it. Add a new option and keep reading the old one. A list (`multiple: true`) has no `/config` row: an option the person or settings_set should set is a text.
- **Pass `$` only into a `function` declaration** in a hooks module. `$.env.get` and `$.env.set` take a literal name.
- **`machine.ts` exists in several plugins:** edit `shared/hooks/machine.ts`, then run `node scripts/sync-shared.mjs` and `node scripts/sync-shared.mjs --check` (exit 0).
- **The slot runner and the layout script** (`plugins/self-switch/slot/`) **carry a version line, and their bytes and that line move together:** a test fails when one changes without the other, and its message names the line to raise.
