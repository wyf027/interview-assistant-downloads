const assert = require('node:assert/strict');
const { mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const path = require('node:path');
const { resolveFunasrEnvironment } = require('./asr-environment.cjs');

async function check() {
    const appRoot = path.resolve(process.argv[2]);
    const retained = process.argv[3];
    const userDataRoot = retained ? path.resolve(retained) : mkdtempSync(path.join(tmpdir(), 'local-asr-cold-'));
    const stages = [];
    const params = { appRoot, userDataRoot, candidates: [path.join(userDataRoot, 'deleted-env', 'python')],
        pythonCommand: (file, args) => ({ file, args }), signal: AbortSignal.timeout(12 * 60 * 1000),
        onSetup: stage => { stages.push(stage); console.log(`Local ASR setup: ${stage}`); } };
    try {
        const python = await resolveFunasrEnvironment(params);
        assert.deepEqual(stages, ['python', 'packages', 'verify']);
        assert.equal(await resolveFunasrEnvironment(params), python);
        assert.equal(stages.length, 3);
        console.log(`Cold provisioning and unchanged restart verified: ${python}`);
    } finally {
        if (!retained) rmSync(userDataRoot, { recursive: true, force: true });
    }
}

check().catch(error => {
    console.error(error.message);
    if (error.cause?.stderr) console.error(error.cause.stderr.slice(-4000));
    process.exitCode = 1;
});
