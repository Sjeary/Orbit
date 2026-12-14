"""Create portable Orbit ZIPs without invoking or installing the target runtimes."""
import sys
sys.dont_write_bytecode = True

import os
import stat
import tarfile
import tempfile
import urllib.request
import zipfile
from pathlib import Path

from portable import (BASE, TARGETS, archive, binary, bundle_name, cli, extras,
                      metadata, mode, require, sha, sha_file, snapshot)
from verify import verify_zip


def download(cache, target, offline):
    path = cache / archive(target)
    expected = TARGETS[target]["archive"]
    if not path.exists():
        if offline:
            raise FileNotFoundError(f"Offline cache missing {path}")
        cache.mkdir(parents=True, exist_ok=True)
        url = BASE + path.name
        print(f"Downloading {url}", flush=True)
        with tempfile.TemporaryDirectory(dir=cache) as tmp:
            partial = Path(tmp) / "archive"
            with urllib.request.urlopen(url, timeout=120) as source, open(partial, "xb") as out:
                require(source.url.startswith("https://"), "Insecure upstream redirect")
                while chunk := source.read(1024 * 1024):
                    out.write(chunk)
                    require(out.tell() <= 100 * 1024 * 1024, "Unexpected archive size")
            require(sha_file(partial) == expected, f"Bad upstream checksum: {url}")
            os.replace(partial, path)
    require(sha_file(path) == expected, f"Bad archive checksum: {path}")
    return path


def read_runtime(path, target):
    # Never unpack unrelated upstream entries, npm, headers or symbolic links.
    if target == "windows-x64":
        with zipfile.ZipFile(path) as upstream:
            node = upstream.read(path.stem + "/node.exe")
            license_text = upstream.read(path.stem + "/LICENSE")
    else:
        folder = path.name.removesuffix(".tar.gz")
        with tarfile.open(path, "r:gz") as upstream:
            def read(name):
                member = upstream.getmember(folder + "/" + name)
                require(member.isfile(), f"Expected a regular file: {name}")
                with upstream.extractfile(member) as stream:
                    return stream.read()
            node, license_text = read("bin/node"), read("LICENSE")
    require(sha(node) == TARGETS[target]["binary"], "Unrecognized Node.js binary")
    require(sha(license_text) == TARGETS[target]["license"], "Unrecognized Node.js license")
    return {binary(target): node, "runtime/LICENSE.txt": license_text}


def write_zip(dest, version, target, files):
    root = bundle_name(version, target)
    with zipfile.ZipFile(dest, "w") as package:
        for name, data in sorted(files.items()):
            entry = zipfile.ZipInfo(f"{root}/{name}", date_time=(2024, 1, 1, 0, 0, 0))
            entry.create_system = 3
            entry.external_attr = (stat.S_IFREG | mode(name, target)) << 16
            package.writestr(entry, data, compress_type=zipfile.ZIP_DEFLATED, compresslevel=6)


def main():
    options = cli(build=True)
    version, source = snapshot()
    options.output.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=options.output) as staging:
        staging = Path(staging)
        lines = []
        for target in options.targets:
            path = download(options.cache, target, options.offline)
            contents = source | extras(target, version) | read_runtime(path, target)
            contents["manifest.json"] = metadata(version, target, {k: sha(v) for k, v in contents.items()})
            dest = staging / (bundle_name(version, target) + ".zip")
            write_zip(dest, version, target, contents)
            del contents
            verify_zip(dest, version, target, source)
            lines.append(f"{sha_file(dest)}  {dest.name}\n")
            print(f"Verified {dest.name} ({dest.stat().st_size:,} bytes)", flush=True)
        sums = staging / "SHA256SUMS.txt"
        sums.write_bytes("".join(lines).encode("ascii"))
        for item in sorted(staging.glob("*.zip")):
            item.replace(options.output / item.name)
        sums.replace(options.output / sums.name)


if __name__ == "__main__":
    main()
