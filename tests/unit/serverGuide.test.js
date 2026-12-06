import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';
import { serverGuide as buildGuide } from '../../src/ui/views/migration/serverGuide.js';

const serverGuide = buildGuide((text) => text);

const ENV_EXAMPLE = fs.readFileSync(path.resolve('.env.example'), 'utf8');
const COMPOSE_ONLY = ['FLASHBACK_BIND_ADDR', 'FLASHBACK_VERSION'];

describe('the server setup guide', () => {
    test('every env var named in the guide exists in .env.example', () => {
        const named = new Set(JSON.stringify(serverGuide).match(/FLASHBACK_[A-Z_]+/g) ?? []);
        assert.ok(named.size > 0, 'the guide names the settings it asks for');
        const unknown = [...named].filter((name) => !ENV_EXAMPLE.includes(name) && !COMPOSE_ONLY.includes(name));
        assert.deepEqual(unknown, []);
    });

    test('translates every title, body, problem and fix through t', () => {
        const marked = buildGuide((text) => `«${text}»`);
        for (const step of [...marked.docker, ...marked.zip]) {
            assert.match(step.title, /^«.*»$/s);
            assert.match(step.body, /^«.*»$/s);
            if (step.code) assert.doesNotMatch(step.code, /«/);
        }
        for (const item of marked.troubleshooting) {
            assert.match(item.problem, /^«.*»$/s);
            assert.match(item.fix, /^«.*»$/s);
        }
    });

    test('has Docker and zip walkthroughs and troubleshooting', () => {
        assert.ok(serverGuide.docker.length >= 5);
        assert.ok(serverGuide.zip.length >= 4);
        for (const step of [...serverGuide.docker, ...serverGuide.zip]) {
            assert.equal(typeof step.title, 'string');
            assert.equal(typeof step.body, 'string');
        }
        assert.ok(serverGuide.troubleshooting.every((t) => t.problem && t.fix));
        assert.ok(serverGuide.docker.some((s) => /docker compose up -d/.test(s.code ?? '')));
    });
});
