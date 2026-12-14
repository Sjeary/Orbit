"""Offline verification against both trusted source files and the pinned Node distribution."""
import sys
sys.dont_write_bytecode = True

import json
import stat
import struct
import zipfile

from portable import (TARGETS, binary, bundle_name, cli, extras, metadata,
                      mode, require, sha, sha_file, snapshot)


def check_header(data, target):
    if target == "windows-x64":
        require(data[:2] == b"MZ", "Missing DOS header")
        pe = struct.unpack_from("<I", data, 0x3C)[0]
        require(data[pe:pe + 6] == b"PE\x00\x00\x64\x86", "Expected Windows PE x86-64")
        require(struct.unpack_from("<H", data, pe + 24)[0] == 0x20B, "Expected PE32+")
    else:
        cpu = {"macos-x64": 0x01000007, "macos-arm64": 0x0100000C}[target]
        magic, arch, _, file_type = struct.unpack_from("<IIII", data)
        require((magic, arch, file_type) == (0xFEEDFACF, cpu, 2), f"Wrong Mach-O header for {target}")


def verify_zip(path, version, target, source):
    prefix = bundle_name(version, target) + "/"
    known = source | extras(target, version)
    expected = {name: sha(data) for name, data in known.items()}
    node = binary(target)
    expected[node] = TARGETS[target]["binary"]
    expected["runtime/LICENSE.txt"] = TARGETS[target]["license"]
    manifest = metadata(version, target, expected)
    expected["manifest.json"] = sha(manifest)
    with zipfile.ZipFile(path) as package:
        names = package.namelist()
        require(len(names) == len(set(names)), "Duplicate ZIP entry")
        wanted = {prefix + name for name in expected}
        require(set(names) == wanted, f"Missing or unexpected content in {path}: {sorted(set(names) ^ wanted)}")
        for entry in package.infolist():
            name = entry.filename[len(prefix):]
            require(entry.file_size <= 160 * 1024 * 1024, f"Unexpected size: {name}")
            flags = stat.S_IFREG | mode(name, target)
            require(entry.create_system == 3 and entry.external_attr >> 16 == flags, f"Bad mode: {name}")
            data = package.read(entry)  # CRC validated by zipfile
            if name == node:
                check_header(data, target)
            elif name == "runtime/LICENSE.txt":
                require(b"Copyright Node.js contributors" in data, "Node license missing")
            elif name == "app/package.json":
                require(json.loads(data)["version"] == version, "Incorrect version")
            require(sha(data) == expected[name], f"Wrong bytes: {name}")


def main():
    options = cli()
    version, source = snapshot()
    rows = (options.output / "SHA256SUMS.txt").read_text(encoding="ascii").splitlines()
    for target in options.targets:
        path = options.output / (bundle_name(version, target) + ".zip")
        entries = [line for line in rows if line.endswith("  " + path.name)]
        require(entries == [f"{sha_file(path)}  {path.name}"], f"Incorrect ZIP checksum: {path}")
        verify_zip(path, version, target, source)
        print(f"OK {path.name} - hashes, platform, permissions, license, manifest and checkout")


if __name__ == "__main__":
    main()
