import { useEffect, useState } from "react";
import {
  KeyRound,
  X,
  ExternalLink,
  ShieldCheck,
  Lock,
  ClipboardPaste,
  Eye,
  EyeOff,
  Trash2,
  RefreshCw,
  Check,
  Globe,
  Gamepad2,
  Users,
  AlertTriangle,
  ChevronDown,
  ChevronUp,
} from "lucide-react";
import { AppSettings, Game, Member, Status, api, money, openExternal } from "./types";

export const Avatar = ({ m, s = 32, className = "" }: { m?: { name?: string | null; avatar?: string | null }; s?: number; className?: string }) =>
  m?.avatar ? (
    <img src={m.avatar} alt={m.name || ""} style={{ width: s, height: s }} className={`rounded-md object-cover shrink-0 ${className}`} />
  ) : (
    <div
      style={{ width: s, height: s, fontSize: Math.max(11, s / 2.3) }}
      className={`rounded-md bg-[#2a475e] shrink-0 grid place-items-center text-white font-semibold ${className}`}
    >
      {m?.name?.[0]?.toUpperCase() ?? "?"}
    </div>
  );

// ───────────────────── Asistente de conexión con Steam ─────────────────────
export function ConnectPanel({
  st,
  onConnected,
  onStatusChange,
  onClose,
  isModal = false,
}: {
  st: Status;
  onConnected: () => void;
  onStatusChange: () => void;
  onClose?: () => void;
  isModal?: boolean;
}) {
  const [remember, setRemember] = useState<boolean>(st.remember_token ?? true);
  const [showManual, setShowManual] = useState<boolean>(!st.desktop_mode);
  const [tok, setTok] = useState("");
  const [reveal, setReveal] = useState(false);
  const [busy, setBusy] = useState(false);
  const [startingSteam, setStartingSteam] = useState(false);
  const [localErr, setLocalErr] = useState("");

  useEffect(() => {
    if (!st.desktop_mode) setShowManual(true);
  }, [st.desktop_mode]);

  useEffect(() => {
    if (st.auth_flow?.state !== "waiting_steam" && st.auth_flow?.state !== "validating") {
      setStartingSteam(false);
    }
  }, [st.auth_flow?.state]);

  const waitingSteam =
    startingSteam || st.auth_flow?.state === "waiting_steam" || st.auth_flow?.state === "validating";

  const startIntegratedLogin = async () => {
    setLocalErr("");
    setStartingSteam(true);
    try {
      await api("/auth/steam-login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ remember }),
      });
      onStatusChange();
    } catch (e: any) {
      setStartingSteam(false);
      setLocalErr(e.message);
    }
  };

  const cancelIntegratedLogin = async () => {
    setStartingSteam(false);
    await api("/auth/steam-cancel", { method: "POST" }).catch(() => {});
    onStatusChange();
  };

  const submitManual = async (rawValue?: string) => {
    const val = (rawValue ?? tok).trim();
    if (!val) {
      setLocalErr("Pega primero el código o contenido copiado de Steam.");
      return;
    }
    setBusy(true);
    setLocalErr("");
    try {
      await api("/session", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token: val, remember }),
      });
      setTok("");
      onConnected();
    } catch (e: any) {
      setLocalErr(e.message);
    } finally {
      setBusy(false);
    }
  };

  const pasteAndConnect = async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (!text.trim()) {
        setLocalErr("El portapapeles está vacío. Copia primero la página del paso 2.");
        return;
      }
      setTok(text);
      await submitManual(text);
    } catch {
      setLocalErr("No se pudo leer el portapapeles automáticamente. Pégalo con Ctrl+V en la caja.");
    }
  };

  const errMsg = localErr || (st.auth_flow?.state === "error" ? st.auth_flow.message : "");

  const content = (
    <div className="rounded-xl bg-[#1b2838] border border-[#2a475e] shadow-2xl overflow-hidden">
      <div className="bg-gradient-to-r from-[#1f344d] to-[#172230] px-6 py-4 border-b border-[#2a475e] flex items-center justify-between">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-lg bg-[#66c0f4]/15 border border-[#66c0f4]/40 grid place-items-center text-[#66c0f4]">
            <KeyRound size={20} />
          </div>
          <div>
            <h2 className="disp text-2xl font-bold text-white leading-tight">Conectar con tu Familia Steam</h2>
            <p className="text-xs text-slate-300">Sin compartir tu contraseña · Tus datos nunca salen de tu ordenador</p>
          </div>
        </div>
        {onClose && (
          <button onClick={onClose} className="text-slate-400 hover:text-white p-1.5 rounded-lg hover:bg-white/5" aria-label="Cerrar">
            <X size={18} />
          </button>
        )}
      </div>

      <div className="p-6 space-y-5">
        {/* Opción de guardado seguro con Windows DPAPI */}
        <label className="flex items-start gap-3 p-3.5 rounded-lg bg-[#131d29] border border-emerald-500/25 cursor-pointer hover:border-emerald-500/45 transition-colors">
          <input
            type="checkbox"
            checked={remember}
            onChange={(e) => setRemember(e.target.checked)}
            className="mt-1 h-4 w-4 accent-[#66c0f4] rounded"
          />
          <div className="flex-1 text-sm">
            <div className="font-semibold text-white flex items-center gap-1.5">
              <ShieldCheck size={16} className="text-emerald-400 shrink-0" />
              Guardar sesión de forma segura en este equipo
            </div>
            <p className="text-xs text-slate-400 mt-0.5">
              Se cifra con <span className="text-slate-200">{st.vault_backend || "Windows DPAPI"}</span> vinculado a tu usuario de Windows. Nunca se guarda en texto plano.
            </p>
          </div>
        </label>

        {/* Método 1: Ventana oficial integrada (Modo Escritorio) */}
        {st.desktop_mode && (
          <div className="space-y-3">
            {!waitingSteam ? (
              <button
                onClick={startIntegratedLogin}
                className="w-full py-3.5 px-5 rounded-lg bg-gradient-to-r from-[#47bfff] to-[#1a5ad7] hover:from-[#5cc8ff] hover:to-[#2468eb] text-white font-semibold shadow-lg shadow-blue-950/40 flex items-center justify-center gap-2.5 text-base transition-all"
              >
                <Gamepad2 size={20} />
                Iniciar sesión con Steam (Automático)
              </button>
            ) : (
              <div className="rounded-lg bg-[#131d29] border border-[#66c0f4]/50 p-4 flex items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <RefreshCw size={20} className="text-[#66c0f4] animate-spin shrink-0" />
                  <div>
                    <div className="text-sm font-semibold text-white">
                      {st.auth_flow?.message || "Esperando inicio de sesión en la ventana de Steam…"}
                    </div>
                    <div className="text-xs text-slate-400">
                      Puedes entrar con el código QR de la app móvil de Steam o con tu usuario habitual. La ventana se cerrará sola al terminar.
                    </div>
                  </div>
                </div>
                <button
                  onClick={cancelIntegratedLogin}
                  className="px-3 py-1.5 rounded bg-slate-800 hover:bg-slate-700 text-xs text-slate-200 shrink-0"
                >
                  Cancelar
                </button>
              </div>
            )}
            <p className="text-xs text-slate-400 text-center">
              Se abre la página oficial <code className="text-slate-300">store.steampowered.com</code> y la app obtiene el permiso de lectura familiar automáticamente.
            </p>
          </div>
        )}

        {/* Selector para mostrar método manual en escritorio */}
        {st.desktop_mode && (
          <div className="pt-1 border-t border-[#2a475e]/60">
            <button
              type="button"
              onClick={() => setShowManual((v) => !v)}
              className="w-full flex items-center justify-between text-xs text-slate-400 hover:text-slate-200 py-1"
            >
              <span>¿Prefieres pegar un token manualmente desde tu navegador?</span>
              {showManual ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
            </button>
          </div>
        )}

        {/* Método 2: Asistente guiado manual */}
        {showManual && (
          <div className="space-y-3 rounded-lg bg-[#131d29] border border-[#2a475e]/80 p-4">
            <div className="text-xs font-semibold uppercase tracking-wider text-[#66c0f4]">Conexión rápida desde tu navegador</div>
            <div className="grid sm:grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => openExternal("https://store.steampowered.com")}
                className="flex items-center justify-between gap-2 rounded-lg bg-[#1b2838] hover:bg-[#223449] border border-[#2a475e] p-3 text-left transition-colors"
              >
                <div>
                  <div className="text-xs text-[#66c0f4] font-semibold">Paso 1</div>
                  <div className="text-sm text-white font-medium">Abrir Steam e iniciar sesión</div>
                </div>
                <ExternalLink size={15} className="text-slate-400 shrink-0" />
              </button>
              <button
                type="button"
                onClick={() => openExternal("https://store.steampowered.com/pointssummary/ajaxgetasyncconfig")}
                className="flex items-center justify-between gap-2 rounded-lg bg-[#1b2838] hover:bg-[#223449] border border-[#2a475e] p-3 text-left transition-colors"
              >
                <div>
                  <div className="text-xs text-[#66c0f4] font-semibold">Paso 2</div>
                  <div className="text-sm text-white font-medium">Abrir código y copiar todo (Ctrl+A, Ctrl+C)</div>
                </div>
                <ExternalLink size={15} className="text-slate-400 shrink-0" />
              </button>
            </div>

            <form
              className="space-y-2.5"
              onSubmit={(e) => {
                e.preventDefault();
                submitManual();
              }}
            >
              <div className="flex flex-wrap gap-2">
                <div className="relative flex-1 min-w-[210px]">
                  <input
                    type={reveal ? "text" : "password"}
                    autoComplete="off"
                    placeholder="Pega aquí la página completa o el código ey…"
                    value={tok}
                    onChange={(e) => setTok(e.target.value)}
                    className="w-full rounded-lg bg-[#0e141b] border border-[#2a475e] focus:border-[#66c0f4] focus:outline-none pl-3 pr-9 py-2.5 text-sm text-white"
                  />
                  <button
                    type="button"
                    onClick={() => setReveal((v) => !v)}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white"
                    title={reveal ? "Ocultar" : "Mostrar"}
                  >
                    {reveal ? <EyeOff size={15} /> : <Eye size={15} />}
                  </button>
                </div>
                <button
                  type="button"
                  onClick={pasteAndConnect}
                  disabled={busy}
                  className="flex items-center gap-1.5 rounded-lg bg-[#24384d] hover:bg-[#2d4660] border border-[#3a5d7c] text-white px-3.5 py-2.5 text-sm font-medium disabled:opacity-50"
                  title="Lee el portapapeles y conecta en un clic"
                >
                  <ClipboardPaste size={15} />
                  Pegar y conectar
                </button>
                <button
                  type="submit"
                  disabled={busy || !tok.trim()}
                  className="flex items-center gap-1.5 rounded-lg bg-[#66c0f4] hover:bg-[#7bcbf8] text-[#0e141b] font-semibold px-4 py-2.5 text-sm disabled:opacity-40"
                >
                  <KeyRound size={15} />
                  {busy ? "Verificando…" : "Conectar"}
                </button>
              </div>
            </form>
          </div>
        )}

        {errMsg && (
          <div className="rounded-lg border border-red-500/40 bg-red-500/10 p-3 text-sm text-red-200 flex items-start gap-2">
            <AlertTriangle size={16} className="text-red-400 shrink-0 mt-0.5" />
            <span className="flex-1">{errMsg}</span>
          </div>
        )}
      </div>
    </div>
  );

  if (!isModal) return content;

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm grid place-items-center p-4" onClick={onClose}>
      <div className="w-full max-w-xl" onClick={(e) => e.stopPropagation()}>
        {content}
      </div>
    </div>
  );
}

// ───────────────────── Modal de Ajustes y Seguridad ─────────────────────
export function SettingsModal({
  onClose,
  onUpdated,
  onLogout,
  onResetAll,
}: {
  onClose: () => void;
  onUpdated: (msg?: string) => void;
  onLogout: (forgetAll: boolean) => void;
  onResetAll: () => void;
}) {
  const [cfg, setCfg] = useState<AppSettings | null>(null);
  const [remember, setRemember] = useState(true);
  const [cc, setCc] = useState("ES");
  const [lang, setLang] = useState("spanish");
  const [ttl, setTtl] = useState(12);
  const [apiKey, setApiKey] = useState("");
  const [showKey, setShowKey] = useState(false);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");

  const reload = () =>
    api<AppSettings>("/settings")
      .then((s) => {
        setCfg(s);
        setRemember(s.remember_token);
        setCc(s.country_code);
        setLang(s.language);
        setTtl(s.store_ttl_hours);
      })
      .catch((e) => setErr(e.message));

  useEffect(() => {
    reload();
  }, []);

  const save = async () => {
    setSaving(true);
    setErr("");
    setMsg("");
    try {
      const updated = await api<AppSettings>("/settings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          remember_token: remember,
          country_code: cc,
          language: lang,
          store_ttl_hours: ttl,
          steam_api_key: apiKey.trim() || undefined,
        }),
      });
      setCfg(updated);
      setApiKey("");
      setMsg("Ajustes guardados de forma segura.");
      onUpdated("Ajustes actualizados");
    } catch (e: any) {
      setErr(e.message);
    } finally {
      setSaving(false);
    }
  };

  const removeApiKey = async () => {
    setSaving(true);
    setErr("");
    try {
      const updated = await api<AppSettings>("/settings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ clear_api_key: true }),
      });
      setCfg(updated);
      setMsg("Steam API Key eliminada de la bóveda segura.");
      onUpdated();
    } catch (e: any) {
      setErr(e.message);
    } finally {
      setSaving(false);
    }
  };

  const clearStoreCache = async () => {
    await api("/cache/clear", { method: "POST" });
    await reload();
    setMsg("Caché de precios vaciada. La próxima actualización consultará toda la tienda.");
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm grid place-items-center p-4" onClick={onClose}>
      <div
        className="w-full max-w-xl rounded-xl bg-[#1b2838] border border-[#2a475e] shadow-2xl overflow-hidden max-h-[90vh] flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-6 py-4 bg-[#15202d] border-b border-[#2a475e] flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <ShieldCheck size={20} className="text-emerald-400" />
            <h2 className="disp text-2xl font-bold text-white">Seguridad, Credenciales y Ajustes</h2>
          </div>
          <button onClick={onClose} className="text-slate-400 hover:text-white p-1.5 rounded-lg hover:bg-white/5">
            <X size={18} />
          </button>
        </div>

        <div className="p-6 space-y-5 overflow-y-auto text-sm">
          {/* Estado de la bóveda */}
          <div className="rounded-lg bg-emerald-950/30 border border-emerald-500/30 p-4 space-y-1.5">
            <div className="flex items-center gap-2 text-emerald-300 font-semibold">
              <Lock size={15} />
              Protección activa: {cfg?.vault_backend ?? "Windows DPAPI"}
            </div>
            <p className="text-xs text-slate-300 leading-relaxed">
              Las credenciales se cifran con las claves criptográficas de tu sesión de Windows (DPAPI) y nunca se escriben en texto plano ni se exponen al navegador.
            </p>
            {cfg && (
              <div className="text-xs text-slate-400 pt-1 space-y-0.5">
                <div>
                  Credenciales:{" "}
                  <b className="text-white">
                    {cfg.saved_in_vault ? "Sesión cifrada en bóveda" : "Ningún token guardado en disco"}
                  </b>
                </div>
                <div>
                  Datos familiares:{" "}
                  <b className="text-white">
                    {cfg.has_family_data ? "Cargados en la aplicación" : "Sin datos personales cargados"}
                  </b>
                </div>
              </div>
            )}
          </div>

          {/* Recordar sesión */}
          <label className="flex items-center justify-between gap-3 p-3 rounded-lg bg-[#131d29] border border-[#2a475e] cursor-pointer">
            <div>
              <div className="font-medium text-white">Recordar sesión al cerrar la aplicación</div>
              <div className="text-xs text-slate-400">Si lo desactivas, el token vivirá únicamente en memoria RAM hasta que cierres la ventana.</div>
            </div>
            <input
              type="checkbox"
              checked={remember}
              onChange={(e) => setRemember(e.target.checked)}
              className="h-4 w-4 accent-[#66c0f4]"
            />
          </label>

          {/* Steam Web API Key opcional */}
          <div className="space-y-2 rounded-lg bg-[#131d29] border border-[#2a475e] p-4">
            <div className="flex items-center justify-between">
              <div className="font-medium text-white">Steam Web API Key (opcional)</div>
              {cfg?.has_api_key && (
                <span className="text-xs px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                  Guardada ({cfg.api_key_masked})
                </span>
              )}
            </div>
            <p className="text-xs text-slate-400">
              No es necesaria en la mayoría de familias, pero mejora la carga de nombres y avatares si algún miembro tiene perfil restringido. Se guarda cifrada en la bóveda de Windows.
            </p>
            <div className="flex gap-2">
              <div className="relative flex-1">
                <input
                  type={showKey ? "text" : "password"}
                  placeholder={cfg?.has_api_key ? "Introduce otra clave para reemplazarla…" : "Pegar clave de steamcommunity.com/dev/apikey"}
                  value={apiKey}
                  onChange={(e) => setApiKey(e.target.value)}
                  className="w-full rounded-lg bg-[#0e141b] border border-[#2a475e] pl-3 pr-9 py-2 text-white text-xs focus:border-[#66c0f4] focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => setShowKey((v) => !v)}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white"
                >
                  {showKey ? <EyeOff size={14} /> : <Eye size={14} />}
                </button>
              </div>
              {cfg?.has_api_key && cfg.api_key_source === "vault" && (
                <button
                  type="button"
                  onClick={removeApiKey}
                  className="px-3 py-2 rounded-lg bg-red-500/15 hover:bg-red-500/25 border border-red-500/30 text-red-300 text-xs flex items-center gap-1"
                >
                  <Trash2 size={13} />
                  Borrar clave
                </button>
              )}
            </div>
          </div>

          {/* Región, idioma y caché */}
          <div className="space-y-3 rounded-lg bg-[#131d29] border border-[#2a475e] p-4">
            <div className="font-medium text-white flex items-center gap-1.5">
              <Globe size={15} className="text-[#66c0f4]" />
              Tienda, moneda y caché local
            </div>
            <div className="grid sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs text-slate-400 mb-1">País y moneda</label>
                <select
                  value={cc}
                  onChange={(e) => setCc(e.target.value)}
                  className="w-full rounded-lg bg-[#0e141b] border border-[#2a475e] px-2.5 py-2 text-white text-xs"
                >
                  <option value="ES">España (EUR €)</option>
                  <option value="US">EE. UU. (USD $)</option>
                  <option value="MX">México (MXN)</option>
                  <option value="AR">Argentina (USD $)</option>
                  <option value="CL">Chile (CLP)</option>
                  <option value="CO">Colombia (COP)</option>
                  <option value="GB">Reino Unido (GBP £)</option>
                  <option value="BR">Brasil (BRL R$)</option>
                </select>
              </div>
              <div>
                <label className="block text-xs text-slate-400 mb-1">Idioma de etiquetas</label>
                <select
                  value={lang}
                  onChange={(e) => setLang(e.target.value)}
                  className="w-full rounded-lg bg-[#0e141b] border border-[#2a475e] px-2.5 py-2 text-white text-xs"
                >
                  <option value="spanish">Español</option>
                  <option value="latam">Español (Latam)</option>
                  <option value="english">Inglés</option>
                  <option value="portuguese">Portugués</option>
                  <option value="french">Francés</option>
                  <option value="german">Alemán</option>
                </select>
              </div>
              <div>
                <label className="block text-xs text-slate-400 mb-1">Caché de precios</label>
                <select
                  value={ttl}
                  onChange={(e) => setTtl(Number(e.target.value))}
                  className="w-full rounded-lg bg-[#0e141b] border border-[#2a475e] px-2.5 py-2 text-white text-xs"
                >
                  <option value={6}>6 horas</option>
                  <option value={12}>12 horas</option>
                  <option value={24}>24 horas</option>
                  <option value={72}>3 días</option>
                </select>
              </div>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#2a475e]/50 text-xs text-slate-400">
              <span>{cfg ? `${cfg.cached_apps} fichas de tienda en caché local` : "Cargando…"}</span>
              <button type="button" onClick={clearStoreCache} className="text-[#66c0f4] hover:underline">
                Vaciar caché de precios
              </button>
            </div>
          </div>

          {/* Zona de borrado de credenciales y datos personales */}
          <div className="rounded-lg border border-red-500/30 bg-red-950/20 p-4 space-y-3">
            <div>
              <div className="font-medium text-red-200">Privacidad y borrado de datos</div>
              <div className="text-xs text-slate-400 mt-0.5">
                Elimina tus credenciales de la bóveda DPAPI, cierra la sesión web de Steam (cookies) y quita de inmediato los datos de tu familia de la pantalla y del disco.
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => {
                  onLogout(true);
                  onClose();
                }}
                className="px-3.5 py-2 rounded-lg bg-red-600/85 hover:bg-red-600 text-white text-xs font-semibold flex items-center gap-1.5"
              >
                <Trash2 size={14} />
                Borrar credenciales y mis datos
              </button>
              <button
                type="button"
                onClick={() => {
                  onResetAll();
                  onClose();
                }}
                className="px-3.5 py-2 rounded-lg bg-[#1b2838] hover:bg-red-950/70 border border-red-500/40 text-red-200 text-xs font-medium flex items-center gap-1.5"
              >
                <RefreshCw size={13} />
                Restablecer todo de fábrica (incl. caché)
              </button>
            </div>
          </div>

          {msg && (
            <div className="rounded-lg bg-emerald-500/15 border border-emerald-500/40 p-3 text-xs text-emerald-200 flex items-center gap-2">
              <Check size={15} />
              {msg}
            </div>
          )}
          {err && (
            <div className="rounded-lg bg-red-500/15 border border-red-500/40 p-3 text-xs text-red-200">{err}</div>
          )}
        </div>

        <div className="px-6 py-3.5 bg-[#15202d] border-t border-[#2a475e] flex justify-end gap-2">
          <button onClick={onClose} className="px-4 py-2 rounded-lg text-sm text-slate-300 hover:text-white">
            Cerrar
          </button>
          <button
            onClick={save}
            disabled={saving}
            className="px-5 py-2 rounded-lg bg-[#66c0f4] hover:bg-[#7ccbf9] text-[#0e141b] font-semibold text-sm disabled:opacity-50"
          >
            {saving ? "Guardando…" : "Guardar cambios"}
          </button>
        </div>
      </div>
    </div>
  );
}

// ───────────────────── Ficha detallada de un juego ─────────────────────
export function GameModal({
  game,
  mm,
  currency,
  onClose,
  onSelectOwner,
  onSelectGenre,
}: {
  game: Game;
  mm: Record<string, Member>;
  currency: string;
  onClose: () => void;
  onSelectOwner: (steamid: string) => void;
  onSelectGenre: (genre: string) => void;
}) {
  return (
    <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm grid place-items-center p-4" onClick={onClose}>
      <div
        className="w-full max-w-lg rounded-xl bg-[#1b2838] border border-[#2a475e] shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="relative aspect-[460/215] bg-[#101822]">
          {game.image && <img src={game.image} alt={game.name} className="w-full h-full object-cover" />}
          <button
            onClick={onClose}
            className="absolute top-3 right-3 rounded-full bg-black/70 hover:bg-black text-white p-1.5"
            aria-label="Cerrar"
          >
            <X size={18} />
          </button>
          <div className="absolute bottom-2 left-3 flex flex-wrap gap-1.5">
            <span className="rounded bg-black/75 px-2 py-0.5 text-xs text-slate-200">{game.type}</span>
            {game.shareable ? (
              <span className="rounded bg-emerald-900/90 border border-emerald-500/40 px-2 py-0.5 text-xs text-emerald-200">
                Compartible en familia
              </span>
            ) : (
              <span className="rounded bg-amber-950/90 border border-amber-500/40 px-2 py-0.5 text-xs text-amber-200">
                No compartible por el editor
              </span>
            )}
            {game.owners.length > 1 && (
              <span className="rounded bg-blue-950/90 border border-[#66c0f4]/40 px-2 py-0.5 text-xs text-[#66c0f4] flex items-center gap-1">
                <Users size={12} /> {game.owners.length} copias simultáneas
              </span>
            )}
          </div>
        </div>

        <div className="p-5 space-y-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h3 className="disp text-2xl font-bold text-white leading-tight">{game.name}</h3>
              <div className="text-xs text-slate-400 mt-0.5">
                {game.developers?.join(", ") || "Desarrollador desconocido"}
                {game.release ? ` · Lanzamiento: ${game.release}` : ""}
              </div>
            </div>
            <div className="text-right shrink-0">
              {game.price != null ? (
                <div>
                  {game.discount > 0 && (
                    <div className="flex items-center justify-end gap-1.5">
                      <span className="rounded bg-[#4c6b22] text-[#beee11] text-xs px-1.5 py-0.5 font-bold">
                        -{game.discount}%
                      </span>
                      <s className="text-xs text-slate-400">{money(game.initial, currency)}</s>
                    </div>
                  )}
                  <div className="disp text-2xl font-bold text-white">
                    {game.free ? "Gratis" : money(game.price, currency)}
                  </div>
                </div>
              ) : (
                <span className="text-xs text-slate-400">{game.price_note || "Sin precio"}</span>
              )}
            </div>
          </div>

          {/* Propietarios */}
          <div className="rounded-lg bg-[#131d29] border border-[#2a475e]/80 p-3.5 space-y-2">
            <div className="text-xs text-slate-400 font-medium">
              {game.owners.length === 1
                ? "Aportado en exclusiva por:"
                : `En la biblioteca de ${game.owners.length} miembros (pueden jugar a la vez):`}
            </div>
            <div className="flex flex-wrap gap-2">
              {game.owners.map((oid) => {
                const m = mm[oid];
                return (
                  <button
                    key={oid}
                    onClick={() => {
                      onClose();
                      onSelectOwner(oid);
                    }}
                    className="flex items-center gap-2 rounded-lg bg-[#1b2838] hover:bg-[#24364b] border border-[#2a475e] px-2.5 py-1.5 text-xs text-white transition-colors"
                  >
                    <Avatar m={m} s={20} />
                    <span>{m?.name ?? oid}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Géneros y etiquetas */}
          {(game.genres.length > 0 || game.tags?.length > 0) && (
            <div className="flex flex-wrap gap-1.5">
              {game.genres.map((g) => (
                <button
                  key={g}
                  onClick={() => {
                    onClose();
                    onSelectGenre(g);
                  }}
                  className="rounded-md bg-[#24384d] hover:bg-[#2f4a66] text-[#66c0f4] text-xs px-2.5 py-1 transition-colors"
                >
                  {g}
                </button>
              ))}
              {game.tags?.map((t) => (
                <span key={t} className="rounded-md bg-[#131d29] text-slate-300 text-xs px-2 py-1">
                  {t}
                </span>
              ))}
            </div>
          )}

          {/* Acciones directas */}
          <div className="flex flex-wrap gap-2 pt-2 border-t border-[#2a475e]/60">
            <button
              onClick={() => openExternal(`steam://store/${game.appid}`)}
              className="flex-1 py-2.5 px-4 rounded-lg bg-gradient-to-r from-[#47bfff] to-[#1a5ad7] hover:opacity-95 text-white text-sm font-semibold flex items-center justify-center gap-2"
            >
              <Gamepad2 size={16} />
              Abrir en cliente Steam
            </button>
            <button
              onClick={() => openExternal(game.store_url)}
              className="py-2.5 px-4 rounded-lg bg-[#24384d] hover:bg-[#2e4762] text-slate-100 text-sm flex items-center justify-center gap-1.5"
            >
              <ExternalLink size={15} />
              Ver en la web
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
