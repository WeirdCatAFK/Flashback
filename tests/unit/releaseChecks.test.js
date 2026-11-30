import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { prereleasePassed, prereleaseProblems } from '../../scripts/releaseChecks.js';

describe('prereleaseProblems', () => {
    const clean = { dirty: false, head: 'abc123', pushed: 'abc123', branch: 'main' };

    it('lets a clean, pushed commit start a Prerelease', () => {
        assert.deepEqual(prereleaseProblems(clean), []);
    });

    it('refuses uncommitted changes, because GitHub would test the commit without them', () => {
        assert.match(prereleaseProblems({ ...clean, dirty: true }).join(' '), /not clean/);
    });

    it('refuses a commit that GitHub does not have yet', () => {
        assert.match(prereleaseProblems({ ...clean, pushed: 'older' }).join(' '), /git push/);
        assert.match(prereleaseProblems({ ...clean, pushed: null }).join(' '), /git push/);
    });
});

describe('prereleasePassed', () => {
    const sha = 'abc123';
    const ok = { headSha: sha, conclusion: 'success', displayTitle: 'Prerelease minor' };

    it('accepts a successful run of the exact commit', () => {
        assert.equal(prereleasePassed([ok], sha, 'minor'), true);
    });

    it('refuses a failed, cancelled or still-running run of that commit', () => {
        for (const conclusion of ['failure', 'cancelled', '', null]) {
            assert.equal(prereleasePassed([{ ...ok, conclusion }], sha, 'minor'), false, String(conclusion));
        }
    });

    it('refuses a success that tested another commit', () => {
        assert.equal(prereleasePassed([{ ...ok, headSha: 'older' }], sha, 'minor'), false);
    });

    it('refuses a success that verified another bump', () => {
        assert.equal(prereleasePassed([{ ...ok, displayTitle: 'Prerelease patch' }], sha, 'minor'), false);
        assert.equal(prereleasePassed([{ ...ok, displayTitle: 'Prerelease' }], sha, 'minor'), false);
    });

    it('refuses when GitHub returned nothing usable', () => {
        assert.equal(prereleasePassed(null, sha, 'minor'), false);
        assert.equal(prereleasePassed([], sha, 'minor'), false);
    });
});
