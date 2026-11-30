"""Install the verified uv bootstrap executable into the app's resources."""
import hashlib
import os
from pathlib import Path
import shutil
import tarfile
import tempfile
import urllib.request
import zipfile

VERSION = "0.11.9"
RELEASE = f"https://github.com/astral-sh/uv/releases/download/{VERSION}"
ASSETS = {
    "darwin": ("uv-aarch64-apple-darwin.tar.gz", "7d02e5f206dcfb555284f8f6b8547890f0b8eb8987f44e9a0a2378cd23338733", "uv"),
    "win32": ("uv-x86_64-pc-windows-msvc.zip", "facbf9637c373761a96fa63c537d6c46581d357a65af01eacfd8c6319e6fb14e", "uv.exe"),
}


def bundle_asr_tools(resources, platform):
    archive_name, digest, executable = ASSETS[platform]
    folder = resources / "asr-tools"
    folder.mkdir(exist_ok=True)
    target = folder / executable
    with tempfile.TemporaryDirectory() as stage:
        archive = Path(stage) / archive_name
        if supplied := os.environ.get("MC_UV_ARCHIVE"):
            shutil.copyfile(supplied, archive)
        else:
            with urllib.request.urlopen(f"{RELEASE}/{archive_name}", timeout=120) as remote, archive.open("wb") as local:
                shutil.copyfileobj(remote, local)
        if hashlib.sha256(archive.read_bytes()).hexdigest() != digest:
            raise ValueError(f"Unexpected uv {VERSION} {platform} archive checksum")
        if platform == "win32":
            with zipfile.ZipFile(archive) as source:
                install = next(name for name in source.namelist() if Path(name).name == executable)
                with source.open(install) as binary, target.open("wb") as output:
                    shutil.copyfileobj(binary, output)
        else:
            with tarfile.open(archive, "r:gz") as source:
                install = next(item for item in source.getmembers() if item.isfile() and Path(item.name).name == executable)
                with source.extractfile(install) as binary, target.open("wb") as output:
                    shutil.copyfileobj(binary, output)
            target.chmod(0o755)
    shutil.copyfile(Path(__file__).with_name("UV-LICENSE-MIT.txt"), folder / "UV-LICENSE-MIT.txt")
    return target
