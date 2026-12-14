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

from portable import ROOT, TARGETS, binary, bundle_name, require, snapshot
from verify import verify_zip


def exercise(folder, node, expected, home):
    env = dict(os.environ, ORBIT_HOME=str(home))
    for key in ("NODE_OPTIONS", "NODE_PATH", "ORBIT_BROWSER"):
        env.pop(key, None)
    with subprocess.Popen(
        [node, str(folder / "server.mjs"), "--no-open"], cwd=folder, env=env,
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
            print("PASS", expected, state["platform"], "loopback, panel, creation, disk and backup")
        finally:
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
            exercise(ROOT, "node", version, temp / "用户 资料")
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
        node=temp / package / binary(args.target)
        exercise(temp/package/"app", str(node), version, temp/"用户 资料")


if __name__=="__main__":
    main()
