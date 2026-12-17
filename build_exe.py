"""Script de compilación integral de Steam Family Analytics (Frontend + Ejecutable nativo .exe).

Uso:
    backend\\.venv\\Scripts\\python.exe build_exe.py
"""
from __future__ import annotations

import math
import os
from pathlib import Path
import shutil
import struct
import subprocess
import sys
import zlib

ROOT = Path(__file__).resolve().parent
BACKEND = ROOT / "backend"
FRONTEND = ROOT / "frontend"
DIST_FE = FRONTEND / "dist"
ICO_PATH = BACKEND / "app.ico"


def _make_png(size: int) -> bytes:
    """Genera un icono PNG nítido (fondo oscuro Steam + barras analíticas + escudo) sin dependencias externas."""
    rows = []
    cx = cy = (size - 1) / 2.0
    rad = size * 0.46
    corner = size * 0.22

    for y in range(size):
        row = bytearray([0])  # filtro PNG None
        ny = y / float(size)
        for x in range(size):
            nx = x / float(size)
            # Máscara de cuadrado redondeado
            dx = max(abs(x - cx) - (rad - corner), 0.0)
            dy = max(abs(y - cy) - (rad - corner), 0.0)
            dist = math.hypot(dx, dy)
            if dist > corner + 0.8:
                row.extend((0, 0, 0, 0))
                continue
            alpha = 255 if dist <= corner - 0.5 else int(255 * max(0.0, min(1.0, (corner + 0.8 - dist) / 1.3)))

            # Fondo degradado Steam (#1b2838 -> #0e1722)
            r = int(28 * (1 - ny) + 13 * ny)
            g = int(46 * (1 - ny) + 22 * ny)
            b = int(68 * (1 - ny) + 35 * ny)

            # Borde sutil azulado
            if dist > corner - max(1.3, size * 0.035):
                r, g, b = 56, 112, 160

            # Tres barras de analítica ascendentes
            in_b1 = 0.22 <= nx <= 0.36 and 0.54 <= ny <= 0.78
            in_b2 = 0.43 <= nx <= 0.57 and 0.38 <= ny <= 0.78
            in_b3 = 0.64 <= nx <= 0.78 and 0.22 <= ny <= 0.78
            if in_b1:
                r, g, b = 79, 173, 234
            elif in_b2:
                r, g, b = 102, 192, 244
            elif in_b3:
                r, g, b = 164, 208, 7  # verde Steam highlight

            row.extend((r, g, b, alpha))
        rows.append(bytes(row))

    raw = b"".join(rows)

    def chunk(tag: bytes, data: bytes) -> bytes:
        return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)

    ihdr = struct.pack(">IIBBBBB", size, size, 8, 6, 0, 0, 0)
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", ihdr) + chunk(b"IDAT", zlib.compress(raw, 9)) + chunk(b"IEND", b"")


def generate_ico(target: Path) -> None:
    sizes = [16, 32, 48, 256]
    pngs = [_make_png(s) for s in sizes]
    header = struct.pack("<HHH", 0, 1, len(sizes))
    offset = 6 + 16 * len(sizes)
    entries = []
    for s, data in zip(sizes, pngs):
        dim = 0 if s == 256 else s
        entries.append(struct.pack("<BBBBHHII", dim, dim, 0, 0, 1, 32, len(data), offset))
        offset += len(data)
    target.write_bytes(header + b"".join(entries) + b"".join(pngs))


def build_frontend() -> None:
    venv_scripts = BACKEND / ".venv" / ("Scripts" if os.name == "nt" else "bin")
    env = os.environ.copy()
    if venv_scripts.is_dir():
        env["PATH"] = f"{venv_scripts}{os.pathsep}{env.get('PATH', '')}"

    npm_cmd = shutil.which("npm", path=env.get("PATH"))
    if not npm_cmd:
        if (DIST_FE / "index.html").is_file():
            print("Aviso: npm no encontrado; usando frontend/dist ya compilado.")
            return
        raise RuntimeError("No se encontró npm ni existe frontend/dist compilado.")

    if not (FRONTEND / "node_modules").is_dir():
        print("-> Instalando dependencias del frontend...")
        subprocess.run([npm_cmd, "install", "--no-audit", "--no-fund"], cwd=FRONTEND, env=env, check=True)

    print("-> Compilando frontend (TypeScript + Vite)...")
    subprocess.run([npm_cmd, "run", "build"], cwd=FRONTEND, env=env, check=True)


def build_executable() -> Path:
    print("-> Generando icono de la aplicación...")
    generate_ico(ICO_PATH)

    sep = ";" if os.name == "nt" else ":"
    dist_dir = ROOT / "dist"
    work_dir = ROOT / "build"

    cmd = [
        sys.executable,
        "-m",
        "PyInstaller",
        "--noconfirm",
        "--clean",
        "--onefile",
        "--noconsole",
        "--name",
        "SteamFamilyAnalytics",
        "--icon",
        str(ICO_PATH),
        "--paths",
        str(BACKEND),
        "--distpath",
        str(dist_dir),
        "--workpath",
        str(work_dir),
        "--specpath",
        str(work_dir),
        "--add-data",
        f"{DIST_FE}{sep}frontend_dist",
        "--add-data",
        f"{ICO_PATH}{sep}.",
        "--copy-metadata",
        "keyring",
        "--hidden-import",
        "keyring.backends.Windows",
        "--hidden-import",
        "win32ctypes.core",
        "--collect-submodules",
        "uvicorn",
        "--collect-all",
        "webview",
        "--collect-data",
        "pythonnet",
        "--collect-binaries",
        "clr_loader",
        "--exclude-module",
        "nodejs_wheel",
        "--exclude-module",
        "nodejs_wheel_binaries",
        "--exclude-module",
        "PyInstaller",
        "--exclude-module",
        "tkinter",
        str(BACKEND / "desktop.py"),
    ]

    print("-> Empaquetando ejecutable nativo con PyInstaller...")
    subprocess.run(cmd, cwd=ROOT, check=True)

    exe_name = "SteamFamilyAnalytics.exe" if os.name == "nt" else "SteamFamilyAnalytics"
    built_exe = dist_dir / exe_name
    root_exe = ROOT / exe_name
    if built_exe.is_file():
        import time
        for attempt in range(8):
            try:
                shutil.copy2(built_exe, root_exe)
                return root_exe
            except PermissionError:
                if attempt == 7:
                    raise
                time.sleep(0.6)
    return built_exe


def main() -> None:
    if "--skip-frontend" not in sys.argv or not (DIST_FE / "index.html").is_file():
        build_frontend()
    out = build_executable()
    size_mb = out.stat().st_size / (1024 * 1024)
    print(f"\n[OK] Ejecutable generado con éxito: {out} ({size_mb:.1f} MB)")


if __name__ == "__main__":
    main()
