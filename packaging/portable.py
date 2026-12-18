"""Shared portable release layout. All inputs are pinned or read from the checkout."""
import argparse
import hashlib
import json
import re
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
LOCK = json.loads((HERE / "node.lock.json").read_text(encoding="utf-8"))
NODE = LOCK["version"]
TARGETS = LOCK["targets"]
BASE = f"https://nodejs.org/dist/v{NODE}/"


def require(condition, error):
    if not condition:
        raise ValueError(error)


def sha(data):
    return hashlib.sha256(data).hexdigest()


def sha_file(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def cli(build=False):
    parser = argparse.ArgumentParser()
    parser.add_argument("--target", choices=TARGETS, help="default: all three platforms")
    parser.add_argument("--output", type=Path, default=ROOT / "dist")
    if build:
        parser.add_argument("--cache", type=Path, default=ROOT / ".cache" / "orbit-node")
        parser.add_argument("--offline", action="store_true", help="require preloaded upstream archives")
    args = parser.parse_args()
    args.targets = [args.target] if args.target else list(TARGETS)
    return args


def text_file(path):
    require(path.is_file() and not path.is_symlink(), f"Missing regular file: {path}")
    text = path.read_text(encoding="utf-8")
    require(text.strip(), f"Empty file: {path}")
    return text.encode("utf-8")


def snapshot():
    """Only ship application sources. Never copy a working tree or a user's profile."""
    names = {"index.html", "ui.js", "theme.css", "package.json", "server.mjs", "runtime.mjs", "store.mjs"}
    names.update(p.name for p in ROOT.glob("*.mjs") if not p.name.endswith(".test.mjs"))
    files = {}
    for name in sorted(names):
        require(re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9._-]*", name), f"Unexpected source name: {name}")
        files["app/" + name] = text_file(ROOT / name)
    version = json.loads(files["app/package.json"])["version"]
    require(re.fullmatch(r"[0-9]+\.[0-9]+\.[0-9]+(?:[-+][a-zA-Z0-9.-]+)?", version), "Invalid version")
    for name in ["README.md", "LICENSE", "LICENSE.md", "NOTICE", "NOTICE.md"]:
        if name == "README.md" or (ROOT / name).is_file():
            files[name] = text_file(ROOT / name)
    return version, files


def binary(target):
    return "runtime/node.exe" if target == "windows-x64" else "runtime/node"


def launcher(target):
    return "Start-Windows.cmd" if target == "windows-x64" else "Start-macOS.command"


def archive(target):
    return f"node-v{NODE}-" + TARGETS[target]["asset"]


def mode(path, target):
    return 0o755 if path in (binary(target), launcher(target)) else 0o644


def bundle_name(version, target):
    return f"Orbit-{version}-{target}"


def extras(target, version):
    windows = target == "windows-x64"
    platform = {
        "windows-x64": "Windows x64（建议 Windows 11）",
        "macos-arm64": "Apple 芯片 Mac（macOS 13.5 起）",
        "macos-x64": "Intel 芯片 Mac（macOS 13.5 起）",
    }[target]
    start = launcher(target)
    script = text_file(HERE / start)
    note = f"""Orbit {version}   ·   {platform}

1. 使用系统解压工具完整解压 ZIP，保留 app 和 runtime 两个目录。
2. Windows 建议安装官方 Chrome 或 Edge，macOS 另支持 Chromium。这个便携包含 Node.js {NODE}，不必另装 Node 或 npm。
3. 双击 {start}。终端保持打开，管理面板在浏览器中显示。
4. 没有自动打开时，请在本机浏览器打开终端显示的完整链接。链接含本次访问密钥，请勿转发。
5. 首次建议先试用两个空白环境。退出时先关工作环境，再回到终端按 Ctrl+C 停止管理端。

资料默认保存在用户主目录的 .orbit-workspaces，移动或删除便携包不会删除资料。
代理需自行准备。不要把工作环境的浏览器资料与安装包一起分发。
请参阅 README.md 了解完整功能与局限，源码运行说明仅供开发者参考。

Orbit 启动脚本与分发包未经开发者签名或公证。若系统阻止，请停止启动并核实来源，保留系统的安全设置。
Node.js 的完整许可和第三方声明见 runtime/LICENSE.txt，来源和文件摘要见 manifest.json。
"""
    if windows:
        script = script.replace(b"\n", b"\r\n")
        note = note.replace("\n", "\r\n")
    return {start: script, "START-HERE.txt": note.encode("utf-8-sig")}


def metadata(version, target, file_hashes):
    doc = {
        "name": "Orbit", "version": version, "target": target,
        "node": {"version": NODE, "source": BASE + archive(target),
                 "sha256": TARGETS[target]["archive"], "license": "runtime/LICENSE.txt"},
        "files": file_hashes,
    }
    return (json.dumps(doc, indent=2, sort_keys=True) + "\n").encode()
