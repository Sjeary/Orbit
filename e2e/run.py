"""Run Orbit's offline UI acceptance suite on a temporary, isolated data store."""

import argparse
import json
import os
import queue
import re
import subprocess
import sys
import tempfile
import threading
import time
import traceback
from contextlib import contextmanager
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile

from playwright.sync_api import sync_playwright

from scenarios import Workflows

ROOT = Path(__file__).resolve().parents[1]


@contextmanager
def fixture(home):
    env = {**os.environ, "ORBIT_HOME": str(home)}
    env.pop("ORBIT_BROWSER", None)
    with subprocess.Popen(
        ["node", "e2e/fixture.mjs"],
        cwd=ROOT,
        env=env,
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        encoding="utf-8",
    ) as child:
        try:
            ready = queue.Queue()
            threading.Thread(
                target=lambda: ready.put(child.stdout.readline().strip()), daemon=True
            ).start()
            url = ready.get(timeout=20)
            if not re.fullmatch(r"http://127\.0\.0\.1:\d+/#[-_A-Za-z0-9]{20,}", url):
                raise RuntimeError("The isolated management endpoint did not start")
            yield url
        finally:
            child.stdin.close()
            try:
                child.wait(timeout=5)
            except subprocess.TimeoutExpired:
                child.terminate()
                child.wait(timeout=5)


def sanitized_trace(source, output, secret, home):
    # Even when recording starts after login, subsequent calls carry a bearer token.
    # Do not place an unredacted trace in a directory that CI may upload.
    replacements = [(secret.encode(), b"REMOVED")]
    for folder, label in [
        (home, "TEST_HOME"),
        (ROOT, "PROJECT"),
        (Path.home(), "USER_HOME"),
        (Path(sys.prefix).resolve(), "PYTHON"),
    ]:
        for path in (str(folder), folder.as_posix(), folder.as_uri()):
            replacements.append((json.dumps(path)[1:-1].encode(), label.encode()))
            replacements.append((path.encode(), label.encode()))
    with ZipFile(source) as raw, ZipFile(output, "w", compression=ZIP_DEFLATED) as clean:
        for entry in raw.namelist():
            data = raw.read(entry)
            if not data.startswith((b"\x89PNG", b"\xff\xd8\xff")):
                for pattern, replacement in replacements:
                    data = data.replace(pattern, replacement)
            if secret.encode() in data:
                raise ValueError("Refusing to export unredacted test artifacts")
            clean.writestr(entry, data)


def run(output):
    output.mkdir(parents=True, exist_ok=True)
    report = {"platform": sys.platform, "passed": False, "steps": []}
    start = time.monotonic()
    try:
        with tempfile.TemporaryDirectory(prefix="orbit-e2e-") as tmp, fixture(Path(tmp).resolve()) as url:
            home = Path(tmp).resolve()
            origin, secret = url.split("/#", 1)
            with sync_playwright() as playwright:
                browser = playwright.chromium.launch(
                    executable_path=os.getenv("ORBIT_TEST_CHROME") or None,
                    args=["--disable-background-networking", "--disable-gpu"],
                )
                context = browser.new_context(
                    viewport={"width": 1440, "height": 940},
                    accept_downloads=True,
                    service_workers="block",
                    locale="zh-CN",
                )
                report["chromium"] = browser.version
                # Use a fresh browser context and allow only the manager's loopback origin.
                blocked = []
                errors = []

                def local_only(route):
                    if route.request.url.startswith(origin + "/"):
                        route.continue_()
                    else:
                        blocked.append(route.request.resource_type)
                        route.abort()

                context.route("**/*", local_only)
                page = context.new_page()
                page.on("pageerror", lambda e: errors.append(str(e)))
                page.set_default_timeout(12000)
                tracing = False
                try:
                    page.goto(url)
                    page.wait_for_url(origin + "/")
                    context.tracing.start(screenshots=True, snapshots=True, sources=False)
                    tracing = True
                    Workflows(page, home, output, report).run()
                    if errors or blocked:
                        raise AssertionError(f"Page errors {errors}, external requests {blocked}")
                except Exception:
                    if not page.is_closed():
                        page.screenshot(path=output / "failure.png", timeout=5000)
                    detail = traceback.format_exc().replace(secret, "[removed]")
                    raise RuntimeError(detail) from None
                finally:
                    if tracing:
                        path = home / "private-trace.zip"
                        context.tracing.stop(path=path)
                        sanitized_trace(path, output / "trace.zip", secret, home)
                    context.close()
                    browser.close()
        report["passed"] = True
    finally:
        report["elapsedSeconds"] = round(time.monotonic() - start, 2)
        (output / "report.json").write_text(
            json.dumps(report, indent=2, ensure_ascii=False) + "\n", encoding="utf-8"
        )
    print(f"PASS: {len(report['steps'])} workflows, {report['elapsedSeconds']}s")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--artifacts", type=Path, default=ROOT / "artifacts" / "e2e")
    args = parser.parse_args()
    if not __debug__:
        raise SystemExit("Do not disable assertions when running UI acceptance tests")
    run(args.artifacts.resolve())
