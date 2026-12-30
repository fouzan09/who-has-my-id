#!/usr/bin/env python3
"""Run tests/browser.html in headless Chrome. Needs only Python 3 and Chrome (or Chromium/Brave/Edge).

    python3 tests/run_browser.py
"""
import functools
import http.server
import os
import pathlib
import shutil
import subprocess
import sys
import tempfile
import threading

ROOT = pathlib.Path(__file__).resolve().parent.parent
BROWSERS = [
    os.environ.get("CHROME", ""),
    "google-chrome", "chromium", "chromium-browser",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/Applications/Chromium.app/Contents/MacOS/Chromium",
    "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser",
]

report = []
done = threading.Event()


class Handler(http.server.SimpleHTTPRequestHandler):
    def do_POST(self):
        body = self.rfile.read(int(self.headers.get("Content-Length", 0))).decode()
        self.send_response(204)
        self.end_headers()
        if self.path == "/report":
            report.append(body)
            done.set()

    def log_message(self, *args):
        pass


def main():
    browser = next((shutil.which(b) for b in BROWSERS if b and shutil.which(b)), None)
    if not browser:
        sys.exit("No Chrome-like browser found. Set CHROME=/path/to/browser.")
    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(Handler, directory=str(ROOT)))
    threading.Thread(target=server.serve_forever, daemon=True).start()
    profile = tempfile.mkdtemp(prefix="who-has-my-id-")
    chrome = subprocess.Popen(
        [browser, "--headless=new", "--user-data-dir=" + profile, "--no-first-run", "--no-default-browser-check",
         "--disable-gpu", "--window-size=1280,900", *(["--no-sandbox"] if os.environ.get("CI") else []),
         "http://127.0.0.1:%d/tests/browser.html?report" % server.server_port],
        stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    finished = done.wait(60)
    chrome.terminate()
    try:
        chrome.wait(10)
    except subprocess.TimeoutExpired:
        chrome.kill()
        chrome.wait()
    shutil.rmtree(profile, ignore_errors=True)  # Chrome's helpers can still be writing as they exit
    if not finished:
        sys.exit("The tests did not finish within a minute.")
    print(report[0])
    sys.exit(0 if " 0 failed" in report[0] else 1)


if __name__ == "__main__":
    main()
