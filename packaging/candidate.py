"""Check a clean candidate directory, or assemble it from one CI run's native artifacts."""
import argparse
from pathlib import Path
import shutil
import tempfile

from portable import ROOT, TARGETS, bundle_name, require, sha_file, snapshot
from verify import check_header, verify_zip

SUMS = "SHA256SUMS.txt"
WINDOWS = "windows-x64"


def check_files(folder, targets, version, source):
    # Derive paths from the checkout, never from a downloaded checksum file.
    names = [bundle_name(version, target) + ".zip" for target in targets]
    setup = bundle_name(version, WINDOWS) + "-Setup.exe"
    if WINDOWS in targets:
        names.append(setup)
    require({p.name for p in folder.iterdir()} == {*names, SUMS},
            f"Missing or unexpected candidate files in {folder}")
    for path in folder.iterdir():
        require(path.is_file() and not path.is_symlink(), f"Expected a regular file: {path}")

    rows = (folder / SUMS).read_text(encoding="ascii").splitlines()
    expected = [f"{sha_file(folder / name)}  {name}" for name in names]
    require(sorted(rows) == sorted(expected), f"Incorrect or duplicate checksums in {folder}")
    for target in targets:
        bundle = folder / (bundle_name(version, target) + ".zip")
        verify_zip(bundle, version, target, source)
        if target == WINDOWS:
            # Setup.cs consumes an uncompressed /resource:...,bundle from csc.
            installer = (folder / setup).read_bytes()
            check_header(installer, WINDOWS)
            require(bundle.read_bytes() in installer, "Setup does not contain this Windows ZIP")
    return names, rows


def assemble(incoming, output, version, source):
    require(not output.exists(), f"Use a fresh output directory: {output}")
    require({p.name for p in incoming.iterdir()} == {"candidate-" + t for t in TARGETS},
            "Expected one candidate artifact per native target")
    output.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=output.parent) as temp:
        staging = Path(temp) / "candidate"
        staging.mkdir()
        rows = []
        for target in TARGETS:
            folder = incoming / ("candidate-" + target)
            require(folder.is_dir() and not folder.is_symlink(), f"Invalid artifact: {folder}")
            names, checksums = check_files(folder, [target], version, source)
            for name in names:
                shutil.copyfile(folder / name, staging / name)
            rows.extend(checksums)
        (staging / SUMS).write_bytes(("\n".join(sorted(rows)) + "\n").encode("ascii"))
        staging.rename(output)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--incoming", type=Path, help="assemble from candidate-* artifact directories")
    parser.add_argument("--output", type=Path, default=ROOT / "dist")
    parser.add_argument("--tag", help="require the exact v<package.json version> before drafting")
    args = parser.parse_args()
    version, source = snapshot()
    if args.tag is not None:
        require(args.tag == "v" + version, f"Expected tag v{version}")
    if args.incoming:
        assemble(args.incoming, args.output, version, source)
    else:
        check_files(args.output, TARGETS, version, source)
    print(f"Verified Orbit {version} ZIPs, Windows Setup and SHA-256 records")
    print((args.output / SUMS).read_text(encoding="ascii"), end="")


if __name__ == "__main__":
    main()
