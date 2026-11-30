#!/usr/bin/env python3
"""Build an Apple silicon app from the original macOS beta.2 release bundle."""
import argparse
import hashlib
import json
from pathlib import Path
import plistlib
import shutil
import struct
import subprocess
import tempfile

HERE = Path(__file__).resolve().parent
VERSION = "0.2.0-beta.3"
BLOCK_SIZE = 4 * 1024 * 1024
BASELINE_HASH = "f1096b173b6aa0f1a585901b7c2f47ba7c1cde2f8dfcab58e0551b5e79307a0a"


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
    require("./macos-reader/reader-main.cjs").registerReader({
      electron, mainWindow: () => win, ensurePermission: ensureScreenCapturePermission, pickRegion,
      configuredModel: () => {
        const { baseUrl, model, answerLang } = settings.data.llm;
        return { baseUrl, model, language: answerLang, apiKey: settings.getLlmApiKey(baseUrl), timeoutMs: 90000 };
      },
      chat: chatOnce
    });
    electron.ipcMain.handle(IPC.stealthSet,''')
    return replace_once(source, 'const RELEASES_URL = "https://github.com/JWM0203/MeetingCopilot/releases/latest";',
                        'const RELEASES_URL = "https://github.com/wyf027/interview-assistant-downloads/releases";')


def update_preload(source):
    return replace_once(source, '  platform: process.platform,', '''  platform: process.platform,
  reader: {
    start: (manual, mode) => electron.ipcRenderer.invoke("mac-reader:start", manual === true, mode === "local" ? "local" : "configured"),
    stop: () => electron.ipcRenderer.invoke("mac-reader:stop"),
    getState: () => electron.ipcRenderer.invoke("mac-reader:state"),
    selectSession: (id) => electron.ipcRenderer.send("mac-reader:selection", id),
    setPreferences: (value) => electron.ipcRenderer.send("mac-reader:preferences", value),
    onView: (callback) => {
      const receive = (_event, view) => callback(view);
      electron.ipcRenderer.on("mac-reader:view", receive);
      return () => electron.ipcRenderer.removeListener("mac-reader:view", receive);
    }
  },''')


def update_renderer(source):
    source = replace_once(source, 'function AnswerSession({',
        '''import { createReaderControls } from "./macos-reader-controls.mjs";
const MacReaderControls = createReaderControls(reactExports, jsxRuntimeExports.jsx, jsxRuntimeExports.jsxs);
function AnswerSession({''')
    return replace_once(source, '    shotError && /* @__PURE__ */ jsxRuntimeExports.jsx',
        '    jsxRuntimeExports.jsx(MacReaderControls, { currentId }),\n    shotError && /* @__PURE__ */ jsxRuntimeExports.jsx')


def repack(original, output):
    with original.open("rb") as initial:
        first, header_size, _buffer, json_size = struct.unpack("<4I", initial.read(16))
        header = initial.read(json_size)
        if first != 4 or sha(header) != BASELINE_HASH:
            raise ValueError("Use the original Apple silicon 0.2.0-beta.2 release app")
        tree = json.loads(header)
        start = header_size + 8
        offset = original.stat().st_size - start

        def read(name):
            table, key = entry_table(tree, name)
            entry = table[key]
            initial.seek(start + int(entry["offset"]))
            data = initial.read(entry["size"])
            if sha(data) != entry["integrity"]["hash"]:
                raise ValueError(f"Original ASAR entry failed verification: {name}")
            return data.decode()

        package = json.loads(read("package.json"))
        package["version"] = VERSION
        style_position = '    <link rel="stylesheet" crossorigin href="./assets/index-637isd_a.css">'
        page = replace_once(read("out/renderer/index.html"), style_position,
                            style_position + '\n    <link rel="stylesheet" href="./assets/macos-reader-controls.css">')
        changes = {
            "package.json": json.dumps(package).encode(),
            "out/main/index.js": update_main(read("out/main/index.js")).encode(),
            "out/preload/index.js": update_preload(read("out/preload/index.js")).encode(),
            "out/renderer/assets/index-CsaS3Gwe.js": update_renderer(read("out/renderer/assets/index-CsaS3Gwe.js")).encode(),
            "out/renderer/index.html": page.encode(),
            "out/renderer/assets/macos-reader-controls.mjs": (HERE / "controls.mjs").read_bytes(),
            "out/renderer/assets/macos-reader-controls.css": (HERE / "controls.css").read_bytes(),
        }
        for name in ("reader-main.cjs", "question.cjs", "overlay-preload.cjs", "overlay.html", "overlay.js", "overlay.css"):
            changes[f"out/main/macos-reader/{name}"] = (HERE / name).read_bytes()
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
    return sha(encoded)


def build(original, output):
    if output.exists():
        raise ValueError(f"Output already exists: {output}")
    with tempfile.TemporaryDirectory(dir=output.parent) as staging:
        app = Path(staging) / output.name
        subprocess.run(["ditto", "--noqtn", str(original), str(app)], check=True)
        resources = app / "Contents/Resources"
        archive = resources / "app.asar"
        patched = archive.with_suffix(".new")
        digest = repack(archive, patched)
        patched.replace(archive)
        helper = resources / "macos-reader-vision"
        subprocess.run(["xcrun", "swiftc", "-O", "-target", "arm64-apple-macos12.0", str(HERE / "reader.swift"), "-o", str(helper)], check=True)
        plist = app / "Contents/Info.plist"
        metadata = plistlib.loads(plist.read_bytes())
        metadata["CFBundleShortVersionString"] = VERSION
        metadata["CFBundleVersion"] = VERSION
        metadata["ElectronAsarIntegrity"]["Resources/app.asar"]["hash"] = digest
        plist.write_bytes(plistlib.dumps(metadata, sort_keys=False))
        subprocess.run(["codesign", "--force", "--sign", "-", str(helper)], check=True)
        subprocess.run(["codesign", "--force", "--sign", "-", str(app)], check=True)
        subprocess.run(["codesign", "--verify", "--deep", "--strict", str(app)], check=True)
        app.rename(output)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("original_app", type=Path)
    parser.add_argument("output_app", type=Path)
    arguments = parser.parse_args()
    build(arguments.original_app.resolve(), arguments.output_app.resolve())
