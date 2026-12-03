const outcomes = {
  success: "Passed",
  failure: "Failed",
  error: "Failed",
  cancelled: "Cancelled",
  timed_out: "Timed out",
  skipped: "Skipped",
  neutral: "Neutral",
  action_required: "Action required",
  stale: "Stale",
  startup_failure: "Failed to start",
}

function markdownText(value) {
  return String(value).replace(/[\\`*_{}\[\]<>|@]/g, "\\$&").replace(/\s+/g, " ").trim();
}

function githubLink(url) {
  try {
    const target = new URL(url);
    if (target.origin === "https://github.com" && !target.username && !target.password) {
      return target.href.replaceAll("(", "%28").replaceAll(")", "%29");
    }
  } catch {
    // A check may not have a public details URL.
  }
  return null;
}

export function evaluatePipelineChecks(expected, checkRuns, statuses = []) {
  const latestStatuses = new Map();
  for (const status of statuses) {
    if (!latestStatuses.has(status.context)) latestStatuses.set(status.context, status);
  }

  return expected.map((name) => {
    const runs = checkRuns.filter((run) => run.name === name).map((run) => ({
      state: run.status === "completed" ? run.conclusion : "pending",
      url: run.details_url || run.html_url,
    }));
    const status = latestStatuses.get(name);
    if (status) runs.push({ state: status.state, url: status.target_url });
    const blocker = runs.find(({ state }) => state !== "pending" && state !== "success")
      || runs.find(({ state }) => state === "pending");
    const applicable = blocker || runs[0];
    return {
      name,
      passed: applicable?.state === "success",
      outcome: applicable ? outcomes[applicable.state] || "Pending" : "Not reported",
      url: githubLink(applicable?.url),
    };
  });
}

export function renderPipelineChecks(rows) {
  const passed = rows.filter((row) => row.passed).length;
  const lead = passed === rows.length
    ? "All expected pipeline checks passed on the latest commit."
    : "**Fail with warning.** One or more expected pipeline checks have yet to pass on the latest commit.";
  return [
    "## Expected pipeline checks",
    "",
    lead,
    "",
    "| Check | Status |",
    "| --- | --- |",
    ...rows.map(({ name, outcome, url }) => {
      const label = markdownText(name);
      return `| ${url ? `[${label}](${url})` : label} | ${outcome} |`;
    }),
    "",
  ].join("\n");
}

export async function reportPipelineChecks({ github, owner, repo, number, expected, warning }) {
  const { data: pr } = await github.rest.pulls.get({ owner, repo, pull_number: number });
  if (pr.state !== "open") return;
  const sha = pr.head.sha;
  let report;
  try {
    const [runs, status] = await Promise.all([
      github.paginate(github.rest.checks.listForRef, { owner, repo, ref: sha, filter: "latest", per_page: 100 }),
      github.paginate(github.rest.repos.listCommitStatusesForRef, { owner, repo, ref: sha, per_page: 100 }),
    ]);
    report = renderPipelineChecks(evaluatePipelineChecks(expected, runs, status));
  } catch {
    warning("Unable to load pipeline checks.");
    report = "## Expected pipeline checks\n\n**Fail with warning.** The expected pipeline checks could not be verified.";
  }

  const marker = "<!-- pr-intelligence-pipeline -->";
  const comments = await github.paginate(github.rest.issues.listComments, { owner, repo, issue_number: number, per_page: 100 });
  const existing = comments.find((comment) => comment.user?.type === "Bot" && comment.body?.startsWith(marker));
  const { data: current } = await github.rest.pulls.get({ owner, repo, pull_number: number });
  if (current.state !== "open" || current.head.sha !== sha) return;
  const body = `${marker}\n${report}`;
  if (existing?.body === body) return;
  if (existing) {
    await github.rest.issues.updateComment({ owner, repo, comment_id: existing.id, body });
  } else {
    await github.rest.issues.createComment({ owner, repo, issue_number: number, body });
  }
}
