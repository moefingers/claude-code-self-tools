// The comment guard's checks (checks.mjs), each one test: the rows judged as they must be, the workflow's copies
// of the detector equal to comment-guard.mjs, the workflow's and the caller template's shape, and the guard's
// steps against a stand-in GitHub. Run with `node --test "tools/comment-guard/*.test.mjs"`, or all of the
// repository's checks with `node scripts/test-all.mjs`.
import { test } from 'node:test'
import { CHECKS } from './checks.mjs'

for (const [name, check] of CHECKS) test(name, check)
