"""Minimal headless bridge for HanaokaYuzu/Gemini-API (gemini_webapi 2.1.x).

Run via `uv run --no-project --python 3.12 --with gemini-webapi python scripts/gemini_bridge.py ...`.
Outputs a single JSON line to stdout and never prints cookie secrets.
"""

from __future__ import annotations

import argparse
import asyncio
import json
import os
import time
from pathlib import Path
from typing import Any


def emit(payload: dict[str, Any], exit_code: int = 0) -> None:
    print(json.dumps(payload, ensure_ascii=False), flush=True)
    raise SystemExit(exit_code)


def is_prompt_echo(text: str, prompt: str) -> bool:
    """Detect when Gemini Web echoes back the prompt verbatim instead of answering."""
    t = " ".join((text or "").split())
    p = " ".join((prompt or "").split())
    if not t:
        return False
    if p and len(p) >= 80 and t.startswith(p[:80]):
        return True
    if "ATURAN WAJIB:" in t and "DATA PRODUK:" in t:
        return True
    return False


def has_real_json_object(text: str) -> bool:
    """Quick structural check so we can retry inside the same open Gemini session."""
    cleaned = (text or "").replace("```json", "").replace("```", "").strip()
    start = cleaned.find("{")
    end = cleaned.rfind("}")
    if start < 0 or end <= start:
        return False
    try:
        obj = json.loads(cleaned[start : end + 1])
    except Exception:  # noqa: BLE001
        return False
    if not isinstance(obj, dict):
        return False
    scenes = obj.get("scenes")
    if not isinstance(scenes, list) or not scenes:
        return False
    cap_tt = str(obj.get("caption_tiktok") or "").strip()
    cap_sp = str(obj.get("caption_shopee") or "").strip()
    if not cap_tt or not cap_sp or cap_tt == "..." or cap_sp == "..." or cap_tt.startswith("<"):
        return False
    return True


def is_auth_error(exc: Exception) -> bool:
    name = type(exc).__name__.lower()
    msg = str(exc).lower()
    return (
        "auth" in name
        or "cookie" in name
        or "unauthorized" in msg
        or "permission denied" in msg
        or "unauthenticated" in msg
        or "401" in msg
        or "403" in msg
        or "1psid" in msg
        or "expired" in msg
        or "login" in msg
    )


def apply_cookies(client: Any, extra_cookies: dict[str, str], psid: str, psidts: str | None) -> None:
    """Load cookies onto curl_cffi Cookies jar with domain='.google.com', path='/', secure=True."""
    target = getattr(client, "cookies", None)
    if target is None:
        return
    merged = dict(extra_cookies)
    merged["__Secure-1PSID"] = psid
    if psidts:
        merged["__Secure-1PSIDTS"] = psidts
    for k, v in merged.items():
        if not isinstance(k, str) or not isinstance(v, str) or not v:
            continue
        if hasattr(target, "set"):
            try:
                target.set(k, v, domain=".google.com", path="/", secure=True)
            except TypeError:
                target.set(k, v)
            except Exception:  # noqa: BLE001
                pass
        elif isinstance(target, dict):
            target[k] = v


def extract_jar_cookies(jar: Any) -> dict[str, str]:
    """Safely extract cookies from curl_cffi Cookies jar without triggering CookieConflict."""
    out: dict[str, str] = {}
    if jar is None:
        return out
    raw_jar = getattr(jar, "jar", None)
    if raw_jar is not None:
        for cookie in raw_jar:
            name = getattr(cookie, "name", None)
            val = getattr(cookie, "value", None)
            domain = (getattr(cookie, "domain", "") or "").lower()
            if not name or not val:
                continue
            if name not in out or domain.endswith(".google.com"):
                out[str(name)] = str(val)
        return out
    if isinstance(jar, dict):
        for k, v in jar.items():
            if isinstance(k, str) and isinstance(v, str) and v:
                out[k] = v
    return out


def persist_cookies(cookies_path: Path, existing_cookies: dict[str, str], jar: Any) -> bool:
    """Atomically write rotated cookies back to gemini_cookies.json when changed."""
    fresh = extract_jar_cookies(jar)
    if not fresh:
        return False
    merged = dict(existing_cookies)
    for k, v in fresh.items():
        if k and v:
            merged[k] = v

    old_psidts = existing_cookies.get("__Secure-1PSIDTS")
    old_psidcc = existing_cookies.get("__Secure-1PSIDCC")
    new_psid = merged.get("__Secure-1PSID") or existing_cookies.get("__Secure-1PSID") or ""
    new_psidts = merged.get("__Secure-1PSIDTS") or ""
    new_psidcc = merged.get("__Secure-1PSIDCC")
    if not new_psid:
        return False
    if new_psidts == old_psidts and new_psidcc == old_psidcc:
        return False

    tmp_path = cookies_path.with_suffix(".json.tmp")
    tmp_path.write_text(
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
    os.replace(tmp_path, cookies_path)
    return True


def is_authenticated(client: Any) -> bool:
    status = getattr(client, "account_status", None)
    if status is None:
        return True
    name = getattr(status, "name", str(status)).upper()
    return name != "UNAUTHENTICATED"


async def init_authenticated_client(
    GeminiClient: Any,
    clear_cookies_cache: Any,
    rotate_1psidts: Any,
    psid: str,
    psidts: str | None,
    extra_cookies: dict[str, str],
) -> tuple[Any, str]:
    """Initialize GeminiClient, clearing stale cache and retrying once if UNAUTHENTICATED."""
    last_status = "UNKNOWN"
    last_source = "unknown"

    for attempt in (1, 2):
        client = GeminiClient(psid, psidts)
        apply_cookies(client, extra_cookies, psid, psidts)
        try:
            # Keep wait_for at 45s to guard against 401 self-lock, while giving generate_content
            # a full 180s socket timeout + 120s watchdog so thinking/vision models finish in 1 shot.
            await asyncio.wait_for(
                client.init(
                    timeout=180,
                    watchdog_timeout=120,
                    auto_close=False,
                    auto_refresh=False,
                ),
                timeout=45,
            )
        except asyncio.TimeoutError:
            await safe_close(client)
            raise TimeoutError(
                "Init Gemini Web timeout (kemungkinan HTTP 401 / cookie kedaluwarsa). "
                "Jalankan ulang login-gemini.bat."
            )
        except Exception:
            await safe_close(client)
            raise

        last_source = str(getattr(client, "_cookie_source", "unknown"))
        status_obj = getattr(client, "account_status", None)
        last_status = getattr(status_obj, "name", str(status_obj))

        if is_authenticated(client):
            return client, last_source

        # Attempt 1 saw UNAUTHENTICATED: clear stale cache, try rotating __Secure-1PSIDTS, then retry once.
        if attempt == 1:
            try:
                clear_cookies_cache(client.cookies, False)
            except Exception:  # noqa: BLE001
                pass
            try:
                live = getattr(client, "client", None)
                if live is not None:
                    rotated = await rotate_1psidts(live, False)
                    if rotated:
                        psidts = rotated
                        extra_cookies["__Secure-1PSIDTS"] = rotated
            except Exception:  # noqa: BLE001
                pass
            await safe_close(client)
            continue

        await safe_close(client)

    raise PermissionError(
        f"Sesi Gemini Web UNAUTHENTICATED (status={last_status}, source={last_source}, "
        f"cookies={len(extra_cookies)}). Jalankan ulang login-gemini.bat dan kirim 1 pesan singkat di Gemini sebelum tekan ENTER."
    )


async def safe_close(client: Any) -> None:
    close_fn = getattr(client, "close", None)
    if callable(close_fn):
        try:
            await close_fn()
        except Exception:  # noqa: BLE001
            pass


async def run_bridge(args: argparse.Namespace) -> None:
    cookies_path = Path(args.cookies).resolve()
    if not cookies_path.is_file():
        emit(
            {
                "ok": False,
                "error_code": "AUTH_REQUIRED",
                "error": f"File cookie Gemini belum ada: {cookies_path}. Jalankan login-gemini.bat sekali.",
            },
            exit_code=3,
        )

    # Isolate gemini_webapi cookie cache next to gemini_cookies.json so stale %TEMP% caches never shadow it.
    cache_dir = cookies_path.parent / ".gwa_cache"
    os.environ["GEMINI_COOKIE_PATH"] = str(cache_dir)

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

    raw_extra = cookies_data.get("cookies")
    extra_cookies: dict[str, str] = (
        {str(k): str(v) for k, v in raw_extra.items() if k and v}
        if isinstance(raw_extra, dict)
        else {}
    )
    psid = str(cookies_data.get("secure_1psid") or extra_cookies.get("__Secure-1PSID") or "").strip()
    psidts = (
        str(cookies_data.get("secure_1psidts") or extra_cookies.get("__Secure-1PSIDTS") or "").strip()
        or None
    )
    if not psid:
        emit(
            {
                "ok": False,
                "error_code": "AUTH_REQUIRED",
                "error": "secure_1psid kosong di gemini_cookies.json. Jalankan ulang login-gemini.bat.",
            },
            exit_code=3,
        )
    extra_cookies["__Secure-1PSID"] = psid
    if psidts:
        extra_cookies["__Secure-1PSIDTS"] = psidts

    prompt = Path(args.prompt_file).read_text(encoding="utf-8")
    files = [Path(p) for p in (args.image or [])]
    for f in files:
        if not f.is_file():
            emit(
                {"ok": False, "error_code": "BAD_INPUT", "error": f"File gambar tidak ditemukan: {f}"},
                exit_code=2,
            )

    try:
        from gemini_webapi import GeminiClient
        from gemini_webapi.utils.rotate_1psidts import clear_cookies_cache, rotate_1psidts
    except Exception as exc:  # noqa: BLE001
        emit(
            {
                "ok": False,
                "error_code": "DEPENDENCY_MISSING",
                "error": f"gemini-webapi belum tersedia ({type(exc).__name__}: {exc}). Pastikan `uv` terpasang.",
            },
            exit_code=1,
        )

    client: Any = None
    try:
        client, cookie_source = await init_authenticated_client(
            GeminiClient,
            clear_cookies_cache,
            rotate_1psidts,
            psid,
            psidts,
            extra_cookies,
        )
    except (TimeoutError, PermissionError) as exc:
        emit({"ok": False, "error_code": "AUTH_REQUIRED", "error": str(exc)}, exit_code=3)
    except Exception as exc:  # noqa: BLE001
        code = "AUTH_REQUIRED" if is_auth_error(exc) else "INIT_ERROR"
        emit(
            {"ok": False, "error_code": code, "error": f"{type(exc).__name__}: {exc}"},
            exit_code=3 if code == "AUTH_REQUIRED" else 1,
        )

    requested_model = (args.model or "").strip()
    model_used = requested_model or "default"
    gen_timeout_s = float(os.environ.get("GEMINI_GENERATE_TIMEOUT_S", "90"))
    # Keep total Python work comfortably under Node's GEMINI_TIMEOUT_MS (360s)
    # so bridge always emits structured JSON instead of getting SIGTERM'd.
    total_budget_s = float(os.environ.get("GEMINI_TOTAL_BUDGET_S", "240"))
    deadline = time.monotonic() + total_budget_s

    def remaining_budget(cap: float) -> float:
        rem = deadline - time.monotonic()
        if rem < 10.0:
            raise TimeoutError(f"Batas waktu total bridge ({int(total_budget_s)}s) habis.")
        return min(cap, rem)

    async def call_generate(prompt_text: str, use_model: str | None, timeout_s: float) -> Any:
        bounded = remaining_budget(timeout_s)
        coro = (
            client.generate_content(prompt_text, files=files if files else None, model=use_model)
            if use_model
            else client.generate_content(prompt_text, files=files if files else None)
        )
        return await asyncio.wait_for(coro, timeout=bounded)

    try:
        if requested_model:
            try:
                response = await call_generate(prompt, requested_model, gen_timeout_s)
            except TimeoutError:
                # gemini-helium can occasionally stall in [Recovery] polling; try default model once if budget allows.
                model_used = "default_fallback"
                response = await call_generate(prompt, None, gen_timeout_s)
            except Exception as model_exc:  # noqa: BLE001
                msg = str(model_exc).lower()
                if "model" in msg or "invalid" in msg or "value" in msg or "unknown" in msg:
                    model_used = "default_fallback"
                    response = await call_generate(prompt, None, gen_timeout_s)
                else:
                    raise
        else:
            response = await call_generate(prompt, None, gen_timeout_s)

        text = getattr(response, "text", "") or ""
        if not text.strip():
            emit(
                {"ok": False, "error_code": "EMPTY_RESPONSE", "error": "Gemini mengembalikan respons kosong."},
                exit_code=1,
            )

        repaired_in_bridge = False
        if (is_prompt_echo(text, prompt) or not has_real_json_object(text)) and (
            deadline - time.monotonic() >= 25.0
        ):
            # Reuse the already-authenticated client for 1 fast bounded retry instead of restarting uv/Python.
            nudge_prompt = (
                "JANGAN menyalin atau mengulang instruksi! "
                "Lihat foto produk asli yang terlampir, lalu balas LANGSUNG hanya 1 objek JSON murni "
                "(diawali { dan diakhiri }) berisi key: scenes (tepat 1 item scene_no=1, mode='generate', "
                "beat_summary_id, prompt_en), caption_tiktok, hashtags_tiktok, caption_shopee, hashtags_shopee.\n\n"
                + prompt
            )
            use_retry_model = requested_model if (model_used != "default_fallback" and requested_model) else None
            try:
                retry_resp = await call_generate(nudge_prompt, use_retry_model, min(gen_timeout_s, 75.0))
                retry_text = getattr(retry_resp, "text", "") or ""
                if retry_text.strip():
                    text = retry_text
                    repaired_in_bridge = True
            except TimeoutError:
                pass

        if is_authenticated(client):
            try:
                persist_cookies(cookies_path, extra_cookies, getattr(client, "cookies", None))
            except Exception:  # noqa: BLE001
                pass

        usage = getattr(client, "usage_info", None) or {}
        tier_label = ""
        if isinstance(usage, dict) and isinstance(usage.get("tier"), dict):
            tier_label = str(usage["tier"].get("label") or "")

        emit(
            {
                "ok": True,
                "text": text,
                "model_used": model_used,
                "cookie_source": cookie_source,
                "tier": tier_label,
                "repaired_in_bridge": repaired_in_bridge,
                "url": "https://gemini.google.com/app",
            },
            exit_code=0,
        )
    except SystemExit:
        raise
    except TimeoutError:
        emit(
            {
                "ok": False,
                "error_code": "TIMEOUT",
                "error": f"Gemini Web timeout setelah {int(gen_timeout_s)}s (Response not ready / server lambat).",
            },
            exit_code=1,
        )
    except Exception as exc:  # noqa: BLE001
        code = "AUTH_REQUIRED" if is_auth_error(exc) else "GENERATE_ERROR"
        emit(
            {"ok": False, "error_code": code, "error": f"{type(exc).__name__}: {exc}"},
            exit_code=3 if code == "AUTH_REQUIRED" else 1,
        )
    finally:
        await safe_close(client)


def main() -> None:
    parser = argparse.ArgumentParser(description="Bridge to Gemini Web via gemini_webapi")
    parser.add_argument("--cookies", required=True, help="Path to gemini_cookies.json")
    parser.add_argument("--prompt-file", required=True, help="Path to UTF-8 prompt text file")
    parser.add_argument("--image", action="append", default=[], help="Local image file path (repeatable)")
    parser.add_argument("--model", default="", help="Optional Gemini Web model name (e.g. gemini-helium)")
    args = parser.parse_args()
    asyncio.run(run_bridge(args))


if __name__ == "__main__":
    main()
