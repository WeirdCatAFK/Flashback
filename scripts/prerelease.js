#!/usr/bin/env node
/**
 * Starts the Prerelease workflow on GitHub for the current branch, with the bump after npm's argument separator.
 * It needs the gh CLI, signed in with write access to the repository. Then run npm run release with the same bump.
 */
import { execSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { prereleaseProblems } from './releaseChecks.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const run = (cmd) => execSync(cmd, { cwd: root, stdio: 'pipe' }).toString().trim();
const quiet = (cmd) => { try { return run(cmd); } catch { return null; } };

const kind = process.argv.slice(2).find((a) => !a.startsWith('-')) || 'patch';
const branch = run('git rev-parse --abbrev-ref HEAD');
const head = run('git rev-parse HEAD');

const problems = prereleaseProblems({
  dirty: !!run('git status --porcelain'),
  head,
  pushed: quiet(`git rev-parse origin/${branch}`),
  branch,
});
if (quiet('gh --version') === null) problems.push('The gh CLI is missing. Install it with `winget install GitHub.cli`, then run `gh auth login`.');

if (problems.length) {
  for (const p of problems) console.error(`✗ ${p}`);
  process.exit(1);
}

try {
  run(`gh workflow run prerelease.yml --ref ${branch} -f version=${kind}`);
} catch (err) {
  console.error(`✗ GitHub refused to start the Prerelease. Starting it needs write access to the repository.\n${err.stderr?.toString().trim() ?? err.message}`);
  process.exit(1);
}

console.log(`✓ Prerelease started for ${branch} at ${head.slice(0, 8)}, version ${kind}.`);
console.log('  Watch it:  gh run watch');
console.log(`  When it is green:  npm run release -- ${kind}`);
