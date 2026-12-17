# Steam Family Analytics

A native desktop application for analyzing your **Steam Family**: discover who contributes the most games and value, how much each member saves, which games you own multiple copies of to play simultaneously, and explore your shared library with interactive filters. Export everything to CSV or JSON.

## 🚀 Features

- **Family Overview:** Clear statistics showing each member's contribution, library value, and estimated savings.
- **Advanced Game Library:** Instant search by title, developer, or tag.
- **Quick Filters:** On Sale, Multiple Copies, Exclusives, Free, Indie, and DLC.
- **Member Filtering:** Filter games visually using member avatars.
- **Multiple Views:** Browse games using cover art or a compact table.
- **Game Details:** Detailed information for every title, with a direct launch button using `steam://`.
- **Game Comparison:** Compare members side by side and find games shared by all selected members to play together simultaneously.
- **Data Export:** Export your library and analytics to CSV or JSON.
- **Integrated Settings:** Customize store country, currency, language, cache duration, and Steam Web API Key.

## 🖥️ Installation & Execution

### Option 1: Download a Release (Windows)

1. Download `SteamFamilyAnalytics.exe` from the Releases section.
2. Double-click the executable.
3. The application opens in its own native Windows window using Edge WebView2.

No Python or Node.js installation required.

### Option 2: Run from Source

- **Windows:** Run `start.bat`.
- **Linux/macOS:** Run `./start.sh`.

The scripts automatically create the virtual environment and install/build the required dependencies.

### Option 3: Build Your Own Executable

Run:

```bat
build.bat
```

This generates a standalone `SteamFamilyAnalytics.exe` using PyInstaller.

## 🔐 Security & Privacy

Your Steam credentials are protected using native Windows encryption.

- **Windows DPAPI:** Session tokens (`webapi_token`) and optional Steam Web API Keys are encrypted using your Windows user credentials.
- **Windows Credential Manager:** Secure credential storage.
- **No Plaintext Credentials:** Tokens and API keys are never stored in plaintext in `.env`, JSON files, or databases.
- **Local Data Isolation:** Cache and encrypted credentials are stored in `%LOCALAPPDATA%\SteamFamilyAnalytics`, outside the executable directory.
- **Localhost Only:** The internal engine listens exclusively on `127.0.0.1` using a dynamic port.
- **Session Protection:** HttpOnly and SameSite=Strict cookies, ephemeral startup tokens, and cross-origin request protection.
- **Log Sanitization:** Sensitive credentials are automatically filtered and masked in error messages and logs.

You can also disable **Remember Session** to keep your token exclusively in RAM while the application is running, or use **Clear Credentials** to delete the encrypted vault and session cookies.

## 🔑 Connect to Steam

Connecting is straightforward and does not require manually copying authentication codes.

1. Click **Connect to Steam**.
2. Select **Sign in with Steam (Automatic)**.
3. A window with the official `store.steampowered.com` login page will open.
4. Sign in using your Steam account or scan the QR code with the Steam mobile app.
5. The window closes automatically, obtains temporary read access to your Steam Family, and synchronizes your game library.

An alternative guided login method is also available if you prefer to manually paste your `webapi_token` from your browser.

## ⚙️ Offline Support

Once your Steam Family has been synchronized, the application stores a local cache of your catalogue.

You can browse your entire synchronized library without an internet connection.

## 🛠️ Technology Stack

- **Frontend:** React + TypeScript.
- **Backend:** Python.
- **Desktop Runtime:** Edge WebView2.
- **Packaging:** PyInstaller.
- **Credential Encryption:** Windows DPAPI.
- **Local Storage:** `%LOCALAPPDATA%\SteamFamilyAnalytics`.

## 🔨 Building from Source

If you modify the code in `backend/` or `frontend/`, run:

```bat
build.bat
```

The build process:

1. Creates the Python virtual environment in `backend\.venv`.
2. Builds the React + TypeScript frontend.
3. Packages the application into a standalone `SteamFamilyAnalytics.exe` using PyInstaller.

---

**Steam Family Analytics** — Your Steam Family library, analyzed in one place.

# Steam Family Analytics

Aplicación de escritorio nativa para analizar tu **Familia Steam**: quién aporta más juegos y más valor, cuánto ahorra cada miembro, qué títulos tenéis con varias copias para jugar a la vez, biblioteca interactiva con filtros en un clic y exportación a Excel (CSV) o JSON.

## Ejecución e instalación

- **Desde una Release compilada (`.exe`)**: haz doble clic en **`SteamFamilyAnalytics.exe`** (se abre en su propia ventana nativa de Windows con Edge WebView2, sin consola ni necesidad de instalar Python o Node.js).
- **Directamente desde el código fuente**: ejecuta **`start.bat`** en Windows o **`./start.sh`** en Linux/macOS (crea automáticamente el entorno virtual e instala/compila lo necesario).
- **Generar tu propio `.exe` de un solo archivo**: ejecuta **`build.bat`**.
- Si ya sincronizaste tu familia anteriormente, puedes explorar todo el catálogo **sin conexión** nada más abrir la app.

## Conexión intuitiva con Steam (sin copiar códigos)

1. Pulsa **«Conectar con Steam»** → **«Iniciar sesión con Steam (Automático)»**.
2. Se abrirá la ventana oficial de `store.steampowered.com` (puedes entrar escaneando el **código QR** con la app móvil de Steam o con tu cuenta habitual).
3. En cuanto entres, la ventana se cerrará sola, obtendrá el permiso temporal de lectura de tu Familia Steam y sincronizará el catálogo automáticamente.

> También dispones de un modo alternativo guiado para pegar manualmente el `webapi_token` desde tu navegador habitual en un clic desde el portapapeles.

## Seguridad de tus credenciales

- **Cifrado nativo del sistema operativo (`Windows DPAPI` + Administrador de Credenciales de Windows)**:
  - Tu sesión (`webapi_token`) y tu `Steam Web API Key` opcional se cifran usando las claves criptográficas de tu usuario de Windows (`CryptProtectData` / `WinVault`).
  - **Jamás** se guardan tokens ni claves en texto plano en archivos `.env`, JSON ni bases de datos.
- **Aislamiento de datos locales**:
  - La caché y la bóveda cifrada se guardan en `%LOCALAPPDATA%\SteamFamilyAnalytics`, fuera de la carpeta del ejecutable (puedes compartir el `.exe` sin riesgo de filtrar tus datos).
- **Protección frente a sitios externos**:
  - El motor interno escucha únicamente en `127.0.0.1` en un puerto dinámico, protegido con cookie `HttpOnly` + `SameSite=Strict`, token de arranque efímero y bloqueo de peticiones `cross-origin`.
  - Cualquier token o clave se filtra y enmascara automáticamente en mensajes de error o registros.
- **Control total en Ajustes (⚙️)**:
  - Puedes desactivar *«Recordar sesión»* para que el token viva solo en memoria RAM mientras la ventana esté abierta, o pulsar **«Borrar credenciales»** para eliminar al instante la bóveda DPAPI y las cookies de sesión.

## Novedades de la interfaz

- **Resumen claro**: métricas principales en lenguaje sencillo y tarjetas interactivas por miembro.
- **Biblioteca avanzada**: búsqueda instantánea por título/estudio/etiqueta, píldoras rápidas (*En oferta*, *Varias copias*, *Exclusivos*, *Gratis*, *Indie*, *DLC*), filtro visual por avatares, vista de portadas o tabla compacta y **ficha detallada de cada juego** con botón para abrirlo directamente en el cliente de Steam (`steam://`).
- **Comparador práctico**: tabla cara a cara y listado visual de **juegos que tenéis todos los seleccionados** (para saber a qué podéis jugar juntos simultáneamente).
- **Panel de Ajustes integrado**: cambia país/moneda de la tienda (`EUR`, `USD`, `MXN`, `GBP`…), idioma, tiempo de caché o `Steam Web API Key` sin tocar variables de entorno.

## Compilar desde el código fuente (opcional)

Si modificas el código en `backend/` o `frontend/`, ejecuta:

```bat
build.bat
```

El script prepara el entorno en `backend\.venv`, compila el frontend React + TypeScript y empaqueta el nuevo **`SteamFamilyAnalytics.exe`** de un solo archivo con PyInstaller.
