import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';
import { serverGuide } from '../../src/ui/views/migration/serverGuide.js';

const ENV_EXAMPLE = fs.readFileSync(path.resolve('.env.example'), 'utf8');
const COMPOSE_ONLY = ['FLASHBACK_BIND_ADDR', 'FLASHBACK_VERSION'];

describe('the server setup guide', () => {
    test('every env var named in the guide exists in .env.example', () => {
        const named = new Set(JSON.stringify(serverGuide).match(/FLASHBACK_[A-Z_]+/g) ?? []);
        assert.ok(named.size > 0, 'the guide names the settings it asks for');
        const unknown = [...named].filter((name) => !ENV_EXAMPLE.includes(name) && !COMPOSE_ONLY.includes(name));
        assert.deepEqual(unknown, []);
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
