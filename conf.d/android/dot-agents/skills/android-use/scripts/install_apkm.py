#!/usr/bin/env python3
"""Install an APKMirror .apkm bundle on an Android device using adb."""

from __future__ import annotations

import argparse
import json
import shutil
import subprocess
import sys
import tempfile
import zipfile
from pathlib import Path

DENSITY_BUCKETS = {
    "ldpi": 120,
    "mdpi": 160,
    "tvdpi": 213,
    "hdpi": 240,
    "xhdpi": 320,
    "xxhdpi": 480,
    "xxxhdpi": 640,
}


def run(args: list[str], **kwargs) -> subprocess.CompletedProcess[str]:
    return subprocess.run(args, text=True, capture_output=True, check=True, **kwargs)


def adb_args(device: str | None, *args: str) -> list[str]:
    return ["adb", *(["-s", device] if device else []), *args]


def find_device(device: str | None) -> str:
    if device:
        return device
    output = run(["adb", "devices"]).stdout
    devices = [
        line.split("\t", 1)[0] for line in output.splitlines()[1:] if line.strip().endswith("\tdevice")
    ]
    if len(devices) != 1:
        raise SystemExit(f"Expected one online adb device, found: {devices or 'none'}")
    return devices[0]


def latest_remote_apkm(device: str, tmp: Path) -> tuple[Path, str]:
    listing = run(
        adb_args(device, "shell", "ls -t /sdcard/Download/*.apkm 2>/dev/null | head -n 1")
    ).stdout.strip()
    if not listing:
        raise SystemExit("No .apkm file found in /sdcard/Download")
    local = tmp / "downloaded.apkm"
    run(adb_args(device, "pull", listing, str(local)))
    return local, listing


def device_abi(device: str) -> str:
    output = run(adb_args(device, "shell", "getprop ro.product.cpu.abilist")).stdout
    abis = [value.strip() for value in output.strip().split(",") if value.strip()]
    if not abis:
        raise SystemExit("Could not read device ABI list")
    return abis[0]


def device_density(device: str) -> int:
    for command in ("wm density", "getprop ro.sf.lcd_density"):
        output = run(adb_args(device, "shell", command)).stdout
        for token in output.replace(":", " ").split():
            if token.isdigit():
                return int(token)
    raise SystemExit("Could not read device density")


def choose_density(available: dict[str, int], density: int) -> str:
    if not available:
        return ""
    return min(available, key=lambda name: abs(available[name] - density))


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("apkm", nargs="?", type=Path, help="local .apkm file")
    parser.add_argument("--device", help="adb serial or host:port")
    parser.add_argument(
        "--delete-download",
        action="store_true",
        help="remove the pulled .apkm from /sdcard/Download after install",
    )
    args = parser.parse_args()

    device = find_device(args.device)
    tmp = Path(tempfile.mkdtemp(prefix="apkm-install-"))
    remote_path = None
    try:
        if args.apkm:
            apkm = args.apkm.expanduser().resolve()
        else:
            apkm, remote_path = latest_remote_apkm(device, tmp)

        bundle_dir = tmp / "bundle"
        with zipfile.ZipFile(apkm) as archive:
            archive.extractall(bundle_dir)

        info = json.loads((bundle_dir / "info.json").read_text())
        pname = info["pname"]
        version = info.get("release_version") or info.get("versioncode")
        abi = device_abi(device).replace("-", "_")
        density = device_density(device)

        apks = sorted(bundle_dir.glob("*.apk"))
        available_density = {}
        for path in apks:
            if path.name.startswith("split_config.") and path.stem.endswith("dpi"):
                bucket = path.stem.rsplit(".", 1)[1]
                if bucket in DENSITY_BUCKETS:
                    available_density[bucket] = DENSITY_BUCKETS[bucket]
        density_name = choose_density(available_density, density)

        selected = [bundle_dir / "base.apk"]
        for path in apks:
            if path.name == "base.apk":
                continue
            if path.name == f"split_config.{abi}.apk":
                selected.append(path)
            elif density_name and path.name == f"split_config.{density_name}.apk":
                selected.append(path)
            elif not path.name.startswith("split_config."):
                selected.append(path)

        print(
            f"Installing {pname} {version} on {device} "
            f"(abi={abi}, density={density} -> {density_name or 'none'})"
        )
        for path in selected:
            print(f"  {path.name}")

        result = run(adb_args(device, "install-multiple", "-r", *[str(path) for path in selected]))
        print(result.stdout.strip())

        packages = run(adb_args(device, "shell", "pm", "list", "packages", pname)).stdout
        if f"package:{pname}" not in packages:
            raise SystemExit(f"Package {pname} is not listed after install")
        details = run(adb_args(device, "shell", "dumpsys", "package", pname)).stdout
        for line in details.splitlines():
            if "versionName=" in line or "firstInstallTime=" in line:
                print(line.strip())

        if args.delete_download and remote_path:
            run(adb_args(device, "shell", "rm", "-f", remote_path))
        return 0
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


if __name__ == "__main__":
    sys.exit(main())
