# Auto-fix pipeline: Sentry → GitHub → Claude

Same setup as pats-pretrips and clock-out-2.

**What it does:** an error happens on the live site → **Sentry** catches it →
every hour, and 5 minutes after each Production deploy, the **Sentry poll** Action (`sentry-poll.yml`) opens a
**GitHub issue** for each new production error (label `bug`, assigned to
you, Sentry details in the body) → **you** read it, check it's a real error
from the app, and add the **`claude`** label, which starts the **Claude Code**
Action → Claude fixes it and opens a **draft PR** with signed commits → **you** review and merge. Nothing merges by itself.

The poll never starts Claude by itself: anyone can send an error to Sentry
(its DSN is public), so the issue text comes from error reports, and a person
looks at it before Claude runs on it.

## Already done

| What | Where |
| --- | --- |
| Sentry SDK: errors only, no personal data (`sendDefaultPii: false`, no tracing or replays), off without a DSN | `src/instrumentation.ts`, `src/instrumentation-client.ts`, `src/lib/sentry.ts`, `src/app/global-error.tsx` |
| Source-map upload during the Vercel build (only when `SENTRY_AUTH_TOKEN` is set) | `next.config.ts` (`org: pat-mac`, `project: budget`) |
| Browser events go through the same-origin `/monitoring` tunnel, so the CSP (`connect-src 'self'`) and ad blockers don't block them. The proxy leaves it public so signed-out pages can report too. | `src/lib/sentry.ts`, `src/proxy.ts` |
| The GitHub Action. It starts when an issue gets the `claude` label, or when an owner or collaborator comments `@claude`. It commits through GitHub's API so commits are **signed** (main requires that). | `.github/workflows/claude.yml` |
| Sentry project **`budget`** in org `pat-mac` | sentry.io |
| Vercel `NEXT_PUBLIC_SENTRY_DSN` (Production and Preview) | Vercel project `budget` |
| GitHub label **`claude`** | repo labels |
| The **Sentry poll** Action. Every hour (backup runs at :22, :37 and :52 retry if GitHub drops one), and 5 minutes after each Production deploy, it opens an issue for each new unresolved production error in the `budget` Sentry project (first seen in the last 24 hours, at most 5 a run), skips errors that already have one, and leaves it for you to label `claude`. Then cleans up: resolves any still-unresolved Sentry issue whose GitHub issue is closed (needs `SENTRY_WRITE_TOKEN`; skips regressions seen after the close). Linear isn't used, and the Sentry → Linear alert is turned off. | `.github/workflows/sentry-poll.yml`, `scripts/sentry-poll.ts` |

## What you still need to do

1. **Merge this branch** into `main`. The workflow only runs from `main`.

2. **GitHub settings** (github.com/Pmacdon15/Budget):
   - Settings → Secrets and variables → Actions → **New repository secret**
     **`CLAUDE_CODE_OAUTH_TOKEN`**, with the same `sk-ant-oat…` token as
     pats-pretrips and clock-out-2 (or a new one from `claude setup-token`).
   - Install the **Claude GitHub App** on this repo
     (github.com/apps/claude → Configure → add `Budget`).
   - Settings → Actions → General → Workflow permissions → tick **"Allow
     GitHub Actions to create and approve pull requests"** → Save.

   That's enough for the Action on its own: label any GitHub issue `claude`.

3. **Sentry auth token for readable stack traces** (optional but recommended).
   Reuse the `sntrys_` token from pats-pretrips/clock-out, or make a new one
   at Sentry → Settings → Developer Settings → Organization Tokens
   (`vercel-budget`). In Vercel → budget → Settings → Environment Variables,
   add `SENTRY_AUTH_TOKEN` (Production and Preview, **Sensitive**). Check that
   "Automatically expose System Environment Variables" is on, then
   **Redeploy** production.

4. **Link the repo in Sentry** (so stack traces link to GitHub and Seer can
   read the code). Sentry → Settings → Integrations → **GitHub** → Configure:
   - On GitHub, make sure the Sentry app can see **Budget** (Configure →
     Repository access → add `Budget`).
   - Back in Sentry, **Repositories** → **Add repository** →
     `Pmacdon15/Budget`.
   - **Code Mappings** → **Add code mapping**: Project `budget`, Repo
     `Pmacdon15/Budget`, Branch `main`, Stack trace root and Source code
     root both empty (the app is at the repo root).

5. **Let the poller and Claude read Sentry** (required, already set). The
   Sentry poll Action reads new errors with this token. In each Claude run the
   workflow step "Fetch the Sentry error
   for this issue" (`scripts/sentry-issue-context.ts`) finds the Sentry issue,
   from a link or short ID like `BUDGET-1A` in the issue, otherwise by matching
   the title against the `budget` project's last 90 days, and gives Claude its
   stack trace, breadcrumbs and tags.
   - Sentry (pat-mac.sentry.io) → avatar → **User Settings** → **Personal
     Tokens** → **Create New Token**, with **Read** on **Issue & Event**,
     **Project** and **Organization** only. (A `sntrys_` organization token
     can't read issues.) The same token works for all your repos.
   - GitHub → Settings → Secrets and variables → Actions → new secret
     **`SENTRY_READ_TOKEN`** with that token.
   - In a Claude Code run, that step prints `# Sentry BUDGET-…` when it
     found the error, or why not (401/403: wrong token or scopes). The run
     carries on either way.

6. **Let the pipeline update Sentry** (recommended). After each run a
   separate job (Claude never gets this token) updates the Sentry issue: a note
   linking Claude's PR; **resolved** with a note when Claude closed the issue
   as not a code bug; a note linking the issue when Claude found no safe fix;
   **resolved** when you merge Claude's PR (`sentry-resolve.yml`).
   - Sentry (pat-mac.sentry.io) → avatar → **User Settings** → **Personal
     Tokens** → **Create New Token** `github-claude-write`, with **Issue &
     Event: Read & Write**, **Project: Read**, **Organization: Read**.
   - GitHub → Settings → Secrets and variables → Actions → new secret
     **`SENTRY_WRITE_TOKEN`**. The same token works for all your repos.
   - After a run, the **sentry-status** job prints e.g. `Sentry BUDGET-3:
     pull-request, note added.`

## Test it

1. **The Action by itself:** open a GitHub issue describing a tiny real change,
   then add the `claude` label. A **Claude Code** run should start in the
   Actions tab and open a draft PR from `claude/issue-<n>` starting with
   `Closes #<n>`.
2. **The whole pipeline, from the test page:** first add
   **`PIPELINE_TEST_EMAILS`** in Vercel → budget → Settings → Environment
   Variables (Production **and** Preview, so the test page also works on PR
   preview deployments; your sign-in email, comma separate several) and
   redeploy. Only verified emails on that list can send a test, so strangers
   can't start Claude runs. Then, signed in, go to **`/pipeline-test`** on the
   live site (or a preview deployment) and click **Send test error**. Each click sends a _new_ Sentry
   issue with its own ID, so the poller opens a new issue every time.
   - You should then see a Sentry issue `Pipeline test <id>`, within an hour (or run
     Actions → **Sentry poll** → **Run workflow**) a GitHub issue with
     `bug`, assigned to you. Add the `claude` label to it: a **Claude Code**
     run starts and opens a draft PR that adds `- <id>` to
     `docs/pipeline-test-log.md`.
   - Close (or merge) that PR, and **Resolve** the Sentry issue.

## If something goes wrong

| Symptom | Fix |
| --- | --- |
| No run in the Actions tab | Issues from the Sentry poll wait for you: add the `claude` label. Otherwise the label isn't exactly `claude`, or the workflow isn't on `main` yet. |
| Fails with "authentication" / "OAuth" | The `CLAUDE_CODE_OAUTH_TOKEN` secret name or value is wrong. |
| `Workflow initiated by non-human actor: …` | Add that bot name to `allowed_bots:` in `claude.yml` (`github-actions` is allowed already). |
| PR can't merge: "Commits must have verified signatures" | `use_commit_signing: true` is set. For an older PR, use **Squash and merge**. |
| Claude pushes the branch but no PR appears | The "Allow GitHub Actions to create … pull requests" setting isn't saved, or the Claude app isn't installed. |
| Vercel build `CssSyntaxError … SENTRY_TUNNEL` | `turbopackFileSystemCacheForBuild: false` is set. One-off: redeploy without the build cache. |
| Sentry issue but no GitHub issue | Open the latest **Sentry poll** run in Actions: it says what it found or why not (no `SENTRY_READ_TOKEN`, 401/403 = token scopes). Only `production` errors count. |
| Nothing in Sentry | DSN variable set for Production, and production redeployed after it. |
| A pipeline test's Claude run ends in seconds with no PR | The issue title must keep `Pipeline test <8 hex>:`. `claude.yml` reads the ID from it and tells Claude the fix; Claude won't follow the issue's own "add this line" text. |
| Test page says your email isn't in `PIPELINE_TEST_EMAILS` | Add your verified sign-in email to that Vercel variable and redeploy. |

To pause the pipeline, disable the workflow: Actions → **Sentry poll** →
**⋯** → **Disable workflow**. Errors still collect in
Sentry.
