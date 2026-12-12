#!/usr/bin/env python3
"""Patch the original macOS and Windows beta.2 launchers with the shared reader."""
import hashlib
import json
from pathlib import Path
import shutil
import struct

HERE = Path(__file__).resolve().parent
VERSION = "0.2.0-beta.6"
BLOCK_SIZE = 4 * 1024 * 1024
MAC_BASELINE_HASH = "f1096b173b6aa0f1a585901b7c2f47ba7c1cde2f8dfcab58e0551b5e79307a0a"
# The published beta.2 DMG also exists with the same JS bundles as the Windows release.
MAC_SHARED_HASH = "b6056db550cd0a0a4d2d425b382afca8e27af3767046d49fdb3e6baaa42fffbf"
RENDERERS = {"darwin": "index-CsaS3Gwe.js", "win32": "index-Dipufj3P.js"}


def sha(data):
    return hashlib.sha256(data).hexdigest()


def data_entry(data, offset):
    return {
        "size": len(data),
        "offset": str(offset),
        "integrity": {
            "algorithm": "SHA256",
            "hash": sha(data),
            "blockSize": BLOCK_SIZE,
            "blocks": [sha(data[i:i + BLOCK_SIZE]) for i in range(0, len(data), BLOCK_SIZE)] or [sha(b"")],
        },
    }


def entry_table(root, name):
    *folders, file = name.split("/")
    for folder in folders:
        root = root["files"].setdefault(folder, {"files": {}})
    return root["files"], file


def replace_once(text, old, new):
    if text.count(old) != 1:
        raise ValueError(f"Unrecognized original source: {old[:80]!r}")
    return text.replace(old, new, 1)


def update_asr_main(source, platform):
    if platform == "win32":
        source = replace_once(source, 'function pythonCandidates(appRoot, platform = process.platform, explicit = process.env.MC_FUNASR_PYTHON) {',
                               'function pythonCandidates(appRoot, platform = process.platform, explicit = process.env.MC_FUNASR_PYTHON, userDataRoot) {')
        source = replace_once(source, '    explicit,\n    venv,\n    ...platform === "win32" ? [DEFAULT_PYTHON,',
                               '    explicit,\n    userDataRoot ? j(userDataRoot, ".venv", "Scripts", "python.exe") : void 0,\n    venv,\n    ...platform === "win32" ? [DEFAULT_PYTHON,')
        source = replace_once(source, 'class FunasrSidecar {\n  proc = null;', '''class FunasrSidecar {
  constructor(userDataRoot) { this.userDataRoot = userDataRoot; }
  proc = null;''')
        source = replace_once(source, '  const sidecar = new FunasrSidecar();',
                               '  const sidecar = new FunasrSidecar(electron.app.isPackaged ? electron.app.getPath("userData") : void 0);')
        candidates = 'isMoss ? mossPythonCandidates(appRoot) : pythonCandidates(appRoot, void 0, void 0, this.userDataRoot)'
        fallback = 'resolvePython(candidates)'
        original_selection = '''    const python = await resolvePython(
      isMoss ? mossPythonCandidates(appRoot) : pythonCandidates(appRoot)
    );'''
    else:
        candidates = 'this.getPythonCandidates(appRoot, modelArg)'
        fallback = 'resolvePython(candidates, canRunPython, isMoss ? "MC_MOSS_PYTHON" : "MC_FUNASR_PYTHON")'
        original_selection = '''    const python = await resolvePython(
      this.getPythonCandidates(appRoot, modelArg),
      canRunPython,
      isMoss ? "MC_MOSS_PYTHON" : "MC_FUNASR_PYTHON"
    );'''
    source = replace_once(source, 'const READY_TIMEOUT_MS = 15 * 6e4;', '''const READY_TIMEOUT_MS = 15 * 6e4;
const { LocalAsrSetupError, resolveFunasrEnvironment } = require("./screen-reader/asr-environment.cjs");''')
    source = replace_once(source, '  async ensureRunning(port, appRoot, model) {',
                           '  async ensureRunning(port, appRoot, model, onSetup) {')
    source = replace_once(source, 'this.spawnAndWait(port, appRoot, requestedModel).finally',
                           'this.spawnAndWait(port, appRoot, requestedModel, onSetup).finally')
    source = replace_once(source, '  async spawnAndWait(port, appRoot, modelArg) {',
                           '  async spawnAndWait(port, appRoot, modelArg, onSetup) {')
    source = replace_once(source, original_selection, f'''    const candidates = {candidates};
    let python;
    if (isMoss || !onSetup) {{
      python = await {fallback};
    }} else {{
      const controller = new AbortController();
      this.provisioning = controller;
      try {{
        python = await resolveFunasrEnvironment({{
          appRoot, userDataRoot: this.userDataRoot, candidates, signal: controller.signal, onSetup,
          pythonCommand: typeof sidecarPythonCommand === "function" ? sidecarPythonCommand : (file, args) => ({{ file, args }})
        }});
        controller.signal.throwIfAborted();
      }} finally {{
        this.provisioning = null;
      }}
    }}''')
    source = replace_once(source, '  async stop() {\n    const p = this.proc;\n    this.proc = null;\n    this.modelArg = null;',
                           '  async stop() {\n    this.provisioning?.abort();\n    const p = this.proc;\n    this.proc = null;\n    this.modelArg = null;')
    source = replace_once(source, '  async function startAsr() {\n    const opts = buildAsrOptions();', '''  let localAsrSetup = { kind: "local-asr-setup", phase: "idle" };
  function notifyLocalAsrSetup(phase, stage) {
    localAsrSetup = { kind: "local-asr-setup", phase, stage };
    win?.webContents.send(IPC.asrEvent, localAsrSetup);
  }
  async function startAsr(revision) {
    const opts = buildAsrOptions();
    const manageLocal = settings.data.asr.backend === "local-realtime" && sidecarModelArg(opts.cloud?.model) !== "moss";
    const reportSetup = manageLocal ? (stage) => {
      if (!quitting && revision === asrRestartRevision) notifyLocalAsrSetup("loading", stage);
    } : undefined;
    if (manageLocal) notifyLocalAsrSetup("loading", "check");
    else if (localAsrSetup.phase !== "idle") notifyLocalAsrSetup("idle");''')
    source = replace_once(source, 'await sidecar.ensureRunning(port, getResourceRoot(), opts.cloud?.model);',
                           'await sidecar.ensureRunning(port, getResourceRoot(), opts.cloud?.model, reportSetup);')
    source = replace_once(source, '      } catch (e) {\n        const message = T().sidecarFail(e.message);', '''      } catch (e) {
        if (quitting || revision !== asrRestartRevision) return;
        if (manageLocal && e instanceof LocalAsrSetupError) {
          notifyLocalAsrSetup("failed", e.stage);
          recordDiagnosticError("sidecar", e.message);
          return;
        }
        if (localAsrSetup.phase !== "idle") notifyLocalAsrSetup("idle");
        const message = T().sidecarFail(e.message);''')
    source = replace_once(source, '    asr.start(opts);\n  }\n  function scheduleAsrRestart() {', '''    if (quitting || revision !== asrRestartRevision) return;
    if (localAsrSetup.phase !== "idle") notifyLocalAsrSetup("idle");
    asr.start(opts);
  }
  function scheduleAsrRestart() {
    sidecar.provisioning?.abort();''')
    source = replace_once(source, 'await startAsr();', 'await startAsr(revision);')
    return replace_once(source, 'electron.ipcMain.handle(IPC.asrReplay, () => ({ ready: asr.lastReady, status: asr.lastStatus }));',
                        '''electron.ipcMain.handle(IPC.asrReplay, () => ({ ready: asr.lastReady, status: asr.lastStatus, localSetup: localAsrSetup }));
    electron.ipcMain.handle("asr:retry-local-setup", (event) => {
      if (!win || win.isDestroyed() || event.sender !== win.webContents ||
          event.senderFrame !== win.webContents.mainFrame || localAsrSetup.phase !== "failed" ||
          settings.data.asr.backend !== "local-realtime") return false;
      notifyLocalAsrSetup("loading", "check");
      scheduleAsrRestart();
      return true;
    });''')


def update_main(source, platform):
    source = update_asr_main(source, platform)
    source = replace_once(source, 'electron.ipcMain.handle(IPC.regionPick, async () => {',
                          'async function pickRegion(forReader = false) {')
    source = replace_once(source, 'const disp = electron.screen.getPrimaryDisplay();',
                          'const disp = forReader ? electron.screen.getDisplayNearestPoint(electron.screen.getCursorScreenPoint()) : electron.screen.getPrimaryDisplay();')
    source = replace_once(source, 'const src = sources2.find((s) => s.display_id === String(disp.id)) ?? sources2[0];',
                          'const src = sources2.find((s) => s.display_id === String(disp.id)) ?? (sources2.length === 1 || !forReader ? sources2[0] : void 0);')
    position = '    });\n    electron.ipcMain.handle(IPC.stealthSet,'
    source = replace_once(source, position, '''    }
    electron.ipcMain.handle(IPC.regionPick, () => pickRegion());
    require("./screen-reader/reader-main.cjs").registerReader({
      electron, mainWindow: () => win, ensurePermission: ensureScreenCapturePermission, pickRegion,
      configuredModel: () => {
        const { baseUrl, model, answerLang } = settings.data.llm;
        return { baseUrl, model, language: answerLang, apiKey: settings.getLlmApiKey(baseUrl), timeoutMs: 90000 };
      },
      configuredVision: () => {
        const { baseUrl, model, proxyUrl } = settings.data.vision;
        const apiKey = settings.getVisionApiKey();
        if (!baseUrl || !model || !apiKey) return null;
        return { baseUrl, model, proxyUrl, apiKey, language: settings.data.llm.answerLang, timeoutMs: 90000 };
      },
      chat: chatOnce,
      analyzeImage: (config, image, prompt, signal) => visionChat(config,
        buildVisionMessages(prompt, screenshotAttachment(image), undefined, undefined, config.language), signal)
    });
    electron.ipcMain.handle(IPC.stealthSet,''')
    return replace_once(source, 'const RELEASES_URL = "https://github.com/JWM0203/MeetingCopilot/releases/latest";',
                        'const RELEASES_URL = "https://github.com/wyf027/interview-assistant-downloads/releases";')


def update_preload(source):
    return replace_once(source, '  platform: process.platform,', '''  platform: process.platform,
  retryLocalAsrSetup: () => electron.ipcRenderer.invoke("asr:retry-local-setup"),
  reader: {
    start: (manual, mode) => electron.ipcRenderer.invoke("screen-reader:start", manual === true, mode === "local" ? "local" : "configured"),
    stop: () => electron.ipcRenderer.invoke("screen-reader:stop"),
    getState: () => electron.ipcRenderer.invoke("screen-reader:state"),
    selectSession: (id) => electron.ipcRenderer.send("screen-reader:selection", id),
    setPreferences: (value) => electron.ipcRenderer.send("screen-reader:preferences", value),
    onView: (callback) => {
      const receive = (_event, view) => callback(view);
      electron.ipcRenderer.on("screen-reader:view", receive);
      return () => electron.ipcRenderer.removeListener("screen-reader:view", receive);
    }
  },''')


def update_renderer(source):
    start, end = "function InterviewBank() {", "const MARK = {"
    if source.count(start) != 1 or source.count(end) != 1:
        raise ValueError("Unrecognized question bank renderer")
    source = source[:source.index(start)] + '''import { createInterviewBank } from "./question-bank.mjs";
const InterviewBank = createInterviewBank(reactExports, useT, roles, numberedSources);
''' + source[source.index(end, source.index(start)):]
    source = replace_once(source, '  health,\n  onOpenHealth\n})', '  health,\n  onOpenHealth,\n  localAsrSetup\n})')
    source = replace_once(source, 'asr.phase === "loading" && /* @__PURE__ */ jsxRuntimeExports.jsx("span", { className: "tag tag-wait", children: t.status.state.loading }),',
        '''localAsrSetup?.phase === "loading" && jsxRuntimeExports.jsx("span", {
        className: "tag tag-wait", role: "status", children: t.uiLang === "en" ? "Preparing local transcription…" : "正在初始化本地转写…"
      }),
      localAsrSetup?.phase === "failed" && jsxRuntimeExports.jsxs(jsxRuntimeExports.Fragment, { children: [
        jsxRuntimeExports.jsx("span", { className: "tag tag-err", role: "status",
          children: t.uiLang === "en" ? "Local setup incomplete. Check network and storage." : "本地转写初始化未完成，请检查网络与磁盘空间" }),
        jsxRuntimeExports.jsx("button", { className: "btn", type: "button", onClick: () => void window.mc.retryLocalAsrSetup(),
          children: t.uiLang === "en" ? "Retry setup" : "重试初始化" })
      ] }),
      asr.phase === "loading" && localAsrSetup?.phase !== "loading" && /* @__PURE__ */ jsxRuntimeExports.jsx("span", { className: "tag tag-wait", children: t.status.state.loading }),''')
    source = replace_once(source, '  const [capturing, setCapturing] = reactExports.useState(false);',
        '  const [localAsrSetup, setLocalAsrSetup] = reactExports.useState(null);\n  const [capturing, setCapturing] = reactExports.useState(false);')
    source = replace_once(source, '    const handleAsrEvent = (ev) => {\n      setAsr(', '''    const handleAsrEvent = (ev) => {
      if (ev.kind === "local-asr-setup") {
        setLocalAsrSetup(ev);
        if (ev.phase !== "idle") {
          setAsr((s) => ({ ...clearError(s, "engine"), phase: ev.phase === "failed" ? "idle" : "loading", workerState: "loading" }));
        }
        return;
      }
      setAsr(''')
    source = replace_once(source, 'void window.mc.asrReplay().then(({ ready, status }) => {\n      if (ready) handleAsrEvent(ready);\n      if (status) handleAsrEvent(status);',
        'void window.mc.asrReplay().then(({ ready, status, localSetup }) => {\n      if (ready) handleAsrEvent(ready);\n      if (status) handleAsrEvent(status);\n      if (localSetup) handleAsrEvent(localSetup);')
    source = replace_once(source, '          onOpenHealth: ', '          localAsrSetup,\n          onOpenHealth: ')
    source = replace_once(source, 'function AnswerSession({',
        '''import { createReaderControls } from "./screen-reader-controls.mjs";
const ReaderControls = createReaderControls(reactExports, jsxRuntimeExports.jsx, jsxRuntimeExports.jsxs);
function AnswerSession({''')
    return replace_once(source, '    shotError && /* @__PURE__ */ jsxRuntimeExports.jsx',
        '    jsxRuntimeExports.jsx(ReaderControls, { currentId }),\n    shotError && /* @__PURE__ */ jsxRuntimeExports.jsx')


def repack(original, output, platform):
    windows_assets = HERE.parent / "windows-screen-reader" / "assets.json"
    with original.open("rb") as initial:
        first, header_size, _buffer, json_size = struct.unpack("<4I", initial.read(16))
        header = initial.read(json_size)
        original_digest = sha(header)
        if first != 4 or (platform == "darwin" and original_digest not in (MAC_BASELINE_HASH, MAC_SHARED_HASH)):
            raise ValueError("Use the original 0.2.0-beta.2 release app for this platform")
        bundle = "win32" if original_digest == MAC_SHARED_HASH else platform
        renderer = f"out/renderer/assets/{RENDERERS[bundle]}"
        expected = json.loads(windows_assets.read_bytes()) if bundle == "win32" else {}
        tree = json.loads(header)
        start = header_size + 8
        offset = original.stat().st_size - start

        def read(name):
            table, key = entry_table(tree, name)
            entry = table[key]
            initial.seek(start + int(entry["offset"]))
            data = initial.read(entry["size"])
            digest = sha(data)
            if digest != entry["integrity"]["hash"] or (name in expected and digest != expected[name]["baseline_sha256"]):
                raise ValueError(f"Original ASAR entry failed verification: {name}")
            return data.decode()

        package = json.loads(read("package.json"))
        if package["version"] != "0.2.0-beta.2":
            raise ValueError("Use the original 0.2.0-beta.2 release app")
        package["version"] = VERSION
        page = replace_once(read("out/renderer/index.html"), '</head>',
                            '  <link rel="stylesheet" href="./assets/screen-reader-controls.css">\n'
                            '  <link rel="stylesheet" href="./assets/question-bank.css">\n  </head>')
        changes = {
            "package.json": json.dumps(package).encode(),
            "out/main/index.js": update_main(read("out/main/index.js"), bundle).encode(),
            "out/preload/index.js": update_preload(read("out/preload/index.js")).encode(),
            renderer: update_renderer(read(renderer)).encode(),
            "out/renderer/index.html": page.encode(),
            "out/renderer/assets/question-bank.mjs": (HERE / "question-bank.mjs").read_bytes(),
            "out/renderer/assets/question-bank.css": (HERE / "question-bank.css").read_bytes(),
            "out/renderer/assets/screen-reader-controls.mjs": (HERE / "controls.mjs").read_bytes(),
            "out/renderer/assets/screen-reader-controls.css": (HERE / "controls.css").read_bytes(),
        }
        for name in ("reader-main.cjs", "question.cjs", "asr-environment.cjs", "overlay-preload.cjs", "overlay.html", "overlay.js", "overlay.css"):
            changes[f"out/main/screen-reader/{name}"] = (HERE / name).read_bytes()
        for name, data in changes.items():
            table, key = entry_table(tree, name)
            table[key] = data_entry(data, offset)
            offset += len(data)
        encoded = json.dumps(tree, ensure_ascii=False, separators=(",", ":")).encode()
        padding = -len(encoded) % 4
        with output.open("wb") as target:
            target.write(struct.pack("<4I", 4, len(encoded) + padding + 8, len(encoded) + padding + 4, len(encoded)))
            target.write(encoded + bytes(padding))
            initial.seek(start)
            shutil.copyfileobj(initial, target)
            for data in changes.values():
                target.write(data)
    return original_digest, sha(encoded)
