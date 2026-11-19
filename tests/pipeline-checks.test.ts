import { expect, it, vi } from "vitest";
import { evaluatePipelineChecks, renderPipelineChecks, reportPipelineChecks } from "../scripts/pr-intelligence/pipeline-checks.mjs";

const preview = "Vercel - API Sandbox E2E (preview)";
const log = "https://github.com/example/repo/actions/runs/123";

it("flags a failed preview check even when the main CI jobs passed", () => {
  const rows = evaluatePipelineChecks(["lint-and-build", "e2e-smoke", preview], [
    { name: "lint-and-build", status: "completed", conclusion: "success" },
    { name: "e2e-smoke", status: "completed", conclusion: "success" },
    { name: preview, status: "completed", conclusion: "failure", details_url: log },
  ]);
  const report = renderPipelineChecks(rows);
  expect(report).toContain("**Fail with warning.**");
  expect(report).toContain(`[${preview}](${log}) | Failed`);
  expect(report).toContain("e2e-smoke | Passed");
});

it("requires a successful result from each expected check and ignores unrelated failures", () => {
  const rows = evaluatePipelineChecks(["Queued", "Skipped", "Missing", "Third-party"], [
    { name: "Queued", status: "queued", conclusion: null },
    { name: "Skipped", status: "completed", conclusion: "skipped" },
    { name: "Unrelated", status: "completed", conclusion: "failure" },
  ], [
    { context: "Third-party", state: "success", target_url: "javascript:alert(1)" },
    { context: "Third-party", state: "failure" },
  ]);
  expect(rows.map((row) => row.outcome)).toEqual(["Pending", "Skipped", "Not reported", "Passed"]);
  expect(renderPipelineChecks(rows)).not.toMatch(/Unrelated|javascript/);
  expect(renderPipelineChecks([rows[3]])).toContain("All expected pipeline checks passed");
});

it("does not post stale results after the PR receives a new commit", async () => {
  const get = vi.fn()
    .mockResolvedValueOnce({ data: { state: "open", head: { sha: "old-head" } } })
    .mockResolvedValueOnce({ data: { state: "open", head: { sha: "new-head" } } });
  const createComment = vi.fn();
  const listForRef = vi.fn();
  const paginate = vi.fn().mockResolvedValue([]);
  const github = { paginate, rest: {
    pulls: { get },
    checks: { listForRef },
    repos: { listCommitStatusesForRef: vi.fn() },
    issues: { listComments: vi.fn(), createComment },
  } };
  await reportPipelineChecks({ github, owner: "owner", repo: "repo", number: 1, expected: [preview], warning: vi.fn() });
  expect(paginate).toHaveBeenCalledWith(listForRef, expect.objectContaining({ ref: "old-head", filter: "latest" }));
  expect(createComment).not.toHaveBeenCalled();
});

it("keeps the existing warning on an unreadable pipeline and updates it in place", async () => {
  const pr = { data: { state: "open", head: { sha: "latest" } } };
  const get = vi.fn().mockResolvedValue(pr);
  const updateComment = vi.fn();
  const warning = vi.fn();
  const paginate = vi.fn()
    .mockRejectedValueOnce(new Error("API unavailable"))
    .mockResolvedValueOnce([])
    .mockResolvedValueOnce([{ id: 42, user: { type: "Bot" }, body: "<!-- pr-intelligence-pipeline -->\nPrevious result" }]);
  const github = { paginate, rest: {
    pulls: { get },
    checks: { listForRef: vi.fn() },
    repos: { listCommitStatusesForRef: vi.fn() },
    issues: { listComments: vi.fn(), updateComment },
  } };
  await reportPipelineChecks({ github, owner: "owner", repo: "repo", number: 1, expected: [preview], warning });
  expect(warning).toHaveBeenCalledOnce();
  expect(updateComment).toHaveBeenCalledWith(expect.objectContaining({
    comment_id: 42,
    body: expect.stringContaining("**Fail with warning.**"),
  }));
});
