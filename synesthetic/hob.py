"""Hob (github.com/mrwells1216/Hob) inside the app: its widget talks to the routes below, and they keep its notes in
the same fixes store as the built-in review mode, so `python fixes.py list` shows both and closing one closes it in
either tool. Hob's own server (hob.py) isn't needed here.

Hob's kinds and marks map onto the store's: a highlight is a "text" entry, anything else a "shot" (a note from the
inbox is a shot with no picture), and an idea is kept as a fix. Hob's own kind and mark ride along in the context,
so its panel shows them back the way they were made.

Routes (behind the app's same-origin check; Vercel passes the path as ?_p=):
  GET  hob/api/items            open items, newest first (?status=all for every one)
  POST hob/api/items            save one
  GET  hob/api/log              closed items and the app's recent commits
  GET  hob/api/shots/<ref>.png  an item's picture
"""
from __future__ import annotations

import json
import re

from . import fixes as fixmod

KINDS = ("idea", "fix", "highlight", "shot")
MARKS = ("idea", "fix", "good", "bad")


def from_hob(data) -> tuple[dict, bytes | None]:
    """One entry from Hob's widget, checked and turned into the fixes store's shape."""
    if not isinstance(data, dict):
        raise fixmod.FixError("Send the entry as a JSON object.")
    kind = data.get("kind")
    if kind not in KINDS:
        raise fixmod.FixError(f"Kind must be one of {', '.join(KINDS)}.")
    mark = data.get("mark") or ("fix" if kind == "fix" else "idea")
    if mark not in MARKS:
        raise fixmod.FixError(f"Mark must be one of {', '.join(MARKS)}.")
    ctx = data.get("context") if isinstance(data.get("context"), dict) else {}
    tag = {"via": "hob", "hob": {"kind": kind, "mark": mark}}
    if isinstance(data.get("app"), str) and data["app"]:
        tag["app"] = data["app"][:80]
    entry = {"kind": "text" if kind == "highlight" else "shot", "mark": "fix" if mark == "idea" else mark,
             "text": data.get("text"), "note": data.get("note"), "image": data.get("image"),
             "section": data.get("section"), "page": data.get("page"), "context": {**ctx, **tag}}
    try:
        return fixmod.clean_entry(entry)
    except fixmod.FixError as e:
        if "context" not in str(e).lower():
            raise
        entry["context"] = tag   # a page context too long to keep: the note and the picture still count
        return fixmod.clean_entry(entry)


def to_hob(row: dict) -> dict:
    """A row of the store's public list as Hob's panel expects an item."""
    h = row.get("hob") if isinstance(row.get("hob"), dict) else {}
    return {"id": row["ref"], "made": row.get("made"), "kind": h.get("kind") or ("highlight" if row.get("kind") == "text" else "shot"),
            "mark": h.get("mark") or row.get("mark"), "page": row.get("page") or "", "section": row.get("section") or "",
            "note": row.get("note") or "", "text": row.get("text") or "", "has_image": bool(row.get("picture")),
            "status": row.get("status"), "review": row.get("review"), "reviewed": row.get("reviewed"),
            "app": row.get("app") or "Synesthetic Layer"}


def items(rows: list[dict], everything: bool = False) -> list[dict]:
    return [to_hob(r) for r in rows if everything or r.get("status") == "open"]


def log(rows: list[dict], commits: list[dict], limit: int = 40) -> list[dict]:
    """Closed items beside the app's commits (the What's new list), newest first."""
    out = [{"type": "item", "date": i["reviewed"] or i["made"], **i} for i in items(rows, True) if i["status"] != "open"]
    out += [{"type": "commit", "hash": c.get("short", ""), "date": c.get("date", ""), "subject": c.get("title", "")}
            for c in commits[:limit] if isinstance(c, dict)]
    return sorted(out, key=lambda x: x.get("date") or "", reverse=True)[:limit]


SHOT = re.compile(r"hob/api/shots/([0-9A-Za-z-]{1,40})\.png")


def route(path: str) -> str | None:
    """The Hob route a request path names ("items", "log", "shot"), or None."""
    p = path.strip("/")
    if p in ("hob/api/items", "hob/api/log"):
        return p.rsplit("/", 1)[-1]
    if SHOT.fullmatch(p):
        return "shot"
    return None


def shot_ref(path: str) -> str:
    m = SHOT.fullmatch(path.strip("/"))
    return m.group(1) if m else ""


def dumps(obj) -> str:
    return json.dumps(obj, ensure_ascii=False)
