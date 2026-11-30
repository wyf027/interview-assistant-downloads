const { spawn } = require('node:child_process');
const { createHash } = require('node:crypto');
const path = require('node:path');
const { answerMessages, formatAnswer, recognizeQuestion, rowsFromBoxes } = require('./question.cjs');

const localEndpoint = 'http://127.0.0.1:8080/v1';
const settingsDefaults = { background: 0.92, text: 1, passThrough: false };
const waitForPage = '切换到浏览器的公开模拟题页面，将鼠标移到题目上';

function runNative(args, input, signal) {
    return new Promise((resolve, reject) => {
        const binary = path.join(process.resourcesPath, 'macos-reader-vision');
        const child = spawn(binary, args, { signal, timeout: 8000, stdio: ['pipe', 'pipe', 'ignore'] });
        const chunks = [];
        child.stdout.on('data', (chunk) => chunks.push(chunk));
        child.stdin.on('error', reject);
        child.on('error', reject);
        child.on('close', (code) => {
            try {
                if (code !== 0) throw new Error('macOS 图文识别暂时不可用');
                resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
            } catch (error) {
                reject(error);
            }
        });
        child.stdin.end(input);
    });
}

function opacity(value, fallback) {
    return typeof value === 'number' && Number.isFinite(value) ? Math.min(1, Math.max(0.2, value)) : fallback;
}

function registerReader({ electron, mainWindow, ensurePermission, pickRegion, configuredModel, chat }) {
    const { app, BrowserWindow, desktopCapturer, ipcMain, nativeImage, screen } = electron;
    const cache = new Map();
    let session = null;
    let overlay = null;
    let preferences = settingsDefaults;
    let currentView = null;
    let lastSelection;

    function isMain(event) {
        const target = mainWindow();
        return target && !target.isDestroyed() && event.sender === target.webContents &&
            event.senderFrame === target.webContents.mainFrame;
    }

    function isOverlay(event) {
        return overlay && !overlay.isDestroyed() && event.sender === overlay.webContents &&
            event.senderFrame === overlay.webContents.mainFrame;
    }

    function emit(view) {
        currentView = view;
        const win = mainWindow();
        if (win && !win.isDestroyed()) win.webContents.send('mac-reader:view', view);
        if (overlay && !overlay.isDestroyed()) overlay.webContents.send('mac-reader:view', { ...view, preferences });
    }

    function stop() {
        const previous = session;
        session = null;
        previous?.lifetime.abort();
        previous?.completion?.abort();
        clearTimeout(previous?.timer);
        const activeOverlay = overlay;
        overlay = null;
        activeOverlay?.destroy();
        emit({ phase: 'idle', message: '' });
    }

    function createOverlay() {
        const main = mainWindow();
        const { x, y, width, height } = screen.getDisplayMatching(main.getBounds()).workArea;
        const panel = new BrowserWindow({
            x: x + Math.max(0, width - 388), y: y + Math.max(0, height - 150), width: 368, height: 104,
            show: false, frame: false, transparent: true, backgroundColor: '#00000000', resizable: false,
            skipTaskbar: true, fullscreenable: false, alwaysOnTop: true,
            webPreferences: { preload: path.join(__dirname, 'overlay-preload.cjs'), sandbox: true, contextIsolation: true },
        });
        panel.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
        panel.webContents.on('will-navigate', (event) => event.preventDefault());
        panel.webContents.on('did-finish-load', () => {
            if (panel !== overlay || !session) return;
            panel.webContents.send('mac-reader:view', { ...currentView, preferences });
            panel.showInactive();
        });
        panel.on('closed', () => { if (panel === overlay) stop(); });
        panel.setIgnoreMouseEvents(preferences.passThrough, { forward: true });
        void panel.loadFile(path.join(__dirname, 'overlay.html')).catch(() => {
            if (panel !== overlay) return;
            stop();
            emit({ phase: 'idle', message: '无法打开读屏答案窗' });
        });
        return panel;
    }

    async function getModel(mode, signal) {
        if (mode !== 'local') {
            const config = configuredModel();
            if (!config.baseUrl || !config.model || !config.apiKey) throw new Error('请先在设置中配置 AI 回答模型和 API Key');
            return config;
        }
        try {
            const response = await fetch(`${localEndpoint}/models`, {
                redirect: 'error', signal: AbortSignal.any([signal, AbortSignal.timeout(3000)]),
            });
            if (!response.ok) throw new Error();
            const data = await response.json();
            const model = data?.data?.[0]?.id;
            if (typeof model !== 'string' || !model) throw new Error();
            return { baseUrl: localEndpoint, model, apiKey: 'local', timeoutMs: 90000, language: configuredModel().language };
        } catch {
            signal.throwIfAborted();
            throw new Error('请先启动本机 llama.cpp 服务（127.0.0.1:8080）并加载模型');
        }
    }

    function publishQuestion(job, question) {
        const key = JSON.stringify([job.model.baseUrl, job.model.model, job.model.language, question.text, question.choices, question.blankCount]);
        if (job.questionKey === key) return;
        job.completion?.abort();
        job.questionKey = key;
        const title = question.number ? `第 ${question.number} 题` : '当前题目';
        const cached = cache.get(key);
        if (cached) {
            cache.delete(key);
            cache.set(key, cached);
            emit({ phase: 'active', title, answer: cached, message: '已复用答案' });
            return;
        }
        emit({ phase: 'active', title, message: '正在生成参考答案…' });
        const controller = new AbortController();
        job.completion = controller;
        void chat(job.model, answerMessages(question, job.model.language), {
            signal: controller.signal, temperature: 0.1, maxTokens: 1500,
        }).then(({ text }) => {
            if (job !== session || controller.signal.aborted) return;
            const answer = formatAnswer(text, question);
            cache.set(key, answer);
            if (cache.size > 128) cache.delete(cache.keys().next().value);
            emit({ phase: 'active', title, answer, message: '参考答案' });
        }).catch((error) => {
            if (job !== session || controller.signal.aborted) return;
            emit({ phase: 'active', title, message: `作答失败：${String(error.message || error).slice(0, 130)}` });
        });
    }

    function clearQuestion(job, message) {
        job.completion?.abort();
        job.candidate = '';
        job.questionKey = '';
        if (currentView?.message !== message) emit({ phase: 'active', message });
    }

    async function scan(job) {
        const signal = job.lifetime.signal;
        try {
            const { window } = await runNative(['browser', String(process.pid)], undefined, signal);
            signal.throwIfAborted();
            if (!window) return clearQuestion(job, waitForPage);
            const sources = await desktopCapturer.getSources({ types: ['window'], thumbnailSize: { width: 1800, height: 1300 } });
            signal.throwIfAborted();
            const image = sources.find(({ id }) => id.split(':')[1] === String(window.id))?.thumbnail;
            if (!image || image.isEmpty()) return clearQuestion(job, '浏览器窗口暂不可读，请确认窗口可见及系统录屏权限');
            const png = image.toPNG();
            const stamp = createHash('sha256').update(png).digest('hex');
            if (stamp !== job.stamp) {
                job.rows = rowsFromBoxes(await runNative(['ocr'], png, signal));
                signal.throwIfAborted();
                job.stamp = stamp;
            }
            const cursor = screen.getCursorScreenPoint();
            const inside = cursor.x >= window.x && cursor.x <= window.x + window.width &&
                cursor.y >= window.y && cursor.y <= window.y + window.height;
            const pointerY = inside ? (cursor.y - window.y) / window.height : null;
            const question = recognizeQuestion(job.rows, pointerY, false);
            if (!question) return clearQuestion(job, '暂未定位到题目，可用「框选」读取当前题目');
            const candidate = JSON.stringify([question.text, question.choices, question.blankCount]);
            if (candidate !== job.candidate) {
                job.candidate = candidate;
                if (job.questionKey) {
                    job.completion?.abort();
                    job.questionKey = '';
                    emit({ phase: 'active', message: '正在定位当前题目…' });
                }
                return;
            }
            publishQuestion(job, question);
        } catch (error) {
            if (!signal.aborted) clearQuestion(job, `读屏暂时不可用：${String(error.message || error).slice(0, 100)}`);
        } finally {
            if (!signal.aborted) job.timer = setTimeout(() => void scan(job), 1250);
        }
    }

    ipcMain.handle('mac-reader:start', async (event, manual, mode) => {
        if (!isMain(event)) throw new Error('请从主窗口启动读屏');
        stop();
        const main = mainWindow();
        const job = { lifetime: new AbortController() };
        const signal = job.lifetime.signal;
        session = job;
        emit({ phase: 'starting', message: manual === true ? '请选择题目区域' : '正在启动读屏…' });
        try {
            job.model = await getModel(mode, signal);
            await ensurePermission();
            signal.throwIfAborted();
            if (manual === true) {
                const data = await pickRegion(true);
                signal.throwIfAborted();
                if (!data) return stop();
                const image = nativeImage.createFromDataURL(data);
                if (image.isEmpty()) throw new Error('框选范围为空');
                const resized = image.getSize().width > 1800 ? image.resize({ width: 1800, quality: 'best' }) : image;
                const rows = rowsFromBoxes(await runNative(['ocr'], resized.toPNG(), signal));
                signal.throwIfAborted();
                const question = recognizeQuestion(rows, null, true);
                if (!question) throw new Error('没有读到题目，请框选完整题干和选项');
                overlay = createOverlay();
                publishQuestion(job, question);
            } else {
                overlay = createOverlay();
                emit({ phase: 'active', message: waitForPage });
                void scan(job);
            }
        } catch (error) {
            if (session !== job || signal.aborted) return;
            stop();
            emit({ phase: 'idle', message: String(error.message || error).slice(0, 180) });
        } finally {
            if (main.isDestroyed() && session === job) stop();
        }
    });
    ipcMain.handle('mac-reader:stop', (event) => { if (isMain(event) || isOverlay(event)) stop(); });
    ipcMain.handle('mac-reader:state', (event) => isMain(event) ? currentView : null);
    ipcMain.on('mac-reader:preferences', (event, value) => {
        if (!isMain(event) || !value || typeof value !== 'object') return;
        preferences = { background: opacity(value.background, settingsDefaults.background),
            text: opacity(value.text, settingsDefaults.text), passThrough: value.passThrough === true };
        overlay?.setIgnoreMouseEvents(preferences.passThrough, { forward: true });
        if (currentView) emit(currentView);
    });
    ipcMain.on('mac-reader:resize', (event, height) => {
        if (!isOverlay(event) || !Number.isFinite(height)) return;
        const { workArea } = screen.getDisplayMatching(overlay.getBounds());
        const bounds = overlay.getBounds();
        const nextHeight = Math.min(Math.max(Math.ceil(height), 66), Math.min(330, workArea.height));
        const y = Math.min(bounds.y, workArea.y + workArea.height - nextHeight);
        if (bounds.height !== nextHeight || bounds.y !== y) overlay.setBounds({ ...bounds, y, height: nextHeight });
    });
    ipcMain.on('mac-reader:selection', (event, id) => {
        if (!isMain(event)) return;
        if (lastSelection !== undefined && lastSelection !== id && session) stop();
        lastSelection = id;
    });
    app.on('before-quit', stop);
    app.on('browser-window-created', (_event, window) => {
        queueMicrotask(() => {
            if (window !== mainWindow()) return;
            window.on('closed', stop);
            window.webContents.on('render-process-gone', stop);
        });
    });
}

module.exports = { registerReader };
