// The comment guard's live permission test (README.md beside this file, "Permission test"): run once by hand
// from .github/workflows/comment-guard-permission-test.yml, it shows what a token with `issues: write` alone, and
// one with `pull-requests: write` beside it, may do to a comment in a pull request's conversation.
//
// The workflow carries everything between the two `permission-test: inline` lines, byte for byte, in each of its
// scripts; comment-guard.test.mjs holds them equal, and `node tools/comment-guard/embed.mjs` writes them.
//
// It acts on one comment only, the one named, and only when that comment is the repository owner's, on a closed
// pull request of this repository. It deletes nothing: it hides the comment and shows it again, posts one reply
// that says what it is, and hides that reply as outdated.

// permission-test: inline begin
/** The one form of input taken: a comment in a pull request's conversation, by its URL. */
const TEST_URL = /^https:\/\/github\.com\/([A-Za-z0-9-]{1,39})\/([A-Za-z0-9._-]{1,100})\/pull\/(\d{1,10})#issuecomment-(\d{1,20})$/
const TEST_NODE_ID = /^[A-Za-z0-9_=-]{1,200}$/
const TEST_NUMBER = /^\d{1,10}$/
const TEST_MARKER = '<!-- comment-guard: permission test -->'
const TEST_MINIMIZE = 'mutation($id: ID!, $classifier: ReportedContentClassifiers!) { minimizeComment(input: { subjectId: $id, classifier: $classifier }) { minimizedComment { isMinimized } } }'
const TEST_UNMINIMIZE = 'mutation($id: ID!) { unminimizeComment(input: { subjectId: $id }) { unminimizedComment { isMinimized } } }'

/** HTML's special characters escaped, for the job summary. */
function testEscape(text) {
  return String(text).split('&').join('&amp;').split('<').join('&lt;').split('>').join('&gt;')
}

/** Why a call failed, in one short line. */
function testWhy(error) {
  const status = typeof error?.status === 'number' ? error.status + ' ' : ''
  return status + String(error?.message ?? error).split('\n')[0].slice(0, 200)
}

/** The reply each job posts: fixed words naming the test and the job. */
function testReplyBody(job) {
  return [
    TEST_MARKER,
    "This is the comment guard's permission test, from its job with " + job + '. It hid the comment above for a moment and showed it again, and it hides this reply as outdated: it checks what the workflow\'s token may do in a pull request\'s conversation. Nothing is deleted.',
  ].join('\n')
}

/**
 * The test's first job: reads `inputs.comment_url` from the dispatch's payload and refuses it unless it names a
 * comment in a pull request's conversation in this repository, written by the repository's owner (the owner as
 * the event names it, the author as the API does), on a pull request that is closed. On a pass, its outputs
 * are the comment's node id (`comment`) and the pull request's number (`thread`). Reads only.
 */
async function permissionCheck({ github, context, core }) {
  const refuse = async why => {
    await core.summary.addHeading('Comment guard permission test: refused', 2).addRaw(testEscape(why), true).write()
    core.setFailed('permission test refused: ' + why)
    return null
  }
  const raw = typeof context.payload?.inputs?.comment_url === 'string' ? context.payload.inputs.comment_url.trim() : ''
  const named = TEST_URL.exec(raw)
  if (named === null) return refuse('not the URL of a comment in a pull request\'s conversation: https://github.com/<owner>/<repo>/pull/<number>#issuecomment-<id>')
  const { owner, repo } = context.repo
  if (named[1].toLowerCase() !== owner.toLowerCase() || named[2].toLowerCase() !== repo.toLowerCase()) return refuse('the comment is outside this repository')
  const repoOwner = context.payload?.repository?.owner?.login
  if (typeof repoOwner !== 'string' || repoOwner.toLowerCase() !== owner.toLowerCase()) return refuse('the event does not name this repository\'s owner')
  const number = Number(named[3])
  let comment
  let pull
  try {
    comment = (await github.rest.issues.getComment({ owner, repo, comment_id: Number(named[4]) })).data
    pull = (await github.rest.pulls.get({ owner, repo, pull_number: number })).data
  } catch (error) {
    return refuse('the comment or the pull request could not be read: ' + testWhy(error))
  }
  const thread = ('/repos/' + owner + '/' + repo + '/issues/' + number).toLowerCase()
  if (typeof comment?.issue_url !== 'string' || !comment.issue_url.toLowerCase().endsWith(thread)) return refuse('the comment is not in that pull request\'s conversation')
  if (String(comment.user?.login ?? '').toLowerCase() !== repoOwner.toLowerCase() || comment.author_association !== 'OWNER') return refuse('the comment is not the repository owner\'s')
  if (pull?.number !== number || pull?.state !== 'closed') return refuse('the pull request is not closed')
  if (!TEST_NODE_ID.test(String(comment.node_id))) return refuse('the comment has no node id')
  core.setOutput('comment', comment.node_id)
  core.setOutput('thread', String(number))
  await core.summary.addHeading('Comment guard permission test: the comment', 2).addRaw(testEscape('The owner\'s comment ' + comment.html_url + ', on closed pull request #' + number + '.'), true).write()
  return { comment: comment.node_id, thread: number }
}

/**
 * One job of the test: with the comment and the thread the check passed on (`env.GUARD_TEST_COMMENT`,
 * `env.GUARD_TEST_THREAD`), hides the comment (SPAM) and, if that was allowed, shows it again; posts one reply
 * and, if that was allowed, hides it as outdated; and writes whether GitHub allowed each step to the job summary.
 * A reply it leaves in view is its output `left`; given the first job's (`env.GUARD_TEST_LEFT`), the second job
 * hides that one as outdated too. It fails the job only when it leaves something it changed: the comment hidden,
 * or a reply in view.
 */
async function permissionTest({ github, context, core, job, env }) {
  const comment = String(env?.GUARD_TEST_COMMENT ?? '')
  const thread = String(env?.GUARD_TEST_THREAD ?? '')
  if (!TEST_NODE_ID.test(comment) || !TEST_NUMBER.test(thread)) {
    core.setFailed('permission test: no comment passed on from the check')
    return null
  }
  const { owner, repo } = context.repo
  const results = []
  const attempt = async (step, act) => {
    try {
      const value = await act()
      results.push([step, 'allowed'])
      return { ok: true, value }
    } catch (error) {
      results.push([step, 'refused: ' + testWhy(error)])
      return { ok: false }
    }
  }
  let leftHidden = false
  let leftInView = false
  const hidden = await attempt('hide the comment (SPAM)', () => github.graphql(TEST_MINIMIZE, { id: comment, classifier: 'SPAM' }))
  if (hidden.ok) leftHidden = !(await attempt('show the comment again', () => github.graphql(TEST_UNMINIMIZE, { id: comment }))).ok
  else results.push(['show the comment again', 'not tried: it was not hidden'])
  const reply = await attempt('post the reply', () => github.rest.issues.createComment({ owner, repo, issue_number: Number(thread), body: testReplyBody(job) }))
  if (reply.ok) {
    const id = reply.value?.data?.node_id
    if (TEST_NODE_ID.test(String(id))) {
      leftInView = !(await attempt('hide the reply (OUTDATED)', () => github.graphql(TEST_MINIMIZE, { id, classifier: 'OUTDATED' }))).ok
      if (leftInView) core.setOutput('left', id)
    } else {
      results.push(['hide the reply (OUTDATED)', 'not tried: the reply has no node id'])
      leftInView = true
    }
  } else results.push(['hide the reply (OUTDATED)', 'not tried: there is no reply'])
  const left = String(env?.GUARD_TEST_LEFT ?? '')
  if (TEST_NODE_ID.test(left) && !(await attempt("hide the first job's reply (OUTDATED)", () => github.graphql(TEST_MINIMIZE, { id: left, classifier: 'OUTDATED' }))).ok) leftInView = true
  await core.summary
    .addHeading('Comment guard permission test: ' + testEscape(job), 2)
    .addTable([[{ data: 'step', header: true }, { data: 'GitHub', header: true }], ...results.map(([step, said]) => [testEscape(step), testEscape(said)])])
    .write()
  if (leftHidden) core.setFailed('permission test: the comment is still hidden; show it again by hand')
  if (leftInView) core.setFailed('permission test: a reply is still in view; hide it by hand')
  return results
}
// permission-test: inline end

export { TEST_MARKER, permissionCheck, permissionTest, testReplyBody }
