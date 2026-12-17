"""Lanzador de escritorio nativo (Windows WebView2) para Steam Family Analytics.

- Abre directamente la página oficial de Gestión de Familia Steam (`account/familymanagement`),
  nunca la página antigua de historial de puntos.
- Cuatro mecanismos simultáneos de extracción del token de sesión (sin navegar la ventana a otras páginas):
  1. Objetos SSR de Steam (`window.UserConfig`, `window.SSR`, `window.WebConfig`) e interceptor de peticiones `IFamilyGroupsService`.
  2. Lectura en segundo plano de `data-loyaltystore` (`/points/shop/`) desde el propio navegador WebView2.
  3. Extracción directa del JWT contenido en la cookie `steamLoginSecure` (`steamid||jwt`) validado contra `IFamilyGroupsService`.
  4. Extracción en Python con cabecera `Cookie` cruda contra `/points/shop/` y `/account/familymanagement`.
"""
from __future__ import annotations

import argparse
from concurrent.futures import ThreadPoolExecutor, TimeoutError as FuturesTimeout
import html
import json
import logging
import os
import re
import socket
import sys
import threading
import time
from pathlib import Path
from urllib.parse import unquote
import urllib.request
import webbrowser

_HERE = Path(__file__).resolve().parent
if str(_HERE) not in sys.path:
    sys.path.insert(0, str(_HERE))

from vault import get_data_dir  # noqa: E402


def _setup_logging_and_streams() -> None:
    """Redirige stdout/stderr en modo --noconsole y configura registro local seguro (sin tokens)."""
    data_dir = get_data_dir()
    log_path = data_dir / "app.log"
    try:
        if log_path.exists() and log_path.stat().st_size > 2 * 1024 * 1024:
            log_path.unlink()
        f = open(log_path, "a", encoding="utf-8", buffering=1)
    except Exception:
        f = open(os.devnull, "w", encoding="utf-8")
    if sys.stdout is None:
        sys.stdout = f
    if sys.stderr is None:
        sys.stderr = f
    logging.basicConfig(
        level=logging.INFO,
        format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
        handlers=[logging.StreamHandler(f)],
    )


_setup_logging_and_streams()

import httpx  # noqa: E402
import uvicorn  # noqa: E402
import main as backend  # noqa: E402

log = logging.getLogger("sfa.desktop")

# Abrimos directamente el perfil autenticado de Steam Community (`steamcommunity.com/my`):
# - Si no hay sesión, Steam muestra el login oficial (QR o usuario) y redirige al perfil al entrar.
# - En el perfil de Steam Community, `#application_config` incluye `data-loyalty_webapi_token`,
#   que es EXACTAMENTE el mismo `webapi_token` que extrae la extensión "Steam WebAPI Token Extension".
STEAM_ENTRY_URL = "https://steamcommunity.com/my"

_JWT_RE = re.compile(r"e[yw][A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+")
_LOYALTY_ATTR_RE = re.compile(
    r'data-loyalty_webapi_token\s*=\s*["\']*(e[yw][A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)'
)
_WEBAPI_FIELD_RE = re.compile(r'"webapi_token"\s*:\s*"(e[yw][A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)"')

_PROBE_STEAM_JS = r"""
(function() {
  try {
    var host = (window.location && window.location.hostname || "").toLowerCase();
    var path = (window.location && window.location.pathname || "").toLowerCase();

    // Interceptor pasivo de fetch/XHR por si la propia página de Familia Steam llama a api.steampowered.com
    if (!window.__sfa_hooked) {
      window.__sfa_hooked = true;
      if (typeof window.fetch === "function") {
        var origFetch = window.fetch;
        window.fetch = function(input, init) {
          try {
            var u = typeof input === "string" ? input : (input && input.url) || "";
            var m = String(u).match(/access_token=(e[yw][A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)/);
            if (m && m[1]) window.__sfa_tok = m[1];
          } catch (_e) {}
          return origFetch.apply(this, arguments);
        };
      }
      if (window.XMLHttpRequest && window.XMLHttpRequest.prototype) {
        var origOpen = window.XMLHttpRequest.prototype.open;
        window.XMLHttpRequest.prototype.open = function(method, url) {
          try {
            var m = String(url || "").match(/access_token=(e[yw][A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)/);
            if (m && m[1]) window.__sfa_tok = m[1];
          } catch (_e) {}
          return origOpen.apply(this, arguments);
        };
      }
    }

    if (window.__sfa_tok) {
      return [host, path, "0", "1", "cached", window.__sfa_tok].join("|");
    }

    // 0. Leer retroactivamente cualquier llamada a api.steampowered.com (?access_token=...) que la página ya haya hecho
    if (window.performance && typeof window.performance.getEntriesByType === "function") {
      var entries = window.performance.getEntriesByType("resource") || [];
      for (var pe = 0; pe < entries.length; pe++) {
        var ename = (entries[pe] && entries[pe].name) || "";
        var mp = ename.match(/access_token=(e[yw][A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)/);
        if (mp && mp[1]) {
          window.__sfa_tok = mp[1];
          return [host, path, "0", "1", "perf_resource", mp[1]].join("|");
        }
      }
    }

    // Comprobar si la ruta SSR actual es el formulario de login
    var ssrRoute = (window.SSR && window.SSR.renderContext && window.SSR.renderContext.route) || "";
    if (path.indexOf("/login") === 0 || path.indexOf("/join") === 0 || ssrRoute === "/login") {
      return [host, path, "1", "0", "login", ""].join("|");
    }

    function findJwt(obj, depth) {
      if (!obj || depth > 5) return "";
      if (typeof obj === "string") {
        var mField = obj.match(/"webapi_token"\s*:\s*"(e[yw][A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)"/);
        if (mField && mField[1]) return mField[1];
        if (/^e[yw][A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(obj)) return obj;
        var mAny = obj.match(/e[yw][A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/);
        return mAny && mAny[0] ? mAny[0] : "";
      }
      if (typeof obj === "object") {
        for (var k in obj) {
          if (Object.prototype.hasOwnProperty.call(obj, k)) {
            var r = findJwt(obj[k], depth + 1);
            if (r) return r;
          }
        }
      }
      return "";
    }

    // 1. Vía principal idéntica a "Steam WebAPI Token Extension": atributo data-loyalty_webapi_token en #application_config
    var loyaltyEl = document.querySelector("[data-loyalty_webapi_token]") || document.getElementById("application_config");
    if (loyaltyEl) {
      var rawLoyalty = loyaltyEl.getAttribute("data-loyalty_webapi_token") ||
                       (loyaltyEl.dataset && loyaltyEl.dataset.loyalty_webapi_token) || "";
      if (rawLoyalty) {
        try {
          var parsedLoyalty = JSON.parse(rawLoyalty);
          if (typeof parsedLoyalty === "string" && parsedLoyalty.length > 20) {
            window.__sfa_tok = parsedLoyalty;
            return [host, path, "0", "1", "data-loyalty_webapi_token", parsedLoyalty].join("|");
          }
        } catch (_e) {}
        var mLoy = String(rawLoyalty).match(/e[yw][A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/);
        if (mLoy && mLoy[0]) {
          window.__sfa_tok = mLoy[0];
          return [host, path, "0", "1", "data-loyalty_webapi_token", mLoy[0]].join("|");
        }
      }
    }

    // 2. Buscar en los objetos SSR modernos de Steam (UserConfig, WebConfig, Config, SSR)
    var ssrTok = findJwt(window.UserConfig, 0) ||
                 findJwt(window.WebConfig, 0) ||
                 findJwt(window.Config, 0) ||
                 findJwt(window.SSR, 0);
    if (ssrTok) {
      window.__sfa_tok = ssrTok;
      return [host, path, "0", "1", "ssr", ssrTok].join("|");
    }

    // 3. Escanear TODOS los atributos de #application_config / #webui_config (data-loyaltystore, data-store_user_config, etc.)
    var cfgNodes = [document.getElementById("application_config"), document.getElementById("webui_config")];
    var userInfo = "";
    for (var cn = 0; cn < cfgNodes.length; cn++) {
      var node = cfgNodes[cn];
      if (!node || !node.attributes) continue;
      userInfo = userInfo || node.getAttribute("data-userinfo") || "";
      for (var ai = 0; ai < node.attributes.length; ai++) {
        var attr = node.attributes[ai];
        if (!attr || attr.name === "data-userinfo" || attr.name === "data-config") continue;
        var at = findJwt(attr.value || "", 0);
        if (at) {
          window.__sfa_tok = at;
          return [host, path, "0", "1", attr.name, at].join("|");
        }
      }
    }

    // 3. Detectar si hay sesión iniciada
    var sid = (typeof window.g_steamID === "string" && window.g_steamID !== "0" && window.g_steamID.length > 5)
      ? window.g_steamID
      : "";
    var loggedIn = Boolean(
      sid ||
      (window.UserConfig && window.UserConfig.logged_in) ||
      (window.UserConfig && window.UserConfig.steamid) ||
      !!document.getElementById("account_pulldown") ||
      !!document.querySelector("#account_dropdown, .playerAvatar, [data-miniprofile]") ||
      userInfo.indexOf('"logged_in":true') !== -1 ||
      (path.indexOf("/account/familymanagement") === 0 && ssrRoute !== "/login")
    );

    if (loggedIn && document.body && !document.getElementById("__sfa_banner")) {
      var b = document.createElement("div");
      b.id = "__sfa_banner";
      b.style.cssText = "position:fixed;top:0;left:0;right:0;z-index:999999;background:#1a5ad7;color:#fff;padding:10px 16px;font:600 14px system-ui,sans-serif;text-align:center;box-shadow:0 2px 10px rgba(0,0,0,.5)";
      b.textContent = "Sesión detectada — Sincronizando tu Familia Steam…";
      document.body.appendChild(b);
    }

    // 4. Si estamos autenticados en cualquier otra página de steamcommunity.com o store.steampowered.com donde no estuviera el atributo, pedir /my en segundo plano
    if ((host === "steamcommunity.com" || host === "store.steampowered.com") && loggedIn && !window.__sfa_busy) {
      window.__sfa_busy = true;
      var bgUrl = host === "steamcommunity.com" ? "/my/edit/info" : "/points/shop/";
      fetch(bgUrl, { credentials: "include", cache: "no-store" })
        .then(function(r) { return r.text(); })
        .then(function(htmlStr) {
          var clean = htmlStr.replace(/&quot;/g, '"');
          var ml = clean.match(/data-loyalty_webapi_token\s*=\s*"*(e[yw][A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)/) ||
                   clean.match(/"webapi_token"\s*:\s*"(e[yw][A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)"/);
          if (ml && ml[1]) {
            window.__sfa_tok = ml[1];
          } else {
            setTimeout(function() { window.__sfa_busy = false; }, 3000);
          }
        })
        .catch(function() {
          setTimeout(function() { window.__sfa_busy = false; }, 3000);
        });
    }

    return [host, path, "0", loggedIn ? "1" : "0", "probe", ""].join("|");
  } catch (e) {
    return ["", "", "0", "0", "err", ""].join("|");
  }
})();
"""


def _find_free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return int(s.getsockname()[1])


def _wait_server_ready(port: int, timeout: float = 12.0) -> bool:
    deadline = time.time() + timeout
    url = f"http://127.0.0.1:{port}/api/healthz"
    while time.time() < deadline:
        try:
            with urllib.request.urlopen(url, timeout=1.0) as resp:
                if resp.status == 200:
                    return True
        except Exception:
            time.sleep(0.08)
    return False


def _token_works_for_family(tok: str) -> bool:
    """Verifica contra IFamilyGroupsService que este JWT concreto está autorizado para consultar la Familia Steam."""
    claims = backend.jwt_claims(tok)
    if not claims:
        return False
    exp = claims.get("exp")
    if isinstance(exp, (int, float)) and exp < time.time() + 15:
        return False
    sid = str(claims["sub"])
    try:
        r = httpx.get(
            "https://api.steampowered.com/IFamilyGroupsService/GetFamilyGroupForUser/v1/",
            params={"access_token": tok, "steamid": sid, "include_family_group_response": "true"},
            headers={"User-Agent": "Mozilla/5.0 SteamFamilyAnalytics"},
            timeout=8.0,
        )
        log.info("Prueba IFamilyGroupsService con token candidato -> HTTP %s", r.status_code)
        if r.status_code == 200:
            j = r.json()
            return isinstance(j, dict) and isinstance(j.get("response"), dict)
    except Exception as e:
        log.info("Error de red verificando token candidato: %s", type(e).__name__)
    return False


def _resolve_token_from_cookies(cookie_jar: dict[str, str], tested_bad: set[str]) -> tuple[str, str] | None:
    """Obtiene y verifica un token válido a partir de las cookies autenticadas de WebView2 sin navegar la ventana."""
    raw_sls = cookie_jar.get("steamLoginSecure")
    if not raw_sls:
        return None

    # Candidato A: el propio JWT dentro de steamLoginSecure (`steamid64||jwt`)
    decoded_sls = unquote(raw_sls).strip("\"' ")
    if "||" in decoded_sls:
        _, sls_jwt = decoded_sls.split("||", 1)
        sls_jwt = sls_jwt.strip()
        if sls_jwt and sls_jwt not in tested_bad and backend.jwt_claims(sls_jwt):
            if _token_works_for_family(sls_jwt):
                return sls_jwt, "steamLoginSecure_direct"
            tested_bad.add(sls_jwt)

    # Candidato B: extraer webapi_token de /points/shop/ o /account/familymanagement enviando cabecera Cookie cruda
    cookie_header = "; ".join(f"{k}={v.strip('\" ')}" for k, v in cookie_jar.items() if k and v)
    headers = {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36",
        "Cookie": cookie_header,
        "Accept": "text/html,application/json,*/*;q=0.8",
        "Referer": "https://store.steampowered.com/",
    }
    for url, tag in (
        ("https://steamcommunity.com/my", "http_steamcommunity_my"),
        ("https://steamcommunity.com/my/edit/info", "http_steamcommunity_edit"),
        ("https://store.steampowered.com/account/familymanagement", "http_familymanagement"),
        ("https://store.steampowered.com/points/shop/", "http_pointsshop"),
    ):
        try:
            r = httpx.get(url, headers=headers, timeout=10.0, follow_redirects=True)
            if r.status_code != 200:
                continue
            body = html.unescape(r.text)
            candidates = (
                _LOYALTY_ATTR_RE.findall(body)
                + _WEBAPI_FIELD_RE.findall(body)
                + _JWT_RE.findall(body)
            )
            for cand in candidates:
                if cand not in tested_bad and backend.jwt_claims(cand):
                    if _token_works_for_family(cand):
                        return cand, tag
                    tested_bad.add(cand)
        except Exception as e:
            log.info("Aviso consultando %s: %s", tag, type(e).__name__)

    return None


class DesktopController:
    def __init__(self, webview_mod):
        self.webview = webview_mod
        self.main_window = None
        self.steam_window = None
        self._lock = threading.Lock()
        self._cancel_event = threading.Event()
        self._captured = False

    def clear_webview_cookies(self) -> None:
        """Borra inmediatamente todas las cookies del perfil WebView2 (incluyendo la sesión web de Steam)."""
        for w in (self.steam_window, self.main_window):
            if w is not None:
                try:
                    w.clear_cookies()
                except Exception as e:
                    log.debug("Aviso al limpiar cookies: %s", type(e).__name__)

    def cancel_steam_login(self) -> None:
        self._cancel_event.set()
        with self._lock:
            win = self.steam_window
            self.steam_window = None
        if win is not None:
            try:
                win.destroy()
            except Exception:
                pass

    def _finish_capture(self, win, tok: str, remember: bool, origin: str) -> None:
        if self._captured:
            return
        self._captured = True
        self._cancel_event.set()
        log.info("Token de Familia Steam verificado y capturado (vía=%s, longitud=%d)", origin, len(tok))
        if not remember:
            try:
                win.clear_cookies()
            except Exception:
                pass
        with self._lock:
            if self.steam_window is win:
                self.steam_window = None
        try:
            win.destroy()
        except Exception:
            pass
        if self.main_window is not None:
            try:
                self.main_window.show()
                self.main_window.restore()
            except Exception:
                pass
        backend.complete_steam_window_token(tok, remember=remember)

    def open_steam_login(self, remember: bool = True) -> None:
        with self._lock:
            if self.steam_window is not None:
                try:
                    self.steam_window.show()
                    self.steam_window.restore()
                    return
                except Exception:
                    self.steam_window = None

            self._cancel_event.clear()
            self._captured = False
            log.info("Abriendo ventana integrada de Steam (account/familymanagement)...")
            win = self.webview.create_window(
                "Conectar Familia Steam — Steam Family Analytics",
                STEAM_ENTRY_URL,
                width=980,
                height=720,
                min_size=(760, 560),
                background_color="#171a21",
                text_select=True,
            )
            self.steam_window = win

        ready_event = threading.Event()

        def _on_loaded():
            ready_event.set()

        def _on_closed():
            log.info("Ventana de Steam cerrada (capturado=%s)", self._captured)
            with self._lock:
                if self.steam_window is win:
                    self.steam_window = None
            self._cancel_event.set()
            ready_event.set()
            if not self._captured and backend.S["auth_flow"].get("state") == "waiting_steam":
                backend.S["auth_flow"] = {"state": "idle", "message": None}

        win.events.loaded += _on_loaded
        win.events.closed += _on_closed

        def _monitor():
            ready_event.wait(timeout=15.0)
            pool = ThreadPoolExecutor(max_workers=2)
            tested_bad: set[str] = set()
            last_cookie_check = 0.0

            try:
                while not self._cancel_event.is_set():
                    # 1. Sondeo JS dentro de WebView2 (SSR UserConfig / Interceptor IFamilyGroupsService / fetch background)
                    try:
                        raw_res = pool.submit(win.run_js, _PROBE_STEAM_JS).result(timeout=2.5)
                    except FuturesTimeout:
                        raw_res = None
                    except Exception:
                        raw_res = None

                    if isinstance(raw_res, str) and "|" in raw_res:
                        parts = raw_res.split("|", 5)
                        if len(parts) == 6:
                            _host, _path, _on_login, _logged_in, src, js_tok = parts
                            js_tok = js_tok.strip()
                            if js_tok and js_tok not in tested_bad and backend.jwt_claims(js_tok):
                                if _token_works_for_family(js_tok):
                                    self._finish_capture(win, js_tok, remember, f"webview_js:{src}")
                                    return
                                tested_bad.add(js_tok)

                    if self._cancel_event.is_set():
                        break

                    # 2. Extracción directa por cookies de WebView2 (steamLoginSecure + páginas con token)
                    now = time.time()
                    if now - last_cookie_check >= 2.0:
                        last_cookie_check = now
                        try:
                            raw_cookies = pool.submit(win.get_cookies).result(timeout=2.5) or []
                            jar: dict[str, str] = {}
                            for c in raw_cookies:
                                for k, morsel in c.items():
                                    jar[k] = morsel.value
                            if "steamLoginSecure" in jar:
                                found = _resolve_token_from_cookies(jar, tested_bad)
                                if found:
                                    tok, origin = found
                                    self._finish_capture(win, tok, remember, origin)
                                    return
                        except FuturesTimeout:
                            pass
                        except Exception as e:
                            log.debug("Lectura de cookies en transición: %s", type(e).__name__)

                    time.sleep(0.65)
            finally:
                pool.shutdown(wait=False)

        threading.Thread(target=_monitor, daemon=True).start()

    def save_file_dialog(self, default_filename: str, filter_desc: str, content: bytes) -> str | None:
        if self.main_window is None:
            return None
        dialog_enum = getattr(self.webview, "FileDialog", None)
        save_mode = dialog_enum.SAVE if dialog_enum is not None else self.webview.SAVE_DIALOG
        downloads = str(Path.home() / "Downloads")
        res = self.main_window.create_file_dialog(
            save_mode,
            directory=downloads if Path(downloads).is_dir() else str(Path.home()),
            save_filename=default_filename,
            file_types=(filter_desc, "Todos los archivos (*.*)"),
        )
        if not res:
            return None
        target = res if isinstance(res, str) else (res[0] if len(res) > 0 else None)
        if not target:
            return None
        out_path = Path(target)
        out_path.write_bytes(content)
        return str(out_path)


def run_desktop() -> None:
    import webview

    port = _find_free_port()
    ctrl = DesktopController(webview)
    backend.register_desktop_hooks(
        open_steam_login=ctrl.open_steam_login,
        cancel_steam_login=ctrl.cancel_steam_login,
        clear_webview_cookies=ctrl.clear_webview_cookies,
        save_file_dialog=ctrl.save_file_dialog,
    )

    cfg = uvicorn.Config(backend.app, host="127.0.0.1", port=port, log_config=None, access_log=False)
    server = uvicorn.Server(cfg)
    server_thread = threading.Thread(target=server.run, daemon=True)
    server_thread.start()

    if not _wait_server_ready(port):
        raise RuntimeError("No se pudo iniciar el motor interno de Steam Family Analytics.")

    start_url = f"http://127.0.0.1:{port}/?launch={backend.LAUNCH_SECRET}"
    storage_dir = get_data_dir() / "webview_profile"
    storage_dir.mkdir(parents=True, exist_ok=True)

    icon_path = _HERE / "app.ico"
    ctrl.main_window = webview.create_window(
        "Steam Family Analytics",
        start_url,
        width=1320,
        height=860,
        min_size=(960, 640),
        background_color="#0e141b",
        text_select=True,
        zoomable=True,
    )

    def _on_main_closed():
        ctrl.cancel_steam_login()
        server.should_exit = True

    ctrl.main_window.events.closed += _on_main_closed

    start_kwargs = {
        "private_mode": False,
        "storage_path": str(storage_dir),
    }
    if sys.platform == "win32":
        start_kwargs["gui"] = "edgechromium"
    if icon_path.is_file():
        start_kwargs["icon"] = str(icon_path)

    webview.start(**start_kwargs)
    server.should_exit = True
    server_thread.join(timeout=2.0)


def run_browser(port: int = 8000) -> None:
    cfg = uvicorn.Config(backend.app, host="127.0.0.1", port=port, log_level="warning")
    server = uvicorn.Server(cfg)

    def _open():
        if _wait_server_ready(port):
            webbrowser.open(f"http://127.0.0.1:{port}/?launch={backend.LAUNCH_SECRET}")

    threading.Thread(target=_open, daemon=True).start()
    print(f"Steam Family Analytics ejecutándose en http://127.0.0.1:{port}")
    server.run()


def run_self_test(report_path: str | None = None) -> int:
    """Verificación integral del binario compilado (.exe): WebView2, bóveda DPAPI, servidor y frontend embebido."""
    import base64
    import tempfile
    import webview
    from vault import CredentialVault

    hdr = base64.urlsafe_b64encode(b'{ "typ": "JWT", "alg": "EdDSA" }').decode().rstrip("=")
    pay = base64.urlsafe_b64encode(b'{ "sub": "76561198012345678", "exp": 4102444800 }').decode().rstrip("=")
    valve_jwt = f"{hdr}.{pay}.test_sig_123"
    assert backend.clean_token(f'data-loyalty_webapi_token="&quot;{valve_jwt}&quot;"') == valve_jwt
    assert backend.clean_token(f'&quot;webapi_token&quot;:&quot;{valve_jwt}&quot;') == valve_jwt
    assert STEAM_ENTRY_URL == "https://steamcommunity.com/my"

    port = _find_free_port()
    cfg = uvicorn.Config(backend.app, host="127.0.0.1", port=port, log_config=None, access_log=False)
    server = uvicorn.Server(cfg)
    t = threading.Thread(target=server.run, daemon=True)
    t.start()
    try:
        assert _wait_server_ready(port), "El servidor local no arrancó a tiempo"
        assert (backend.DIST / "index.html").is_file(), f"No se encontró frontend embebido en {backend.DIST}"

        tmp_dir = Path(tempfile.mkdtemp())
        v = CredentialVault(tmp_dir)
        assert v.set_secret("steam_api_key", "SELFTESTKEY987654321")
        assert v.get_secret("steam_api_key") == "SELFTESTKEY987654321"
        v.clear_all_secrets()
        assert v.get_secret("steam_api_key") is None

        with urllib.request.urlopen(f"http://127.0.0.1:{port}/?launch={backend.LAUNCH_SECRET}", timeout=5) as r_html:
            html_doc = r_html.read().decode("utf-8")
            assert "<div id=\"root\"></div>" in html_doc
            m = re.search(r'name="sfa-token"\s+content="([^"]+)"', html_doc)
            assert m, "No se inyectó el token sfa-token en index.html"
            tok = m.group(1)

        req_st = urllib.request.Request(
            f"http://127.0.0.1:{port}/api/status", headers={"X-SFA-Token": tok}
        )
        with urllib.request.urlopen(req_st, timeout=5) as r_st:
            st_data = json.loads(r_st.read().decode("utf-8"))

        result = {
            "ok": True,
            "frozen": bool(getattr(sys, "frozen", False)),
            "entry_url": STEAM_ENTRY_URL,
            "webview_version": getattr(webview, "__version__", "loaded"),
            "vault_backend": v.backend_label(),
            "status_ok": "authenticated" in st_data,
        }
        if report_path:
            Path(report_path).write_text(json.dumps(result, indent=2), encoding="utf-8")
        return 0
    finally:
        server.should_exit = True
        t.join(timeout=2.0)


def main() -> None:
    parser = argparse.ArgumentParser(description="Steam Family Analytics")
    parser.add_argument("--browser", action="store_true", help="Abrir en el navegador habitual en lugar de ventana nativa")
    parser.add_argument("--port", type=int, default=8000, help="Puerto local en modo navegador (por defecto 8000)")
    parser.add_argument("--self-test", dest="self_test", metavar="REPORT_JSON", nargs="?", const="", help=argparse.SUPPRESS)
    args = parser.parse_args()

    if args.self_test is not None:
        sys.exit(run_self_test(args.self_test or None))

    if args.browser:
        run_browser(port=args.port)
    else:
        try:
            run_desktop()
        except Exception as e:
            log.exception("Fallo al abrir ventana nativa, usando navegador como respaldo: %s", e)
            run_browser(port=args.port)


if __name__ == "__main__":
    main()
