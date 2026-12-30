#!/usr/bin/env python3
"""
Verification utility for KeyForge:
1. Inspects any generated binary .stl files inside an order folder (or a single path):
   - Verifies exact file size matches 84 + 50 * tri_count
   - Computes bounding box (mm), signed volume (cm^3), degenerate triangle count
   - Checks watertight manifoldness (every directed edge (a, b) matches (b, a)!)
2. Optionally verifies server.py API endpoints end-to-end using a tiny test payload
   and cleans up the temporary test folder afterward.
"""

from __future__ import annotations

import base64
import json
import math
import shutil
import struct
import sys
import threading
import urllib.error
import urllib.request
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
import server  # noqa: E402


def inspect_stl(path: Path) -> dict:
    data = path.read_bytes()
    assert len(data) >= 84, f"{path.name}: file too small"
    tri_count = struct.unpack_from("<I", data, 80)[0]
    expected_size = 84 + 50 * tri_count
    assert len(data) == expected_size, f"{path.name}: size mismatch {len(data)} != {expected_size}"

    min_v = [math.inf, math.inf, math.inf]
    max_v = [-math.inf, -math.inf, -math.inf]
    volume_mm3 = 0.0
    degenerate = 0
    directed_edges: Counter[tuple] = Counter()

    def q(v: float) -> int:
        return round(v * 1000)  # 0.001 mm snapping for edge matching

    off = 84
    for _ in range(tri_count):
        vals = struct.unpack_from("<12fH", data, off)
        off += 50
        v0 = (vals[3], vals[4], vals[5])
        v1 = (vals[6], vals[7], vals[8])
        v2 = (vals[9], vals[10], vals[11])
        for v in (v0, v1, v2):
            for k in range(3):
                if v[k] < min_v[k]:
                    min_v[k] = v[k]
                if v[k] > max_v[k]:
                    max_v[k] = v[k]

        ux, uy, uz = v1[0] - v0[0], v1[1] - v0[1], v1[2] - v0[2]
        vx, vy, vz = v2[0] - v0[0], v2[1] - v0[1], v2[2] - v0[2]
        cx = uy * vz - uz * vy
        cy = uz * vx - ux * vz
        cz = ux * vy - uy * vx
        if cx * cx + cy * cy + cz * cz < 1e-12:
            degenerate += 1

        volume_mm3 += (
            v0[0] * (v1[1] * v2[2] - v1[2] * v2[1])
            + v0[1] * (v1[2] * v2[0] - v1[0] * v2[2])
            + v0[2] * (v1[0] * v2[1] - v1[1] * v2[0])
        ) / 6.0

        p0 = (q(v0[0]), q(v0[1]), q(v0[2]))
        p1 = (q(v1[0]), q(v1[1]), q(v1[2]))
        p2 = (q(v2[0]), q(v2[1]), q(v2[2]))
        directed_edges[(p0, p1)] += 1
        directed_edges[(p1, p2)] += 1
        directed_edges[(p2, p0)] += 1

    open_edges = 0
    for (a, b), cnt in directed_edges.items():
        if directed_edges.get((b, a), 0) != cnt:
            open_edges += 1

    return {
        "file": path.name,
        "triangles": tri_count,
        "bbox_mm": [round(max_v[k] - min_v[k], 2) for k in range(3)],
        "volume_cm3": round(volume_mm3 / 1000.0, 4),
        "degenerate": degenerate,
        "open_edges": open_edges,
        "watertight": open_edges == 0 and volume_mm3 > 0,
    }


def make_unit_cube_stl() -> bytes:
    # Closed 10x10x10 mm cube (12 triangles, outward normals)
    pts = [
        (0, 0, 0), (10, 0, 0), (10, 10, 0), (0, 10, 0),
        (0, 0, 10), (10, 0, 10), (10, 10, 10), (0, 10, 10),
    ]
    faces = [
        (0, 2, 1), (0, 3, 2),  # bottom -Z
        (4, 5, 6), (4, 6, 7),  # top +Z
        (0, 1, 5), (0, 5, 4),  # front -Y
        (2, 3, 7), (2, 7, 6),  # back +Y
        (1, 2, 6), (1, 6, 5),  # right +X
        (3, 0, 4), (3, 4, 7),  # left -X
    ]
    buf = bytearray(84 + 50 * len(faces))
    struct.pack_into("<I", buf, 80, len(faces))
    off = 84
    for a, b, c in faces:
        p0, p1, p2 = pts[a], pts[b], pts[c]
        struct.pack_into("<12fH", buf, off, 0, 0, 0, *p0, *p1, *p2, 0)
        off += 50
    return bytes(buf)


def smoke_test_server() -> None:
    httpd = server.ThreadingHTTPServer(("127.0.0.1", 0), server.KeyForgeHandler)
    port = httpd.server_address[1]
    t = threading.Thread(target=httpd.serve_forever, daemon=True)
    t.start()
    created_dir = None
    try:
        # 1) Config
        cfg = json.loads(urllib.request.urlopen(f"http://127.0.0.1:{port}/api/config").read())
        assert "base_keychain" in cfg and "nfc_slot_addon" in cfg

        # 2) POST order with cube STL + NFC info
        cube = make_unit_cube_stl()
        payload = {
            "customer": {"name": "Smoke Test User", "phone": "555-0100", "delivery_method": "Local Pickup"},
            "design": {
                "name": "TEST", "qty": 2, "shape": "pill", "holePos": "left", "holeMount": "tab",
                "baseThick": 3.6, "material": "pla-matte", "hardware": "silver", "rimEnabled": True,
                "nfc": {
                    "enabled": True, "preset_label": "NTAG213 / 215 (25 mm)",
                    "cavity_dia": 25.6, "cavity_height": 1.2, "floor": 1.2, "cover": 1.2,
                    "pause_z": 2.4, "layer_height": 0.2, "pause_layer": 12, "data_note": "https://example.com"
                }
            },
            "dimensions_mm": {"width": 60.0, "height": 32.0, "depth": 5.0},
            "colors": {
                "Base": {"used": True, "name": "Obsidian", "hex": "#1e293b", "file": "base.stl"},
                "Text": {"used": True, "name": "Cloud White", "hex": "#f8fafc", "file": "text.stl"},
            },
            "pricing": {"currency": "$", "unit_price": 12.0, "total_price": 24.0},
            "stls": {"base.stl": base64.b64encode(cube).decode("ascii")},
        }
        req = urllib.request.Request(
            f"http://127.0.0.1:{port}/api/orders",
            data=json.dumps(payload).encode("utf-8"),
            headers={"Content-Type": "application/json"},
            method="POST",
        )
        res = json.loads(urllib.request.urlopen(req).read())
        assert res["ok"] and res["folder_name"].startswith("Smoke_Test_User_"), res
        created_dir = Path(res["folder_path"])
        assert (created_dir / "base.stl").exists()
        assert (created_dir / "order_details.txt").exists()
        assert (created_dir / "order_details.json").exists()
        txt = (created_dir / "order_details.txt").read_text(encoding="utf-8")
        assert "Obsidian" in txt and "PAUSE AT  : Z = 2.40 mm" in txt
        stl_report = inspect_stl(created_dir / "base.stl")
        assert stl_report["watertight"], stl_report

        # 3) GET orders unauthorized must be 401; authorized must succeed
        try:
            urllib.request.urlopen(f"http://127.0.0.1:{port}/api/orders")
            raise AssertionError("Expected 401 without admin password")
        except urllib.error.HTTPError as e:
            assert e.code == 401, e.code

        admin_pw = server.load_admin_password()
        orders_req = urllib.request.Request(
            f"http://127.0.0.1:{port}/api/orders",
            headers={"X-Admin-Password": admin_pw},
        )
        orders_res = json.loads(urllib.request.urlopen(orders_req).read())
        assert any(o["folder_name"] == res["folder_name"] for o in orders_res["orders"])
        zip_req = urllib.request.Request(
            f"http://127.0.0.1:{port}/api/orders/{res['folder_name']}/zip",
            headers={"X-Admin-Password": admin_pw},
        )
        zip_bytes = urllib.request.urlopen(zip_req).read()
        assert zip_bytes[:2] == b"PK"

        print("SERVER SMOKE TEST: PASS")
        print(f"  Created & verified folder: {res['folder_name']}")
        print(f"  order_details.txt NFC & color check: OK")
        print(f"  ZIP download check: {len(zip_bytes)} bytes OK")
        print(f"  Sample STL check: {stl_report}")
    finally:
        httpd.shutdown()
        httpd.server_close()
        if created_dir and created_dir.exists():
            shutil.rmtree(created_dir)


if __name__ == "__main__":
    if len(sys.argv) > 1:
        target = Path(sys.argv[1])
        files = sorted(target.glob("*.stl")) if target.is_dir() else [target]
        for f in files:
            print(json.dumps(inspect_stl(f)))
    else:
        smoke_test_server()
