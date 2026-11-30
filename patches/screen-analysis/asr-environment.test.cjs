const assert = require('node:assert/strict');
const { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { LocalAsrSetupError, resolveFunasrEnvironment } = require('./asr-environment.cjs');

function sandbox(t) {
    const root = mkdtempSync(path.join(tmpdir(), 'asr-env-test-'));
    t.after(() => rmSync(root, { force: true, recursive: true }));
    const appRoot = path.join(root, 'resources');
    const userDataRoot = path.join(root, 'user');
    const windows = process.platform === 'win32';
    const bootstrap = path.join(appRoot, 'asr-tools', windows ? 'uv.exe' : 'uv');
    const pythonPath = () => windows ? path.join('Scripts', 'python.exe') : path.join('bin', 'python');
    mkdirSync(path.dirname(bootstrap), { recursive: true });
    mkdirSync(userDataRoot);
    writeFileSync(bootstrap, 'test tool');
    writeFileSync(path.join(appRoot, 'requirements-funasr.txt'), 'funasr==1.3.14\n');
    const stages = [];
    return { root, appRoot, userDataRoot, bootstrap, pythonPath, stages,
        params: { appRoot, userDataRoot, candidates: ['python'], signal: new AbortController().signal,
            pythonCommand: (file, args) => ({ file, args }), onSetup: stage => stages.push(stage) } };
}

test('repairs unavailable legacy Python, provisions only once, and reuses the app data environment', async t => {
    const setup = sandbox(t);
    const legacy = path.join(setup.userDataRoot, '.venv');
    if (process.platform !== 'win32') symlinkSync(path.join(setup.root, 'deleted-source'), legacy);
    const missing = path.join(legacy, setup.pythonPath());
    let managed;
    let hydrated = false;
    const calls = [];
    const run = async (file, args, options) => {
        calls.push({ file, args });
        if (file === setup.bootstrap) {
            assert.match(options.env.UV_PYTHON_INSTALL_DIR, /local-asr/);
            if (args[1] === 'venv') {
                managed = path.join(args.at(-1), setup.pythonPath());
                mkdirSync(path.dirname(managed), { recursive: true });
                writeFileSync(managed, 'test interpreter');
            } else {
                assert.equal(args[3], '--python');
                assert.equal(args[4], managed);
                hydrated = true;
            }
            return;
        }
        assert.deepEqual(args.slice(0, 3), ['-I', '-B', '-c']);
        assert.match(args[3], /torch.*funasr/);
        if (file !== managed || !hydrated) throw new Error('missing torch');
    };
    const params = { ...setup.params, candidates: [missing, 'python'], run };
    assert.equal(await resolveFunasrEnvironment(params), managed);
    assert.ok(managed.startsWith(setup.userDataRoot));
    assert.ok(!existsSync(missing));
    assert.deepEqual(setup.stages, ['python', 'packages', 'verify']);
    assert.equal(await resolveFunasrEnvironment(params), managed);
    assert.equal(calls.filter(({ file }) => file === setup.bootstrap).length, 2);
});

test('a working existing interpreter avoids installation and dependency failures can be retried', async t => {
    const setup = sandbox(t);
    const available = async (file) => { assert.equal(file, 'python'); };
    assert.equal(await resolveFunasrEnvironment({ ...setup.params, run: available }), 'python');
    assert.deepEqual(setup.stages, []);
    let fail = true;
    let managed;
    const run = async (file, args) => {
        if (file === setup.bootstrap && args[1] === 'venv') {
            managed = path.join(args.at(-1), setup.pythonPath());
            mkdirSync(path.dirname(managed), { recursive: true });
            writeFileSync(managed, 'test interpreter');
            return;
        }
        if (file === setup.bootstrap && !fail) return;
        if (!fail && file === managed) return;
        throw new Error('unavailable');
    };
    await assert.rejects(resolveFunasrEnvironment({ ...setup.params, run }), error =>
        error instanceof LocalAsrSetupError && error.stage === 'packages');
    fail = false;
    assert.equal(await resolveFunasrEnvironment({ ...setup.params, run }), managed);
});
