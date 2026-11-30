#!/usr/bin/env python3
"""Patch the original macOS and Windows beta.2 launchers with the shared reader."""
import hashlib
import json
from pathlib import Path
import shutil
import struct

HERE = Path(__file__).resolve().parent
VERSION = "0.2.0-beta.5"
BLOCK_SIZE = 4 * 1024 * 1024
MAC_BASELINE_HASH = "f1096b173b6aa0f1a585901b7c2f47ba7c1cde2f8dfcab58e0551b5e79307a0a"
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


def update_main(source):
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
    source = replace_once(source, 'function AnswerSession({',
        '''import { createReaderControls } from "./screen-reader-controls.mjs";
const ReaderControls = createReaderControls(reactExports, jsxRuntimeExports.jsx, jsxRuntimeExports.jsxs);
function AnswerSession({''')
    return replace_once(source, '    shotError && /* @__PURE__ */ jsxRuntimeExports.jsx',
        '    jsxRuntimeExports.jsx(ReaderControls, { currentId }),\n    shotError && /* @__PURE__ */ jsxRuntimeExports.jsx')


def repack(original, output, platform):
    renderer = f"out/renderer/assets/{RENDERERS[platform]}"
    windows_assets = HERE.parent / "windows-screen-reader" / "assets.json"
    expected = json.loads(windows_assets.read_bytes()) if platform == "win32" else {}
    with original.open("rb") as initial:
        first, header_size, _buffer, json_size = struct.unpack("<4I", initial.read(16))
        header = initial.read(json_size)
        original_digest = sha(header)
        if first != 4 or (platform == "darwin" and original_digest != MAC_BASELINE_HASH):
            raise ValueError("Use the original 0.2.0-beta.2 release app for this platform")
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
                            '  <link rel="stylesheet" href="./assets/screen-reader-controls.css">\n  </head>')
        changes = {
            "package.json": json.dumps(package).encode(),
            "out/main/index.js": update_main(read("out/main/index.js")).encode(),
            "out/preload/index.js": update_preload(read("out/preload/index.js")).encode(),
            renderer: update_renderer(read(renderer)).encode(),
            "out/renderer/index.html": page.encode(),
            "out/renderer/assets/screen-reader-controls.mjs": (HERE / "controls.mjs").read_bytes(),
            "out/renderer/assets/screen-reader-controls.css": (HERE / "controls.css").read_bytes(),
        }
        for name in ("reader-main.cjs", "question.cjs", "overlay-preload.cjs", "overlay.html", "overlay.js", "overlay.css"):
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

