# -*- coding: utf-8 -*-
r"""
ELIS Windows 11 Desktop Bridge (v2)
Target Directory: C:\windows 11\Elis\elis-—-personal-ai-desktop-assistant
Connects your local Windows 11 laptop (find files, open files, run Python bots, allowlisted commands, apps, power)
to the ELIS AI Control Center.
Run locally: python elis_windows_bridge.py
"""
import json
import os
import subprocess
import sys
import urllib.parse
import webbrowser
from http.server import BaseHTTPRequestHandler, HTTPServer

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")

TARGET_DIR = os.path.abspath("C:\\windows 11\\Elis\\elis-—-personal-ai-desktop-assistant")
USER_HOME = os.path.abspath(os.path.expanduser("~"))
ALLOWED_ROOTS = [
    p for p in [
        TARGET_DIR,
        os.path.join(USER_HOME, "Desktop"),
        os.path.join(USER_HOME, "Documents"),
        os.path.join(USER_HOME, "Downloads"),
        USER_HOME,
    ] if p and os.path.exists(p)
]

ALLOWLIST_APPS = {
    "notepad": "notepad.exe",
    "calculator": "calc.exe",
    "explorer": "explorer.exe",
    "chrome": "chrome.exe",
    "vscode": "code",
    "terminal": "wt.exe",
    "excel": "excel.exe",
}

ALLOWLIST_URL_HOSTS = {
    "accounts.google.com",
    "myaccount.google.com",
}

SAFE_COMMANDS = {
    "whoami": ["whoami"],
    "ipconfig": ["ipconfig"],
    "systeminfo": ["systeminfo"],
    "tasklist": ["tasklist"],
    "where": ["where"],
    "ping": ["ping"],
    "netstat": ["netstat"],
    "python": [sys.executable],
    "pip": [sys.executable, "-m", "pip"],
    "node": ["node"],
    "git": ["git"],
}

SKIP_DIRS = {"node_modules", ".git", "__pycache__", "AppData", ".venv", "venv", "dist"}

def is_safe_user_path(raw_path):
    if not raw_path:
        return None
    resolved = os.path.abspath(os.path.expanduser(str(raw_path).strip()))
    for root in ALLOWED_ROOTS:
        root_norm = os.path.normcase(os.path.abspath(root))
        res_norm = os.path.normcase(resolved)
        if res_norm == root_norm or res_norm.startswith(root_norm + os.sep):
            return resolved
    return None

class ElisBridgeHandler(BaseHTTPRequestHandler):
    def _send(self, code, data):
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Access-Control-Allow-Origin", "*")
        self.end_headers()
        self.wfile.write(json.dumps(data).encode("utf-8"))

    def do_GET(self):
        return self._send(200, {
            "status": "online",
            "port": int(os.environ.get("ELIS_BRIDGE_PORT", "8765")),
            "targetDir": TARGET_DIR,
            "allowlistApps": list(ALLOWLIST_APPS.keys()),
            "safeCommands": sorted(list(SAFE_COMMANDS.keys())),
            "allowlistUrlHosts": sorted(list(ALLOWLIST_URL_HOSTS)),
        })

    def do_POST(self):
        length = int(self.headers.get("Content-Length", "0"))
        body = json.loads(self.rfile.read(length) or "{}")
        action = body.get("action")
        approved = body.get("approved", False)

        if not approved:
            return self._send(403, {"error": "Explicit user approval required before local execution."})

        if action == "find_files":
            query = str(body.get("query", "")).strip().lower()
            ext_filter = str(body.get("ext", "")).strip().lower()
            if ext_filter and not ext_filter.startswith("."):
                ext_filter = "." + ext_filter
            search_roots = []
            custom_dir = is_safe_user_path(body.get("folder"))
            if custom_dir and os.path.isdir(custom_dir):
                search_roots = [custom_dir]
            else:
                search_roots = ALLOWED_ROOTS[:4]

            matches = []
            seen = set()
            for root in search_roots:
                for cur_root, dirs, files in os.walk(root):
                    dirs[:] = [d for d in dirs if d not in SKIP_DIRS]
                    for fname in files:
                        if ext_filter and not fname.lower().endswith(ext_filter):
                            continue
                        fpath = os.path.join(cur_root, fname)
                        if query and query not in fname.lower() and query not in fpath.lower():
                            continue
                        norm = os.path.normcase(fpath)
                        if norm in seen:
                            continue
                        seen.add(norm)
                        try:
                            size = os.path.getsize(fpath)
                        except OSError:
                            size = 0
                        matches.append({"name": fname, "path": fpath, "size": size})
                        if len(matches) >= 40:
                            return self._send(200, {"status": "ok", "matches": matches, "truncated": True})
            return self._send(200, {"status": "ok", "matches": matches, "truncated": False})

        if action == "open_file":
            resolved = is_safe_user_path(body.get("path"))
            if not resolved or not os.path.exists(resolved):
                return self._send(400, {"error": "File/folder not found inside allowed user directories."})
            if sys.platform.startswith("win"):
                os.startfile(resolved)
            else:
                subprocess.Popen(["xdg-open", resolved], shell=False)
            return self._send(200, {"status": "opened_file", "path": resolved})

        if action == "run_python_bot":
            resolved = is_safe_user_path(body.get("path"))
            if not resolved or not os.path.isfile(resolved) or not resolved.lower().endswith(".py"):
                return self._send(400, {"error": "Valid .py script inside user directories required."})
            extra_args = [str(a) for a in (body.get("args") or [])][:10]
            background = bool(body.get("background", False))
            cmd = [sys.executable, resolved] + extra_args
            work_dir = os.path.dirname(resolved)
            if background:
                proc = subprocess.Popen(cmd, cwd=work_dir, shell=False)
                return self._send(200, {"status": "bot_started_background", "pid": proc.pid, "path": resolved})
            res = subprocess.run(cmd, cwd=work_dir, shell=False, capture_output=True, text=True, timeout=25)
            return self._send(200, {
                "status": "bot_completed",
                "exitCode": res.returncode,
                "stdout": (res.stdout or "")[:6000],
                "stderr": (res.stderr or "")[:3000],
                "path": resolved,
            })

        if action == "run_command":
            cmd_name = str(body.get("command", "")).strip().lower()
            work_dir = is_safe_user_path(body.get("cwd")) or (TARGET_DIR if os.path.isdir(TARGET_DIR) else USER_HOME)
            if cmd_name == "dir":
                items = []
                for entry in os.scandir(work_dir):
                    kind = "<DIR>" if entry.is_dir() else f"{entry.stat().st_size} B"
                    items.append(f"{kind:>12}  {entry.name}")
                return self._send(200, {
                    "status": "command_completed",
                    "command": "dir",
                    "exitCode": 0,
                    "stdout": "\n".join(items[:200]),
                    "stderr": "",
                })
            base_cmd = SAFE_COMMANDS.get(cmd_name)
            if not base_cmd:
                return self._send(400, {"error": f"Command '{cmd_name}' is not in SAFE_COMMANDS allowlist."})
            extra_args = [str(a) for a in (body.get("args") or [])][:10]
            res = subprocess.run(base_cmd + extra_args, cwd=work_dir, shell=False, capture_output=True, text=True, timeout=20)
            return self._send(200, {
                "status": "command_completed",
                "command": cmd_name,
                "exitCode": res.returncode,
                "stdout": (res.stdout or "")[:6000],
                "stderr": (res.stderr or "")[:3000],
            })

        if action == "open_app":
            app_key = str(body.get("app", "")).lower()
            exe = ALLOWLIST_APPS.get(app_key)
            if not exe:
                return self._send(400, {"error": f"App '{app_key}' is not in ALLOWLIST_APPS."})
            subprocess.Popen([exe], shell=False)
            return self._send(200, {"status": "opened", "app": app_key})

        if action == "close_app":
            app_key = str(body.get("app", "")).lower()
            exe = ALLOWLIST_APPS.get(app_key)
            if not exe:
                return self._send(400, {"error": f"App '{app_key}' is not in ALLOWLIST_APPS."})
            subprocess.run(["taskkill", "/IM", exe, "/F"], check=False)
            return self._send(200, {"status": "closed", "app": app_key})

        if action == "open_url":
            url = str(body.get("url", "")).strip()
            parsed = urllib.parse.urlparse(url)
            if parsed.scheme != "https" or parsed.hostname not in ALLOWLIST_URL_HOSTS:
                return self._send(400, {"error": "URL host not in allowlisted Google domains."})
            webbrowser.open(url)
            return self._send(200, {"status": "opened_url", "url": url})

        if action == "save_report_files":
            reports_dir = os.path.join(USER_HOME, "Desktop", "mIT_Reports")
            os.makedirs(reports_dir, exist_ok=True)
            saved = []
            for item in (body.get("files") or [])[:40]:
                raw_name = os.path.basename(str(item.get("filename", "")).strip())
                safe_name = "".join(ch if (ch.isalnum() or ch in "._-") else "_" for ch in raw_name)
                if not safe_name or safe_name in (".", ".."):
                    continue
                target_file = os.path.join(reports_dir, safe_name)
                with open(target_file, "w", encoding="utf-8", newline="") as fh:
                    fh.write(str(item.get("content", "")))
                saved.append({"filename": safe_name, "path": target_file, "size": os.path.getsize(target_file)})
            return self._send(200, {"status": "saved_reports", "folder": reports_dir, "files": saved})

        if action == "list_desktop_reports":
            reports_dir = os.path.join(USER_HOME, "Desktop", "mIT_Reports")
            os.makedirs(reports_dir, exist_ok=True)
            files = []
            for entry in os.scandir(reports_dir):
                if entry.is_file():
                    st = entry.stat()
                    files.append({
                        "filename": entry.name,
                        "path": entry.path,
                        "size": st.st_size,
                        "modifiedAt": st.st_mtime,
                    })
            files.sort(key=lambda x: x["modifiedAt"], reverse=True)
            return self._send(200, {"status": "ok", "folder": reports_dir, "files": files[:100]})

        if action == "open_desktop_reports_folder":
            reports_dir = os.path.join(USER_HOME, "Desktop", "mIT_Reports")
            os.makedirs(reports_dir, exist_ok=True)
            if sys.platform.startswith("win"):
                os.startfile(reports_dir)
            else:
                subprocess.Popen(["xdg-open", reports_dir], shell=False)
            return self._send(200, {"status": "opened_folder", "folder": reports_dir})

        if action == "power":
            mode = body.get("mode")
            if mode == "shutdown":
                subprocess.run(["shutdown", "/s", "/t", "10"], check=False)
            elif mode == "restart":
                subprocess.run(["shutdown", "/r", "/t", "10"], check=False)
            elif mode == "sleep":
                subprocess.run(["rundll32.exe", "powrprof.dll,SetSuspendState", "0,1,0"], check=False)
            else:
                return self._send(400, {"error": "Unsupported power mode."})
            return self._send(200, {"status": "scheduled", "mode": mode})

        return self._send(404, {"error": "Unknown action"})

if __name__ == "__main__":
    port = int(os.environ.get("ELIS_BRIDGE_PORT", "8765"))
    print(f"ELIS Windows Bridge listening on http://127.0.0.1:{port} (folder: {TARGET_DIR})")
    HTTPServer(("127.0.0.1", port), ElisBridgeHandler).serve_forever()
