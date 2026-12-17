"""Steam Family Analytics – backend y API segura.

- Credenciales y datos familiares protegidos mediante Administrador de Credenciales de Windows + Windows DPAPI (vault.py).
- SQLite (cache.db) solo almacena fichas públicas de precios/etiquetas de la tienda, jamás datos personales de la familia.
- Al cerrar sesión o borrar credenciales se eliminan de inmediato el token, los datos familiares y las cookies de Steam.
- Autenticación local mediante token efímero en cabecera X-SFA-Token + validación estricta de Origin.
"""
from __future__ import annotations

import asyncio
import base64
import csv
import html
import io
import json
import logging
import os
import re
import secrets
import sqlite3
import sys
import time
from collections import Counter
from contextlib import asynccontextmanager, closing
from datetime import datetime, timezone
from pathlib import Path
from typing import Callable
from urllib.parse import urlparse
import webbrowser

import httpx
from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import FileResponse, HTMLResponse, JSONResponse, RedirectResponse, Response
from pydantic import BaseModel

from vault import CredentialVault, get_data_dir, mask_secret

logging.getLogger("httpx").setLevel(logging.WARNING)
log = logging.getLogger("sfa")

API = "https://api.steampowered.com"
ROOT = Path(__file__).resolve().parent
DATA_DIR = get_data_dir()
DB = DATA_DIR / "cache.db"

if getattr(sys, "frozen", False) and hasattr(sys, "_MEIPASS"):
    DIST = Path(getattr(sys, "_MEIPASS")) / "frontend_dist"
else:
    DIST = ROOT.parent / "frontend" / "dist"

VAULT = CredentialVault(DATA_DIR)
LAUNCH_SECRET = secrets.token_urlsafe(32)
API_SECRET = secrets.token_urlsafe(32)
DEV_MODE = os.getenv("SFA_DEV") == "1"

BATCH = 100
ASSETS = "https://shared.akamai.steamstatic.com/store_item_assets/"
HEADER_FALLBACK = ASSETS + "steam/apps/%s/header.jpg"

REGION_CURRENCY = {
    "ES": ("EUR", "€"), "DE": ("EUR", "€"), "FR": ("EUR", "€"), "IT": ("EUR", "€"), "PT": ("EUR", "€"),
    "NL": ("EUR", "€"), "BE": ("EUR", "€"), "AT": ("EUR", "€"), "IE": ("EUR", "€"), "FI": ("EUR", "€"),
    "US": ("USD", "$"), "GB": ("GBP", "£"), "MX": ("MXN", "Mex$"), "BR": ("BRL", "R$"),
    "CL": ("CLP", "CLP$"), "CO": ("COP", "COL$"), "CA": ("CAD", "CDN$"), "AR": ("USD", "$"),
}

GENRES = {
    19: "Acción", 21: "Aventura", 597: "Casuales", 492: "Indie", 128: "Multijugador masivo", 699: "Carreras",
    122: "Rol", 599: "Simulación", 701: "Deportes", 9: "Estrategia", 113: "Free to Play", 493: "Acceso anticipado",
}
INDIE = 492
STORE_TYPES = {
    0: "Juego", 1: "Demo", 2: "Mod", 3: "Película", 4: "DLC", 5: "Guía", 6: "Software", 7: "Vídeo",
    8: "Serie", 9: "Episodio", 10: "Hardware", 11: "Banda sonora", 12: "Beta", 13: "Herramienta",
}
PROTO_TYPES = {
    1: "Juego", 2: "Software", 4: "Herramienta", 8: "Demo", 32: "DLC", 64: "Guía", 2048: "Vídeo",
    4096: "Plugin", 8192: "Banda sonora", 65536: "Beta",
}

S: dict = {
    "token": None,
    "steamid": None,
    "exp": None,
    "user_name": None,
    "user_avatar": None,
    "memory_result": None,
    "saved_in_vault": False,
    "expired_saved_session": False,
    "desktop_mode": False,
    "desktop_authorized": False,
    "task": None,
    "loop": None,
    "auth_flow": {"state": "idle", "message": None},
    "desktop_hooks": {},
    "job": {"state": "idle", "done": 0, "total": 0, "step": "", "error": None, "version": 0},
}


# ───────────────────────────── utilidades y seguridad ─────────────────────────────
def db() -> sqlite3.Connection:
    c = sqlite3.connect(DB)
    c.execute("create table if not exists store(appid integer primary key, ts real, data text)")
    return c


def _purge_legacy_plaintext_results() -> None:
    """Elimina cualquier tabla `result` antigua en texto plano que pudiera existir en cache.db."""
    for candidate in (DB, ROOT / "cache.db"):
        if candidate.is_file():
            try:
                with closing(sqlite3.connect(candidate)) as con:
                    row = con.execute(
                        "select name from sqlite_master where type='table' and name='result'"
                    ).fetchone()
                    if row:
                        con.execute("drop table result")
                        con.commit()
                        con.execute("vacuum")
            except Exception:
                pass


def get_api_key() -> str | None:
    return VAULT.get_secret("steam_api_key") or os.getenv("STEAM_API_KEY") or None


def get_cfg() -> dict:
    return VAULT.load_settings()


def scrub(msg: str) -> str:
    """Elimina cualquier token o API key de textos de error o logs."""
    out = str(msg)
    t = S.get("token")
    if t:
        out = out.replace(t, "***")
    k = get_api_key()
    if k:
        out = out.replace(k, "***")
    out = re.sub(r"access_token=[^&\s]+", "access_token=***", out)
    out = re.sub(r"([?&]key=)[^&\s]+", r"\1***", out)
    out = re.sub(r"e[yw][\w-]+\.[\w-]+\.[\w-]+", "ey***", out)
    return out


def jwt_claims(t: str) -> dict | None:
    try:
        p = t.split(".")[1]
        p += "=" * (-len(p) % 4)
        c = json.loads(base64.urlsafe_b64decode(p))
        return c if str(c.get("sub", "")).isdigit() else None
    except Exception:
        return None


def clean_token(raw: str) -> str:
    t = html.unescape(raw).strip().strip("\"' ")
    if t.startswith("{"):
        try:
            t = json.loads(t)["data"]["webapi_token"]
        except Exception:
            raise HTTPException(400, "JSON no reconocido: falta data.webapi_token")
    ml = re.search(
        r'data-loyalty_webapi_token\s*=\s*["\']*(e[yw][A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)', t
    )
    if ml:
        return ml.group(1)
    mw = re.search(r'"webapi_token"\s*:\s*"(e[yw][A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)"', t)
    if mw:
        return mw.group(1)
    m = re.search(r"e[yw][A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+", t)
    return m[0] if m else t


def iso(ts) -> str | None:
    try:
        ts = int(ts)
        return datetime.fromtimestamp(ts, timezone.utc).strftime("%Y-%m-%d") if ts > 0 else None
    except Exception:
        return None


def fmt_money(v: float, currency: str = "EUR") -> str:
    txt = f"{v:,.2f}".replace(",", "X").replace(".", ",").replace("X", ".")
    if currency == "EUR":
        return f"{txt} €"
    if currency == "USD":
        return f"{txt} $"
    if currency == "GBP":
        return f"{txt} £"
    return f"{txt} {currency}"


def cents(v) -> float | None:
    try:
        return int(v) / 100
    except Exception:
        return None


def _hydrate_user_from_result(steamid: str | None) -> None:
    if not steamid:
        S["user_name"] = S["user_avatar"] = None
        return
    res = S.get("memory_result")
    if not isinstance(res, dict):
        return
    for m in res.get("members", []):
        if str(m.get("steamid")) == str(steamid):
            S["user_name"] = m.get("name")
            S["user_avatar"] = m.get("avatar")
            return


def restore_session_from_vault() -> None:
    _purge_legacy_plaintext_results()
    cfg = get_cfg()
    if not cfg.get("remember_token", True):
        VAULT.delete_secret("webapi_token")
        VAULT.clear_family_snapshot()
        return

    tok = VAULT.get_secret("webapi_token")
    snap = VAULT.load_family_snapshot()

    if not tok:
        # Si no hay sesión recordada en la bóveda, tampoco mostramos datos familiares antiguos
        if snap is not None:
            VAULT.clear_family_snapshot()
        return

    claims = jwt_claims(tok)
    if not claims:
        VAULT.delete_secret("webapi_token")
        VAULT.clear_family_snapshot()
        return

    S["memory_result"] = snap
    exp = claims.get("exp")
    if isinstance(exp, (int, float)) and exp < time.time() + 30:
        VAULT.delete_secret("webapi_token")
        S["expired_saved_session"] = True
        return

    S["token"] = tok
    S["steamid"] = str(claims["sub"])
    S["exp"] = exp
    S["saved_in_vault"] = True
    S["expired_saved_session"] = False
    _hydrate_user_from_result(S["steamid"])


@asynccontextmanager
async def lifespan(_app: FastAPI):
    S["loop"] = asyncio.get_running_loop()
    restore_session_from_vault()
    yield
    t = S.get("task")
    if t and not t.done():
        t.cancel()


app = FastAPI(title="Steam Family Analytics", lifespan=lifespan)


@app.middleware("http")
async def local_security_middleware(request: Request, call_next):
    path = request.url.path
    origin = request.headers.get("origin")
    if origin:
        host = (urlparse(origin).hostname or "").lower()
        if host not in ("127.0.0.1", "localhost"):
            return JSONResponse({"detail": "Origen externo bloqueado por seguridad"}, status_code=403)

    sec_site = (request.headers.get("sec-fetch-site") or "").lower()
    if sec_site == "cross-site":
        return JSONResponse({"detail": "Petición cross-site bloqueada por seguridad"}, status_code=403)

    if path.startswith("/api/") and path != "/api/healthz":
        hdr = request.headers.get("x-sfa-token") or request.query_params.get("sfa_token")
        if not DEV_MODE and hdr != API_SECRET:
            return JSONResponse({"detail": "Sesión local no autorizada. Recarga la aplicación."}, status_code=403)

    response = await call_next(request)
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["X-Frame-Options"] = "DENY"
    return response


# ───────────────────────────── Steam API ─────────────────────────────
async def call(c: httpx.AsyncClient, iface: str, method: str, params: dict) -> dict:
    try:
        r = await c.get(f"{API}/{iface}/{method}/v1/", params={"access_token": S["token"], **params})
    except httpx.HTTPError as e:
        raise RuntimeError(f"{method}: error de red ({type(e).__name__}). ¿Hay conexión a Internet?") from None
    if r.status_code in (401, 403):
        raise RuntimeError(
            f"Steam rechazó el token en {method} (HTTP {r.status_code}). Probablemente ha caducado: reconecta tu cuenta."
        )
    if r.status_code == 429:
        raise RuntimeError(f"{method}: Steam limita temporalmente las peticiones (HTTP 429). Espera unos minutos.")
    if r.status_code >= 400:
        raise RuntimeError(f"{method}: HTTP {r.status_code}")
    try:
        j = r.json()
    except Exception:
        raise RuntimeError(f"{method}: respuesta no JSON") from None
    if not isinstance(j, dict) or not isinstance(j.get("response"), dict):
        raise RuntimeError(f"{method}: estructura de respuesta inesperada")
    return j["response"]


async def family_for_user(c: httpx.AsyncClient) -> dict:
    fam = await call(
        c,
        "IFamilyGroupsService",
        "GetFamilyGroupForUser",
        {"steamid": S["steamid"], "include_family_group_response": "true"},
    )
    if fam.get("is_not_member_of_any_group") or not fam.get("family_groupid") or str(fam.get("family_groupid")) == "0":
        raise RuntimeError(
            "Steam no devolvió ningún grupo familiar: asegúrate de que tu cuenta pertenece a una Familia Steam activa."
        )
    return fam


async def profiles(c: httpx.AsyncClient, ids: list[str]) -> dict:
    out: dict = {}
    if not ids:
        return out
    p = {"steamids": ",".join(ids)}
    key = get_api_key()
    p.update({"key": key} if key else {"access_token": S["token"]})
    try:
        r = await c.get(f"{API}/ISteamUser/GetPlayerSummaries/v2/", params=p)
        out = {x["steamid"]: x for x in r.json()["response"]["players"]}
    except Exception:
        pass

    async def xml(i: str):
        try:
            t = (await c.get(f"https://steamcommunity.com/profiles/{i}/", params={"xml": 1})).text
            n = re.search(r"<steamID><!\[CDATA\[(.*?)\]\]>", t)
            a = re.search(r"<avatarFull><!\[CDATA\[(.*?)\]\]>", t)
            if n:
                out[i] = {"personaname": n[1], "avatarfull": a[1] if a else None}
        except Exception:
            pass

    await asyncio.gather(*(xml(i) for i in ids if i not in out))
    return out


async def tag_names(c: httpx.AsyncClient, lang: str) -> dict[int, str]:
    try:
        r = await c.get(f"{API}/IStoreService/GetTagList/v1/", params={"language": lang})
        return {int(t["tagid"]): t["name"] for t in r.json()["response"]["tags"]}
    except Exception:
        return {}


async def store_get(c: httpx.AsyncClient, ids: list[int], cc: str, lang: str) -> list[dict] | None:
    req = {
        "ids": [{"appid": i} for i in ids],
        "context": {"language": lang, "country_code": cc, "steam_realm": 1},
        "data_request": {
            "include_basic_info": True,
            "include_release": True,
            "include_assets": True,
            "include_tag_count": 20,
        },
    }
    wait = 5
    for _ in range(6):
        try:
            r = await c.get(f"{API}/IStoreBrowseService/GetItems/v1/", params={"input_json": json.dumps(req)})
        except httpx.HTTPError:
            r = None
        if r is not None and r.status_code == 200:
            try:
                return r.json()["response"].get("store_items", [])
            except Exception:
                return None
        if r is not None and r.status_code not in (429, 500, 502, 503, 504):
            return None
        S["job"]["step"] = f"Tienda de Steam ocupada, reintentando en {wait} s…"
        await asyncio.sleep(wait)
        wait = min(wait * 2, 120)
    return None


async def store_items(
    c: httpx.AsyncClient, con: sqlite3.Connection, ids: list[int], cc: str, lang: str, ttl_s: int, on_progress
) -> dict[int, dict | None]:
    out: dict[int, dict | None] = {}
    todo = []
    now = time.time()
    for i in ids:
        row = con.execute("select ts, data from store where appid=?", (i,)).fetchone()
        if row and now - row[0] < ttl_s:
            out[i] = json.loads(row[1])
        else:
            todo.append(i)
    on_progress(len(out))
    for k in range(0, len(todo), BATCH):
        chunk = todo[k : k + BATCH]
        items = await store_get(c, chunk, cc, lang)
        S["job"]["step"] = "Consultando catálogo de Steam (precios, géneros y portadas)"
        if items is None:
            continue
        got = {int(x.get("id") or x.get("appid") or 0): x for x in items}
        for i in chunk:
            x = got.get(i)
            x = x if x and x.get("success") == 1 else None
            out[i] = x
            con.execute("insert or replace into store values(?,?,?)", (i, time.time(), json.dumps(x)))
        con.commit()
        on_progress(len(out))
        await asyncio.sleep(0.25)
    return out


# ───────────────────────────── modelo de datos ─────────────────────────────
def app_type_label(a: dict, st: dict | None) -> str | None:
    if st and isinstance(st.get("type"), int):
        return STORE_TYPES.get(st["type"], "Otro")
    t = a.get("app_type")
    if isinstance(t, int):
        return PROTO_TYPES.get(t, "Otro")
    if isinstance(t, str):
        n = t.lower()
        return next(
            (
                v
                for k, v in [
                    ("game", "Juego"),
                    ("dlc", "DLC"),
                    ("music", "Banda sonora"),
                    ("tool", "Herramienta"),
                    ("application", "Software"),
                    ("demo", "Demo"),
                ]
                if k in n
            ),
            "Otro",
        )
    return None


def norm(a: dict, st: dict | None, tags: dict[int, str], cc: str) -> dict:
    appid = int(a["appid"])
    st = st or None
    typ = app_type_label(a, st)
    tag_ids = [int(t["tagid"]) for t in (st or {}).get("tags", []) if "tagid" in t] or [
        int(t) for t in (st or {}).get("tagids", [])
    ]
    genre_ids = [t for t in tag_ids[:10] if t in GENRES][:3] or [t for t in tag_ids if t in GENRES][:1]
    assets = (st or {}).get("assets") or {}
    image = (
        ASSETS + assets["asset_url_format"].replace("${FILENAME}", assets["header"])
        if assets.get("asset_url_format") and assets.get("header")
        else HEADER_FALLBACK % appid
    )
    rel = (st or {}).get("release") or {}
    date = iso(rel.get("original_release_date")) or iso(rel.get("steam_release_date"))
    bi = (st or {}).get("basic_info") or {}
    exp_cur, exp_sym = REGION_CURRENCY.get(cc.upper(), ("EUR", "€"))

    g = {
        "appid": appid,
        "name": (st or {}).get("name") or a.get("name") or f"App {appid}",
        "owners": [str(o) for o in a.get("owner_steamids") or []],
        "exclude_reason": a.get("exclude_reason"),
        "shareable": a.get("exclude_reason") in (0, None),
        "in_store": bool(st and st.get("visible", True) and not st.get("unlisted")),
        "type": typ or "Desconocido",
        "is_game": typ in (None, "Juego"),
        "image": image,
        "store_url": f"https://store.steampowered.com/app/{appid}/",
        "release": datetime.strptime(date, "%Y-%m-%d").strftime("%d/%m/%Y")
        if date
        else (rel.get("custom_release_date_message") or ("Próximamente" if rel.get("is_coming_soon") else None)),
        "date": date,
        "genres": [tags.get(t, GENRES[t]) for t in genre_ids],
        "genre_ids": [str(t) for t in genre_ids],
        "tags": [tags[t] for t in tag_ids if t in tags and t not in GENRES][:5],
        "indie": INDIE in tag_ids,
        "developers": [d.get("name") for d in bi.get("developers", []) if d.get("name")],
        "publishers": [d.get("name") for d in bi.get("publishers", []) if d.get("name")],
        "free": bool((st or {}).get("is_free")),
        "price": None,
        "initial": None,
        "discount": 0,
        "currency": None,
        "price_note": None,
    }
    po = (st or {}).get("best_purchase_option") or {}
    final = cents(po.get("final_price_in_cents"))
    formatted = po.get("formatted_final_price") or ""
    if g["free"]:
        g.update(price=0.0, initial=0.0, currency=exp_cur)
    elif final is not None:
        if not formatted or exp_sym in formatted or cc.upper() not in REGION_CURRENCY:
            g.update(
                price=final,
                initial=cents(po.get("original_price_in_cents")) or final,
                discount=int(po.get("discount_pct") or 0),
                currency=exp_cur,
            )
        else:
            g["price_note"] = f"Precio en otra moneda ({formatted}) sin convertir"
    elif st is None:
        g["price_note"] = "No disponible en la tienda (retirado o sin datos)"
    else:
        g["price_note"] = "Sin precio (retirado o no vendible)"
    return g


def mini(g):
    return g and {"appid": g["appid"], "name": g["name"], "price": g["price"], "date": g["date"], "image": g["image"]}


def build(fam: dict, members: list[str], prof: dict, games: list[dict], schema: dict, cc: str) -> dict:
    currency, _ = REGION_CURRENCY.get(cc.upper(), ("EUR", "€"))
    G = [g for g in games if g["is_game"]]
    O = [g for g in games if not g["is_game"]]
    priced = [g for g in G if g["price"] is not None]
    tot = sum(g["price"] for g in priced)
    tot0 = sum(g["initial"] for g in priced)
    ids = list(dict.fromkeys(members + [o for g in G for o in g["owners"]]))
    roles = {str(m.get("steamid")): m.get("role") for m in (fam.get("family_group") or {}).get("members", [])}
    M = []
    for sid in ids:
        mine = [g for g in G if sid in g["owners"]]
        pr = [g for g in mine if g["price"] is not None]
        paid = sorted([g for g in pr if g["price"] > 0], key=lambda g: g["price"])
        dated = sorted([g for g in mine if g["date"]], key=lambda g: g["date"])
        share = sum(g["price"] / len(g["owners"]) for g in pr)
        full = sum(g["price"] for g in pr)
        gen = Counter(x for g in mine for x in g["genres"])
        ex = sum(len(g["owners"]) == 1 for g in mine)
        p = prof.get(sid, {})
        M.append(
            {
                "steamid": sid,
                "name": p.get("personaname") or f"…{sid[-5:]}",
                "avatar": p.get("avatarfull"),
                "in_family": sid in members,
                "role": roles.get(sid),
                "games": len(mine),
                "pct_games": 100 * len(mine) / len(G) if G else 0,
                "value": share,
                "value_full": full,
                "pct_value": 100 * share / tot if tot else None,
                "avg_price": full / len(pr) if pr else None,
                "priced": len(pr),
                "exclusive": ex,
                "duplicated": len(mine) - ex,
                "pct_exclusive": 100 * ex / len(mine) if mine else None,
                "free": sum(g["free"] for g in mine),
                "indie": sum(g["indie"] for g in mine),
                "expensive": sum(g["price"] is not None and g["price"] >= 40 for g in mine),
                "dlc": sum(sid in g["owners"] for g in O),
                "access_value": tot - full,
                "genres": gen.most_common(),
                "n_genres": len(gen),
                "most_expensive": mini(paid[-1] if paid else None),
                "cheapest": mini(paid[0] if paid else None),
                "oldest": mini(dated[0] if dated else None),
                "newest": mini(dated[-1] if dated else None),
                "top_expensive": [mini(g) for g in paid[::-1][:10]],
                "top_cheap": [mini(g) for g in paid[:10]],
            }
        )
    name = {m["steamid"]: m["name"] for m in M}
    dup_spent = sum(g["price"] * (len(g["owners"]) - 1) for g in priced)
    T = {
        "members": len(members) or len(ids),
        "unique_games": len(G),
        "copies": sum(len(g["owners"]) for g in G),
        "contributors": sum(m["games"] > 0 for m in M),
        "multi_owner": sum(len(g["owners"]) > 1 for g in G),
        "value": tot,
        "value_original": tot0,
        "priced": len(priced),
        "avg_price": tot / len(priced) if priced else None,
        "non_shareable": sum(not g["shareable"] for g in G),
        "other_items": len(O),
        "other_value": sum(g["price"] or 0 for g in O),
        "free_games": sum(g["free"] for g in G),
        "duplicate_spent": dup_spent,
        "savings": sum(m["access_value"] for m in M if m["in_family"]),
        "currency": currency,
    }
    F = []
    act = [m for m in M if m["games"]]
    if act:
        a = max(act, key=lambda m: m["games"])
        F.append(
            f"{a['name']} es el principal patrocinador de la familia: aporta {a['games']} juegos ({a['pct_games']:.0f} % de la biblioteca única)."
        )
        b = max(act, key=lambda m: m["value"])
        if b is not a and b["pct_value"]:
            F.append(
                f"{b['name']} tiene menos juegos, pero su aportación representa el {b['pct_value']:.0f} % del valor total."
            )
        c = max(act, key=lambda m: m["exclusive"])
        F.append(f"{c['name']} aporta más juegos exclusivos que nadie más posee: {c['exclusive']}.")
        v = max(act, key=lambda m: m["n_genres"])
        if v["n_genres"]:
            F.append(f"{v['name']} tiene la biblioteca más variada: {v['n_genres']} géneros distintos.")
        lucky = max([m for m in M if m["in_family"]] or M, key=lambda m: m["access_value"])
        if lucky["access_value"] > 0:
            F.append(
                f"Quien más aprovecha la familia es {lucky['name']}: accede a {fmt_money(lucky['access_value'], currency)} en juegos sin haberlos comprado."
            )
    F.append(
        f"Comprar hoy toda la biblioteca costaría {fmt_money(tot, currency)} ({fmt_money(tot0, currency)} sin ofertas activas), contando {len(priced)} de {len(G)} juegos con precio."
    )
    if T["savings"] > 0:
        F.append(
            f"Gracias al préstamo familiar, los miembros acceden en conjunto a {fmt_money(T['savings'], currency)} en juegos compartidos."
        )
    if dup_spent > 0:
        F.append(f"Las copias compradas por más de un miembro suman {fmt_money(dup_spent, currency)} a precio actual.")
    if priced:
        x = max(priced, key=lambda g: g["price"])
        F.append(
            f"El juego más caro del catálogo es {x['name']} ({fmt_money(x['price'], currency)}), aportado por {', '.join(name.get(o, o) for o in x['owners'])}."
        )
    rep = max(G, key=lambda g: len(g["owners"]), default=None)
    if rep and len(rep["owners"]) > 1:
        F.append(f"El juego más repetido es {rep['name']}: lo tienen {len(rep['owners'])} miembros.")
    dd = sorted([g for g in G if g["date"]], key=lambda g: g["date"])
    if dd:
        F.append(
            f"El lanzamiento más clásico es {dd[0]['name']} ({dd[0]['release']}) y el más reciente {dd[-1]['name']} ({dd[-1]['release']})."
        )
    gc = Counter(x for g in G for x in g["genres"])
    if gc:
        k, n = gc.most_common(1)[0]
        F.append(f"El género favorito de la familia es {k} con {n} juegos.")
    F.append(f"{T['multi_owner']} juegos tienen dos o más copias dentro de la familia (permite jugarlos a la vez).")
    return {
        "synced_at": time.time(),
        "partial": False,
        "currency": currency,
        "country_code": cc.upper(),
        "family": {"id": str(fam.get("family_groupid")), "name": (fam.get("family_group") or {}).get("name")},
        "members": M,
        "games": games,
        "totals": T,
        "facts": F,
        "schema": schema,
        "notes": [
            "Aportación neta (1/N): si un juego lo tienen N miembros, su precio se divide entre N para que la suma cuadre con el valor único de la familia.",
            f"Precios actuales de la tienda de Steam ({cc.upper()} · {currency}); no reflejan el precio histórico al que se compró cada juego.",
            "Los juegos con varias copias permiten que varios miembros jueguen simultáneamente al mismo título.",
            "DLC, bandas sonoras y software se pueden consultar activando el filtro correspondiente en la pestaña Biblioteca.",
        ],
    }


def save_result(res: dict) -> None:
    S["memory_result"] = res
    if get_cfg().get("remember_token", True):
        VAULT.save_family_snapshot(res)
    else:
        VAULT.clear_family_snapshot()


def clear_personal_data() -> None:
    S["memory_result"] = None
    VAULT.clear_family_snapshot()
    _purge_legacy_plaintext_results()


# ───────────────────────────── sincronización ─────────────────────────────
async def sync():
    J = S["job"]
    cfg = get_cfg()
    cc = cfg["country_code"]
    lang = cfg["language"]
    ttl_s = cfg["store_ttl_hours"] * 3600
    J.update(state="running", done=0, total=0, error=None, step="Consultando grupo familiar…")
    try:
        with closing(db()) as con:
            async with httpx.AsyncClient(
                timeout=30, headers={"User-Agent": "Mozilla/5.0 SteamFamilyAnalytics"}, follow_redirects=True
            ) as c:
                fam = await family_for_user(c)
                gid = fam["family_groupid"]
                members = [
                    str(m["steamid"])
                    for m in (fam.get("family_group") or {}).get("members", [])
                    if m.get("steamid")
                ]
                J["step"] = "Obteniendo biblioteca compartida…"
                lib = await call(
                    c,
                    "IFamilyGroupsService",
                    "GetSharedLibraryApps",
                    {
                        "family_groupid": gid,
                        "steamid": S["steamid"],
                        "include_own": "true",
                        "include_excluded": "true",
                        "include_free": "true",
                        "include_non_games": "true",
                        "language": lang,
                    },
                )
                apps = lib.get("apps")
                if not isinstance(apps, list) or not apps:
                    raise RuntimeError(f"GetSharedLibraryApps no devolvió juegos (claves recibidas: {sorted(lib)}).")
                apps = list({int(a["appid"]): a for a in apps if isinstance(a, dict) and a.get("appid")}.values())
                if not any("owner_steamids" in a for a in apps):
                    raise RuntimeError("Las apps no traen owner_steamids: no se puede atribuir propietarios.")
                schema = {
                    "family": sorted(fam),
                    "library": sorted(lib),
                    "app": sorted({k for a in apps for k in a}),
                    "sample": apps[0],
                }
                owners = {str(o) for a in apps for o in a.get("owner_steamids") or []}
                members = members or sorted(owners)
                J["step"] = "Cargando perfiles y etiquetas…"
                prof, tags = await asyncio.gather(profiles(c, sorted(set(members) | owners)), tag_names(c, lang))
                me = prof.get(str(S["steamid"])) or {}
                if me.get("personaname"):
                    S["user_name"] = me.get("personaname")
                    S["user_avatar"] = me.get("avatarfull")
                J.update(step="Consultando catálogo de Steam (precios, géneros y portadas)", total=len(apps), done=0)
                st = await store_items(
                    c, con, [int(a["appid"]) for a in apps], cc, lang, ttl_s, lambda n: J.update(done=n)
                )
                games = [norm(a, st.get(int(a["appid"])), tags, cc) for a in apps]
                res = build(fam, members, prof, games, schema, cc)
                res["partial"] = len(st) < len(apps)
                save_result(res)
                _hydrate_user_from_result(S["steamid"])
                J["version"] += 1
        J.update(state="done", step="Sincronización completada", done=J["total"])
    except asyncio.CancelledError:
        J.update(state="idle", step="Cancelado")
        raise
    except Exception as e:
        log.warning("Sincronización fallida: %s", scrub(str(e)))
        J.update(state="error", error=scrub(str(e)))


def trigger_sync_background() -> None:
    if S["job"]["state"] == "running":
        return
    S["job"].update(state="running", error=None, step="Iniciando sincronización…", done=0, total=0)
    S["task"] = asyncio.create_task(sync())


async def apply_and_validate_token(raw_token: str, remember: bool = True, auto_sync: bool = True) -> dict:
    t = clean_token(raw_token)
    claims = jwt_claims(t)
    if not claims:
        raise ValueError("El texto no parece un webapi_token de Steam válido (debe empezar por «ey…»).")
    exp = claims.get("exp")
    if isinstance(exp, (int, float)) and exp < time.time():
        raise ValueError("Este token ya ha caducado. Inicia sesión de nuevo para generar uno fresco.")

    old = (S["token"], S["steamid"], S["exp"], S["user_name"], S["user_avatar"], S["saved_in_vault"])
    S["token"], S["steamid"], S["exp"] = t, str(claims["sub"]), exp
    try:
        async with httpx.AsyncClient(
            timeout=20, headers={"User-Agent": "Mozilla/5.0 SteamFamilyAnalytics"}
        ) as c:
            fam = await family_for_user(c)
            prof = await profiles(c, [S["steamid"]])
            me = prof.get(S["steamid"]) or {}
            S["user_name"] = me.get("personaname") or S.get("user_name")
            S["user_avatar"] = me.get("avatarfull") or S.get("user_avatar")
    except Exception as e:
        msg = scrub(str(e))
        S["token"], S["steamid"], S["exp"], S["user_name"], S["user_avatar"], S["saved_in_vault"] = old
        raise ValueError(msg)

    VAULT.save_settings({"remember_token": bool(remember)})
    if remember:
        S["saved_in_vault"] = VAULT.set_secret("webapi_token", t)
    else:
        VAULT.delete_secret("webapi_token")
        VAULT.clear_family_snapshot()
        S["saved_in_vault"] = False
    S["expired_saved_session"] = False
    _hydrate_user_from_result(S["steamid"])

    if auto_sync:
        trigger_sync_background()

    return {
        "steamid": S["steamid"],
        "expires_at": exp,
        "saved_in_vault": S["saved_in_vault"],
        "family": (fam.get("family_group") or {}).get("name"),
        "user_name": S["user_name"],
        "user_avatar": S["user_avatar"],
    }


def register_desktop_hooks(
    open_steam_login: Callable[[bool], None],
    cancel_steam_login: Callable[[], None],
    clear_webview_cookies: Callable[[], None],
    save_file_dialog: Callable[[str, str, bytes], str | None],
) -> None:
    S["desktop_mode"] = True
    S["desktop_hooks"] = {
        "open_steam_login": open_steam_login,
        "cancel_steam_login": cancel_steam_login,
        "clear_webview_cookies": clear_webview_cookies,
        "save_file_dialog": save_file_dialog,
    }


def complete_steam_window_token(raw_token: str, remember: bool) -> None:
    loop: asyncio.AbstractEventLoop | None = S.get("loop")
    if not loop:
        return

    async def _finish():
        S["auth_flow"] = {"state": "validating", "message": "Verificando cuenta y Familia Steam…"}
        try:
            await apply_and_validate_token(raw_token, remember=remember, auto_sync=True)
            S["auth_flow"] = {"state": "idle", "message": None}
        except Exception as e:
            S["auth_flow"] = {"state": "error", "message": scrub(str(e))}

    asyncio.run_coroutine_threadsafe(_finish(), loop)


# ───────────────────────────── Rutas API ─────────────────────────────
class SessionReq(BaseModel):
    token: str
    remember: bool = True


class SteamLoginReq(BaseModel):
    remember: bool = True


class SettingsReq(BaseModel):
    remember_token: bool | None = None
    country_code: str | None = None
    language: str | None = None
    store_ttl_hours: int | None = None
    steam_api_key: str | None = None
    clear_api_key: bool = False


class ExternalUrlReq(BaseModel):
    url: str


class ExportSaveReq(BaseModel):
    format: str


@app.get("/api/healthz")
async def healthz():
    return {"ok": True}


@app.post("/api/session")
async def session(s: SessionReq):
    try:
        return await apply_and_validate_token(s.token, remember=s.remember, auto_sync=True)
    except ValueError as e:
        raise HTTPException(400, str(e))


def _wipe_session_and_personal_data(forget_api_key: bool = False) -> None:
    t = S.get("task")
    if t and not t.done():
        t.cancel()
    S["token"] = S["steamid"] = S["exp"] = S["user_name"] = S["user_avatar"] = None
    S["saved_in_vault"] = False
    S["expired_saved_session"] = False
    S["auth_flow"] = {"state": "idle", "message": None}
    S["job"].update(state="idle", done=0, total=0, step="", error=None)
    clear_personal_data()
    if forget_api_key:
        VAULT.clear_all_secrets(include_family_data=True)
    else:
        VAULT.delete_secret("webapi_token")
    cancel_cb = S["desktop_hooks"].get("cancel_steam_login")
    if cancel_cb:
        try:
            cancel_cb()
        except Exception:
            pass
    clear_cb = S["desktop_hooks"].get("clear_webview_cookies")
    if clear_cb:
        try:
            clear_cb()
        except Exception:
            pass


@app.delete("/api/session")
async def logout(forget_all: bool = False):
    _wipe_session_and_personal_data(forget_api_key=forget_all)
    return {"ok": True}


@app.post("/api/reset-all")
async def reset_all():
    """Restablecimiento completo: borra credenciales DPAPI, API key, cookies de Steam, datos familiares y caché."""
    _wipe_session_and_personal_data(forget_api_key=True)
    VAULT.clear_settings()
    try:
        with closing(db()) as con:
            con.execute("delete from store")
            con.commit()
            con.execute("vacuum")
    except Exception:
        pass
    return {"ok": True}


@app.post("/api/auth/steam-login")
async def auth_steam_login(req: SteamLoginReq):
    open_cb = S["desktop_hooks"].get("open_steam_login")
    if not open_cb:
        raise HTTPException(400, "El inicio de sesión integrado solo está disponible en la aplicación de escritorio.")
    VAULT.save_settings({"remember_token": bool(req.remember)})
    S["auth_flow"] = {"state": "waiting_steam", "message": "Completa el inicio de sesión en la ventana de Steam…"}
    open_cb(bool(req.remember))
    return {"ok": True}


@app.post("/api/auth/steam-cancel")
async def auth_steam_cancel():
    cancel_cb = S["desktop_hooks"].get("cancel_steam_login")
    if cancel_cb:
        cancel_cb()
    S["auth_flow"] = {"state": "idle", "message": None}
    return {"ok": True}


@app.post("/api/sync")
async def start():
    if not S["token"]:
        raise HTTPException(401, "Conecta primero tu cuenta de Steam para sincronizar.")
    if S["exp"] and S["exp"] < time.time():
        S["token"] = None
        VAULT.delete_secret("webapi_token")
        S["saved_in_vault"] = False
        S["expired_saved_session"] = True
        raise HTTPException(401, "Tu sesión temporal de Steam ha caducado. Pulsa «Reconectar con Steam».")
    if S["job"]["state"] == "running":
        raise HTTPException(409, "Ya hay una sincronización en curso")
    trigger_sync_background()
    return {"ok": True}


@app.post("/api/sync/cancel")
async def cancel():
    t = S.get("task")
    if t and not t.done():
        t.cancel()
    return {"ok": True}


@app.get("/api/status")
async def status():
    if S["token"] and S["exp"] and S["exp"] < time.time():
        S["token"] = None
        VAULT.delete_secret("webapi_token")
        S["saved_in_vault"] = False
        S["expired_saved_session"] = True
    cfg = get_cfg()
    key = get_api_key()
    return {
        **S["job"],
        "authenticated": bool(S["token"]),
        "has_data": S["memory_result"] is not None,
        "steamid": S["steamid"],
        "user_name": S["user_name"],
        "user_avatar": S["user_avatar"],
        "expires_at": S["exp"],
        "saved_in_vault": bool(S["saved_in_vault"]),
        "expired_saved_session": bool(S["expired_saved_session"]),
        "remember_token": cfg["remember_token"],
        "has_api_key": bool(key),
        "vault_backend": VAULT.backend_label(),
        "desktop_mode": bool(S["desktop_mode"]),
        "auth_flow": S["auth_flow"],
    }


@app.get("/api/settings")
async def get_settings():
    cfg = get_cfg()
    key = VAULT.get_secret("steam_api_key")
    env_key = os.getenv("STEAM_API_KEY")
    with closing(db()) as con:
        cached_apps = con.execute("select count(*) from store").fetchone()[0]
    return {
        **cfg,
        "has_api_key": bool(key or env_key),
        "api_key_masked": mask_secret(key or env_key),
        "api_key_source": "vault" if key else ("env" if env_key else None),
        "saved_in_vault": bool(VAULT.get_secret("webapi_token")),
        "has_family_data": S["memory_result"] is not None,
        "vault_backend": VAULT.backend_label(),
        "data_dir": str(DATA_DIR),
        "cached_apps": cached_apps,
    }


@app.post("/api/settings")
async def update_settings(req: SettingsReq):
    old_cfg = get_cfg()
    updates = {}
    if req.remember_token is not None:
        updates["remember_token"] = req.remember_token
    if req.country_code is not None:
        updates["country_code"] = req.country_code
    if req.language is not None:
        updates["language"] = req.language
    if req.store_ttl_hours is not None:
        updates["store_ttl_hours"] = req.store_ttl_hours

    new_cfg = VAULT.save_settings(updates)

    if req.remember_token is False:
        VAULT.delete_secret("webapi_token")
        VAULT.clear_family_snapshot()
        S["saved_in_vault"] = False
    elif req.remember_token is True:
        if S.get("token"):
            S["saved_in_vault"] = VAULT.set_secret("webapi_token", S["token"])
        if S.get("memory_result") is not None:
            VAULT.save_family_snapshot(S["memory_result"])

    if req.clear_api_key:
        VAULT.delete_secret("steam_api_key")
    elif req.steam_api_key is not None and req.steam_api_key.strip():
        clean_k = req.steam_api_key.strip()
        if not re.fullmatch(r"[A-Za-z0-9]{16,64}", clean_k):
            raise HTTPException(400, "La Steam Web API Key debe ser alfanumérica (normalmente 32 caracteres).")
        VAULT.set_secret("steam_api_key", clean_k)

    region_changed = (
        new_cfg["country_code"] != old_cfg["country_code"] or new_cfg["language"] != old_cfg["language"]
    )
    if region_changed:
        with closing(db()) as con:
            con.execute("delete from store")
            con.commit()

    return await get_settings()


@app.post("/api/cache/clear")
async def clear_cache(include_results: bool = False):
    with closing(db()) as con:
        con.execute("delete from store")
        con.commit()
        con.execute("vacuum")
    if include_results:
        clear_personal_data()
    return {"ok": True}


@app.post("/api/open-external")
async def open_external(req: ExternalUrlReq):
    u = req.url.strip()
    allowed = False
    if re.fullmatch(r"steam://(store|run|nav/games/details)/\d+", u):
        allowed = True
    else:
        parsed = urlparse(u)
        if parsed.scheme == "https" and (parsed.hostname or "").lower() in (
            "store.steampowered.com",
            "steamcommunity.com",
            "help.steampowered.com",
        ):
            allowed = True
    if not allowed:
        raise HTTPException(400, "URL externa no permitida")
    webbrowser.open(u)
    return {"ok": True}


def load() -> dict:
    res = S.get("memory_result")
    if res is not None:
        return res
    if get_cfg().get("remember_token", True) and VAULT.get_secret("webapi_token"):
        snap = VAULT.load_family_snapshot()
        if snap is not None:
            S["memory_result"] = snap
            return snap
    raise HTTPException(404, "Aún no hay datos sincronizados")


def _build_csv_bytes() -> bytes:
    r = load()
    n = {m["steamid"]: m["name"] for m in r["members"]}
    b = io.StringIO()
    w = csv.writer(b, delimiter=";")
    w.writerow(
        [
            "appid",
            "juego",
            "tipo",
            "propietarios",
            "n_propietarios",
            "precio_actual",
            "precio_original",
            "descuento_%",
            "generos",
            "etiquetas",
            "lanzamiento",
            "desarrolladores",
            "compartible",
            "nota_precio",
        ]
    )
    fmt = lambda v: "" if v is None else f"{v:.2f}".replace(".", ",")
    for g in r["games"]:
        w.writerow(
            [
                g["appid"],
                g["name"],
                g.get("type"),
                " | ".join(n.get(o, o) for o in g["owners"]),
                len(g["owners"]),
                fmt(g["price"]),
                fmt(g["initial"]),
                g.get("discount") or 0,
                ", ".join(g["genres"]),
                ", ".join(g.get("tags", [])),
                g["release"] or "",
                ", ".join(g.get("developers", [])),
                "sí" if g["shareable"] else "no",
                g["price_note"] or "",
            ]
        )
    return ("\ufeff" + b.getvalue()).encode("utf-8")


def _build_json_bytes() -> bytes:
    return json.dumps(load(), ensure_ascii=False, indent=2).encode("utf-8")


@app.get("/api/data")
async def data():
    return load()


@app.get("/api/export.json")
async def ejson():
    return Response(
        _build_json_bytes(),
        media_type="application/json",
        headers={"Content-Disposition": "attachment; filename=familia-steam.json"},
    )


@app.get("/api/export.csv")
async def ecsv():
    return Response(
        _build_csv_bytes(),
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": "attachment; filename=familia-steam.csv"},
    )


@app.post("/api/export/save")
async def export_save(req: ExportSaveReq):
    save_cb = S["desktop_hooks"].get("save_file_dialog")
    if not save_cb:
        raise HTTPException(400, "Diálogo nativo disponible solo en modo escritorio")
    if req.format == "csv":
        content = _build_csv_bytes()
        saved = await asyncio.to_thread(save_cb, "familia-steam.csv", "CSV compatible con Excel (*.csv)", content)
    elif req.format == "json":
        content = _build_json_bytes()
        saved = await asyncio.to_thread(save_cb, "familia-steam.json", "Informe JSON (*.json)", content)
    else:
        raise HTTPException(400, "Formato no válido")
    return {"saved": bool(saved), "path": saved}


@app.get("/api/{rest:path}")
async def api_404(rest: str):
    return JSONResponse({"detail": "Ruta de API no encontrada"}, status_code=404)


# ───────────────────── Frontend compilado (SPA con inyección de token efímero) ─────────────────────
def _render_index_html() -> HTMLResponse:
    raw = (DIST / "index.html").read_text(encoding="utf-8")
    meta = f'<meta name="sfa-token" content="{API_SECRET}" />'
    if "</head>" in raw:
        raw = raw.replace("</head>", f"    {meta}\n  </head>", 1)
    else:
        raw = meta + raw
    return HTMLResponse(raw, headers={"Cache-Control": "no-store"})


@app.get("/{path:path}", include_in_schema=False)
async def spa(path: str, request: Request):
    if not DIST.is_dir():
        return JSONResponse(
            {"detail": "Frontend no compilado. Ejecuta 'npm run build' en frontend/."}, status_code=404
        )

    f = (DIST / path).resolve()
    if path and f.is_file() and DIST.resolve() in f.parents and f.name != "index.html":
        return FileResponse(f)

    launch = request.query_params.get("launch")
    if S["desktop_mode"]:
        if launch == LAUNCH_SECRET:
            S["desktop_authorized"] = True
            return RedirectResponse(url="/", status_code=302)
        if not S["desktop_authorized"]:
            return JSONResponse({"detail": "Acceso local reservado a la ventana de la aplicación."}, status_code=403)
    elif launch == LAUNCH_SECRET:
        return RedirectResponse(url="/", status_code=302)

    return _render_index_html()
