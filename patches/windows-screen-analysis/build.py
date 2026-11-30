#!/usr/bin/env python3
"""Patch a staged copy of the original Windows distribution for repackaging."""
import argparse
import json
from pathlib import Path, PureWindowsPath
import shutil
import sys

import pefile

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent / "screen-analysis"))
from build_archive import repack
from bundle_asr_tools import bundle_asr_tools


def update_executable(executable, original, updated):
    data = bytearray(executable.read_bytes())
    pe = pefile.PE(data=bytes(data), fast_load=True)
    pe.parse_data_directories(directories=[pefile.DIRECTORY_ENTRY["IMAGE_DIRECTORY_ENTRY_RESOURCE"]])
    types = pe.DIRECTORY_ENTRY_RESOURCE.entries
    for resource_type in types:
        if str(resource_type.name).casefold() != "integrity":
            continue
        for resource in resource_type.directory.entries:
            if str(resource.name).casefold() != "electronasar":
                continue
            for language in resource.directory.entries:
                entry = language.data.struct
                offset = pe.get_offset_from_rva(entry.OffsetToData)
                content = bytes(data[offset:offset + entry.Size])
                info = json.loads(content.rstrip(b"\0"))
                paths = [item for item in info if PureWindowsPath(item["file"]).as_posix().casefold() == "resources/app.asar"]
                if len(paths) != 1 or paths[0]["value"].lower() != original:
                    raise ValueError("The embedded Electron hash does not match the original archive")
                old_hash = paths[0]["value"].encode()
                if content.count(old_hash) != 1:
                    raise ValueError("Ambiguous Electron archive hash in executable")
                data[offset:offset + entry.Size] = content.replace(old_hash, updated.encode(), 1)
            executable.write_bytes(data)
            return
    raise ValueError("The original Windows executable does not contain its Electron archive hash")


def build(app, helper):
    executable = app / "MeetingCopilot.exe"
    resources = app / "resources"
    archive = resources / "app.asar"
    patched = resources / "app.asar.new"
    previous, digest = repack(archive, patched, "win32")
    update_executable(executable, previous, digest)
    patched.replace(archive)
    shutil.copyfile(helper, resources / "screen-reader.exe")
    bundle_asr_tools(resources, "win32")
    print(f"Patched Windows Electron archive: {digest}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("staged_app", type=Path)
    parser.add_argument("helper", type=Path)
    args = parser.parse_args()
    build(args.staged_app, args.helper)
