const { execFile } = require('node:child_process');
const { createHash } = require('node:crypto');
const { existsSync, mkdirSync, readFileSync } = require('node:fs');
const path = require('node:path');
const { promisify } = require('node:util');

const exec = promisify(execFile);
const probe = 'import torch, torchaudio, funasr, modelscope, websockets, numpy';
const managedPython = '3.11';

class LocalAsrSetupError extends Error {
    constructor(stage, cause) {
        super(`Local ASR environment setup failed (${stage})`, { cause });
        this.stage = stage;
    }
}

async function resolveFunasrEnvironment({ appRoot, userDataRoot, candidates, pythonCommand, signal, onSetup,
    platform = process.platform, run = exec }) {
    const paths = platform === 'win32' ? path.win32 : path.posix;
    const options = { signal, windowsHide: true, timeout: 120000, maxBuffer: 2 * 1024 * 1024 };
    async function usable(candidate) {
        signal.throwIfAborted();
        if (paths.isAbsolute(candidate) && !existsSync(candidate)) return false;
        const { file, args } = pythonCommand(candidate, ['-I', '-B', '-c', probe]);
        try {
            await run(file, args, options);
            return true;
        } catch {
            signal.throwIfAborted();
            return false;
        }
    }

    const requirements = paths.join(appRoot, 'requirements-funasr.txt');
    let managedRoot;
    let python;
    if (userDataRoot && existsSync(requirements)) {
        const requirementsId = createHash('sha256').update(readFileSync(requirements)).digest('hex').slice(0, 16);
        managedRoot = paths.join(userDataRoot, 'local-asr', `funasr-${managedPython}-${requirementsId}`);
        python = platform === 'win32' ? paths.join(managedRoot, 'venv', 'Scripts', 'python.exe') :
            paths.join(managedRoot, 'venv', 'bin', 'python');
    }
    const available = new Set([candidates[0], python, ...candidates.slice(1)].filter(Boolean));
    for (const candidate of available) {
        if (await usable(candidate)) return candidate;
    }
    const uv = paths.join(appRoot, 'asr-tools', platform === 'win32' ? 'uv.exe' : 'uv');
    if (!managedRoot || !existsSync(uv)) throw new LocalAsrSetupError('bootstrap');

    const env = { ...process.env, UV_PYTHON_INSTALL_DIR: paths.join(userDataRoot, 'local-asr', 'pythons'),
        UV_NO_PROGRESS: '1' };
    const installOptions = { ...options, env, timeout: 15 * 60 * 1000 };
    const install = async (stage, args) => {
        signal.throwIfAborted();
        onSetup(stage);
        try {
            await run(uv, ['--no-config', ...args], installOptions);
        } catch (error) {
            signal.throwIfAborted();
            throw new LocalAsrSetupError(stage, error);
        }
    };
    try {
        mkdirSync(managedRoot, { recursive: true });
    } catch (error) {
        throw new LocalAsrSetupError('python', error);
    }
    const environment = paths.dirname(paths.dirname(python));
    await install('python', ['venv', '--managed-python', '--python', managedPython, '--clear', environment]);
    await install('packages', ['pip', 'install', '--python', python, '-r', requirements]);
    onSetup('verify');
    if (!await usable(python)) throw new LocalAsrSetupError('verify');
    return python;
}

module.exports = { LocalAsrSetupError, resolveFunasrEnvironment };
