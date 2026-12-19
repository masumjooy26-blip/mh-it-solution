#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
MH.it — Standalone Desktop GUI Suite (Bulk SMTP Checker + Text/IMAP Contact Extractor)
- Double-click run_mh_it.bat to launch directly on Windows.
- Tab 1: Bulk SMTP Checker (supports both 4-col host|username|password|from and
  3-col host|username|password, tries 587 STARTTLS -> 465 SSL -> 2525 STARTTLS,
  Dry-Run, parallel workers, rate limit, live table, incremental CSV + TXT auto-save).
- Tab 2: Email & Contact Extractor:
    Mode A: Direct IMAP Inbox / Sent Contact Extractor (Email|Password or imap_host|Email|Password)
            with dedicated live Account Login Status Table + Valid IMAP export.
    Mode B: Extract unique Emails, Phones, and Name|Email pairs from pasted text or files.
"""

import csv
import email
import imaplib
import math
import os
import re
import smtplib
import socket
import ssl
import subprocess
import sys
import threading
import time
import tkinter as tk
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime
from email.header import decode_header
from email.message import EmailMessage
from email.utils import formatdate, getaddresses, make_msgid
from pathlib import Path
from threading import Lock
from tkinter import filedialog, messagebox, ttk
from typing import Any, Dict, List, Optional, Set, Tuple

# Ensure UTF-8 console streams on Windows (prevents cp1252 UnicodeEncodeError)
for _stream_name in ("stdout", "stderr"):
    _stream = getattr(sys, _stream_name, None)
    if _stream is not None and hasattr(_stream, "reconfigure"):
        try:
            _stream.reconfigure(encoding="utf-8", errors="replace")
        except Exception:
            pass

# ---------- Configuration ----------
APP_TITLE = "MH.it — Bulk SMTP Checker & IMAP Contact Extractor"
DEFAULT_TIMEOUT = 12
DEFAULT_TO = "yourmail@mail.com"
FIXED_SUBJECT = "MH.it SMTP TEST"
FIXED_BODY = "This is an automated SMTP test message from MH.it."
MAX_TREE_ROWS = 2500          # Keep GUI fast on huge lists while saving 100% of rows to disk
MAX_TEXT_PREVIEW_CHARS = 500_000  # Prevent tk.Text UI freeze on multi-MB file imports

# Precompiled regex patterns for Contact Extractor
EMAIL_REGEX = re.compile(r"[a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,}")
NAMED_EMAIL_REGEX = re.compile(
    r'["\']?([A-Za-z][A-Za-z0-9 ._\-\']{1,60})["\']?\s*<\s*([a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,})\s*>'
)
PHONE_REGEX = re.compile(r"(?<!\d)(?:\+?\d{1,3}[\s.\-]?)?(?:\(?\d{2,4}\)?[\s.\-]?)\d{3,4}[\s.\-]?\d{3,4}(?!\d)")

KNOWN_IMAP_HOSTS: Dict[str, str] = {
    "gmail.com": "imap.gmail.com",
    "googlemail.com": "imap.gmail.com",
    "outlook.com": "outlook.office365.com",
    "hotmail.com": "outlook.office365.com",
    "live.com": "outlook.office365.com",
    "msn.com": "outlook.office365.com",
    "yahoo.com": "imap.mail.yahoo.com",
    "ymail.com": "imap.mail.yahoo.com",
    "zoho.com": "imap.zoho.com",
    "zohomail.com": "imap.zoho.com",
    "yandex.com": "imap.yandex.com",
    "yandex.ru": "imap.yandex.ru",
    "icloud.com": "imap.mail.me.com",
    "me.com": "imap.mail.me.com",
    "aol.com": "imap.aol.com",
    "gmx.com": "imap.gmx.com",
    "gmx.net": "imap.gmx.net",
    "mail.ru": "imap.mail.ru",
}


def _resolve_base_dir() -> Path:
    """Resolve persistent app directory for both script and PyInstaller .exe builds."""
    if getattr(sys, "frozen", False):
        candidate = Path(sys.executable).resolve().parent
    else:
        candidate = Path(__file__).resolve().parent

    try:
        test_dir = candidate / "results"
        test_dir.mkdir(parents=True, exist_ok=True)
        probe = test_dir / ".write_probe"
        probe.write_text("ok", encoding="utf-8")
        probe.unlink(missing_ok=True)
        return candidate
    except OSError:
        fallback = Path.home() / "MH_it_SMTP_Checker"
        (fallback / "results").mkdir(parents=True, exist_ok=True)
        return fallback


BASE_DIR = _resolve_base_dir()
INPUT_FILE_PATH = BASE_DIR / "smtp_input.txt"
DESKTOP_DIR = Path.home() / "Desktop"
RESULTS_DIR = (DESKTOP_DIR / "mIT_Reports") if DESKTOP_DIR.exists() else (BASE_DIR / "results")
try:
    RESULTS_DIR.mkdir(parents=True, exist_ok=True)
except OSError:
    BASE_DIR = Path.home() / "MH_it_SMTP_Checker"
    INPUT_FILE_PATH = BASE_DIR / "smtp_input.txt"
    RESULTS_DIR = BASE_DIR / "results"
    RESULTS_DIR.mkdir(parents=True, exist_ok=True)
# -----------------------------------


def _csv_safe(val: Any) -> str:
    """Prevent Excel formula injection when exporting untrusted names/errors to CSV."""
    s = "" if val is None else str(val)
    if s and s[0] in ("=", "+", "-", "@", "\t", "\r"):
        return "'" + s
    return s


class RateLimiter:
    """Thread-safe global rate limiter: max N operations per second."""

    def __init__(self, rate: float):
        valid_rate = float(rate) if (rate and math.isfinite(rate) and rate > 0) else 0.0
        self.rate = valid_rate
        self.lock = Lock()
        self._next = 0.0
        self._interval = 1.0 / self.rate if self.rate > 0 else 0.0

    def acquire(self, stop_event: Optional[threading.Event] = None):
        if self.rate <= 0:
            return
        with self.lock:
            now = time.monotonic()
            if self._next <= now:
                self._next = now + self._interval
                return
            sleep_for = self._next - now
            self._next += self._interval

        if stop_event is not None:
            stop_event.wait(timeout=sleep_for)
        else:
            time.sleep(sleep_for)


def parse_line(line: str) -> Optional[Tuple[str, str, str, str]]:
    """
    Parse SMTP line tolerant to '|' in the password.
    Supports:
      - 4+ columns: host|username|password|from
      - 3 columns:  host|username|password (uses username as mail_from if it contains '@')
    """
    if not line:
        return None
    s = line.strip()
    if not s or s.startswith("#"):
        return None
    parts = s.split("|")
    if len(parts) < 3:
        return None

    raw_host = parts[0].strip()
    if ":" in raw_host and not raw_host.startswith("["):
        raw_host = raw_host.split(":", 1)[0].strip()

    host = raw_host
    username = parts[1].strip()

    if len(parts) == 3:
        password = parts[2]
        mail_from = username if "@" in username else ""
    else:
        mail_from = parts[-1].strip()
        password = "|".join(parts[2:-1])

    if not (host and username and password and mail_from):
        return None
    if "@" not in mail_from:
        return None
    return host, username, password, mail_from


def build_message(mail_from: str, mail_to: str) -> EmailMessage:
    msg = EmailMessage()
    msg["Subject"] = FIXED_SUBJECT
    msg["From"] = mail_from
    msg["To"] = mail_to
    msg["Date"] = formatdate(localtime=True)
    msg["Message-ID"] = make_msgid()
    msg.set_content(FIXED_BODY)
    return msg


def try_send_starttls(
    host: str,
    username: str,
    password: str,
    mail_from: str,
    mail_to: str,
    timeout: int,
    msg: Optional[EmailMessage],
    dry_run: bool,
    port: int = 587,
):
    context = ssl.create_default_context()
    with smtplib.SMTP(host=host, port=port, local_hostname="localhost", timeout=timeout) as smtp:
        smtp.ehlo("localhost")
        smtp.starttls(context=context)
        smtp.ehlo("localhost")
        smtp.login(username, password)
        if not dry_run and msg is not None:
            smtp.send_message(msg, from_addr=mail_from, to_addrs=[mail_to])


def try_send_ssl(
    host: str,
    username: str,
    password: str,
    mail_from: str,
    mail_to: str,
    timeout: int,
    msg: Optional[EmailMessage],
    dry_run: bool,
):
    context = ssl.create_default_context()
    with smtplib.SMTP_SSL(
        host=host, port=465, local_hostname="localhost", timeout=timeout, context=context
    ) as smtp:
        smtp.ehlo("localhost")
        smtp.login(username, password)
        if not dry_run and msg is not None:
            smtp.send_message(msg, from_addr=mail_from, to_addrs=[mail_to])


def test_smtp_entry(
    host: str,
    username: str,
    password: str,
    mail_from: str,
    mail_to: str,
    timeout: int,
    dry_run: bool,
) -> Tuple[bool, Optional[int], str]:
    """Return (success, used_port_or_None, error_message). Tries 587 -> 465 -> 2525."""
    try:
        msg = None if dry_run else build_message(mail_from, mail_to)
    except Exception as e:
        return False, None, f"Message build error: {e}"

    net_errors = (
        smtplib.SMTPException,
        socket.timeout,
        TimeoutError,
        ConnectionRefusedError,
        ssl.SSLError,
        OSError,
        ValueError,
    )

    try:
        try:
            try_send_starttls(host, username, password, mail_from, mail_to, timeout, msg, dry_run, port=587)
            return True, 587, ""
        except smtplib.SMTPAuthenticationError as e:
            return False, 587, f"Authentication error: {e}"
        except UnicodeError as e:
            return False, 587, f"Encoding error in credentials/headers: {e}"
        except net_errors as e587:
            try:
                try_send_ssl(host, username, password, mail_from, mail_to, timeout, msg, dry_run)
                return True, 465, ""
            except smtplib.SMTPAuthenticationError as e465:
                return False, 465, f"Authentication error: {e465}"
            except UnicodeError as e465:
                return False, 465, f"Encoding error in credentials/headers: {e465}"
            except net_errors as e465:
                try:
                    try_send_starttls(host, username, password, mail_from, mail_to, timeout, msg, dry_run, port=2525)
                    return True, 2525, ""
                except smtplib.SMTPAuthenticationError as e2525:
                    return False, 2525, f"Authentication error: {e2525}"
                except Exception as e2525:
                    return False, None, f"587: {e587} | 465: {e465} | 2525: {e2525}"
    except Exception as e:
        return False, None, f"Unexpected error: {e}"


# =============================================================================
# CONTACT EXTRACTOR HELPERS (TEXT + IMAP)
# =============================================================================
def _decode_mime_words(raw_val: Any) -> str:
    if not raw_val:
        return ""
    raw_str = str(raw_val)
    out_parts: List[str] = []
    try:
        for chunk, enc in decode_header(raw_str):
            if isinstance(chunk, bytes):
                out_parts.append(chunk.decode(enc or "utf-8", errors="replace"))
            else:
                out_parts.append(str(chunk))
    except Exception:
        return raw_str
    return " ".join("".join(out_parts).split())


def extract_contacts_from_text(
    raw_text: str,
    domain_filter: str = "",
    lowercase_emails: bool = True,
) -> Tuple[List[str], List[str], List[Tuple[str, str]]]:
    """Extract deduplicated emails, phone numbers, and (email, display_name) pairs."""
    filter_clean = domain_filter.strip().lower().lstrip("@")

    named_map: Dict[str, str] = {}
    for name_raw, email_raw in NAMED_EMAIL_REGEX.findall(raw_text):
        em = email_raw.strip().lower() if lowercase_emails else email_raw.strip()
        nm = " ".join(name_raw.strip().split())
        if filter_clean and filter_clean not in em.lower().split("@")[-1]:
            continue
        if em not in named_map and nm:
            named_map[em] = nm

    seen_emails: Set[str] = set()
    emails: List[str] = []
    for match in EMAIL_REGEX.findall(raw_text):
        em = match.strip().lower() if lowercase_emails else match.strip()
        domain_part = em.lower().split("@")[-1]
        if filter_clean and filter_clean not in domain_part:
            continue
        if em not in seen_emails:
            seen_emails.add(em)
            emails.append(em)

    seen_phones: Set[str] = set()
    phones: List[str] = []
    for match in PHONE_REGEX.findall(raw_text):
        cleaned = " ".join(match.strip().split())
        digits_only = re.sub(r"\D", "", cleaned)
        if 8 <= len(digits_only) <= 15 and digits_only not in seen_phones:
            seen_phones.add(digits_only)
            phones.append(cleaned)

    pairs: List[Tuple[str, str]] = [(em, named_map.get(em, "")) for em in emails]
    return emails, phones, pairs


def parse_imap_line(line: str) -> Optional[Tuple[Optional[str], str, str]]:
    """
    Accepts:
      - email|password
      - imap_host|email|password
      - email:password (if no '|' present)
    Returns (custom_host_or_None, email_addr, password)
    """
    s = line.strip()
    if not s or s.startswith("#"):
        return None
    if "|" in s:
        parts = s.split("|")
        if len(parts) == 2:
            em, pw = parts[0].strip(), parts[1]
            if "@" in em and pw:
                return None, em, pw
        elif len(parts) >= 3:
            host = parts[0].strip()
            if ":" in host and not host.startswith("["):
                host = host.split(":", 1)[0].strip()
            em = parts[1].strip()
            pw = "|".join(parts[2:])
            if host and "@" in em and pw:
                return host, em, pw
    elif ":" in s:
        em, pw = s.split(":", 1)
        em = em.strip()
        if "@" in em and pw:
            return None, em, pw
    return None


def resolve_imap_candidates(email_addr: str, custom_host: Optional[str]) -> List[str]:
    if custom_host:
        return [custom_host]
    domain = email_addr.split("@", 1)[-1].lower().strip()
    if domain in KNOWN_IMAP_HOSTS:
        return [KNOWN_IMAP_HOSTS[domain]]
    return [f"imap.{domain}", f"mail.{domain}"]


def _parse_imap_list_entry(raw_item: bytes) -> Tuple[str, str]:
    """Extract (flags_upper, mailbox_name) cleanly from an IMAP LIST response line."""
    decoded = raw_item.decode("utf-8", errors="replace").strip()
    flags_upper = ""
    rest = decoded
    if rest.startswith("(") and ")" in rest:
        end_paren = rest.index(")")
        flags_upper = rest[1:end_paren].upper()
        rest = rest[end_paren + 1 :].strip()

    # Strip hierarchy delimiter token (e.g. '"/" ' or 'NIL ')
    if rest.startswith('"'):
        m_delim = re.match(r'^"[^"]*"\s+(.*)$', rest)
        if m_delim:
            rest = m_delim.group(1).strip()
    elif rest.upper().startswith("NIL "):
        rest = rest[4:].strip()

    if rest.startswith('"') and rest.endswith('"') and len(rest) >= 2:
        rest = rest[1:-1]
    return flags_upper, rest


def _discover_imap_folders(mail: imaplib.IMAP4_SSL, mode: str) -> List[str]:
    """Resolve actual mailbox folder names for INBOX, Sent, or Both across Gmail/Outlook/cPanel."""
    selected: List[str] = []
    if mode in ("INBOX", "BOTH"):
        selected.append("INBOX")

    if mode in ("SENT", "BOTH"):
        sent_candidates: List[str] = []
        try:
            typ, folder_list = mail.list()
            if typ == "OK" and folder_list:
                for raw_item in folder_list:
                    if not isinstance(raw_item, bytes) or not raw_item:
                        continue
                    flags_upper, fname = _parse_imap_list_entry(raw_item)
                    if not fname or "\\NOSELECT" in flags_upper:
                        continue
                    if "\\SENT" in flags_upper or fname.lower() in (
                        "sent",
                        "sent items",
                        "sent messages",
                        "[gmail]/sent mail",
                        "inbox.sent",
                    ):
                        if fname not in sent_candidates:
                            sent_candidates.append(fname)
        except Exception:
            pass

        if not sent_candidates:
            sent_candidates = ["[Gmail]/Sent Mail", "Sent", "Sent Items", "INBOX.Sent", "Sent Messages"]

        for cand in sent_candidates[:2]:
            if cand not in selected:
                selected.append(cand)

    return selected


def fetch_imap_account_contacts(
    email_addr: str,
    password: str,
    custom_host: Optional[str],
    folder_mode: str,
    max_msgs_per_folder: int,
    timeout: int,
    domain_filter: str,
    lowercase_emails: bool,
    stop_event: threading.Event,
) -> Tuple[bool, str, str, int, List[Tuple[str, str]]]:
    """
    Connect via IMAP SSL (993), scan headers of INBOX/Sent, and return:
    (success, connected_or_tried_host, status_detail, extracted_count, list_of_(email, display_name))
    """
    candidates = resolve_imap_candidates(email_addr, custom_host)
    mail: Optional[imaplib.IMAP4_SSL] = None
    connected_host = candidates[0] if candidates else "-"
    last_err = "Could not connect"
    ctx = ssl.create_default_context()

    for host in candidates:
        if stop_event.is_set():
            return False, host, "Cancelled", 0, []
        connected_host = host
        try:
            conn = imaplib.IMAP4_SSL(host=host, port=993, ssl_context=ctx, timeout=timeout)
            conn.login(email_addr, password)
            mail = conn
            break
        except imaplib.IMAP4.error as e:
            err_txt = str(e)
            if "AUTHENTICATIONFAILED" in err_txt.upper() or "INVALID" in err_txt.upper() or "LOGIN" in err_txt.upper():
                return False, host, f"Auth failed (Wrong password or IMAP disabled): {err_txt}", 0, []
            last_err = f"IMAP error: {err_txt}"
        except UnicodeError as e:
            return False, host, f"Encoding error in email/password: {e}", 0, []
        except Exception as e:
            last_err = f"Connection failed: {e}"

    if mail is None:
        return False, connected_host, last_err, 0, []

    filter_clean = domain_filter.strip().lower().lstrip("@")
    self_lower = email_addr.strip().lower()
    extracted_map: Dict[str, str] = {}
    scanned_folders: List[str] = []
    total_msgs_scanned = 0
    abort_note = ""

    try:
        folders = _discover_imap_folders(mail, folder_mode)
        for folder in folders:
            if stop_event.is_set() or abort_note:
                break
            try:
                folder_arg = f'"{folder}"' if (" " in folder and not folder.startswith('"')) else folder
                typ, _ = mail.select(folder_arg, readonly=True)
                if typ != "OK":
                    continue
                scanned_folders.append(folder)

                typ_s, msg_data = mail.search(None, "ALL")
                if typ_s != "OK" or not msg_data or not msg_data[0]:
                    continue

                msg_ids = msg_data[0].split()
                if max_msgs_per_folder > 0 and len(msg_ids) > max_msgs_per_folder:
                    msg_ids = msg_ids[-max_msgs_per_folder:]

                chunk_size = 100
                for start_i in range(0, len(msg_ids), chunk_size):
                    if stop_event.is_set():
                        break
                    chunk = msg_ids[start_i : start_i + chunk_size]
                    id_set = b",".join(chunk)
                    typ_f, fetched = mail.fetch(id_set, "(BODY.PEEK[HEADER.FIELDS (FROM TO CC REPLY-TO)])")
                    if typ_f != "OK" or not fetched:
                        continue

                    for item in fetched:
                        if not isinstance(item, tuple) or len(item) < 2:
                            continue
                        raw_hdr_bytes = item[1]
                        if not isinstance(raw_hdr_bytes, bytes):
                            continue
                        total_msgs_scanned += 1
                        hdr_msg = email.message_from_bytes(raw_hdr_bytes)
                        raw_fields = [
                            str(hdr_msg.get("From", "") or ""),
                            str(hdr_msg.get("To", "") or ""),
                            str(hdr_msg.get("Cc", "") or ""),
                            str(hdr_msg.get("Reply-To", "") or ""),
                        ]
                        for disp_name, addr in getaddresses(raw_fields):
                            addr_clean = str(addr).strip()
                            if not addr_clean or "@" not in addr_clean:
                                continue
                            norm_em = addr_clean.lower() if lowercase_emails else addr_clean
                            if norm_em.lower() == self_lower:
                                continue
                            dom = norm_em.lower().split("@")[-1]
                            if filter_clean and filter_clean not in dom:
                                continue
                            clean_name = _decode_mime_words(disp_name)
                            if norm_em not in extracted_map:
                                extracted_map[norm_em] = clean_name
                            elif not extracted_map[norm_em] and clean_name:
                                extracted_map[norm_em] = clean_name
            except imaplib.IMAP4.abort as e:
                abort_note = f" [Disconnected mid-scan: {e}]"
                break
            except Exception:
                continue
    finally:
        try:
            mail.logout()
        except Exception:
            pass

    pairs = [(em, nm) for em, nm in extracted_map.items()]
    folder_summary = ", ".join(scanned_folders) if scanned_folders else "No readable folders"
    detail = f"Login OK | Folders: {folder_summary} | Scanned {total_msgs_scanned} msgs -> {len(pairs)} contacts{abort_note}"
    return True, connected_host, detail, len(pairs), pairs


class MHItDesktopApp:
    def __init__(self, root: tk.Tk):
        self.root = root
        self.root.title(APP_TITLE)
        self.root.geometry("1160x820")
        self.root.minsize(980, 680)
        self.root.configure(bg="#0f172a")

        # SMTP Checker state
        self.running = False
        self.stop_event = threading.Event()
        self.data_lock = Lock()
        self.valid_raw_lines: List[str] = []
        self.fail_raw_lines: List[str] = []
        self.last_results_folder: Path = RESULTS_DIR

        # Contact Extractor state (shared across Text & IMAP modes)
        self.imap_running = False
        self.imap_stop_event = threading.Event()
        self.ext_lock = Lock()
        self.extracted_emails: List[str] = []
        self.extracted_phones: List[str] = []
        self.extracted_pairs: List[Tuple[str, str]] = []
        self._seen_ext_emails: Set[str] = set()
        self.valid_imap_raw_lines: List[str] = []
        self.imap_ok_count: int = 0
        self.imap_fail_count: int = 0
        self._full_ext_raw_buffer: str = ""

        self._setup_styles()
        self._build_ui()
        self._load_initial_file()
        self.root.protocol("WM_DELETE_WINDOW", self._on_close)

    def _setup_styles(self):
        style = ttk.Style()
        try:
            style.theme_use("clam")
        except tk.TclError:
            pass
        style.configure("TFrame", background="#0f172a")
        style.configure("Card.TFrame", background="#1e293b")
        style.configure("TLabel", background="#1e293b", foreground="#e2e8f0", font=("Segoe UI", 10))
        style.configure("Header.TLabel", background="#0f172a", foreground="#38bdf8", font=("Segoe UI", 16, "bold"))
        style.configure("Sub.TLabel", background="#0f172a", foreground="#94a3b8", font=("Segoe UI", 9))
        style.configure("Stat.TLabel", background="#1e293b", foreground="#f8fafc", font=("Segoe UI", 10, "bold"))
        style.configure("TCheckbutton", background="#1e293b", foreground="#e2e8f0", font=("Segoe UI", 10))
        style.configure("TRadiobutton", background="#1e293b", foreground="#e2e8f0", font=("Segoe UI", 9, "bold"))
        style.configure("Green.Horizontal.TProgressbar", troughcolor="#0f172a", background="#22c55e", thickness=14)

        style.configure("TNotebook", background="#0f172a", borderwidth=0)
        style.configure(
            "TNotebook.Tab",
            background="#1e293b",
            foreground="#cbd5e1",
            padding=[16, 8],
            font=("Segoe UI", 10, "bold"),
        )
        style.map(
            "TNotebook.Tab",
            background=[("selected", "#0284c7")],
            foreground=[("selected", "#ffffff")],
        )

        style.configure(
            "Treeview",
            background="#0f172a",
            foreground="#e2e8f0",
            fieldbackground="#0f172a",
            rowheight=23,
            font=("Consolas", 9),
        )
        style.configure(
            "Treeview.Heading",
            background="#1e293b",
            foreground="#38bdf8",
            font=("Segoe UI", 9, "bold"),
        )
        style.map("Treeview", background=[("selected", "#1d4ed8")])

    def _build_ui(self):
        top_bar = ttk.Frame(self.root)
        top_bar.pack(fill="x", padx=16, pady=(12, 4))

        ttk.Label(top_bar, text="MH.it — SMTP Checker & IMAP Contact Extractor", style="Header.TLabel").pack(side="left")
        self.pin_var = tk.BooleanVar(value=False)
        pin_chk = tk.Checkbutton(
            top_bar,
            text="Always On Top (Pin Window)",
            variable=self.pin_var,
            command=self._toggle_pin,
            bg="#0f172a",
            fg="#38bdf8",
            selectcolor="#1e293b",
            activebackground="#0f172a",
            activeforeground="#38bdf8",
            font=("Segoe UI", 9, "bold"),
        )
        pin_chk.pack(side="right")

        ttk.Label(
            self.root,
            text="Standalone Local Desktop Suite | Bulk SMTP Verification (587/465/2525) + IMAP Inbox/Sent & Text Contact Extractor",
            style="Sub.TLabel",
        ).pack(anchor="w", padx=16, pady=(0, 8))

        self.notebook = ttk.Notebook(self.root)
        self.notebook.pack(fill="both", expand=True, padx=16, pady=(0, 14))

        self.smtp_tab = ttk.Frame(self.notebook)
        self.extractor_tab = ttk.Frame(self.notebook)

        self.notebook.add(self.smtp_tab, text="⚡ Bulk SMTP Checker")
        self.notebook.add(self.extractor_tab, text="📇 Email & Contact Extractor (IMAP + Text)")

        self._build_smtp_tab(self.smtp_tab)
        self._build_extractor_tab(self.extractor_tab)

    # =========================================================================
    # TAB 1: BULK SMTP CHECKER
    # =========================================================================
    def _build_smtp_tab(self, parent: ttk.Frame):
        input_card = ttk.Frame(parent, style="Card.TFrame", padding=12)
        input_card.pack(fill="x", pady=(8, 4))

        lbl_row = ttk.Frame(input_card, style="Card.TFrame")
        lbl_row.pack(fill="x")
        ttk.Label(lbl_row, text="SMTP List (Format: host|username|password|from  OR  host|username|password):").pack(
            side="left"
        )
        self.loaded_count_lbl = ttk.Label(lbl_row, text="Lines: 0", style="Stat.TLabel")
        self.loaded_count_lbl.pack(side="right")

        txt_frame = ttk.Frame(input_card, style="Card.TFrame")
        txt_frame.pack(fill="x", pady=(6, 10))
        self.smtp_text = tk.Text(
            txt_frame,
            height=7,
            bg="#0f172a",
            fg="#f8fafc",
            insertbackground="#38bdf8",
            font=("Consolas", 10),
            relief="flat",
            padx=8,
            pady=6,
        )
        self.smtp_text.pack(side="left", fill="x", expand=True)
        self.smtp_text.bind("<KeyRelease>", lambda e: self._update_line_count())

        txt_scroll = ttk.Scrollbar(txt_frame, orient="vertical", command=self.smtp_text.yview)
        txt_scroll.pack(side="right", fill="y")
        self.smtp_text.configure(yscrollcommand=txt_scroll.set)

        ctrl_row = ttk.Frame(input_card, style="Card.TFrame")
        ctrl_row.pack(fill="x", pady=(2, 8))

        ttk.Label(ctrl_row, text="Recipient (--to):").grid(row=0, column=0, sticky="w", padx=(0, 6))
        self.to_entry = tk.Entry(
            ctrl_row, width=26, bg="#0f172a", fg="#fff", insertbackground="#fff", relief="flat", font=("Segoe UI", 10)
        )
        self.to_entry.insert(0, DEFAULT_TO)
        self.to_entry.grid(row=0, column=1, padx=(0, 14), ipady=4)

        ttk.Label(ctrl_row, text="Workers:").grid(row=0, column=2, sticky="w", padx=(0, 6))
        self.workers_var = tk.StringVar(value="8")
        self.workers_spin = tk.Spinbox(
            ctrl_row,
            from_=1,
            to=50,
            width=5,
            textvariable=self.workers_var,
            bg="#0f172a",
            fg="#fff",
            buttonbackground="#334155",
            relief="flat",
            font=("Segoe UI", 10),
        )
        self.workers_spin.grid(row=0, column=3, padx=(0, 14), ipady=3)

        ttk.Label(ctrl_row, text="Timeout (s):").grid(row=0, column=4, sticky="w", padx=(0, 6))
        self.timeout_var = tk.StringVar(value=str(DEFAULT_TIMEOUT))
        self.timeout_spin = tk.Spinbox(
            ctrl_row,
            from_=3,
            to=60,
            width=5,
            textvariable=self.timeout_var,
            bg="#0f172a",
            fg="#fff",
            buttonbackground="#334155",
            relief="flat",
            font=("Segoe UI", 10),
        )
        self.timeout_spin.grid(row=0, column=5, padx=(0, 14), ipady=3)

        ttk.Label(ctrl_row, text="Rate (/s):").grid(row=0, column=6, sticky="w", padx=(0, 6))
        self.rate_entry = tk.Entry(
            ctrl_row, width=6, bg="#0f172a", fg="#fff", insertbackground="#fff", relief="flat", font=("Segoe UI", 10)
        )
        self.rate_entry.insert(0, "0")
        self.rate_entry.grid(row=0, column=7, padx=(0, 14), ipady=4)

        self.dry_var = tk.BooleanVar(value=False)
        ttk.Checkbutton(ctrl_row, text="Dry-Run (Login only)", variable=self.dry_var).grid(row=0, column=8, sticky="w")

        btn_row = ttk.Frame(input_card, style="Card.TFrame")
        btn_row.pack(fill="x", pady=(4, 0))

        self.start_btn = tk.Button(
            btn_row,
            text="▶ Start Check",
            command=self.start_check,
            bg="#0284c7",
            fg="#ffffff",
            activebackground="#0369a1",
            activeforeground="#ffffff",
            font=("Segoe UI", 10, "bold"),
            relief="flat",
            padx=16,
            pady=6,
            cursor="hand2",
        )
        self.start_btn.pack(side="left", padx=(0, 8))

        self.stop_btn = tk.Button(
            btn_row,
            text="■ Stop",
            command=self.stop_check,
            state="disabled",
            bg="#dc2626",
            fg="#ffffff",
            activebackground="#b91c1c",
            activeforeground="#ffffff",
            font=("Segoe UI", 10, "bold"),
            relief="flat",
            padx=14,
            pady=6,
            cursor="hand2",
        )
        self.stop_btn.pack(side="left", padx=(0, 8))

        tk.Button(
            btn_row,
            text="📂 Load .txt File",
            command=self.import_txt,
            bg="#334155",
            fg="#f8fafc",
            activebackground="#475569",
            activeforeground="#ffffff",
            font=("Segoe UI", 9, "bold"),
            relief="flat",
            padx=12,
            pady=6,
            cursor="hand2",
        ).pack(side="left", padx=(0, 8))

        tk.Button(
            btn_row,
            text="💾 Export Valid (.txt)",
            command=self.export_valid,
            bg="#16a34a",
            fg="#ffffff",
            activebackground="#15803d",
            activeforeground="#ffffff",
            font=("Segoe UI", 9, "bold"),
            relief="flat",
            padx=12,
            pady=6,
            cursor="hand2",
        ).pack(side="left", padx=(0, 8))

        tk.Button(
            btn_row,
            text="📁 Open Results Folder",
            command=self.open_results_folder,
            bg="#334155",
            fg="#f8fafc",
            activebackground="#475569",
            activeforeground="#ffffff",
            font=("Segoe UI", 9, "bold"),
            relief="flat",
            padx=12,
            pady=6,
            cursor="hand2",
        ).pack(side="left", padx=(0, 8))

        tk.Button(
            btn_row,
            text="🧹 Clear",
            command=self.clear_all,
            bg="#475569",
            fg="#f8fafc",
            activebackground="#64748b",
            activeforeground="#ffffff",
            font=("Segoe UI", 9),
            relief="flat",
            padx=10,
            pady=6,
            cursor="hand2",
        ).pack(side="right")

        res_card = ttk.Frame(parent, style="Card.TFrame", padding=12)
        res_card.pack(fill="both", expand=True, pady=(6, 0))

        stat_row = ttk.Frame(res_card, style="Card.TFrame")
        stat_row.pack(fill="x")

        self.status_lbl = ttk.Label(stat_row, text="Status: IDLE (Ready)", style="Stat.TLabel")
        self.status_lbl.pack(side="left")

        self.counts_lbl = tk.Label(
            stat_row,
            text="Done: 0/0   |   Valid: 0   |   Fail: 0",
            bg="#1e293b",
            fg="#4ade80",
            font=("Segoe UI", 10, "bold"),
        )
        self.counts_lbl.pack(side="right")

        self.progress = ttk.Progressbar(res_card, style="Green.Horizontal.TProgressbar", mode="determinate")
        self.progress.pack(fill="x", pady=(8, 10))

        table_frame = ttk.Frame(res_card, style="Card.TFrame")
        table_frame.pack(fill="both", expand=True)

        cols = ("status", "host", "username", "port", "solution")
        self.tree = ttk.Treeview(table_frame, columns=cols, show="headings")
        self.tree.heading("status", text="Status")
        self.tree.heading("host", text="SMTP Host")
        self.tree.heading("username", text="Username")
        self.tree.heading("port", text="Port")
        self.tree.heading("solution", text="Live Solution / Error Details")

        self.tree.column("status", width=85, anchor="center")
        self.tree.column("host", width=190, anchor="w")
        self.tree.column("username", width=220, anchor="w")
        self.tree.column("port", width=70, anchor="center")
        self.tree.column("solution", width=420, anchor="w")

        self.tree.tag_configure("ok", foreground="#4ade80")
        self.tree.tag_configure("fail", foreground="#f87171")

        y_scroll = ttk.Scrollbar(table_frame, orient="vertical", command=self.tree.yview)
        self.tree.configure(yscrollcommand=y_scroll.set)
        self.tree.pack(side="left", fill="both", expand=True)
        y_scroll.pack(side="right", fill="y")

    # =========================================================================
    # TAB 2: EMAIL & CONTACT EXTRACTOR (IMAP INBOX/SENT + RAW TEXT/FILES)
    # =========================================================================
    def _build_extractor_tab(self, parent: ttk.Frame):
        top_card = ttk.Frame(parent, style="Card.TFrame", padding=10)
        top_card.pack(fill="x", pady=(6, 4))

        self.ext_mode_nb = ttk.Notebook(top_card)
        self.ext_mode_nb.pack(fill="x", pady=(0, 6))

        imap_pane = ttk.Frame(self.ext_mode_nb, style="Card.TFrame", padding=8)
        text_pane = ttk.Frame(self.ext_mode_nb, style="Card.TFrame", padding=8)

        self.ext_mode_nb.add(imap_pane, text="📬 IMAP Inbox / Sent Extractor (Email|Password)")
        self.ext_mode_nb.add(text_pane, text="📄 Raw Text / File Extractor")

        # --- Sub-tab A: IMAP Login Extractor ---
        imap_hdr = ttk.Frame(imap_pane, style="Card.TFrame")
        imap_hdr.pack(fill="x")
        ttk.Label(
            imap_hdr,
            text="IMAP Accounts (Format: email@domain.com|password  OR  imap.host.com|email@domain.com|password):",
        ).pack(side="left")
        self.imap_acc_count_lbl = ttk.Label(imap_hdr, text="Accounts: 0", style="Stat.TLabel")
        self.imap_acc_count_lbl.pack(side="right")

        imap_txt_wrap = ttk.Frame(imap_pane, style="Card.TFrame")
        imap_txt_wrap.pack(fill="x", pady=(4, 6))
        self.imap_accounts_text = tk.Text(
            imap_txt_wrap,
            height=4,
            bg="#0f172a",
            fg="#f8fafc",
            insertbackground="#38bdf8",
            font=("Consolas", 10),
            relief="flat",
            padx=8,
            pady=5,
        )
        self.imap_accounts_text.pack(side="left", fill="x", expand=True)
        self.imap_accounts_text.bind("<KeyRelease>", lambda e: self._update_imap_acc_count())

        imap_sc = ttk.Scrollbar(imap_txt_wrap, orient="vertical", command=self.imap_accounts_text.yview)
        imap_sc.pack(side="right", fill="y")
        self.imap_accounts_text.configure(yscrollcommand=imap_sc.set)

        imap_ctrl = ttk.Frame(imap_pane, style="Card.TFrame")
        imap_ctrl.pack(fill="x", pady=(0, 6))

        ttk.Label(imap_ctrl, text="Folders:").pack(side="left", padx=(0, 6))
        self.imap_folder_var = tk.StringVar(value="BOTH")
        ttk.Radiobutton(imap_ctrl, text="INBOX + Sent", variable=self.imap_folder_var, value="BOTH").pack(
            side="left", padx=(0, 8)
        )
        ttk.Radiobutton(imap_ctrl, text="INBOX Only", variable=self.imap_folder_var, value="INBOX").pack(
            side="left", padx=(0, 8)
        )
        ttk.Radiobutton(imap_ctrl, text="Sent Only", variable=self.imap_folder_var, value="SENT").pack(
            side="left", padx=(0, 14)
        )

        ttk.Label(imap_ctrl, text="Max Msgs/Folder (0=All):").pack(side="left", padx=(0, 6))
        self.imap_limit_var = tk.StringVar(value="500")
        tk.Spinbox(
            imap_ctrl,
            from_=0,
            to=50000,
            increment=100,
            width=7,
            textvariable=self.imap_limit_var,
            bg="#0f172a",
            fg="#fff",
            buttonbackground="#334155",
            relief="flat",
            font=("Segoe UI", 10),
        ).pack(side="left", padx=(0, 14), ipady=2)

        ttk.Label(imap_ctrl, text="Workers:").pack(side="left", padx=(0, 6))
        self.imap_workers_var = tk.StringVar(value="4")
        tk.Spinbox(
            imap_ctrl,
            from_=1,
            to=20,
            width=4,
            textvariable=self.imap_workers_var,
            bg="#0f172a",
            fg="#fff",
            buttonbackground="#334155",
            relief="flat",
            font=("Segoe UI", 10),
        ).pack(side="left", ipady=2)

        imap_btn_row = ttk.Frame(imap_pane, style="Card.TFrame")
        imap_btn_row.pack(fill="x", pady=(2, 0))

        self.imap_start_btn = tk.Button(
            imap_btn_row,
            text="📬 Start IMAP Extract",
            command=self.start_imap_extraction,
            bg="#0284c7",
            fg="#ffffff",
            activebackground="#0369a1",
            activeforeground="#ffffff",
            font=("Segoe UI", 10, "bold"),
            relief="flat",
            padx=14,
            pady=5,
            cursor="hand2",
        )
        self.imap_start_btn.pack(side="left", padx=(0, 8))

        self.imap_stop_btn = tk.Button(
            imap_btn_row,
            text="■ Stop IMAP",
            command=self.stop_imap_extraction,
            state="disabled",
            bg="#dc2626",
            fg="#ffffff",
            activebackground="#b91c1c",
            activeforeground="#ffffff",
            font=("Segoe UI", 9, "bold"),
            relief="flat",
            padx=12,
            pady=5,
            cursor="hand2",
        )
        self.imap_stop_btn.pack(side="left", padx=(0, 8))

        tk.Button(
            imap_btn_row,
            text="📂 Load Accounts (.txt)",
            command=self.import_imap_accounts_file,
            bg="#334155",
            fg="#f8fafc",
            activebackground="#475569",
            activeforeground="#ffffff",
            font=("Segoe UI", 9, "bold"),
            relief="flat",
            padx=12,
            pady=5,
            cursor="hand2",
        ).pack(side="left", padx=(0, 8))

        tk.Button(
            imap_btn_row,
            text="✅ Export Valid IMAP (.txt)",
            command=self.export_valid_imap_accounts,
            bg="#15803d",
            fg="#ffffff",
            activebackground="#166534",
            activeforeground="#ffffff",
            font=("Segoe UI", 9, "bold"),
            relief="flat",
            padx=12,
            pady=5,
            cursor="hand2",
        ).pack(side="left", padx=(0, 8))

        # --- Sub-tab B: Raw Text / File Extractor ---
        hdr_row = ttk.Frame(text_pane, style="Card.TFrame")
        hdr_row.pack(fill="x")
        ttk.Label(
            hdr_row,
            text="Paste Raw Text, Logs, HTML, or Load Files (.txt, .csv, .log, .eml, .json):",
        ).pack(side="left")
        self.ext_input_info_lbl = ttk.Label(hdr_row, text="Characters: 0", style="Stat.TLabel")
        self.ext_input_info_lbl.pack(side="right")

        txt_wrap = ttk.Frame(text_pane, style="Card.TFrame")
        txt_wrap.pack(fill="x", pady=(4, 6))
        self.ext_raw_text = tk.Text(
            txt_wrap,
            height=4,
            bg="#0f172a",
            fg="#f8fafc",
            insertbackground="#38bdf8",
            font=("Consolas", 10),
            relief="flat",
            padx=8,
            pady=5,
        )
        self.ext_raw_text.pack(side="left", fill="x", expand=True)
        self.ext_raw_text.bind("<KeyRelease>", lambda e: self._on_ext_text_edited())

        ext_in_scroll = ttk.Scrollbar(txt_wrap, orient="vertical", command=self.ext_raw_text.yview)
        ext_in_scroll.pack(side="right", fill="y")
        self.ext_raw_text.configure(yscrollcommand=ext_in_scroll.set)

        txt_btn_row = ttk.Frame(text_pane, style="Card.TFrame")
        txt_btn_row.pack(fill="x")

        tk.Button(
            txt_btn_row,
            text="⚡ Extract From Text/Files",
            command=self.run_contact_extraction,
            bg="#0284c7",
            fg="#ffffff",
            activebackground="#0369a1",
            activeforeground="#ffffff",
            font=("Segoe UI", 10, "bold"),
            relief="flat",
            padx=14,
            pady=5,
            cursor="hand2",
        ).pack(side="left", padx=(0, 8))

        tk.Button(
            txt_btn_row,
            text="📂 Load File(s) (Multi-Select)",
            command=self.import_extractor_files,
            bg="#334155",
            fg="#f8fafc",
            activebackground="#475569",
            activeforeground="#ffffff",
            font=("Segoe UI", 9, "bold"),
            relief="flat",
            padx=12,
            pady=5,
            cursor="hand2",
        ).pack(side="left", padx=(0, 8))

        # --- Shared Filter & Export Bar for Extractor ---
        opt_row = ttk.Frame(top_card, style="Card.TFrame")
        opt_row.pack(fill="x", pady=(2, 6))

        ttk.Label(opt_row, text="Domain Filter (e.g. gmail.com):").pack(side="left", padx=(0, 6))
        self.ext_domain_entry = tk.Entry(
            opt_row, width=22, bg="#0f172a", fg="#fff", insertbackground="#fff", relief="flat", font=("Segoe UI", 10)
        )
        self.ext_domain_entry.pack(side="left", padx=(0, 14), ipady=3)

        self.ext_lower_var = tk.BooleanVar(value=True)
        ttk.Checkbutton(opt_row, text="Lowercase Emails", variable=self.ext_lower_var).pack(side="left", padx=(0, 14))

        self.ext_autosave_var = tk.BooleanVar(value=True)
        ttk.Checkbutton(opt_row, text="Auto-Save to results/", variable=self.ext_autosave_var).pack(side="left")

        ebtn_row = ttk.Frame(top_card, style="Card.TFrame")
        ebtn_row.pack(fill="x", pady=(2, 0))

        tk.Button(
            ebtn_row,
            text="💾 Export Emails (.txt)",
            command=self.export_extracted_emails,
            bg="#16a34a",
            fg="#ffffff",
            activebackground="#15803d",
            activeforeground="#ffffff",
            font=("Segoe UI", 9, "bold"),
            relief="flat",
            padx=12,
            pady=5,
            cursor="hand2",
        ).pack(side="left", padx=(0, 8))

        tk.Button(
            ebtn_row,
            text="📊 Export Full CSV (Email, Name, Domain, Phone)",
            command=self.export_extracted_csv,
            bg="#0d9488",
            fg="#ffffff",
            activebackground="#0f766e",
            activeforeground="#ffffff",
            font=("Segoe UI", 9, "bold"),
            relief="flat",
            padx=12,
            pady=5,
            cursor="hand2",
        ).pack(side="left", padx=(0, 8))

        tk.Button(
            ebtn_row,
            text="📋 Copy Emails",
            command=self.copy_extracted_emails,
            bg="#334155",
            fg="#f8fafc",
            activebackground="#475569",
            activeforeground="#ffffff",
            font=("Segoe UI", 9, "bold"),
            relief="flat",
            padx=12,
            pady=5,
            cursor="hand2",
        ).pack(side="left", padx=(0, 8))

        tk.Button(
            ebtn_row,
            text="📁 Open Results Folder",
            command=self.open_results_folder,
            bg="#334155",
            fg="#f8fafc",
            activebackground="#475569",
            activeforeground="#ffffff",
            font=("Segoe UI", 9, "bold"),
            relief="flat",
            padx=12,
            pady=5,
            cursor="hand2",
        ).pack(side="left", padx=(0, 8))

        tk.Button(
            ebtn_row,
            text="🧹 Clear All Results",
            command=self.clear_extractor,
            bg="#475569",
            fg="#f8fafc",
            activebackground="#64748b",
            activeforeground="#ffffff",
            font=("Segoe UI", 9),
            relief="flat",
            padx=10,
            pady=5,
            cursor="hand2",
        ).pack(side="right")

        # --- Extractor Results Card (Extracted Contacts + IMAP Login Status Table + Phones) ---
        out_card = ttk.Frame(parent, style="Card.TFrame", padding=10)
        out_card.pack(fill="both", expand=True, pady=(4, 0))

        estat_row = ttk.Frame(out_card, style="Card.TFrame")
        estat_row.pack(fill="x", pady=(0, 6))

        self.ext_status_lbl = ttk.Label(estat_row, text="Status: READY", style="Stat.TLabel")
        self.ext_status_lbl.pack(side="left")

        self.ext_counts_lbl = tk.Label(
            estat_row,
            text="IMAP OK: 0 | Fail: 0   ||   Unique Emails: 0   |   Named: 0   |   Phones: 0",
            bg="#1e293b",
            fg="#38bdf8",
            font=("Segoe UI", 10, "bold"),
        )
        self.ext_counts_lbl.pack(side="right")

        self.ext_progress = ttk.Progressbar(out_card, style="Green.Horizontal.TProgressbar", mode="determinate")
        self.ext_progress.pack(fill="x", pady=(0, 8))

        split_frame = ttk.Frame(out_card, style="Card.TFrame")
        split_frame.pack(fill="both", expand=True)

        left_stack = ttk.Frame(split_frame, style="Card.TFrame")
        left_stack.pack(side="left", fill="both", expand=True, padx=(0, 8))

        # 1) Extracted Contacts Table
        ttk.Label(left_stack, text="Extracted Contacts (Emails & Names):", style="Stat.TLabel").pack(
            anchor="w", pady=(0, 2)
        )
        contacts_tbl_wrap = ttk.Frame(left_stack, style="Card.TFrame")
        contacts_tbl_wrap.pack(fill="both", expand=True, pady=(0, 6))

        ecols = ("idx", "email", "name", "domain")
        self.ext_tree = ttk.Treeview(contacts_tbl_wrap, columns=ecols, show="headings", height=6)
        self.ext_tree.heading("idx", text="#")
        self.ext_tree.heading("email", text="Extracted Email")
        self.ext_tree.heading("name", text="Detected Name")
        self.ext_tree.heading("domain", text="Domain")

        self.ext_tree.column("idx", width=50, anchor="center")
        self.ext_tree.column("email", width=250, anchor="w")
        self.ext_tree.column("name", width=180, anchor="w")
        self.ext_tree.column("domain", width=140, anchor="w")

        ey_scroll = ttk.Scrollbar(contacts_tbl_wrap, orient="vertical", command=self.ext_tree.yview)
        self.ext_tree.configure(yscrollcommand=ey_scroll.set)
        self.ext_tree.pack(side="left", fill="both", expand=True)
        ey_scroll.pack(side="right", fill="y")

        # 2) Dedicated IMAP Account Login Status Log Table
        ttk.Label(left_stack, text="IMAP Account Login Status Log (Success vs Wrong Password/Error):", style="Stat.TLabel").pack(
            anchor="w", pady=(2, 2)
        )
        imap_log_wrap = ttk.Frame(left_stack, style="Card.TFrame")
        imap_log_wrap.pack(fill="both", expand=True)

        ilcols = ("status", "account", "server", "found", "detail")
        self.imap_log_tree = ttk.Treeview(imap_log_wrap, columns=ilcols, show="headings", height=5)
        self.imap_log_tree.heading("status", text="Login")
        self.imap_log_tree.heading("account", text="Account Email")
        self.imap_log_tree.heading("server", text="IMAP Server")
        self.imap_log_tree.heading("found", text="Contacts")
        self.imap_log_tree.heading("detail", text="Login Status / Error Details")

        self.imap_log_tree.column("status", width=65, anchor="center")
        self.imap_log_tree.column("account", width=210, anchor="w")
        self.imap_log_tree.column("server", width=155, anchor="w")
        self.imap_log_tree.column("found", width=70, anchor="center")
        self.imap_log_tree.column("detail", width=330, anchor="w")

        self.imap_log_tree.tag_configure("ok", foreground="#4ade80")
        self.imap_log_tree.tag_configure("fail", foreground="#f87171")

        ily_scroll = ttk.Scrollbar(imap_log_wrap, orient="vertical", command=self.imap_log_tree.yview)
        self.imap_log_tree.configure(yscrollcommand=ily_scroll.set)
        self.imap_log_tree.pack(side="left", fill="both", expand=True)
        ily_scroll.pack(side="right", fill="y")

        # Right column: Extracted Phone Numbers
        right_phone_frame = ttk.Frame(split_frame, style="Card.TFrame")
        right_phone_frame.pack(side="right", fill="y")

        ttk.Label(right_phone_frame, text="Extracted Phone Numbers:", style="Stat.TLabel").pack(anchor="w", pady=(0, 2))
        phone_box_wrap = ttk.Frame(right_phone_frame, style="Card.TFrame")
        phone_box_wrap.pack(fill="both", expand=True)

        self.ext_phones_text = tk.Text(
            phone_box_wrap,
            width=25,
            bg="#0f172a",
            fg="#4ade80",
            font=("Consolas", 10),
            relief="flat",
            padx=8,
            pady=6,
        )
        self.ext_phones_text.pack(side="left", fill="both", expand=True)
        py_scroll = ttk.Scrollbar(phone_box_wrap, orient="vertical", command=self.ext_phones_text.yview)
        self.ext_phones_text.configure(yscrollcommand=py_scroll.set)
        py_scroll.pack(side="right", fill="y")

    # =========================================================================
    # SHARED & TAB 1 METHODS
    # =========================================================================
    def _toggle_pin(self):
        self.root.attributes("-topmost", self.pin_var.get())

    def _on_close(self):
        self.stop_event.set()
        self.imap_stop_event.set()
        self.root.destroy()

    def _load_initial_file(self):
        if INPUT_FILE_PATH.exists():
            try:
                txt = INPUT_FILE_PATH.read_text(encoding="utf-8", errors="replace").strip()
                if txt:
                    self.smtp_text.insert("1.0", txt)
                    self._update_line_count()
            except OSError as e:
                self.status_lbl.config(text=f"Status: Could not read smtp_input.txt ({e})")

    def _get_lines(self) -> List[str]:
        raw = self.smtp_text.get("1.0", "end").splitlines()
        return [l.strip() for l in raw if l.strip() and not l.strip().startswith("#")]

    def _update_line_count(self):
        lines = self._get_lines()
        self.loaded_count_lbl.config(text=f"Lines: {len(lines)}")

    def import_txt(self):
        if self.running:
            messagebox.showinfo("MH.it", "Stop the current check before loading a new file.")
            return
        fpath = filedialog.askopenfilename(
            title="Select SMTP List (.txt)",
            filetypes=[("Text Files", "*.txt"), ("All Files", "*.*")],
        )
        if not fpath:
            return
        try:
            content = Path(fpath).read_text(encoding="utf-8", errors="replace")
        except OSError as e:
            messagebox.showerror("MH.it", f"Failed to read file:\n{e}")
            return
        self.smtp_text.delete("1.0", "end")
        self.smtp_text.insert("1.0", content)
        self._update_line_count()
        self.status_lbl.config(text=f"Status: Loaded {Path(fpath).name}")

    def export_valid(self):
        with self.data_lock:
            snapshot = list(self.valid_raw_lines)
        if not snapshot:
            messagebox.showinfo("MH.it", "No valid SMTP entries to export yet.")
            return
        fpath = filedialog.asksaveasfilename(
            title="Save Valid SMTP List",
            defaultextension=".txt",
            initialfile=f"mh_it_valid_{datetime.now().strftime('%Y%m%d_%H%M%S')}.txt",
            filetypes=[("Text Files", "*.txt")],
        )
        if fpath:
            try:
                Path(fpath).write_text("\n".join(snapshot), encoding="utf-8")
                messagebox.showinfo("MH.it", f"Saved {len(snapshot)} valid entries!")
            except OSError as e:
                messagebox.showerror("MH.it", f"Could not save file (check permissions/locks):\n{e}")

    def open_results_folder(self):
        try:
            RESULTS_DIR.mkdir(parents=True, exist_ok=True)
            target = str(RESULTS_DIR)
            if sys.platform.startswith("win"):
                os.startfile(target)
            elif sys.platform == "darwin":
                subprocess.Popen(["open", target])
            else:
                subprocess.Popen(["xdg-open", target])
        except Exception as e:
            messagebox.showerror("MH.it", f"Could not open results folder:\n{e}")

    def clear_all(self):
        if self.running:
            return
        self.smtp_text.delete("1.0", "end")
        for item in self.tree.get_children():
            self.tree.delete(item)
        with self.data_lock:
            self.valid_raw_lines.clear()
            self.fail_raw_lines.clear()
        self.progress["value"] = 0
        self.counts_lbl.config(text="Done: 0/0   |   Valid: 0   |   Fail: 0")
        self.status_lbl.config(text="Status: IDLE (Cleared)")
        self._update_line_count()

    def stop_check(self):
        if self.running:
            self.stop_event.set()
            self.stop_btn.config(state="disabled")
            self.status_lbl.config(text="Status: Stopping active workers...")

    def start_check(self):
        if self.running:
            return
        lines = self._get_lines()
        if not lines:
            messagebox.showwarning("MH.it", "Please paste or load at least one SMTP line (host|user|pass|from).")
            return

        mail_to = self.to_entry.get().strip()
        dry_run = self.dry_var.get()
        if not dry_run and (not mail_to or "@" not in mail_to):
            messagebox.showwarning("MH.it", "Enter a valid Recipient Email (--to) or check 'Dry-Run (Login only)'.")
            return

        try:
            workers = max(1, min(50, int(self.workers_var.get().strip())))
            timeout = max(3, min(60, int(self.timeout_var.get().strip())))
            rate = float(self.rate_entry.get().strip() or "0")
            if not math.isfinite(rate) or rate < 0:
                raise ValueError("Invalid rate")
        except ValueError:
            messagebox.showerror("MH.it", "Workers, Timeout, and Rate must be valid finite numbers.")
            return

        try:
            INPUT_FILE_PATH.write_text("\n".join(lines), encoding="utf-8")
        except OSError:
            pass

        for item in self.tree.get_children():
            self.tree.delete(item)
        with self.data_lock:
            self.valid_raw_lines.clear()
            self.fail_raw_lines.clear()
        self.stop_event.clear()
        self.running = True

        self.start_btn.config(state="disabled")
        self.stop_btn.config(state="normal")
        self.progress["maximum"] = len(lines)
        self.progress["value"] = 0
        self.counts_lbl.config(text=f"Done: 0/{len(lines)}   |   Valid: 0   |   Fail: 0")
        self.status_lbl.config(text=f"Status: RUNNING ({len(lines)} entries)...")

        threading.Thread(
            target=self._worker_runner,
            args=(lines, mail_to, workers, timeout, rate, dry_run),
            daemon=True,
        ).start()

    def _worker_runner(
        self,
        lines: List[str],
        mail_to: str,
        workers: int,
        timeout: int,
        rate: float,
        dry_run: bool,
    ):
        limiter = RateLimiter(rate)
        ts = datetime.now().strftime("%Y%m%d_%H%M%S")
        RESULTS_DIR.mkdir(parents=True, exist_ok=True)
        out_csv = RESULTS_DIR / f"smtp_results_{ts}.csv"
        out_success = RESULTS_DIR / f"smtp_success_{ts}.txt"
        out_fail = RESULTS_DIR / f"smtp_fail_{ts}.txt"

        total = len(lines)
        done = 0
        ok_count = 0
        fail_count = 0
        save_warning = ""

        def _check_one(raw_line: str) -> Dict[str, Any]:
            if self.stop_event.is_set():
                return {"cancelled": True}
            parsed = parse_line(raw_line)
            if not parsed:
                return {
                    "cancelled": False,
                    "host": "-",
                    "username": "-",
                    "port": "-",
                    "success": False,
                    "error": "Bad format (expected host|username|password|from or host|username|password)",
                    "raw": raw_line,
                }
            host, username, password, mail_from = parsed
            limiter.acquire(self.stop_event)
            if self.stop_event.is_set():
                return {"cancelled": True}
            ok, used_port, err = test_smtp_entry(host, username, password, mail_from, mail_to, timeout, dry_run)
            return {
                "cancelled": False,
                "host": host,
                "username": username,
                "port": used_port if used_port else "-",
                "success": ok,
                "error": "" if ok else (err or "Unknown error"),
                "raw": raw_line,
            }

        csv_file = None
        ok_file = None
        fail_file = None
        csv_writer = None

        try:
            try:
                csv_file = open(out_csv, "w", newline="", encoding="utf-8")
                csv_writer = csv.writer(csv_file)
                csv_writer.writerow(["host", "username", "used_port", "success", "error", "raw_line"])
                csv_file.flush()

                ok_file = open(out_success, "w", encoding="utf-8")
                fail_file = open(out_fail, "w", encoding="utf-8")
            except OSError as e:
                save_warning = f" (File save error: {e})"

            with ThreadPoolExecutor(max_workers=workers) as ex:
                futures = [ex.submit(_check_one, ln) for ln in lines]
                for fut in as_completed(futures):
                    if self.stop_event.is_set():
                        for pending in futures:
                            pending.cancel()
                    try:
                        res = fut.result()
                    except Exception as e:
                        res = {
                            "cancelled": False,
                            "host": "-",
                            "username": "-",
                            "port": "-",
                            "success": False,
                            "error": f"Worker error: {e}",
                            "raw": "",
                        }

                    if res.get("cancelled"):
                        continue

                    done += 1
                    is_ok = bool(res["success"])
                    if is_ok:
                        ok_count += 1
                        with self.data_lock:
                            self.valid_raw_lines.append(res["raw"])
                        if ok_file is not None:
                            try:
                                ok_file.write(res["raw"] + "\n")
                                ok_file.flush()
                            except OSError:
                                pass
                    else:
                        fail_count += 1
                        with self.data_lock:
                            self.fail_raw_lines.append(res["raw"])
                        if fail_file is not None:
                            try:
                                fail_file.write(res["raw"] + "\n")
                                fail_file.flush()
                            except OSError:
                                pass

                    if csv_writer is not None and csv_file is not None:
                        try:
                            csv_writer.writerow([
                                _csv_safe(res["host"]),
                                _csv_safe(res["username"]),
                                "" if res["port"] == "-" else res["port"],
                                is_ok,
                                _csv_safe(res["error"]),
                                _csv_safe(res["raw"]),
                            ])
                            csv_file.flush()
                        except OSError:
                            pass

                    status_txt = "VALID" if is_ok else "FAIL"
                    sol_txt = ("Login OK (Dry-Run)" if dry_run else "Test Email Sent") if is_ok else res["error"]
                    tag = "ok" if is_ok else "fail"

                    try:
                        self.root.after(
                            0,
                            self._on_item_done,
                            done,
                            total,
                            ok_count,
                            fail_count,
                            (status_txt, res["host"], res["username"], res["port"], sol_txt),
                            tag,
                        )
                    except tk.TclError:
                        break
        finally:
            for fh in (csv_file, ok_file, fail_file):
                if fh is not None:
                    try:
                        fh.close()
                    except OSError:
                        pass
            try:
                self.root.after(0, self._on_all_done, done, total, ok_count, fail_count, out_csv.name, save_warning)
            except tk.TclError:
                pass

    def _on_item_done(self, done: int, total: int, ok_count: int, fail_count: int, row_vals: tuple, tag: str):
        self.progress["value"] = done
        self.counts_lbl.config(text=f"Done: {done}/{total}   |   Valid: {ok_count}   |   Fail: {fail_count}")
        children = self.tree.get_children()
        if len(children) >= MAX_TREE_ROWS:
            self.tree.delete(children[0])
        self.tree.insert("", "end", values=row_vals, tags=(tag,))
        self.tree.yview_moveto(1.0)

    def _on_all_done(
        self,
        done: int,
        total: int,
        ok_count: int,
        fail_count: int,
        csv_name: str,
        save_warning: str = "",
    ):
        self.running = False
        self.start_btn.config(state="normal")
        self.stop_btn.config(state="disabled")
        stopped_note = " (Stopped)" if self.stop_event.is_set() else ""
        self.status_lbl.config(
            text=f"Status: DONE{stopped_note} — Saved {csv_name} & valid/fail .txt in results/{save_warning}"
        )

    # =========================================================================
    # TAB 2: EMAIL & CONTACT EXTRACTOR METHODS (IMAP + TEXT)
    # =========================================================================
    def _update_imap_acc_count(self):
        raw = self.imap_accounts_text.get("1.0", "end").splitlines()
        accs = [l.strip() for l in raw if l.strip() and not l.strip().startswith("#")]
        self.imap_acc_count_lbl.config(text=f"Accounts: {len(accs)}")

    def _on_ext_text_edited(self):
        self._full_ext_raw_buffer = self.ext_raw_text.get("1.0", "end-1c")
        self._update_ext_char_count()

    def _update_ext_char_count(self):
        total_len = len(self._full_ext_raw_buffer)
        self.ext_input_info_lbl.config(text=f"Characters: {total_len:,}")

    def import_imap_accounts_file(self):
        if self.imap_running:
            messagebox.showinfo("MH.it", "Stop the active IMAP extraction before loading a new file.")
            return
        fpath = filedialog.askopenfilename(
            title="Select IMAP Accounts (.txt)",
            filetypes=[("Text Files", "*.txt"), ("All Files", "*.*")],
        )
        if not fpath:
            return
        try:
            content = Path(fpath).read_text(encoding="utf-8", errors="replace")
        except OSError as e:
            messagebox.showerror("MH.it", f"Failed to read file:\n{e}")
            return
        self.imap_accounts_text.delete("1.0", "end")
        self.imap_accounts_text.insert("1.0", content)
        self._update_imap_acc_count()
        self.ext_status_lbl.config(text=f"Status: Loaded IMAP accounts from {Path(fpath).name}")

    def export_valid_imap_accounts(self):
        with self.ext_lock:
            snapshot = list(self.valid_imap_raw_lines)
        if not snapshot:
            messagebox.showinfo("MH.it", "No valid IMAP accounts logged yet.")
            return
        fpath = filedialog.asksaveasfilename(
            title="Save Valid IMAP Accounts (.txt)",
            defaultextension=".txt",
            initialfile=f"mh_it_valid_imap_{datetime.now().strftime('%Y%m%d_%H%M%S')}.txt",
            filetypes=[("Text Files", "*.txt")],
        )
        if fpath:
            try:
                Path(fpath).write_text("\n".join(snapshot), encoding="utf-8")
                messagebox.showinfo("MH.it", f"Saved {len(snapshot)} valid IMAP accounts!")
            except OSError as e:
                messagebox.showerror("MH.it", f"Could not save file:\n{e}")

    def stop_imap_extraction(self):
        if self.imap_running:
            self.imap_stop_event.set()
            self.imap_stop_btn.config(state="disabled")
            self.ext_status_lbl.config(text="Status: Stopping IMAP workers...")

    def start_imap_extraction(self):
        if self.imap_running:
            return
        raw_lines = self.imap_accounts_text.get("1.0", "end").splitlines()
        acc_lines = [l.strip() for l in raw_lines if l.strip() and not l.strip().startswith("#")]
        if not acc_lines:
            messagebox.showwarning("MH.it", "Enter at least one IMAP account (email@domain.com|password).")
            return

        try:
            max_msgs = max(0, int(self.imap_limit_var.get().strip() or "0"))
            workers = max(1, min(20, int(self.imap_workers_var.get().strip() or "4")))
        except ValueError:
            messagebox.showerror("MH.it", "Max Msgs/Folder and Workers must be valid integers.")
            return

        folder_mode = self.imap_folder_var.get()
        domain_filter = self.ext_domain_entry.get().strip()
        lowercase_emails = self.ext_lower_var.get()
        autosave = self.ext_autosave_var.get()

        # Reset both tables & state
        for item in self.ext_tree.get_children():
            self.ext_tree.delete(item)
        for item in self.imap_log_tree.get_children():
            self.imap_log_tree.delete(item)
        self.ext_phones_text.delete("1.0", "end")
        with self.ext_lock:
            self.extracted_emails.clear()
            self.extracted_phones.clear()
            self.extracted_pairs.clear()
            self._seen_ext_emails.clear()
            self.valid_imap_raw_lines.clear()
            self.imap_ok_count = 0
            self.imap_fail_count = 0

        self.imap_stop_event.clear()
        self.imap_running = True
        self.imap_start_btn.config(state="disabled")
        self.imap_stop_btn.config(state="normal")
        self.ext_progress["maximum"] = len(acc_lines)
        self.ext_progress["value"] = 0
        self.ext_counts_lbl.config(
            text="IMAP OK: 0 | Fail: 0   ||   Unique Emails: 0   |   Named: 0   |   Phones: 0"
        )
        self.ext_status_lbl.config(text=f"Status: IMAP RUNNING (0/{len(acc_lines)} accounts)...")

        threading.Thread(
            target=self._imap_worker_runner,
            args=(acc_lines, folder_mode, max_msgs, workers, domain_filter, lowercase_emails, autosave),
            daemon=True,
        ).start()

    def _imap_worker_runner(
        self,
        acc_lines: List[str],
        folder_mode: str,
        max_msgs: int,
        workers: int,
        domain_filter: str,
        lowercase_emails: bool,
        autosave: bool,
    ):
        total = len(acc_lines)
        done = 0
        ok_accs = 0
        fail_accs = 0
        last_detail = ""
        ts = datetime.now().strftime("%Y%m%d_%H%M%S")
        RESULTS_DIR.mkdir(parents=True, exist_ok=True)
        out_emails = RESULTS_DIR / f"imap_extracted_emails_{ts}.txt"
        out_csv = RESULTS_DIR / f"imap_extracted_contacts_{ts}.csv"
        out_status_csv = RESULTS_DIR / f"imap_account_status_{ts}.csv"

        email_fh = None
        csv_fh = None
        csv_wr = None
        status_fh = None
        status_wr = None

        def _process_account(raw_acc: str) -> Dict[str, Any]:
            if self.imap_stop_event.is_set():
                return {"cancelled": True}
            parsed = parse_imap_line(raw_acc)
            if not parsed:
                return {
                    "cancelled": False,
                    "ok": False,
                    "account": raw_acc[:45],
                    "server": "-",
                    "found": 0,
                    "detail": "Bad format (expected email|password or host|email|password)",
                    "pairs": [],
                    "raw": raw_acc,
                }
            custom_host, em, pw = parsed
            ok, server_used, detail, found_cnt, pairs = fetch_imap_account_contacts(
                email_addr=em,
                password=pw,
                custom_host=custom_host,
                folder_mode=folder_mode,
                max_msgs_per_folder=max_msgs,
                timeout=15,
                domain_filter=domain_filter,
                lowercase_emails=lowercase_emails,
                stop_event=self.imap_stop_event,
            )
            if detail == "Cancelled":
                return {"cancelled": True}
            return {
                "cancelled": False,
                "ok": ok,
                "account": em,
                "server": server_used,
                "found": found_cnt,
                "detail": detail,
                "pairs": pairs,
                "raw": raw_acc,
            }

        try:
            if autosave:
                try:
                    email_fh = open(out_emails, "w", encoding="utf-8")
                    csv_fh = open(out_csv, "w", newline="", encoding="utf-8")
                    csv_wr = csv.writer(csv_fh)
                    csv_wr.writerow(["email", "name", "domain"])
                    csv_fh.flush()

                    status_fh = open(out_status_csv, "w", newline="", encoding="utf-8")
                    status_wr = csv.writer(status_fh)
                    status_wr.writerow(["login_status", "account", "imap_server", "contacts_found", "detail", "raw_line"])
                    status_fh.flush()
                except OSError:
                    pass

            with ThreadPoolExecutor(max_workers=workers) as ex:
                futures = [ex.submit(_process_account, ln) for ln in acc_lines]
                for fut in as_completed(futures):
                    if self.imap_stop_event.is_set():
                        for p in futures:
                            p.cancel()
                    try:
                        res = fut.result()
                    except Exception as e:
                        res = {
                            "cancelled": False,
                            "ok": False,
                            "account": "-",
                            "server": "-",
                            "found": 0,
                            "detail": f"Worker error: {e}",
                            "pairs": [],
                            "raw": "",
                        }

                    if res.get("cancelled"):
                        continue

                    done += 1
                    ok = bool(res["ok"])
                    detail = str(res["detail"])
                    last_detail = detail

                    if ok:
                        ok_accs += 1
                        with self.ext_lock:
                            self.valid_imap_raw_lines.append(res["raw"])
                            self.imap_ok_count = ok_accs
                    else:
                        fail_accs += 1
                        with self.ext_lock:
                            self.imap_fail_count = fail_accs

                    if status_wr is not None and status_fh is not None:
                        try:
                            status_wr.writerow([
                                "OK" if ok else "FAIL",
                                _csv_safe(res["account"]),
                                _csv_safe(res["server"]),
                                res["found"],
                                _csv_safe(detail),
                                _csv_safe(res["raw"]),
                            ])
                            status_fh.flush()
                        except OSError:
                            pass

                    new_rows: List[Tuple[int, str, str, str]] = []
                    with self.ext_lock:
                        for em, nm in res["pairs"]:
                            if em not in self._seen_ext_emails:
                                self._seen_ext_emails.add(em)
                                self.extracted_emails.append(em)
                                self.extracted_pairs.append((em, nm))
                                row_num = len(self.extracted_emails)
                                dom = em.split("@", 1)[-1] if "@" in em else ""
                                new_rows.append((row_num, em, nm if nm else "-", dom))
                                if email_fh is not None:
                                    try:
                                        email_fh.write(em + "\n")
                                        email_fh.flush()
                                    except OSError:
                                        pass
                                if csv_wr is not None and csv_fh is not None:
                                    try:
                                        csv_wr.writerow([_csv_safe(em), _csv_safe(nm), _csv_safe(dom)])
                                        csv_fh.flush()
                                    except OSError:
                                        pass
                        total_unique = len(self.extracted_emails)
                        named_total = sum(1 for _, n in self.extracted_pairs if n)

                    log_row = (
                        "OK" if ok else "FAIL",
                        res["account"],
                        res["server"],
                        res["found"],
                        detail,
                    )
                    log_tag = "ok" if ok else "fail"

                    try:
                        self.root.after(
                            0,
                            self._on_imap_account_done,
                            done,
                            total,
                            ok_accs,
                            fail_accs,
                            detail,
                            total_unique,
                            named_total,
                            new_rows,
                            log_row,
                            log_tag,
                        )
                    except tk.TclError:
                        break
        finally:
            for fh in (email_fh, csv_fh, status_fh):
                if fh is not None:
                    try:
                        fh.close()
                    except OSError:
                        pass
            try:
                self.root.after(0, self._on_imap_all_done, done, total, ok_accs, fail_accs, last_detail, autosave, ts)
            except tk.TclError:
                pass

    def _on_imap_account_done(
        self,
        done: int,
        total: int,
        ok_accs: int,
        fail_accs: int,
        detail: str,
        total_unique: int,
        named_total: int,
        new_rows: List[Tuple[int, str, str, str]],
        log_row: Tuple[str, str, str, int, str],
        log_tag: str,
    ):
        self.ext_progress["value"] = done
        self.ext_status_lbl.config(text=f"Status: IMAP ({done}/{total}) — {log_row[1]}: {detail}")
        self.ext_counts_lbl.config(
            text=f"IMAP OK: {ok_accs} | Fail: {fail_accs}   ||   Unique Emails: {total_unique}   |   Named: {named_total}   |   Phones: {len(self.extracted_phones)}"
        )

        if len(self.imap_log_tree.get_children()) >= MAX_TREE_ROWS:
            self.imap_log_tree.delete(self.imap_log_tree.get_children()[0])
        self.imap_log_tree.insert("", "end", values=log_row, tags=(log_tag,))
        self.imap_log_tree.yview_moveto(1.0)

        for row_vals in new_rows:
            if len(self.ext_tree.get_children()) < MAX_TREE_ROWS:
                self.ext_tree.insert("", "end", values=row_vals)
        if new_rows:
            self.ext_tree.yview_moveto(1.0)

    def _on_imap_all_done(
        self,
        done: int,
        total: int,
        ok_accs: int,
        fail_accs: int,
        last_detail: str,
        autosave: bool,
        ts: str,
    ):
        self.imap_running = False
        self.imap_start_btn.config(state="normal")
        self.imap_stop_btn.config(state="disabled")
        stopped_note = " (Stopped)" if self.imap_stop_event.is_set() else ""
        if ok_accs == 0 and fail_accs > 0:
            self.ext_status_lbl.config(text=f"Status: IMAP FAILED{stopped_note} — {last_detail}")
        else:
            save_note = f" | Saved contacts & status log in results/ ({ts})" if autosave else ""
            self.ext_status_lbl.config(
                text=f"Status: IMAP DONE{stopped_note} — Login OK: {ok_accs}, Fail: {fail_accs}{save_note}"
            )

    def import_extractor_files(self):
        fpaths = filedialog.askopenfilenames(
            title="Select Files to Extract Contacts From",
            filetypes=[
                ("Supported Text/Data Files", "*.txt *.csv *.log *.html *.htm *.json *.eml *.xml"),
                ("All Files", "*.*"),
            ],
        )
        if not fpaths:
            return

        chunks: List[str] = []
        loaded_files = 0
        for fp in fpaths:
            try:
                chunks.append(Path(fp).read_text(encoding="utf-8", errors="replace"))
                loaded_files += 1
            except OSError:
                pass

        if not chunks:
            messagebox.showerror("MH.it", "Could not read any of the selected files.")
            return

        existing = self._full_ext_raw_buffer.strip()
        combined = (existing + "\n" + "\n".join(chunks)).strip() if existing else "\n".join(chunks)
        self._full_ext_raw_buffer = combined

        preview = combined[:MAX_TEXT_PREVIEW_CHARS]
        if len(combined) > MAX_TEXT_PREVIEW_CHARS:
            preview += "\n\n... [Preview truncated for UI speed — full content loaded in memory for extraction] ..."

        self.ext_raw_text.delete("1.0", "end")
        self.ext_raw_text.insert("1.0", preview)
        self._update_ext_char_count()
        self.ext_status_lbl.config(
            text=f"Status: Loaded {loaded_files} file(s) ({len(combined):,} chars) — Ready to extract"
        )

    def run_contact_extraction(self):
        if self.imap_running:
            messagebox.showinfo("MH.it", "Wait for IMAP extraction to finish or stop it first.")
            return
        raw = self._full_ext_raw_buffer if self._full_ext_raw_buffer else self.ext_raw_text.get("1.0", "end-1c")
        if not raw.strip():
            messagebox.showwarning("MH.it", "Paste text or load file(s) first to extract contacts.")
            return

        domain_filter = self.ext_domain_entry.get().strip()
        lowercase_emails = self.ext_lower_var.get()

        emails, phones, pairs = extract_contacts_from_text(
            raw_text=raw,
            domain_filter=domain_filter,
            lowercase_emails=lowercase_emails,
        )

        with self.ext_lock:
            self.extracted_emails = emails
            self.extracted_phones = phones
            self.extracted_pairs = pairs
            self._seen_ext_emails = set(emails)
            ok_snap = self.imap_ok_count
            fail_snap = self.imap_fail_count

        for item in self.ext_tree.get_children():
            self.ext_tree.delete(item)

        named_count = 0
        for idx, (em, nm) in enumerate(pairs, start=1):
            if nm:
                named_count += 1
            if idx <= MAX_TREE_ROWS:
                dom = em.split("@", 1)[-1] if "@" in em else ""
                self.ext_tree.insert("", "end", values=(idx, em, nm if nm else "-", dom))

        self.ext_phones_text.delete("1.0", "end")
        if phones:
            self.ext_phones_text.insert("1.0", "\n".join(phones))

        self.ext_counts_lbl.config(
            text=f"IMAP OK: {ok_snap} | Fail: {fail_snap}   ||   Unique Emails: {len(emails)}   |   Named: {named_count}   |   Phones: {len(phones)}"
        )

        if self.ext_autosave_var.get() and (emails or phones):
            ts = datetime.now().strftime("%Y%m%d_%H%M%S")
            RESULTS_DIR.mkdir(parents=True, exist_ok=True)
            try:
                if emails:
                    (RESULTS_DIR / f"extracted_emails_{ts}.txt").write_text("\n".join(emails), encoding="utf-8")
                if phones:
                    (RESULTS_DIR / f"extracted_phones_{ts}.txt").write_text("\n".join(phones), encoding="utf-8")
                with open(RESULTS_DIR / f"extracted_contacts_{ts}.csv", "w", newline="", encoding="utf-8") as cf:
                    w = csv.writer(cf)
                    w.writerow(["email", "name", "domain"])
                    for em, nm in pairs:
                        dom = em.split("@", 1)[-1] if "@" in em else ""
                        w.writerow([_csv_safe(em), _csv_safe(nm), _csv_safe(dom)])
                self.ext_status_lbl.config(text=f"Status: DONE — Auto-saved extracted files in results/ ({ts})")
            except OSError as e:
                self.ext_status_lbl.config(text=f"Status: Extracted (Auto-save warning: {e})")
        else:
            self.ext_status_lbl.config(text="Status: DONE — Extraction complete")

    def export_extracted_emails(self):
        with self.ext_lock:
            snapshot = list(self.extracted_emails)
        if not snapshot:
            messagebox.showinfo("MH.it", "No extracted emails to export yet.")
            return
        fpath = filedialog.asksaveasfilename(
            title="Save Extracted Emails (.txt)",
            defaultextension=".txt",
            initialfile=f"mh_it_emails_{datetime.now().strftime('%Y%m%d_%H%M%S')}.txt",
            filetypes=[("Text Files", "*.txt")],
        )
        if fpath:
            try:
                Path(fpath).write_text("\n".join(snapshot), encoding="utf-8")
                messagebox.showinfo("MH.it", f"Saved {len(snapshot)} unique emails!")
            except OSError as e:
                messagebox.showerror("MH.it", f"Could not save file:\n{e}")

    def export_extracted_csv(self):
        with self.ext_lock:
            pairs_snap = list(self.extracted_pairs)
            phones_snap = list(self.extracted_phones)
        if not pairs_snap and not phones_snap:
            messagebox.showinfo("MH.it", "No extracted contacts to export yet.")
            return
        fpath = filedialog.asksaveasfilename(
            title="Save Extracted Contacts (.csv)",
            defaultextension=".csv",
            initialfile=f"mh_it_contacts_{datetime.now().strftime('%Y%m%d_%H%M%S')}.csv",
            filetypes=[("CSV Files", "*.csv")],
        )
        if fpath:
            try:
                max_len = max(len(pairs_snap), len(phones_snap))
                with open(fpath, "w", newline="", encoding="utf-8") as f:
                    writer = csv.writer(f)
                    writer.writerow(["email", "name", "domain", "phone"])
                    for i in range(max_len):
                        em, nm = pairs_snap[i] if i < len(pairs_snap) else ("", "")
                        dom = em.split("@", 1)[-1] if "@" in em else ""
                        ph = phones_snap[i] if i < len(phones_snap) else ""
                        writer.writerow([_csv_safe(em), _csv_safe(nm), _csv_safe(dom), _csv_safe(ph)])
                messagebox.showinfo("MH.it", "Contacts CSV exported successfully!")
            except OSError as e:
                messagebox.showerror("MH.it", f"Could not save CSV:\n{e}")

    def copy_extracted_emails(self):
        with self.ext_lock:
            snapshot = list(self.extracted_emails)
        if not snapshot:
            messagebox.showinfo("MH.it", "No extracted emails to copy yet.")
            return
        self.root.clipboard_clear()
        self.root.clipboard_append("\n".join(snapshot))
        self.ext_status_lbl.config(text=f"Status: Copied {len(snapshot)} unique emails to clipboard!")

    def clear_extractor(self):
        if self.imap_running:
            messagebox.showinfo("MH.it", "Stop IMAP extraction before clearing.")
            return
        self.ext_raw_text.delete("1.0", "end")
        self.ext_phones_text.delete("1.0", "end")
        self._full_ext_raw_buffer = ""
        for item in self.ext_tree.get_children():
            self.ext_tree.delete(item)
        for item in self.imap_log_tree.get_children():
            self.imap_log_tree.delete(item)
        with self.ext_lock:
            self.extracted_emails.clear()
            self.extracted_phones.clear()
            self.extracted_pairs.clear()
            self._seen_ext_emails.clear()
            self.valid_imap_raw_lines.clear()
            self.imap_ok_count = 0
            self.imap_fail_count = 0
        self.ext_progress["value"] = 0
        self._update_ext_char_count()
        self.ext_counts_lbl.config(
            text="IMAP OK: 0 | Fail: 0   ||   Unique Emails: 0   |   Named: 0   |   Phones: 0"
        )
        self.ext_status_lbl.config(text="Status: READY (Cleared)")


def main():
    root = tk.Tk()
    MHItDesktopApp(root)
    root.mainloop()


if __name__ == "__main__":
    main()