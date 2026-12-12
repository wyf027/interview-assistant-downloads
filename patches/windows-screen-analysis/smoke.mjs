import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { _electron } from 'playwright';

const marker = 'A report without questions';
const response = 'The selected display contains a plain status report.';
const profile = mkdtempSync(join(tmpdir(), 'reader-win-smoke-'));
const requests = [];
const server = http.createServer(async (request, reply) => {
    if (request.url !== '/v1/chat/completions' || request.method !== 'POST') {
        reply.writeHead(404).end();
        return;
    }
    try {
        let body = '';
        for await (const chunk of request) body += chunk;
        requests.push(JSON.parse(body));
        reply.writeHead(200, { 'content-type': 'application/json' });
        reply.end(JSON.stringify({ choices: [{ message: { content: response } }] }));
    } catch {
        reply.writeHead(400).end();
    }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const nonce = randomBytes(32).toString('hex');
const executable = process.env.READER_QA_EXECUTABLE;
writeFileSync(join(profile, 'settings.json'), JSON.stringify({
    version: 2, onboarding: { schemaVersion: 1, completed: false },
    asr: { backend: 'cloud' },
    vision: { baseUrl: `http://127.0.0.1:${server.address().port}/v1`, model: 'mock-vision',
        apiKeyEnc: `plain:${Buffer.from('test-only').toString('base64')}` },
    ui: { lang: 'zh', autoLaunch: false, hotkeyToggle: '', hotkeyShot: '' },
}));

let app;
try {
    app = await _electron.launch({ executablePath: executable, timeout: 35000,
        env: { ...process.env, MC_USERDATA: profile, MC_SMOKE_NATIVE: '1', MC_SMOKE_NONCE: nonce } });
    const setup = await app.firstWindow();
    await setup.getByRole('button', { name: '开始配置', exact: true }).click();
    const openingMain = app.waitForEvent('window', { timeout: 20000 });
    await setup.getByRole('button', { name: '高级配置与本地模式', exact: true }).click();
    const main = await openingMain;
    const events = readFileSync(join(profile, 'smoke-evidence.jsonl'), 'utf8').trim().split('\n').map(JSON.parse);
    assert.ok(events.some(event => event.nonce === nonce && event.event === 'native-loaded' && event.details.platform === 'win32' && event.details.arch === 'x64'));
    const expectedVersion = JSON.parse(readFileSync(new URL('./package.json', import.meta.url))).version;
    assert.equal(await app.evaluate(({ app }) => app.getVersion()), expectedVersion);
    const bankButton = main.getByRole('button', { name: '题库', exact: true });
    await bankButton.click();
    const bank = main.locator('#interview-bank');
    await bank.getByRole('tab', { name: 'Agent 工程师', exact: true, selected: true }).waitFor();
    const tabs = bank.getByRole('tab');
    assert.equal(await tabs.count(), 4);
    assert.equal(await bank.locator('.qb-question').count(), 5);
    await tabs.first().press('ArrowDown');
    await tabs.nth(1).press('End');
    assert.equal(await tabs.last().getAttribute('aria-selected'), 'true');
    await bank.locator('.qb-filters button').last().click();
    await bank.locator('summary').click();
    assert.match(await bank.locator('details a').first().getAttribute('href'), /^https:\/\//);
    await tabs.first().click();
    await bank.getByRole('button', { name: '下一题', exact: true }).click();
    await bank.locator('.qb-info strong').getByText('关键技术取舍').waitFor();
    await bank.locator('.qb-filters button').nth(1).click();
    assert.equal(await bank.locator('.qb-dock').getAttribute('data-phase'), 'idle');
    await bankButton.click();
    await main.getByRole('button', { name: '自动读屏', exact: true }).click();
    await main.getByText('在其他应用中点击一下，分析鼠标所在的屏幕').waitFor();
    assert.equal(requests.length, 0);
    // Keep the app's main window and the native Windows fixture on the same display, without overlap at the click point.
    const { id: fixtureId, point } = await app.evaluate(async ({ BrowserWindow, screen }, label) => {
        const area = screen.getPrimaryDisplay().workArea;
        const main = BrowserWindow.getAllWindows().find(window => /\/renderer\/index\.html$/.test(window.webContents.getURL()));
        const mainWidth = Math.min(650, area.width - 100);
        main.setBounds({ x: area.x, y: area.y, width: mainWidth, height: Math.min(450, area.height - 90) });
        const bounds = { x: area.x + Math.max(300, area.width - 480), y: area.y + 50, width: 460, height: 250 };
        const fixture = new BrowserWindow({ ...bounds, show: false, title: 'Windows screen analysis fixture' });
        await fixture.loadURL(`data:text/html,${encodeURIComponent(`<html><body style="font:28px Arial;background:white;color:black"><div style="padding:32px">${label}</div></body></html>`)}`);
        if ((await fixture.webContents.executeJavaScript('document.body.innerText')).trim() !== label) {
            throw new Error('The Windows click fixture did not render');
        }
        fixture.setAlwaysOnTop(true, 'screen-saver');
        fixture.show();
        fixture.focus();
        return { id: fixture.id, point: screen.dipToScreenPoint({ x: bounds.x + 365, y: bounds.y + 142 }) };
    }, marker);
    console.log('Clicked display fixture is visible; requesting a native mouse click.');
    await promisify(execFile)('pwsh.exe', ['-NoProfile', '-File', fileURLToPath(new URL('./click-test.ps1', import.meta.url)), '-X', String(point.x), '-Y', String(point.y)]);
    let status;
    for (let i = 0; i < 32; i++) {
        status = await main.evaluate(() => window.mc.reader.getState());
        if (status?.answer || status?.message?.startsWith('分析失败')) break;
        await new Promise(resolve => setTimeout(resolve, 250));
    }
    assert.equal(status?.answer, response, JSON.stringify(status));
    assert.equal(requests.length, 1);
    const image = requests[0].messages.at(-1).content.find(item => item.type === 'image_url');
    assert.match(image.image_url.url, /^data:image\/jpeg;base64,/);
    assert.ok(Buffer.from(image.image_url.url.split(',')[1], 'base64').length > 1000);
    await main.getByRole('button', { name: '停止读屏', exact: true }).click();
    await app.evaluate(({ BrowserWindow }, id) => { BrowserWindow.fromId(id)?.close(); }, fixtureId);

    const png = await main.evaluate(label => {
        const canvas = document.createElement('canvas');
        canvas.width = 900; canvas.height = 180;
        const context = canvas.getContext('2d');
        context.fillStyle = 'white'; context.fillRect(0, 0, 900, 180);
        context.fillStyle = 'black'; context.font = '44px Arial'; context.fillText(label, 30, 75);
        return canvas.toDataURL().split(',')[1];
    }, marker);
    const helper = join(dirname(executable), 'resources', 'screen-reader.exe');
    const result = await new Promise((resolve, reject) => {
        const child = spawn(helper, ['ocr'], { windowsHide: true });
        let output = '', error = '';
        child.stdout.on('data', chunk => { output += chunk; });
        child.stderr.on('data', chunk => { error += chunk; });
        child.on('error', reject);
        child.on('close', code => resolve({ code, output, error }));
        child.stdin.end(Buffer.from(png, 'base64'));
    });
    if (result.code && result.error.includes('Windows OCR language pack is missing.')) {
        console.log('Windows runner has no OCR language installed. The installer, mouse capture, and image analysis path were verified.');
    } else {
        assert.equal(result.code, 0, result.error);
        assert.match(JSON.parse(result.output).map(line => line.text).join(' '), /report without questions/i);
    }
    await bankButton.click();
    await bank.getByRole('tab', { name: 'Agent 工程师', exact: true, selected: true }).waitFor();
    await bank.getByRole('button', { name: '朗读', exact: true }).waitFor();
    assert.equal(await tabs.count(), 4);
    console.log('Verified Windows x64 upgrade, native runtime, clicked screenshot analysis, and question bank.');
} finally {
    await app?.close();
    await new Promise(resolve => server.close(resolve));
    rmSync(profile, { recursive: true, force: true });
}
