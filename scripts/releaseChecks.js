/** A Prerelease runs on the commit that GitHub has, so it starts only from a clean tree whose commit GitHub already has. */
export function prereleaseProblems({ dirty, head, pushed, branch }) {
  const problems = [];
  if (dirty) problems.push('Working tree is not clean. Commit your changes first.');
  if (pushed !== head) problems.push(`GitHub does not have this commit yet. Run: git push origin ${branch}`);
  return problems;
}

/** A release needs a Prerelease run that built and tested this exact commit on every platform, and that succeeded. */
export function prereleasePassed(runs, sha) {
  return Array.isArray(runs) && runs.some((r) => r?.headSha === sha && r?.conclusion === 'success');
}
