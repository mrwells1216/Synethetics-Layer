"""Hob (github.com/mrwells1216/Hob) inside the app: its routes keep notes in the fixes store."""
import base64
import json
import threading
import urllib.error
import urllib.request

import pytest

from synesthetic import fixes as fx
from synesthetic import hob

PNG = "data:image/png;base64," + base64.b64encode(
    bytes.fromhex("89504e470d0a1a0a0000000d4948445200000001000000010806000000"
                  "1f15c4890000000d49444154789c6360000002000154a24f5d0000000049454e44ae426082")).decode()


def test_from_hob_maps_kinds_and_marks_and_keeps_them_in_the_context():
    e, png = hob.from_hob({"kind": "highlight", "mark": "idea", "text": "Tree", "note": "bigger", "app": "X"})
    assert (e["kind"], e["mark"], png) == ("text", "fix", None)
    assert json.loads(e["context"])["hob"] == {"kind": "highlight", "mark": "idea"}
    e, png = hob.from_hob({"kind": "shot", "mark": "bad", "image": PNG, "context": {"viewport": [1, 2]}})
    assert (e["kind"], e["mark"]) == ("shot", "bad") and png.startswith(b"\x89PNG")
    e, _ = hob.from_hob({"kind": "idea", "note": "a new tab"})   # from the inbox: a note, no picture
    assert (e["kind"], e["mark"]) == ("shot", "fix")
    e, _ = hob.from_hob({"kind": "fix", "note": "x", "context": {"big": "y" * 9000}})   # too long: dropped
    assert json.loads(e["context"]) == {"via": "hob", "hob": {"kind": "fix", "mark": "fix"}}
    for bad in ({"kind": "nope"}, {"kind": "idea", "mark": "meh"}, {"kind": "highlight", "text": ""}, "x"):
        with pytest.raises(fx.FixError):
            hob.from_hob(bad)


def test_round_trip_through_the_store(tmp_path):
    store = fx.LocalStore(tmp_path)
    store.add(*hob.from_hob({"kind": "idea", "note": "made with Hob", "page": "/#how"}))
    store.add(*fx.clean_entry({"kind": "text", "mark": "good", "text": "built-in"}))
    got = hob.items(store.public())
    assert [(i["kind"], i["mark"], i["note"] or i["text"]) for i in got] == [
        ("highlight", "good", "built-in"), ("idea", "idea", "made with Hob")]
    assert got[1]["page"] == "/#how" and got[1]["has_image"] is False
    store.close(1, "done", "Added it")
    assert [i["id"] for i in hob.items(store.public())] == ["2"]
    log = hob.log(store.public(), [{"short": "abc1234", "date": "2000-01-01T00:00:00+00:00", "title": "Old"}])
    assert log[0]["type"] == "item" and log[0]["review"] == "Added it" and log[-1]["subject"] == "Old"


def test_routes():
    assert hob.route("hob/api/items") == "items" and hob.route("/hob/api/log") == "log"
    assert hob.route("hob/api/shots/20261214T183007-dbdb94.png") == "shot" and hob.route("hob/api/x") is None
    assert hob.route("hob/api/shots/../x.png") is None


@pytest.fixture()
def server(tmp_path, monkeypatch):
    monkeypatch.setenv("SYNESTHETIC_DATA", str(tmp_path))
    from synesthetic.serve import make_server
    srv = make_server("127.0.0.1", 0)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    yield f"http://127.0.0.1:{srv.server_address[1]}"
    srv.shutdown()


def call(base, path, data=None, origin=None):
    req = urllib.request.Request(base + path, data=json.dumps(data).encode() if data is not None else None,
                                 method="POST" if data is not None else "GET",
                                 headers={"Content-Type": "application/json", **({"Origin": origin} if origin else {})})
    return urllib.request.urlopen(req, timeout=10)


def test_hob_api_on_the_app_server(server):
    assert b"window.hob" in urllib.request.urlopen(server + "/hob.js", timeout=10).read()
    r = call(server, "/hob/api/items", {"kind": "shot", "mark": "fix", "note": "frame", "image": PNG})
    item = json.loads(r.read())["item"]
    assert r.status == 201 and item["has_image"] and item["kind"] == "shot"
    items = json.loads(call(server, "/hob/api/items").read())["items"]
    assert [i["note"] for i in items] == ["frame"]
    pic = call(server, f"/hob/api/shots/{item['id']}.png")
    assert pic.headers["Content-Type"] == "image/png" and pic.read().startswith(b"\x89PNG")
    assert "log" in json.loads(call(server, "/hob/api/log").read())
    with pytest.raises(urllib.error.HTTPError) as e:
        call(server, "/hob/api/items", {"kind": "idea", "note": "x"}, origin="https://evil.example")
    assert e.value.code == 403
    with pytest.raises(urllib.error.HTTPError) as e:
        call(server, "/hob/api/items", {"kind": "nope"})
    assert e.value.code == 400


def test_review_tool_choice_is_in_settings(server):
    html = urllib.request.urlopen(server + "/", timeout=10).read().decode()
    assert 'id="dev-tool"' in html and '"hobV"' in html
