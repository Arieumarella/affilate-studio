"""Minimal headless bridge for HanaokaYuzu/Gemini-API (gemini_webapi).

Run via `uv run --no-project --python 3.12 --with gemini-webapi python scripts/gemini_bridge.py ...`.
Outputs a single JSON line to stdout and never prints cookie secrets.
"""

from __future__ import annotations

import argparse
import asyncio
import json
import sys
from pathlib import Path


def emit(payload: dict, exit_code: int = 0) -> None:
    print(json.dumps(payload, ensure_ascii=False), flush=True)
    raise SystemExit(exit_code)


def is_auth_error(exc: Exception) -> bool:
    name = type(exc).__name__.lower()
    msg = str(exc).lower()
    return (
        "auth" in name
        or "cookie" in name
        or "unauthorized" in msg
        or "401" in msg
        or "403" in msg
        or "1psid" in msg
        or "expired" in msg
        or "login" in msg
    )


async def run_bridge(args: argparse.Namespace) -> None:
    cookies_path = Path(args.cookies)
    if not cookies_path.is_file():
        emit(
            {
                "ok": False,
                "error_code": "AUTH_REQUIRED",
                "error": f"File cookie Gemini belum ada: {cookies_path}. Jalankan login-gemini.bat sekali.",
            },
            exit_code=3,
        )

    try:
        cookies_data = json.loads(cookies_path.read_text(encoding="utf-8"))
    except Exception as exc:  # noqa: BLE001
        emit(
            {
                "ok": False,
                "error_code": "AUTH_REQUIRED",
                "error": f"File cookie Gemini rusak ({type(exc).__name__}). Jalankan ulang login-gemini.bat.",
            },
            exit_code=3,
        )

    psid = str(cookies_data.get("secure_1psid") or "").strip()
    psidts = str(cookies_data.get("secure_1psidts") or "").strip() or None
    if not psid:
        emit(
            {
                "ok": False,
                "error_code": "AUTH_REQUIRED",
                "error": "secure_1psid kosong di gemini_cookies.json. Jalankan ulang login-gemini.bat.",
            },
            exit_code=3,
        )

    prompt = Path(args.prompt_file).read_text(encoding="utf-8")
    files = [Path(p) for p in (args.image or [])]
    for f in files:
        if not f.is_file():
            emit({"ok": False, "error_code": "BAD_INPUT", "error": f"File gambar tidak ditemukan: {f}"}, exit_code=2)

    try:
        from gemini_webapi import GeminiClient
    except Exception as exc:  # noqa: BLE001
        emit(
            {
                "ok": False,
                "error_code": "DEPENDENCY_MISSING",
                "error": f"gemini-webapi belum tersedia ({type(exc).__name__}: {exc}). Pastikan `uv` terpasang.",
            },
            exit_code=1,
        )

    extra_cookies = cookies_data.get("cookies") if isinstance(cookies_data.get("cookies"), dict) else {}
    client = GeminiClient(psid, psidts)
    if extra_cookies and hasattr(client, "cookies"):
        target = client.cookies
        for k, v in extra_cookies.items():
            if not isinstance(k, str) or not isinstance(v, str) or not v:
                continue
            if hasattr(target, "set"):
                try:
                    # curl_cffi Cookies require domain=".google.com" for authenticated batchexecute calls.
                    target.set(k, v, domain=".google.com", path="/")
                except TypeError:
                    target.set(k, v)
                except Exception:  # noqa: BLE001
                    pass
            elif isinstance(target, dict):
                target.setdefault(k, v)
    try:
        # Guard against upstream gemini_webapi self-lock deadlock on HTTP 401 inside _fetch_user_status.
        await asyncio.wait_for(
            client.init(timeout=30, auto_close=False, auto_refresh=False),
            timeout=35,
        )
    except asyncio.TimeoutError:
        emit(
            {
                "ok": False,
                "error_code": "AUTH_REQUIRED",
                "error": (
                    "Init Gemini Web timeout (biasanya karena HTTP 401 / cookie kedaluwarsa atau "
                    "__Secure-1PSIDTS kosong). Jalankan ulang login-gemini.bat dan kirim 1 pesan singkat di Gemini sebelum tekan ENTER."
                ),
            },
            exit_code=3,
        )
    except Exception as exc:  # noqa: BLE001
        code = "AUTH_REQUIRED" if is_auth_error(exc) else "INIT_ERROR"
        emit(
            {"ok": False, "error_code": code, "error": f"{type(exc).__name__}: {exc}"},
            exit_code=3 if code == "AUTH_REQUIRED" else 1,
        )

    requested_model = (args.model or "").strip()
    model_used = requested_model or "default"
    try:
        if requested_model:
            try:
                response = await client.generate_content(
                    prompt,
                    files=files if files else None,
                    model=requested_model,
                )
            except Exception as model_exc:  # noqa: BLE001
                msg = str(model_exc).lower()
                if "model" in msg or "invalid" in msg or "value" in msg or "unknown" in msg:
                    model_used = "default_fallback"
                    response = await client.generate_content(
                        prompt,
                        files=files if files else None,
                    )
                else:
                    raise
        else:
            response = await client.generate_content(
                prompt,
                files=files if files else None,
            )

        text = getattr(response, "text", "") or ""
        if not text.strip():
            emit(
                {"ok": False, "error_code": "EMPTY_RESPONSE", "error": "Gemini mengembalikan respons kosong."},
                exit_code=1,
            )

        # Persist refreshed __Secure-1PSIDTS / __Secure-1PSIDCC when rotated by Gemini Web.
        try:
            refreshed = getattr(client, "cookies", None) or {}
            if hasattr(refreshed, "get"):
                new_psid = refreshed.get("__Secure-1PSID") or psid
                new_psidts = refreshed.get("__Secure-1PSIDTS") or psidts
                new_psidcc = refreshed.get("__Secure-1PSIDCC")
            else:
                new_psid, new_psidts, new_psidcc = psid, psidts, None
            changed = bool(new_psidts and new_psidts != psidts)
            if isinstance(extra_cookies, dict) and new_psidcc and new_psidcc != extra_cookies.get("__Secure-1PSIDCC"):
                changed = True
            if changed:
                merged = dict(extra_cookies) if isinstance(extra_cookies, dict) else {}
                merged["__Secure-1PSID"] = new_psid
                if new_psidts:
                    merged["__Secure-1PSIDTS"] = new_psidts
                if new_psidcc:
                    merged["__Secure-1PSIDCC"] = new_psidcc
                cookies_path.write_text(
                    json.dumps(
                        {
                            "secure_1psid": new_psid,
                            "secure_1psidts": new_psidts,
                            "cookies": merged,
                        },
                        indent=2,
                    ),
                    encoding="utf-8",
                )
        except Exception:  # noqa: BLE001
            pass

        emit(
            {
                "ok": True,
                "text": text,
                "model_used": model_used,
                "url": "https://gemini.google.com/app",
            },
            exit_code=0,
        )
    except SystemExit:
        raise
    except Exception as exc:  # noqa: BLE001
        code = "AUTH_REQUIRED" if is_auth_error(exc) else "GENERATE_ERROR"
        emit(
            {"ok": False, "error_code": code, "error": f"{type(exc).__name__}: {exc}"},
            exit_code=3 if code == "AUTH_REQUIRED" else 1,
        )
    finally:
        close_fn = getattr(client, "close", None)
        if callable(close_fn):
            try:
                await close_fn()
            except Exception:  # noqa: BLE001
                pass


def main() -> None:
    parser = argparse.ArgumentParser(description="Bridge to Gemini Web via gemini_webapi")
    parser.add_argument("--cookies", required=True, help="Path to gemini_cookies.json")
    parser.add_argument("--prompt-file", required=True, help="Path to UTF-8 prompt text file")
    parser.add_argument("--image", action="append", default=[], help="Local image file path (repeatable)")
    parser.add_argument("--model", default="", help="Optional Gemini Web model name (e.g. gemini-2.5-pro)")
    args = parser.parse_args()
    asyncio.run(run_bridge(args))


if __name__ == "__main__":
    main()
