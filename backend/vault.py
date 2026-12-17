"""Almacenamiento seguro de credenciales y datos personales de usuario.

En Windows combina dos mecanismos nativos del sistema operativo vinculados a la cuenta del usuario actual:
1. Administrador de Credenciales de Windows (vía `keyring` / WinVault).
2. Windows DPAPI (`CryptProtectData` / `CryptUnprotectData` de `crypt32.dll`) con entropía propia de la aplicación,
   que cifra tanto tokens JWT largos como la instantánea personal de la familia sin escribir datos personales en texto plano.
"""
from __future__ import annotations

import base64
import ctypes
from ctypes import wintypes
import json
import logging
import os
import sys
from pathlib import Path

log = logging.getLogger("sfa.vault")

APP_NAME = "SteamFamilyAnalytics"
_DPAPI_ENTROPY = b"SteamFamilyAnalytics::DPAPI::v2"
_CRYPTPROTECT_UI_FORBIDDEN = 0x01
_WINVAULT_MAX_CHARS = 1200


def get_data_dir() -> Path:
    """Directorio de datos locales del usuario (fuera de la carpeta del ejecutable)."""
    if sys.platform == "win32":
        base = Path(os.environ.get("LOCALAPPDATA") or (Path.home() / "AppData" / "Local"))
        d = base / APP_NAME
    elif sys.platform == "darwin":
        d = Path.home() / "Library" / "Application Support" / APP_NAME
    else:
        base = Path(os.environ.get("XDG_DATA_HOME") or (Path.home() / ".local" / "share"))
        d = base / "steam-family-analytics"
    d.mkdir(parents=True, exist_ok=True)
    return d


# ───────────────────────────── Windows DPAPI nativo ─────────────────────────────
if sys.platform == "win32":
    class _DATA_BLOB(ctypes.Structure):
        _fields_ = [
            ("cbData", wintypes.DWORD),
            ("pbData", ctypes.POINTER(ctypes.c_char)),
        ]

    _crypt32 = ctypes.windll.crypt32
    _kernel32 = ctypes.windll.kernel32

    _crypt32.CryptProtectData.argtypes = [
        ctypes.POINTER(_DATA_BLOB),
        wintypes.LPCWSTR,
        ctypes.POINTER(_DATA_BLOB),
        ctypes.c_void_p,
        ctypes.c_void_p,
        wintypes.DWORD,
        ctypes.POINTER(_DATA_BLOB),
    ]
    _crypt32.CryptProtectData.restype = wintypes.BOOL

    _crypt32.CryptUnprotectData.argtypes = [
        ctypes.POINTER(_DATA_BLOB),
        ctypes.POINTER(wintypes.LPWSTR),
        ctypes.POINTER(_DATA_BLOB),
        ctypes.c_void_p,
        ctypes.c_void_p,
        wintypes.DWORD,
        ctypes.POINTER(_DATA_BLOB),
    ]
    _crypt32.CryptUnprotectData.restype = wintypes.BOOL

    _kernel32.LocalFree.argtypes = [ctypes.c_void_p]
    _kernel32.LocalFree.restype = ctypes.c_void_p

    def _make_blob(raw: bytes) -> tuple[_DATA_BLOB, ctypes.Array]:
        buf = ctypes.create_string_buffer(raw, len(raw))
        blob = _DATA_BLOB(len(raw), buf)
        return blob, buf

    def _dpapi_encrypt_bytes(raw: bytes) -> bytes:
        in_blob, _in_buf = _make_blob(raw)
        ent_blob, _ent_buf = _make_blob(_DPAPI_ENTROPY)
        out_blob = _DATA_BLOB()
        ok = _crypt32.CryptProtectData(
            ctypes.byref(in_blob),
            APP_NAME,
            ctypes.byref(ent_blob),
            None,
            None,
            _CRYPTPROTECT_UI_FORBIDDEN,
            ctypes.byref(out_blob),
        )
        if not ok:
            raise OSError("Windows DPAPI CryptProtectData falló")
        try:
            return ctypes.string_at(out_blob.pbData, out_blob.cbData)
        finally:
            if out_blob.pbData:
                _kernel32.LocalFree(ctypes.cast(out_blob.pbData, ctypes.c_void_p))

    def _dpapi_decrypt_bytes(enc: bytes) -> bytes | None:
        if not enc:
            return None
        in_blob, _in_buf = _make_blob(enc)
        ent_blob, _ent_buf = _make_blob(_DPAPI_ENTROPY)
        out_blob = _DATA_BLOB()
        ok = _crypt32.CryptUnprotectData(
            ctypes.byref(in_blob),
            None,
            ctypes.byref(ent_blob),
            None,
            None,
            _CRYPTPROTECT_UI_FORBIDDEN,
            ctypes.byref(out_blob),
        )
        if not ok:
            return None
        try:
            return ctypes.string_at(out_blob.pbData, out_blob.cbData)
        finally:
            if out_blob.pbData:
                _kernel32.LocalFree(ctypes.cast(out_blob.pbData, ctypes.c_void_p))

    def _dpapi_encrypt(plaintext: str) -> str:
        return base64.b64encode(_dpapi_encrypt_bytes(plaintext.encode("utf-8"))).decode("ascii")

    def _dpapi_decrypt(token_b64: str) -> str | None:
        try:
            raw = _dpapi_decrypt_bytes(base64.b64decode(token_b64))
            return raw.decode("utf-8") if raw is not None else None
        except Exception:
            return None
else:
    def _dpapi_encrypt_bytes(raw: bytes) -> bytes:
        raise RuntimeError("DPAPI solo está disponible en Windows")

    def _dpapi_decrypt_bytes(enc: bytes) -> bytes | None:
        return None

    def _dpapi_encrypt(plaintext: str) -> str:
        raise RuntimeError("DPAPI solo está disponible en Windows")

    def _dpapi_decrypt(token_b64: str) -> str | None:
        return None


# ───────────────────────────── Bóveda de credenciales y datos familiares ─────────────────────────────
class CredentialVault:
    """Gestiona secretos y datos familiares cifrados con Windows DPAPI + Administrador de Credenciales."""

    def __init__(self, data_dir: Path | None = None):
        self.data_dir = data_dir or get_data_dir()
        self._dpapi_file = self.data_dir / "vault.dpapi"
        self._family_file = self.data_dir / "family.dpapi"
        self._settings_file = self.data_dir / "settings.json"

    def _keyring(self):
        try:
            import keyring
            return keyring
        except Exception:
            return None

    def _read_dpapi_store(self) -> dict[str, str]:
        if not self._dpapi_file.is_file():
            return {}
        try:
            data = json.loads(self._dpapi_file.read_text(encoding="utf-8"))
            return data if isinstance(data, dict) else {}
        except Exception:
            return {}

    def _write_dpapi_store(self, store: dict[str, str]) -> None:
        if not store:
            self._secure_unlink(self._dpapi_file)
            return
        self.data_dir.mkdir(parents=True, exist_ok=True)
        tmp = self._dpapi_file.with_suffix(".tmp")
        tmp.write_text(json.dumps(store, indent=2), encoding="utf-8")
        tmp.replace(self._dpapi_file)

    @staticmethod
    def _secure_unlink(path: Path) -> None:
        try:
            if path.is_file():
                size = path.stat().st_size
                if 0 < size <= 16 * 1024 * 1024:
                    path.write_bytes(b"\x00" * size)
                path.unlink()
        except Exception:
            pass

    def backend_label(self) -> str:
        if sys.platform == "win32":
            return "Administrador de Credenciales de Windows (DPAPI)"
        kr = self._keyring()
        if kr is not None:
            return f"Llavero del sistema ({type(kr.get_keyring()).__name__})"
        return "Memoria local (sin persistencia)"

    def set_secret(self, key: str, value: str | None) -> bool:
        if not value:
            self.delete_secret(key)
            return True
        saved = False
        kr = self._keyring()
        if kr is not None:
            try:
                if sys.platform != "win32" or len(value) <= _WINVAULT_MAX_CHARS:
                    kr.set_password(APP_NAME, key, value)
                    saved = True
                else:
                    try:
                        kr.delete_password(APP_NAME, key)
                    except Exception:
                        pass
            except Exception as e:
                log.debug("Keyring no disponible para %s: %s", key, type(e).__name__)

        if sys.platform == "win32":
            try:
                store = self._read_dpapi_store()
                store[key] = _dpapi_encrypt(value)
                self._write_dpapi_store(store)
                saved = True
            except Exception as e:
                log.warning("No se pudo cifrar %s con DPAPI: %s", key, type(e).__name__)
        return saved

    def get_secret(self, key: str) -> str | None:
        if sys.platform == "win32":
            store = self._read_dpapi_store()
            enc = store.get(key)
            if enc:
                dec = _dpapi_decrypt(enc)
                if dec:
                    return dec
        kr = self._keyring()
        if kr is not None:
            try:
                val = kr.get_password(APP_NAME, key)
                if val:
                    return val
            except Exception:
                pass
        return None

    def delete_secret(self, key: str) -> None:
        kr = self._keyring()
        if kr is not None:
            try:
                kr.delete_password(APP_NAME, key)
            except Exception:
                pass
        if sys.platform == "win32":
            store = self._read_dpapi_store()
            if key in store:
                store.pop(key, None)
                self._write_dpapi_store(store)

    # ─────────────── Instantánea personal de la familia (cifrada con DPAPI) ───────────────
    def save_family_snapshot(self, payload: dict) -> None:
        raw = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.data_dir.mkdir(parents=True, exist_ok=True)
        tmp = self._family_file.with_suffix(".tmp")
        if sys.platform == "win32":
            tmp.write_bytes(_dpapi_encrypt_bytes(raw))
        else:
            tmp.write_bytes(raw)
        tmp.replace(self._family_file)

    def load_family_snapshot(self) -> dict | None:
        if not self._family_file.is_file():
            return None
        try:
            blob = self._family_file.read_bytes()
            raw = _dpapi_decrypt_bytes(blob) if sys.platform == "win32" else blob
            if not raw:
                return None
            obj = json.loads(raw.decode("utf-8"))
            return obj if isinstance(obj, dict) else None
        except Exception:
            return None

    def clear_family_snapshot(self) -> None:
        self._secure_unlink(self._family_file)

    def clear_all_secrets(self, include_family_data: bool = True) -> None:
        for k in ("webapi_token", "steam_api_key"):
            self.delete_secret(k)
        self._secure_unlink(self._dpapi_file)
        if include_family_data:
            self.clear_family_snapshot()

    def clear_settings(self) -> None:
        self._secure_unlink(self._settings_file)

    # ─────────────── Preferencias no sensibles ───────────────
    def load_settings(self) -> dict:
        defaults = {
            "remember_token": True,
            "country_code": os.getenv("STEAM_CC", "ES").upper(),
            "language": os.getenv("STEAM_LANG", "spanish").lower(),
            "store_ttl_hours": int(os.getenv("STORE_TTL_HOURS", "12")),
        }
        if not self._settings_file.is_file():
            return defaults
        try:
            raw = json.loads(self._settings_file.read_text(encoding="utf-8"))
            if isinstance(raw, dict):
                if isinstance(raw.get("remember_token"), bool):
                    defaults["remember_token"] = raw["remember_token"]
                if isinstance(raw.get("country_code"), str) and len(raw["country_code"].strip()) == 2:
                    defaults["country_code"] = raw["country_code"].strip().upper()
                if isinstance(raw.get("language"), str) and raw["language"].strip():
                    defaults["language"] = raw["language"].strip().lower()
                if isinstance(raw.get("store_ttl_hours"), int) and 1 <= raw["store_ttl_hours"] <= 168:
                    defaults["store_ttl_hours"] = raw["store_ttl_hours"]
        except Exception:
            pass
        return defaults

    def save_settings(self, updates: dict) -> dict:
        cur = self.load_settings()
        if "remember_token" in updates and isinstance(updates["remember_token"], bool):
            cur["remember_token"] = updates["remember_token"]
        if "country_code" in updates and isinstance(updates["country_code"], str) and len(updates["country_code"].strip()) == 2:
            cur["country_code"] = updates["country_code"].strip().upper()
        if "language" in updates and isinstance(updates["language"], str) and updates["language"].strip():
            cur["language"] = updates["language"].strip().lower()
        if "store_ttl_hours" in updates and isinstance(updates["store_ttl_hours"], int):
            cur["store_ttl_hours"] = max(1, min(168, updates["store_ttl_hours"]))
        self.data_dir.mkdir(parents=True, exist_ok=True)
        safe = {k: cur[k] for k in ("remember_token", "country_code", "language", "store_ttl_hours")}
        self._settings_file.write_text(json.dumps(safe, indent=2, ensure_ascii=False), encoding="utf-8")
        return safe


def mask_secret(val: str | None) -> str | None:
    if not val:
        return None
    if len(val) <= 8:
        return "••••••••"
    return f"••••••••{val[-4:]}"
