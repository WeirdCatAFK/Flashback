/** A Prerelease runs on the commit that GitHub has, so it starts only from a clean tree whose commit GitHub already has. */
export function prereleaseProblems({ dirty, head, pushed, branch }) {
  const problems = [];
  if (dirty) problems.push('Working tree is not clean. Commit your changes first.');
  if (pushed !== head) problems.push(`GitHub does not have this commit yet. Run: git push origin ${branch}`);
  return problems;
}

/** A release needs a successful Prerelease run of this exact commit with the same bump, which its run name records. */
export function prereleasePassed(runs, sha, kind) {
  return Array.isArray(runs) && runs.some((r) =>
    r?.headSha === sha && r?.conclusion === 'success' && r?.displayTitle === `Prerelease ${kind}`);
}
