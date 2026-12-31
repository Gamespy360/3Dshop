#!/usr/bin/env python3
"""
THE 3D SHOP Order Server (Zero External Dependencies)
- Serves static mobile-first storefront from ./public (Keychains + 3D Printed Products)
- Reads editable pricing from ./config/pricing.json and catalog from ./config/products.json
- Saves order requests + binary STL files + color/print sheet
  into ./orders/<CustomerName>_<YYYY-MM-DD>/
- Provides admin-only Orders API + ZIP / individual file downloads
"""

from __future__ import annotations

import base64
import datetime as dt
import hmac
import io
import json
import mimetypes
import os
import re
import secrets
import shutil
import sys
import zipfile
from http import HTTPStatus
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any
from urllib.parse import parse_qs, quote, unquote, urlparse

ROOT_DIR = Path(__file__).resolve().parent
PUBLIC_DIR = ROOT_DIR / "public"
CONFIG_PATH = ROOT_DIR / "config" / "pricing.json"
PRODUCTS_CONFIG_PATH = ROOT_DIR / "config" / "products.json"
PRODUCTS_DIR = PUBLIC_DIR / "products"
THUMBNAILS_DIR = PUBLIC_DIR / "thumbnails"
ADMIN_CONFIG_PATH = ROOT_DIR / "config" / "admin.json"
ORDERS_DIR = Path(os.environ.get("ORDERS_DIR", str(ROOT_DIR / "orders"))).resolve()


def load_admin_password() -> str:
    env_pw = (os.environ.get("SHOP_ADMIN_PASSWORD") or os.environ.get("KEYFORGE_ADMIN_PASSWORD") or "").strip()
    if env_pw:
        return env_pw
    if ADMIN_CONFIG_PATH.exists():
        try:
            data = json.loads(ADMIN_CONFIG_PATH.read_text(encoding="utf-8"))
            pw = str(data.get("admin_password", "")).strip()
            if pw:
                return pw
        except Exception:
            pass
    ADMIN_CONFIG_PATH.parent.mkdir(parents=True, exist_ok=True)
    pw = secrets.token_urlsafe(6)
    ADMIN_CONFIG_PATH.write_text(
        json.dumps(
            {
                "_note": "Password required to open the Orders tab or download saved customer folders remotely.",
                "admin_password": pw,
            },
            indent=2,
        ),
        encoding="utf-8",
    )
    return pw

MAX_BODY_BYTES = 45 * 1024 * 1024  # 45 MB safety cap for multi-part STLs + PNG proof
SAFE_FILE_RE = re.compile(r"^[A-Za-z0-9 ._+\(\)-]+$")
SAFE_FOLDER_RE = re.compile(r"^[A-Za-z0-9._-]+$")


def sanitize_folder_part(name: str, fallback: str = "Customer") -> str:
    cleaned = re.sub(r"[^A-Za-z0-9]+", "_", name.strip()).strip("_")
    if not cleaned:
        cleaned = fallback
    return cleaned[:42]


def unique_order_dir(customer_name: str, date_str: str) -> Path:
    ORDERS_DIR.mkdir(parents=True, exist_ok=True)
    safe_name = sanitize_folder_part(customer_name)
    base_folder = f"{safe_name}_{date_str}"
    candidate = ORDERS_DIR / base_folder
    idx = 2
    while candidate.exists():
        candidate = ORDERS_DIR / f"{base_folder}_{idx}"
        idx += 1
    candidate.mkdir(parents=True, exist_ok=False)
    return candidate


def _clean_product_title(stem: str) -> str:
    cleaned = re.sub(r"[+_]+", " ", stem)
    cleaned = re.sub(r"\s*-\s*", " ", cleaned)
    cleaned = re.sub(r"\b3mf\b", "", cleaned, flags=re.IGNORECASE)
    cleaned = re.sub(r"\s+", " ", cleaned).strip()
    return cleaned or stem


def _safe_rel_model_path(raw: str) -> str | None:
    rel = raw.replace("\\", "/").strip().lstrip("/")
    if not rel or ".." in rel:
        return None
    parts = rel.split("/")
    if any(not part or not SAFE_FILE_RE.match(part) for part in parts):
        return None
    return "/".join(parts)


def load_products() -> list[dict[str, Any]]:
    overrides: dict[str, dict[str, Any]] = {}
    default_price = 150.00
    if PRODUCTS_CONFIG_PATH.exists():
        data = json.loads(PRODUCTS_CONFIG_PATH.read_text(encoding="utf-8"))
        if isinstance(data, dict):
            default_price = float(data.get("default_price", default_price))
            for p in data.get("products") or []:
                if not isinstance(p, dict):
                    continue
                rel = _safe_rel_model_path(str(p.get("model") or p.get("stl") or ""))
                if rel:
                    overrides[rel.lower()] = p

    out: list[dict[str, Any]] = []
    if PRODUCTS_DIR.exists():
        for file_path in sorted(PRODUCTS_DIR.rglob("*"), key=lambda x: x.relative_to(PRODUCTS_DIR).as_posix().lower()):
            if not file_path.is_file() or file_path.suffix.lower() not in (".3mf", ".stl"):
                continue
            rel_posix = file_path.relative_to(PRODUCTS_DIR).as_posix()
            safe_rel = _safe_rel_model_path(rel_posix)
            if not safe_rel:
                continue
            parts = safe_rel.split("/")
            folder_cat = parts[0] if len(parts) > 1 else "Other"
            ov = overrides.get(safe_rel.lower()) or {}
            slug = re.sub(r"[^a-z0-9]+", "-", safe_rel.lower().rsplit(".", 1)[0]).strip("-")
            encoded_url = "/products/" + "/".join(quote(seg) for seg in parts)
            prod_id = str(ov.get("id") or slug)
            static_thumb = THUMBNAILS_DIR / f"{prod_id}.png"
            thumb_url = (
                f"/thumbnails/{quote(static_thumb.name)}"
                if static_thumb.is_file()
                else (f"/api/products/{quote(prod_id)}/thumb" if file_path.suffix.lower() == ".3mf" else "")
            )
            item = {
                "id": prod_id,
                "category": str(ov.get("category") or folder_cat),
                "name": str(ov.get("name") or _clean_product_title(file_path.stem)),
                "description": str(ov.get("description") or ""),
                "price": float(ov.get("price", default_price)),
                "model": safe_rel,
                "stl": safe_rel,
                "filename": file_path.name,
                "model_url": encoded_url,
                "stl_url": encoded_url,
                "thumbnail_url": thumb_url,
                "color_labels": ov.get("color_labels") if isinstance(ov.get("color_labels"), dict) else {},
                "locked_slots": [str(s) for s in (ov.get("locked_slots") or [])] if isinstance(ov.get("locked_slots"), list) else [],
                "price_note": str(ov.get("price_note") or ""),
                "badge": str(ov.get("badge") or ""),
                "highlight": bool(ov.get("highlight")),
                "selectable_items": bool(ov.get("selectable_items")),
                "item_labels": ov.get("item_labels") if isinstance(ov.get("item_labels"), dict) else {},
                "item_order": ov.get("item_order") if isinstance(ov.get("item_order"), list) else [],
                "group_id": str(ov.get("group_id") or ""),
                "group_name": str(ov.get("group_name") or ""),
                "group_desc": str(ov.get("group_desc") or ""),
                "variant_size": str(ov.get("variant_size") or ""),
                "variant_slides": str(ov.get("variant_slides") or ""),
                "variant_label": str(ov.get("variant_label") or ""),
                "default_color": ov.get("default_color"),
                "dimensions_mm": ov.get("dimensions_mm") if isinstance(ov.get("dimensions_mm"), dict) else {},
                "exists": True,
            }
            out.append(item)

    out.sort(key=lambda x: (x["category"].lower(), x["name"].lower()))
    return out


def format_order_txt(order: dict[str, Any], folder_name: str) -> str:
    cust = order.get("customer", {})
    design = order.get("design", {})
    product = order.get("product", {}) or {}
    dims = order.get("dimensions_mm", {})
    colors = order.get("colors", {})
    nfc = design.get("nfc", {}) or {}
    pricing = order.get("pricing", {})
    files = order.get("saved_files", [])
    is_product = order.get("order_type") == "product" or bool(product.get("id"))

    qty = product.get("qty", 1) if is_product else design.get("qty", 1)
    lines = [
        "====================================================",
        "  THE 3D SHOP — ORDER SHEET",
        "====================================================",
        f"Folder       : {folder_name}",
        f"Type         : {'3D Printed Product' if is_product else 'Custom Keychain'}",
        f"Date         : {order.get('submitted_at', '')}",
        f"Order ID     : {order.get('order_id', '')}",
        "",
        "--- CUSTOMER ---",
        f"Name         : {cust.get('name', '')}",
        f"Phone / WA   : {cust.get('phone', '') or '—'}",
        f"Quantity     : {qty}",
        f"Est. Price   : {pricing.get('currency', 'Tk ')}{pricing.get('total_price', 0):.2f} ({pricing.get('currency', 'Tk ')}{pricing.get('unit_price', 0):.2f} ea — placeholder)",
        f"Notes        : {cust.get('notes', '') or '—'}",
        "",
    ]

    if is_product:
        piece_note = f" — {product.get('piece_label')}" if product.get("piece_label") else ""
        lines.extend([
            "--- PRODUCT ---",
            f"Item         : {product.get('name', '')}{piece_note}  [{product.get('model') or product.get('stl', '—')}]",
            f"Dimensions   : {dims.get('width', 0):.1f} x {dims.get('depth', 0):.1f} x {dims.get('height', 0):.1f} mm",
            "",
            "--- COLORS ---",
        ])
    else:
        lines.extend([
            "--- DESIGN ---",
            f"Name Text    : {design.get('name', '')}  ({design.get('font_label') or design.get('font', 'fredoka')}, {design.get('fontSize', 13.5)} mm)",
            f"Base Height  : {design.get('baseThick', 2.8)} mm",
            f"Raised Height: {design.get('raiseHeight', 1.4)} mm (text, icon & border)",
            f"Outer Border : {'Yes' if design.get('rimEnabled') else 'No'}",
            f"Icon         : {design.get('icon', 'none')}" + (f" ({design.get('iconPos', 'left')}, {design.get('iconSize', 'auto')} mm height, gap {design.get('iconGap', 'auto')} mm)" if design.get('icon', 'none') != 'none' else ""),
            f"Shape        : {design.get('shape', 'contour')} ({design.get('roundness', 50)}% round)",
            f"Keyring Hole : {design.get('holePos', 'left')}",
            f"Dimensions   : {dims.get('width', 0):.1f} x {dims.get('height', 0):.1f} x {dims.get('depth', 0):.1f} mm",
            "",
            "--- COLORS (PER STL FILE) ---",
        ])

    for part_name, meta in colors.items():
        if not meta or not meta.get("used"):
            continue
        lines.append(f"  * {part_name:<8} -> {meta.get('name', 'Custom'):<12} ({meta.get('hex', '#000000')})  [{meta.get('file', '—')}]")

    if not is_product:
        lines.extend(["", "--- NFC TAG SLOT ---"])
        if nfc.get("enabled"):
            layer_h = float(nfc.get("layer_height", 0.2))
            pause_z = float(nfc.get("pause_z", 0.0))
            pause_layer = round(pause_z / layer_h) if layer_h > 0 else 0
            lines.extend([
                "  ENABLED (hollow pocket inside base.stl)",
                f"  Tag Size     : {nfc.get('preset_label', 'NTAG213 NFC Sticker Tag – 27mm Round')} -> pocket {nfc.get('cavity_dia', 0):.1f} mm x {nfc.get('cavity_height', 0):.2f} mm",
                f"  >> PAUSE AT  : Z = {pause_z:.2f} mm (Layer {pause_layer} @ {layer_h:.2f} mm)",
                f"  Tag Link/Note: {nfc.get('data_note', '') or '—'}",
            ])
        else:
            lines.append("  None (solid base)")

    lines.extend([
        "",
        "--- FILES ---",
        *[f"  - {f}" for f in files],
        "====================================================",
        "",
    ])
    return "\n".join(lines)


class KeyForgeHandler(SimpleHTTPRequestHandler):
    def __init__(self, *args: Any, **kwargs: Any) -> None:
        super().__init__(*args, directory=str(PUBLIC_DIR), **kwargs)

    def log_message(self, format: str, *args: Any) -> None:
        sys.stdout.write(f"[3DShop] {self.address_string()} - {format % args}\n")

    def end_headers(self) -> None:
        # Prevent stale cached HTML/CSS/JS mismatches after updates
        path = unquote(urlparse(self.path).path).lower()
        if path in ("", "/") or path.endswith((".html", ".css", ".js", ".json")):
            self.send_header("Cache-Control", "no-store, no-cache, must-revalidate, max-age=0")
            self.send_header("Pragma", "no-cache")
            self.send_header("Expires", "0")
        super().end_headers()

    def _send_json(self, payload: Any, status: int = 200) -> None:
        data = json.dumps(payload, indent=2).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(data)

    def _read_json_body(self) -> dict[str, Any]:
        length = int(self.headers.get("Content-Length", "0"))
        if length <= 0 or length > MAX_BODY_BYTES:
            raise ValueError("Invalid or oversized request payload.")
        raw = self.rfile.read(length)
        return json.loads(raw.decode("utf-8"))

    def _is_admin(self, parsed: Any) -> bool:
        expected = load_admin_password()
        provided = self.headers.get("X-Admin-Password", "").strip()
        if not provided:
            qs = parse_qs(parsed.query)
            vals = qs.get("key") or []
            if vals:
                provided = str(vals[0]).strip()
        if not provided:
            return False
        return hmac.compare_digest(provided.encode("utf-8"), expected.encode("utf-8"))

    def do_GET(self) -> None:
        parsed = urlparse(self.path)
        path = unquote(parsed.path)

        if path == "/api/health":
            self._send_json({"ok": True})
            return

        if path == "/api/config":
            try:
                cfg = json.loads(CONFIG_PATH.read_text(encoding="utf-8"))
                self._send_json(cfg)
            except Exception as exc:
                self._send_json({"error": str(exc)}, status=500)
            return

        if path == "/api/products":
            try:
                items = load_products()
                cats = sorted({p["category"] for p in items}, key=lambda c: c.lower())
                self._send_json({"categories": cats, "products": items})
            except Exception as exc:
                self._send_json({"error": str(exc)}, status=500)
            return

        # Auto-extract embedded thumbnail PNG for any newly added .3mf product
        if path.startswith("/api/products/") and path.endswith("/thumb"):
            pid = path[len("/api/products/"):-len("/thumb")].strip("/")
            match = next((p for p in load_products() if p["id"] == pid), None)
            if not match:
                self._send_json({"error": "Product not found"}, status=404)
                return
            model_path = (PRODUCTS_DIR / match["model"]).resolve()
            if PRODUCTS_DIR.resolve() not in model_path.parents or model_path.suffix.lower() != ".3mf" or not model_path.is_file():
                self._send_json({"error": "Thumbnail not available"}, status=404)
                return
            try:
                with zipfile.ZipFile(model_path) as zf:
                    names = set(zf.namelist())
                    pick = next((n for n in ("Auxiliaries/.thumbnails/thumbnail_3mf.png", "Metadata/plate_1.png") if n in names), None)
                    if not pick:
                        self._send_json({"error": "No thumbnail in 3MF"}, status=404)
                        return
                    data = zf.read(pick)
                self.send_response(HTTPStatus.OK)
                self.send_header("Content-Type", "image/png")
                self.send_header("Content-Length", str(len(data)))
                self.send_header("Cache-Control", "public, max-age=3600")
                self.end_headers()
                self.wfile.write(data)
            except Exception as exc:
                self._send_json({"error": str(exc)}, status=500)
            return

        if path == "/api/orders":
            if not self._is_admin(parsed):
                self._send_json({"error": "Admin password required."}, status=401)
                return
            ORDERS_DIR.mkdir(parents=True, exist_ok=True)
            orders = []
            for entry in sorted(ORDERS_DIR.iterdir(), key=lambda p: p.stat().st_mtime, reverse=True):
                if not entry.is_dir():
                    continue
                meta_path = entry / "order_details.json"
                if meta_path.exists():
                    try:
                        meta = json.loads(meta_path.read_text(encoding="utf-8"))
                        meta["folder_name"] = entry.name
                        meta["folder_path"] = str(entry)
                        meta["has_preview"] = (entry / "preview.png").exists()
                        meta["files"] = sorted(p.name for p in entry.iterdir() if p.is_file())
                        orders.append(meta)
                    except Exception:
                        continue
            self._send_json({"orders": orders, "orders_dir": str(ORDERS_DIR)})
            return

        # /api/orders/<folder>/zip or /api/orders/<folder>/<filename>
        if path.startswith("/api/orders/"):
            if not self._is_admin(parsed):
                self._send_json({"error": "Admin password required."}, status=401)
                return
            parts = path[len("/api/orders/"):].split("/")
            if len(parts) == 2:
                folder_name, target = parts
                if not SAFE_FOLDER_RE.match(folder_name):
                    self._send_json({"error": "Invalid folder name"}, status=400)
                    return
                folder_path = (ORDERS_DIR / folder_name).resolve()
                if ORDERS_DIR.resolve() not in folder_path.parents or not folder_path.is_dir():
                    self._send_json({"error": "Order folder not found"}, status=404)
                    return

                if target == "zip":
                    buf = io.BytesIO()
                    with zipfile.ZipFile(buf, "w", compression=zipfile.ZIP_DEFLATED) as zf:
                        for f in sorted(folder_path.iterdir()):
                            if f.is_file():
                                zf.write(f, arcname=f"{folder_name}/{f.name}")
                    data = buf.getvalue()
                    self.send_response(HTTPStatus.OK)
                    self.send_header("Content-Type", "application/zip")
                    self.send_header("Content-Disposition", f'attachment; filename="{folder_name}.zip"')
                    self.send_header("Content-Length", str(len(data)))
                    self.end_headers()
                    self.wfile.write(data)
                    return

                if ".." in target or not SAFE_FILE_RE.match(target):
                    self._send_json({"error": "Invalid file name"}, status=400)
                    return
                file_path = (folder_path / target).resolve()
                if folder_path not in file_path.parents or not file_path.is_file():
                    self._send_json({"error": "File not found"}, status=404)
                    return
                data = file_path.read_bytes()
                ctype, _ = mimetypes.guess_type(target)
                self.send_response(HTTPStatus.OK)
                self.send_header("Content-Type", ctype or "application/octet-stream")
                if target != "preview.png":
                    self.send_header("Content-Disposition", f'attachment; filename="{target}"')
                self.send_header("Content-Length", str(len(data)))
                self.end_headers()
                self.wfile.write(data)
                return

        if path == "/":
            self.path = "/index.html"
        elif path in ("/admin", "/admin/"):
            self.path = "/admin.html"
        try:
            super().do_GET()
        except (BrokenPipeError, ConnectionAbortedError, ConnectionResetError):
            pass

    def do_POST(self) -> None:
        parsed = urlparse(self.path)
        if parsed.path != "/api/orders":
            self._send_json({"error": "Not found"}, status=404)
            return

        try:
            payload = self._read_json_body()
        except Exception as exc:
            self._send_json({"error": f"Bad request body: {exc}"}, status=400)
            return

        customer = payload.get("customer") or {}
        customer_name = str(customer.get("name", "")).strip()
        if not customer_name:
            self._send_json({"error": "Customer name is required."}, status=400)
            return

        order_type = str(payload.get("order_type") or "keychain").strip().lower()
        stls: dict[str, str] = payload.get("stls") or {}
        product_req = payload.get("product") or {}

        matched_product: dict[str, Any] | None = None
        if order_type == "product":
            pid = str(product_req.get("id") or "").strip()
            for p in load_products():
                if p.get("id") == pid:
                    matched_product = p
                    break
            if not matched_product or not matched_product.get("exists"):
                self._send_json({"error": "Selected product was not found."}, status=400)
                return
        elif not stls:
            self._send_json({"error": "At least one STL file payload is required."}, status=400)
            return

        now = dt.datetime.now()
        date_str = now.strftime("%Y-%m-%d")
        order_dir = unique_order_dir(customer_name, date_str)
        folder_name = order_dir.name
        order_id = f"3DS-{now.strftime('%Y%m%d-%H%M%S')}"

        saved_files: list[str] = []
        try:
            if order_type == "product" and matched_product is not None:
                rel_model = str(matched_product["model"])
                src_model = (PRODUCTS_DIR / rel_model).resolve()
                if PRODUCTS_DIR.resolve() not in src_model.parents or not src_model.is_file():
                    raise ValueError("Product 3D file is missing.")
                out_name = src_model.name
                shutil.copy2(src_model, order_dir / out_name)
                saved_files.append(out_name)
            else:
                for fname, b64 in stls.items():
                    if not SAFE_FILE_RE.match(fname) or not fname.lower().endswith(".stl"):
                        continue
                    raw_stl = base64.b64decode(b64)
                    (order_dir / fname).write_bytes(raw_stl)
                    saved_files.append(fname)

            if not saved_files:
                raise ValueError("No valid STL files were saved.")

            preview_b64 = payload.get("preview_png")
            if isinstance(preview_b64, str) and preview_b64.startswith("data:image/png;base64,"):
                raw_png = base64.b64decode(preview_b64.split(",", 1)[1])
                (order_dir / "preview.png").write_bytes(raw_png)
                saved_files.append("preview.png")

            record = {
                "order_id": order_id,
                "order_type": "product" if order_type == "product" else "keychain",
                "folder_name": folder_name,
                "folder_path": str(order_dir),
                "submitted_at": now.strftime("%Y-%m-%d %H:%M:%S"),
                "customer": customer,
                "design": payload.get("design") or {},
                "product": product_req if order_type == "product" else {},
                "dimensions_mm": payload.get("dimensions_mm") or {},
                "colors": payload.get("colors") or {},
                "pricing": payload.get("pricing") or {},
                "saved_files": sorted(saved_files + ["order_details.txt", "order_details.json"]),
            }

            txt_content = format_order_txt(record, folder_name)
            (order_dir / "order_details.txt").write_text(txt_content, encoding="utf-8")
            (order_dir / "order_details.json").write_text(json.dumps(record, indent=2), encoding="utf-8")

            self._send_json(
                {
                    "ok": True,
                    "order_id": order_id,
                    "folder_name": folder_name,
                    "folder_path": str(order_dir),
                    "saved_files": record["saved_files"],
                },
                status=201,
            )
        except Exception as exc:
            self._send_json({"error": f"Failed saving order: {exc}"}, status=500)


def main() -> None:
    port = int(os.environ.get("PORT", "8080"))
    host = os.environ.get("HOST", "0.0.0.0")
    ORDERS_DIR.mkdir(parents=True, exist_ok=True)
    server = ThreadingHTTPServer((host, port), KeyForgeHandler)
    pw = load_admin_password()
    print("============================================================")
    print("  THE 3D SHOP Server")
    print(f"  Local URL   : http://localhost:{port}")
    print(f"  Orders Dir  : {ORDERS_DIR}")
    print(f"  Pricing Cfg : {CONFIG_PATH}")
    print(f"  Products Cfg: {PRODUCTS_CONFIG_PATH}")
    print(f"  Admin Pass  : {pw}  (edit in {ADMIN_CONFIG_PATH})")
    print("  Press Ctrl+C to stop.")
    print("============================================================")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nShutting down...")
        server.server_close()


if __name__ == "__main__":
    main()
