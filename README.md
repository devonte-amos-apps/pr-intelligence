# PR Intelligence

Shared, reusable PR Architecture Intelligence review for personal and project repositories.

Each run collects the diff, `npm audit`, `npm ls`, tests, build and optional dependency-cruiser output, asks Gemini for a structured, PR-focused review of the diff (architecture rules are optional enhanced feedback), and posts a sticky PR comment. It also adds a **Dependency upgrade suggestions** table for every direct (level-0) dependency: installed vs latest stable, patch/minor/major, with key-framework majors (React, Next.js, TypeScript, Prisma, Vitest, …) flagged and linked to release notes. The table is rendered even when Gemini is unavailable.

## How it works

Verification uses existing deterministic checks (`npm audit`, dependency-cruiser, and major-version detection) plus the thresholds in `GATE_POLICY` to decide whether the PR passes or fails.

AI intelligence (Gemini) focuses on the pull request itself: what was added, refactored, or removed; the intent and behaviour change; and the residual risk of this diff. A correct fix in an important area, with tests, is not rated HIGH just because the area is important. Architecture rules, when a rules file is present, are enhanced feedback (cited on findings and areas where relevant); they do not define the scope of the review. If no rules file is found, the comment notes that it is a PR-focused review only. The AI risk rating and any high or critical findings still feed the gate — they can fail the PR when those checks are enabled, which is the default. A release suggestion (patch, minor, or major) comes from the conventional title, labels, or branch name, not from the model.

Results are posted as sticky PR comments. The action never merges the PR.

## Usage

```yaml
name: PR Architecture Intelligence
on:
  pull_request:
    types: [opened, synchronize, reopened]
permissions:
  contents: read
  pull-requests: write
jobs:
  review:
    uses: devonte-amos-apps/pr-intelligence/.github/workflows/pr-architecture-intelligence.yml@v1
    with:
      rules-path: architecture-rules.json   # optional; enhanced feedback if present
      node-version: "22"
      dependency-cruiser-dirs: src          # optional, space-separated
    secrets:
      GEMINI_API_KEY: ${{ secrets.GEMINI_API_KEY }}
```

Inputs: `rules-path`, `node-version`, `dependency-cruiser-dirs`, `extra-env` (non-secret build placeholders), `gemini-model`, `fail-on-high`, `fail-on-majors` (default `true`), `fail-on-high-findings`, `fail-on-area-fail`, `tool-ref`. Secret: `GEMINI_API_KEY` (optional; without it the comment still shows diagnostics and upgrade suggestions).

The rules file is optional. When present it must be JSON: `{ "project": "...", "reviewPrinciples": [...], "rules": [{ "id", "severity", "title", "description", "evidence" }] }`. A missing file still runs a PR-focused review. Invalid JSON fails the review job.

## PR intelligence gate

The workflow runs a second job, **PR intelligence gate**, that passes or fails the PR deterministically from the collected diagnostics, so it still works when Gemini is down or rate-limited.

| Rule | Default |
| --- | --- |
| npm audit has any high or critical vulnerability | fail |
| Review risk rated HIGH or CRITICAL (`fail-on-high`) | fail (skipped if the AI rating is unavailable) |
| dependency-cruiser requested and checked 0 modules, or reported errors > 0 | fail |
| PR introduces a major version bump (`fail-on-majors`, default `true`) | fail, unless the PR has the `allow-major-upgrade` label. Set `fail-on-majors: false` to opt the repository out. |
| Architecture finding with severity high or critical (`fail-on-high-findings`) | fail (medium and low stay advisory) |
| Review area with status Fail (`fail-on-area-fail`) | fail |
| Major upgrades available (npm outdated) | warning |

The gate writes a job summary and a sticky PR comment that, directly under the pass or fail heading, shows a **Summary** (what the code now does) and the **What this PR changes** list once, then the check table (`Check | Type | Outcome | Failure Trigger`), a data-derived **Why it failed** section, a **PR review breakdown** (risk, findings, and areas), a **Release suggestion** (semver patch/minor/major from the conventional title, labels, or branch name), a **Severity status** line (Clear when no high or critical blocking items remain), and a collapsible threshold matrix generated from the same policy object `evaluateGate` implements. High or critical findings are labelled **blocks gate**; medium and low stay **advisory**. After the gate runs, that comment is updated in place and consolidated with the architecture-review comment (markers `<!-- pr-intelligence-gate -->` and `<!-- pr-architecture-intelligence -->`) so reruns do not spam the thread.

**What this PR changes** shows a short overview of additions, updates, removals, moves, and test changes derived from the diff. It omits paths, implementation identifiers, and diff or model excerpts. Read the plain-language Summary and pull request description for the intended behavior and verification.

**Follow-ups** about workflow pins, `tool-ref`, or reverting a temporary pin to `@v1` are omitted when the PR diff does not leave a non-`v1` pin on the new side of a caller workflow (including when the workflow file is unchanged, as when a TEST pin has already been reverted). If the new side of a workflow still uses a SHA for `uses:` or `tool-ref`, those follow-ups are kept. Other follow-ups are unchanged. This is cheaper and more robust than trying to infer whether the model’s wording is stale.

When the gate passes, a separate sticky comment (marker `<!-- pr-intelligence-approval -->`) is posted or updated: `✅ PR intelligence: approved — severity clear, release: patch`. If a later run fails, that comment is updated to a not-approved status so a stale approval cannot linger. This is a comment only — the action does not submit a GitHub review approval and never merges the PR.

Create the `allow-major-upgrade` label in each consumer repository as a rollout step before relying on it to unblock a major-upgrade PR.

`tool-ref` (default `v1`) selects which pr-intelligence ref runs the scripts; keep it in step with the ref in `uses:`.

## Develop and test

Node 20+.

```bash
npm ci
npm test               # Vitest
npm run test:coverage  # Vitest with coverage
```

Releases are tagged (`v1.x.y`) and callers pin the moving major tag (`@v1`).

## Security

Please report vulnerabilities privately. See [SECURITY.md](SECURITY.md).

## License

MIT. See [LICENSE](LICENSE).

### Expected pipeline checks

Use the separate `pr-pipeline-checks.yml` workflow to show whether independently
reported checks passed on each pull request's latest head commit. Configure the
exact check names shown by GitHub, including hosted tests that run after a preview
deploys. Failed, pending, missing, skipped, and cancelled checks keep the **Fail with
warning** status active. The architecture review and the pipeline report run
independently.

Call the workflow in the repository that owns the checks. A scheduled refresh
also covers external checks that finish after GitHub Actions publishes a result.

```yaml
name: Expected pipeline checks
on:
  pull_request_target:
    types: [opened, synchronize, reopened]
  schedule:
    - cron: '*/15 * * * *'
  workflow_dispatch:

permissions:
  contents: read
  checks: read
  statuses: read
  pull-requests: write

jobs:
  report:
    uses: devonte-amos-apps/pr-intelligence/.github/workflows/pr-pipeline-checks.yml@v1
    with:
      expected-checks: |
        lint-and-build
        unit-tests
        e2e-smoke
        Vercel - API Sandbox E2E (preview)
```

This workflow checks out the trusted PR Intelligence release, never the pull
request's code. The report communicates merge readiness. Configure those same
checks as required in GitHub's branch rules if GitHub should enforce the merge block.
