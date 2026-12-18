"""Test the built Node runtime on its actual operating system, without opening a user browser."""
import argparse
import json
import os
import platform
import queue
import re
import subprocess
import sys
import tempfile
import threading
import urllib.request
import zipfile
from pathlib import Path

from portable import ROOT, TARGETS, binary, bundle_name, launcher, require, sha_file, snapshot
from verify import verify_zip


def exercise(folder, command, expected, home, *, windows_launcher=False):
    env = dict(os.environ, ORBIT_HOME=str(home))
    for key in ("NODE_OPTIONS", "NODE_PATH", "ORBIT_BROWSER"):
        env.pop(key, None)
    with subprocess.Popen(
        command, cwd=folder, env=env,
        stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, encoding="utf-8",
    ) as proc:
        try:
            lines = queue.Queue()
            def watch():
                for line in proc.stdout:
                    if line.strip().startswith("http://127.0.0.1:"):
                        lines.put(line.strip())
                        return
            threading.Thread(target=watch, daemon=True).start()
            link = lines.get(timeout=20)
            require(re.fullmatch(r"http://127\.0\.0\.1:\d+/#\w{64}", link), "Bad local URL")
            origin, key = link.split("/#")
            opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
            def api(**body):
                request = urllib.request.Request(origin+"/api", json.dumps(body).encode(), {
                    "Authorization":"Bearer "+key, "Origin":origin, "Content-Type":"application/json"})
                with opener.open(request, timeout=12) as res:
                    return json.load(res)
            with opener.open(origin, timeout=12) as res:
                require(b"Orbit" in res.read(), "Panel unavailable")
            state = api(op="state")
            require(state["version"] == expected and not state["profiles"], "Wrong initial app state")
            created = api(op="save", rev=state["rev"], name="Test", group="QA", route="", urls=[], count=2)
            require(len(created["profiles"]) == 2, "Failed to create profiles")
            backup = api(op="exportConfig",rev=created["rev"])["backup"]
            require(len(backup["profiles"]) == 2, "Failed to back up")
            require((home / "orbit.json").is_file(), "Data folder not respected")
            source = dict(scheme="http", text="QA 127.0.0.1:7890\n\n127.0.0.1:7890")
            plan = api(op="previewRoutes", rev=created["rev"], **source)
            require(plan["added"] == 1 and plan["items"][1]["line"] == 3, "Bad route preview")
            added = api(op="import", rev=created["rev"], **source)
            ids = [p["id"] for p in created["profiles"]]
            bound = api(op="bind", rev=added["rev"], ids=ids, route=added["routes"][0]["id"])
            preview = api(op="previewRecovery", rev=bound["rev"])
            require(preview["system"] == 2, "Missing system network warning")
            undone = api(op="recover", rev=bound["rev"], confirmSystem=True)
            require(undone["profiles"] == created["profiles"], "Unexpected state after undo")
            redone = api(op="recover", rev=undone["rev"])
            require(redone["profiles"] == bound["profiles"], "Unexpected state after redo")
            print("PASS", expected, state["platform"], "loopback, panel, creation, disk, backup, proxy preview, undo and redo")
        finally:
            if windows_launcher and proc.poll() is None:
                # cmd.exe waits for Node. Terminate only the tree of our test shell,
                # which still has a live process handle and no user browser.
                taskkill = Path(os.environ["SystemRoot"]) / "System32" / "taskkill.exe"
                subprocess.run([str(taskkill), "/PID", str(proc.pid), "/T", "/F"],
                               check=True, timeout=12, stdout=subprocess.DEVNULL)
            else:
                proc.terminate()
            try:
                proc.wait(timeout=8)
            except subprocess.TimeoutExpired:
                proc.kill()
                proc.wait()


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--source",action="store_true",help="check the host Node executable and checkout")
    parser.add_argument("--target",choices=TARGETS)
    args=parser.parse_args()
    version, files = snapshot()
    with tempfile.TemporaryDirectory(prefix="Orbit 测试 ") as tmp:
        temp=Path(tmp)
        if args.source:
            exercise(ROOT, ["node", "server.mjs", "--no-open"], version, temp / "用户 资料")
            return
        host = {"win32":"windows", "darwin":"macos"}.get(sys.platform,"other")
        machine = {"x86_64":"x64","amd64":"x64","arm64":"arm64"}.get(platform.machine().lower(),"other")
        require(args.target == host+"-"+machine, "Select native --target or use --source on this host")
        package = bundle_name(version,args.target)
        path=ROOT/"dist"/(package+".zip")
        verify_zip(path,version,args.target,files)
        if host=="macos":
            subprocess.run(["/usr/bin/ditto","-x","-k",str(path),str(temp)],check=True)
        else:
            with zipfile.ZipFile(path) as archive:
                archive.extractall(temp)
        root = temp / package
        node = root / binary(args.target)
        exercise(root / "app", [str(node), "server.mjs", "--no-open"], version, temp / "用户 资料")
        start = launcher(args.target)
        if host == "windows":
            shell = Path(os.environ["SystemRoot"]) / "System32" / "cmd.exe"
            command = [str(shell), "/d", "/v:off", "/c", ".\\" + start, "--no-open"]
        else:
            command = [str(root / start), "--no-open"]
        exercise(root, command, version, temp / "启动 脚本", windows_launcher=host == "windows")
        print(f"PASS launcher {start} --no-open | SHA256 {sha_file(path)}  {path.name}")


if __name__=="__main__":
    main()
