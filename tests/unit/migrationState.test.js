import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { initialState, migrationReducer, canCancel, checksFrom } from '../../src/ui/views/migration/migrationState.js';

const run = (actions, state = initialState) => actions.reduce(migrationReducer, state);
const STATUS = { empty: true, formatVersion: 3, maxUpload: 1000, storage: { remaining: null }, counts: { documents: 0, cards: 0, reviews: 0 } };

describe('the migration wizard state', () => {
    test('starts on about, and skip from about goes to server', () => {
        assert.equal(initialState.step, 'about');
        assert.equal(run([{ type: 'skipIntro' }]).step, 'server');
    });

    test('about leads to the guide, and the guide on to server', () => {
        assert.equal(run([{ type: 'go', step: 'guide' }, { type: 'go', step: 'server' }]).step, 'server');
    });

    test('cannot advance from check while any preflight item fails', () => {
        const busy = run([{ type: 'skipIntro' }, { type: 'checked', status: { ...STATUS, empty: false }, localFormatVersion: 3 }]);
        assert.equal(busy.step, 'check');
        assert.equal(busy.checks.find((c) => c.id === 'empty').ok, false);
        assert.equal(migrationReducer(busy, { type: 'next' }).step, 'check');

        const fine = run([{ type: 'skipIntro' }, { type: 'checked', status: STATUS, localFormatVersion: 3 }]);
        assert.ok(fine.checks.every((c) => c.ok));
        assert.equal(migrationReducer(fine, { type: 'next' }).step, 'transfer');
    });

    test('a refused token is a failing author check', () => {
        const state = run([{ type: 'skipIntro' }, { type: 'checked', error: { code: 'not-author', error: 'no' } }]);
        assert.equal(state.checks.find((c) => c.id === 'author').ok, false);
    });

    test('starts with this vault as the source, and a copy file ignores the local format', () => {
        assert.equal(initialState.server.source, 'vault');
        const state = run([
            { type: 'skipIntro' },
            { type: 'field', key: 'source', value: 'file' },
            { type: 'checked', status: { ...STATUS, formatVersion: 2 }, localFormatVersion: 3 },
        ]);
        assert.equal(state.checks.find((c) => c.id === 'version').ok, true);
    });

    test('a newer local format fails the version check', () => {
        const checks = checksFrom({ ...STATUS, formatVersion: 2 }, 3);
        assert.equal(checks.find((c) => c.id === 'version').ok, false);
    });

    test('progress events update phase and percent', () => {
        const state = run([{ type: 'progress', phase: 'upload', percent: 40 }]);
        assert.equal(state.phase, 'upload');
        assert.equal(state.percent, 40);
        assert.equal(run([{ type: 'progress', phase: 'import' }]).percent, null);
    });

    test('cancel is disabled once phase is import', () => {
        assert.equal(canCancel(run([{ type: 'progress', phase: 'upload', percent: 10 }])), true);
        assert.equal(canCancel(run([{ type: 'progress', phase: 'import' }])), false);
        assert.equal(canCancel(run([{ type: 'progress', phase: 'verify' }])), false);
    });

    test('a finished transfer shows verify, then done', () => {
        const counts = { documents: 2, cards: 3, reviews: 4 };
        const state = run([{ type: 'finished', counts }]);
        assert.equal(state.step, 'verify');
        assert.deepEqual(state.counts, counts);
        assert.equal(migrationReducer(state, { type: 'next' }).step, 'done');
    });

    test('a failed transfer keeps the step and records the mismatch', () => {
        const state = run([{ type: 'go', step: 'transfer' }, { type: 'failed', code: 'mismatch', error: 'x', expected: { documents: 1 }, actual: { documents: 2 } }]);
        assert.equal(state.step, 'transfer');
        assert.equal(state.error.code, 'mismatch');
        assert.deepEqual(state.error.expected, { documents: 1 });
    });
});
