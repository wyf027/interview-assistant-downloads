#!/usr/bin/env python3
"""Build the shared reader into an Apple silicon app bundle."""
import argparse
from pathlib import Path
import plistlib
import subprocess
import sys
import tempfile

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent / "screen-analysis"))
from build_archive import VERSION, repack
from bundle_asr_tools import bundle_asr_tools


def build(original, output):
    if output.exists():
        raise ValueError(f"Output already exists: {output}")
    with tempfile.TemporaryDirectory(dir=output.parent) as staging:
        app = Path(staging) / output.name
        subprocess.run(["ditto", "--noqtn", str(original), str(app)], check=True)
        resources = app / "Contents/Resources"
        archive = resources / "app.asar"
        patched = archive.with_suffix(".new")
        _, digest = repack(archive, patched, "darwin")
        patched.replace(archive)
        uv = bundle_asr_tools(resources, "darwin")
        helper = resources / "macos-reader-vision"
        subprocess.run(["xcrun", "swiftc", "-O", "-target", "arm64-apple-macos12.0", str(HERE / "reader.swift"), "-o", str(helper)], check=True)
        plist = app / "Contents/Info.plist"
        metadata = plistlib.loads(plist.read_bytes())
        metadata["CFBundleShortVersionString"] = VERSION
        metadata["CFBundleVersion"] = VERSION
        metadata["ElectronAsarIntegrity"]["Resources/app.asar"]["hash"] = digest
        plist.write_bytes(plistlib.dumps(metadata, sort_keys=False))
        for executable in (helper, uv):
            subprocess.run(["codesign", "--force", "--sign", "-", str(executable)], check=True)
        subprocess.run(["codesign", "--force", "--sign", "-", str(app)], check=True)
        subprocess.run(["codesign", "--verify", "--deep", "--strict", str(app)], check=True)
        app.rename(output)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("original_app", type=Path)
    parser.add_argument("output_app", type=Path)
    arguments = parser.parse_args()
    build(arguments.original_app.resolve(), arguments.output_app.resolve())
