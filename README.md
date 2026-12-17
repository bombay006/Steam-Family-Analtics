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
