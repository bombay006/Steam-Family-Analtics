import { useEffect, useMemo, useState, ReactNode } from "react";
import {
  PieChart,
  Pie,
  Cell,
  Tooltip,
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Legend,
  CartesianGrid,
} from "recharts";
import {
  RefreshCw,
  Download,
  KeyRound,
  LogOut,
  X,
  Square,
  ShieldCheck,
  Settings,
  Search,
  Users,
  Gamepad2,
  Trophy,
  Sparkles,
  GitCompare,
  LayoutGrid,
  List,
  Crown,
  Gift,
  Coins,
  Layers,
  Info,
  ArrowRight,
  Check,
} from "lucide-react";
import {
  COL,
  Data,
  Game,
  Member,
  Mini,
  Status,
  TT,
  api,
  getLocalAuthToken,
  money,
  num,
  openExternal,
  pct,
  relativeTime,
  timeLeft,
} from "./types";
import { Avatar, ConnectPanel, GameModal, SettingsModal } from "./Modals";

const Box = ({ t, sub, right, children, className = "" }: { t?: ReactNode; sub?: ReactNode; right?: ReactNode; children: ReactNode; className?: string }) => (
  <section className={`rounded-xl bg-[#1b2838]/95 border border-[#2a475e] p-4 shadow-sm ${className}`}>
    {(t || right) && (
      <div className="flex items-start justify-between gap-2 mb-3">
        <div>
          {t && <h3 className="disp text-lg font-bold text-[#66c0f4] leading-snug">{t}</h3>}
          {sub && <p className="text-xs text-slate-400">{sub}</p>}
        </div>
        {right}
      </div>
    )}
    {children}
  </section>
);

const HeroKpi = ({
  icon,
  label,
  value,
  sub,
  accent = "text-[#66c0f4]",
}: {
  icon: ReactNode;
  label: string;
  value: ReactNode;
  sub: ReactNode;
  accent?: string;
}) => (
  <div className="rounded-xl bg-gradient-to-br from-[#1b2838] to-[#15202d] border border-[#2a475e] p-4 flex flex-col justify-between gap-2">
    <div className="flex items-center justify-between text-xs text-slate-300 font-medium">
      <span>{label}</span>
      <span className={`${accent} bg-white/5 p-1.5 rounded-lg`}>{icon}</span>
    </div>
    <div className="disp text-3xl font-bold text-white tracking-tight truncate">{value}</div>
    <div className="text-xs text-slate-400 leading-snug">{sub}</div>
  </div>
);

const TABS = [
  { label: "Resumen", icon: Layers },
  { label: "Miembros", icon: Users },
  { label: "Biblioteca", icon: Gamepad2 },
  { label: "Comparador", icon: GitCompare },
  { label: "Rankings y Curiosidades", icon: Trophy },
];

export default function App() {
  const [d, setD] = useState<Data | null>(null);
  const [tab, setTab] = useState(0);
  const [st, setSt] = useState<Status>({});
  const [err, setErr] = useState("");
  const [toast, setToast] = useState("");
  const [showConnect, setShowConnect] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [selectedGame, setSelectedGame] = useState<Game | null>(null);

  // Estado compartido para navegación cruzada intuitiva (ej. clic en miembro o género -> salta con filtro aplicado)
  const [selectedMemberId, setSelectedMemberId] = useState<string>("");
  const [libOwner, setLibOwner] = useState<string>("");
  const [libGenre, setLibGenre] = useState<string>("");
  const [libFilter, setLibFilter] = useState<string>("games");

  const [, tick] = useState(0);

  const load = () =>
    api<Data>("/data")
      .then(setD)
      .catch(() => setD(null));
  const refresh = () => api<Status>("/status").then(setSt).catch((e) => setErr(e.message));

  useEffect(() => {
    load();
    refresh();
    const t = setInterval(() => tick((x) => x + 1), 60000);
    return () => clearInterval(t);
  }, []);

  // Sondeo continuo cuando se está sincronizando, iniciando sesión en Steam o en la pantalla de bienvenida/conexión
  const activePolling =
    st.state === "running" ||
    st.auth_flow?.state === "waiting_steam" ||
    st.auth_flow?.state === "validating" ||
    showConnect ||
    (!d && !st.authenticated);

  useEffect(() => {
    if (!activePolling) return;
    const delay =
      st.state === "running" || st.auth_flow?.state === "waiting_steam" || st.auth_flow?.state === "validating"
        ? 750
        : 1800;
    const t = setTimeout(() => {
      api<Status>("/status")
        .then((s) => {
          const finishedSync = st.state === "running" && s.state !== "running";
          const justAuthed = !st.authenticated && s.authenticated;
          if (s.version !== st.version || finishedSync || justAuthed || (s.has_data && !d)) {
            load();
          }
          if (justAuthed) setShowConnect(false);
          setSt(s);
        })
        .catch((e) => setErr(e.message));
    }, delay);
    return () => clearTimeout(t);
  }, [st, activePolling, d, showConnect]);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(""), 4200);
    return () => clearTimeout(t);
  }, [toast]);

  const sync = () => {
    setErr("");
    return api("/sync", { method: "POST" })
      .then(() => setSt((s) => ({ ...s, state: "running", done: 0, total: 0, error: null })))
      .catch((e) => setErr(e.message));
  };

  const logout = (forgetAll = false) =>
    api(`/session?forget_all=${forgetAll}`, { method: "DELETE" }).then(() => {
      setD(null);
      setSelectedGame(null);
      setTab(0);
      refresh();
      setToast(
        forgetAll
          ? "Credenciales, cookies de Steam y datos familiares eliminados"
          : "Sesión cerrada y datos familiares quitados de este equipo"
      );
    });

  const resetAll = () =>
    api("/reset-all", { method: "POST" }).then(() => {
      setD(null);
      setSelectedGame(null);
      setTab(0);
      refresh();
      setToast("Aplicación restablecida de fábrica por completo");
    });

  const cancel = () => api("/sync/cancel", { method: "POST" }).then(refresh);

  const exportFile = async (format: "csv" | "json") => {
    if (st.desktop_mode) {
      try {
        const res = await api<{ saved: boolean; path?: string }>("/export/save", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ format }),
        });
        if (res.saved && res.path) setToast(`Archivo guardado en ${res.path}`);
        return;
      } catch {
        // Respaldo a descarga estándar si falla el diálogo
      }
    }
    const t = getLocalAuthToken();
    window.location.href = `/api/export.${format}${t ? `?sfa_token=${encodeURIComponent(t)}` : ""}`;
  };

  const mm = useMemo(() => Object.fromEntries((d?.members ?? []).map((m) => [m.steamid, m])), [d]);
  const gameMap = useMemo(() => Object.fromEntries((d?.games ?? []).map((g) => [g.appid, g])), [d]);
  const currency = d?.currency || d?.totals?.currency || "EUR";
  const left = timeLeft(st.expires_at);
  const error = err || st.error;

  const jumpToMember = (sid: string) => {
    setSelectedMemberId(sid);
    setTab(1);
  };
  const jumpToLibraryByOwner = (sid: string) => {
    setLibOwner(sid);
    setLibGenre("");
    setLibFilter("games");
    setTab(2);
  };
  const jumpToLibraryByGenre = (genre: string) => {
    setLibGenre(genre);
    setLibOwner("");
    setLibFilter("games");
    setTab(2);
  };

  return (
    <div className="max-w-7xl mx-auto px-4 py-5 space-y-4">
      {/* Cabecera principal */}
      <header className="rounded-xl bg-[#16202d]/90 border border-[#2a475e] px-4 py-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-[#66c0f4] to-[#1a5ad7] grid place-items-center text-[#0e141b] shadow">
            <Gamepad2 size={22} />
          </div>
          <div>
            <h1 className="disp text-2xl sm:text-3xl font-bold text-white leading-none">
              {d?.family.name || "Familia Steam"} <span className="text-[#66c0f4]">Analytics</span>
            </h1>
            <div className="text-xs text-slate-400 mt-1 flex flex-wrap items-center gap-2">
              {d ? (
                <span title={new Date(d.synced_at * 1000).toLocaleString("es-ES")}>
                  Actualizado {relativeTime(d.synced_at)}
                </span>
              ) : (
                <span>Analizador privado de biblioteca familiar</span>
              )}
              {st.saved_in_vault && (
                <span
                  className="inline-flex items-center gap-1 text-emerald-300 bg-emerald-500/10 border border-emerald-500/25 px-2 py-0.5 rounded-full"
                  title={`Protegido con ${st.vault_backend}`}
                >
                  <ShieldCheck size={12} /> Cifrado Windows DPAPI
                </span>
              )}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {st.authenticated ? (
            <>
              {/* Píldora del usuario conectado */}
              <div className="hidden sm:flex items-center gap-2 rounded-lg bg-[#101822] border border-[#2a475e] px-2.5 py-1.5">
                <Avatar m={{ name: st.user_name || "Steam", avatar: st.user_avatar }} s={24} />
                <div className="leading-tight">
                  <div className="text-xs font-semibold text-white">{st.user_name || st.steamid}</div>
                  <div className="text-[11px] text-emerald-400">
                    Sesión activa {left ? `· ${left}` : ""}
                  </div>
                </div>
              </div>

              <button
                onClick={sync}
                disabled={st.state === "running"}
                className="flex gap-2 items-center rounded-lg bg-gradient-to-r from-[#47bfff] to-[#1a5ad7] hover:opacity-95 px-3.5 py-2 text-sm font-semibold text-white disabled:opacity-50 shadow"
              >
                <RefreshCw size={15} className={st.state === "running" ? "animate-spin" : ""} />
                {st.state === "running" ? "Sincronizando…" : "Actualizar datos"}
              </button>
            </>
          ) : (
            d && (
              <button
                onClick={() => setShowConnect(true)}
                className="flex gap-2 items-center rounded-lg bg-gradient-to-r from-[#47bfff] to-[#1a5ad7] hover:opacity-95 px-3.5 py-2 text-sm font-semibold text-white shadow"
              >
                <KeyRound size={15} />
                Conectar con Steam
              </button>
            )
          )}

          {d && (
            <div className="flex items-center rounded-lg bg-[#1b2838] border border-[#2a475e] overflow-hidden text-xs">
              <button
                onClick={() => exportFile("csv")}
                className="px-2.5 py-2 hover:bg-[#24384d] text-slate-200 flex items-center gap-1"
                title="Exportar tabla compatible con Excel"
              >
                <Download size={13} /> Excel / CSV
              </button>
              <div className="w-px h-4 bg-[#2a475e]" />
              <button
                onClick={() => exportFile("json")}
                className="px-2.5 py-2 hover:bg-[#24384d] text-slate-200 flex items-center gap-1"
                title="Exportar informe completo en JSON"
              >
                JSON
              </button>
            </div>
          )}

          <button
            onClick={() => setShowSettings(true)}
            className="p-2 rounded-lg bg-[#1b2838] hover:bg-[#24384d] border border-[#2a475e] text-slate-200"
            title="Seguridad, credenciales y ajustes"
          >
            <Settings size={17} />
          </button>

          {(st.authenticated || d) && (
            <button
              onClick={() => logout(false)}
              className="px-2.5 py-2 rounded-lg bg-[#1b2838] hover:bg-red-950/50 border border-[#2a475e] hover:border-red-500/40 text-slate-300 hover:text-red-200 flex items-center gap-1.5 text-xs font-medium"
              title="Cerrar sesión y quitar datos familiares guardados"
            >
              <LogOut size={15} />
              <span className="hidden sm:inline">Salir</span>
            </button>
          )}
        </div>
      </header>

      {/* Aviso discreto si se están viendo datos guardados sin sesión activa */}
      {d && !st.authenticated && (
        <div className="rounded-xl bg-[#162231] border border-[#2a475e] px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-300">
          <div className="flex items-center gap-2">
            <Info size={15} className="text-[#66c0f4] shrink-0" />
            <span>
              {st.expired_saved_session
                ? "Tu sesión temporal de Steam ha caducado, pero puedes explorar toda tu biblioteca guardada sin conexión."
                : "Modo sin conexión: estás explorando los datos guardados de tu familia."}
            </span>
          </div>
          <button onClick={() => setShowConnect(true)} className="text-[#66c0f4] hover:underline font-semibold">
            Reconectar para sincronizar cambios →
          </button>
        </div>
      )}

      {/* Pantalla de bienvenida si todavía no hay datos sincronizados */}
      {!d && !st.authenticated && (
        <ConnectPanel
          st={st}
          onStatusChange={refresh}
          onConnected={() => {
            refresh();
          }}
        />
      )}

      {/* Barra de progreso de sincronización */}
      {st.state === "running" && (
        <Box className="border-[#66c0f4]/50">
          <div className="flex items-center justify-between gap-3 text-sm">
            <div className="flex items-center gap-2.5">
              <RefreshCw size={16} className="text-[#66c0f4] animate-spin shrink-0" />
              <span className="text-white font-medium">{st.step}</span>
              {st.total ? (
                <span className="text-xs text-slate-400">
                  ({st.done}/{st.total} títulos · {Math.round(((st.done ?? 0) * 100) / st.total)}%)
                </span>
              ) : null}
            </div>
            <button
              onClick={cancel}
              className="flex gap-1 items-center text-xs px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-300"
            >
              <Square size={11} /> Cancelar
            </button>
          </div>
          <div className="h-2 bg-[#0e141b] rounded-full mt-2.5 overflow-hidden">
            <div
              className="h-full bg-gradient-to-r from-[#47bfff] to-[#a4d007] rounded-full transition-all duration-300"
              style={{ width: `${st.total ? Math.max(4, (100 * (st.done ?? 0)) / st.total) : 8}%` }}
            />
          </div>
        </Box>
      )}

      {/* Notificaciones y errores */}
      {toast && (
        <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/15 px-4 py-2.5 text-sm text-emerald-200 flex items-center justify-between">
          <span className="flex items-center gap-2">
            <Check size={16} /> {toast}
          </span>
          <button onClick={() => setToast("")}>
            <X size={15} />
          </button>
        </div>
      )}

      {error && (
        <div className="flex items-start gap-2 rounded-xl border border-red-500/40 bg-red-500/10 p-3.5 text-sm text-red-200">
          <p className="flex-1">{error}</p>
          <button
            onClick={() => {
              setErr("");
              setSt((s) => ({ ...s, error: null }));
            }}
            aria-label="Cerrar"
          >
            <X size={16} />
          </button>
        </div>
      )}

      {d?.partial && (
        <p className="text-xs text-amber-300 px-1">
          Nota: algunos precios no respondieron a la primera; pulsa «Actualizar datos» más tarde para completarlos.
        </p>
      )}

      {/* Navegación por pestañas */}
      {d && (
        <>
          <nav className="flex flex-wrap gap-1.5 bg-[#141e2a] p-1.5 rounded-xl border border-[#2a475e]">
            {TABS.map((item, i) => {
              const Icon = item.icon;
              const badge =
                i === 1 ? d.totals.members : i === 2 ? num(d.totals.unique_games) : undefined;
              return (
                <button
                  key={item.label}
                  onClick={() => setTab(i)}
                  className={`flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-medium transition-all ${
                    tab === i
                      ? "bg-[#24384d] text-white shadow border border-[#66c0f4]/40"
                      : "text-slate-400 hover:text-white hover:bg-white/5"
                  }`}
                >
                  <Icon size={16} className={tab === i ? "text-[#66c0f4]" : ""} />
                  <span>{item.label}</span>
                  {badge !== undefined && (
                    <span className="text-xs px-1.5 py-0.5 rounded bg-black/30 text-slate-300">{badge}</span>
                  )}
                </button>
              );
            })}
          </nav>

          {tab === 0 && (
            <Summary
              d={d}
              currency={currency}
              onSelectMember={jumpToMember}
              onSelectGenre={jumpToLibraryByGenre}
            />
          )}
          {tab === 1 && (
            <Members
              d={d}
              currency={currency}
              selectedId={selectedMemberId}
              onSelectId={setSelectedMemberId}
              onOpenGame={(appid) => gameMap[appid] && setSelectedGame(gameMap[appid])}
              onViewLibrary={jumpToLibraryByOwner}
            />
          )}
          {tab === 2 && (
            <Library
              d={d}
              mm={mm}
              currency={currency}
              owner={libOwner}
              setOwner={setLibOwner}
              genre={libGenre}
              setGenre={setLibGenre}
              filter={libFilter}
              setFilter={setLibFilter}
              onOpenGame={setSelectedGame}
            />
          )}
          {tab === 3 && <Compare d={d} mm={mm} currency={currency} onOpenGame={setSelectedGame} />}
          {tab === 4 && <RankingsAndFacts d={d} currency={currency} onSelectMember={jumpToMember} />}
        </>
      )}

      {!d && st.authenticated && st.state !== "running" && !error && (
        <Box className="text-center py-10 space-y-3">
          <p className="text-lg text-white">Cuenta conectada correctamente.</p>
          <button
            onClick={sync}
            className="inline-flex gap-2 items-center rounded-lg bg-[#66c0f4] text-[#0e141b] font-semibold px-5 py-2.5"
          >
            <RefreshCw size={16} /> Cargar biblioteca familiar ahora
          </button>
        </Box>
      )}

      {/* Modales */}
      {showConnect && (
        <ConnectPanel
          st={st}
          isModal
          onStatusChange={refresh}
          onClose={() => setShowConnect(false)}
          onConnected={() => {
            setShowConnect(false);
            refresh();
          }}
        />
      )}
      {showSettings && (
        <SettingsModal
          onClose={() => setShowSettings(false)}
          onUpdated={(m) => {
            refresh();
            if (m) setToast(m);
          }}
          onLogout={logout}
          onResetAll={resetAll}
        />
      )}
      {selectedGame && (
        <GameModal
          game={selectedGame}
          mm={mm}
          currency={currency}
          onClose={() => setSelectedGame(null)}
          onSelectOwner={jumpToLibraryByOwner}
          onSelectGenre={jumpToLibraryByGenre}
        />
      )}
    </div>
  );
}

// ───────────────────── Pestaña 1: Resumen ─────────────────────
function Summary({
  d,
  currency,
  onSelectMember,
  onSelectGenre,
}: {
  d: Data;
  currency: string;
  onSelectMember: (sid: string) => void;
  onSelectGenre: (g: string) => void;
}) {
  const T = d.totals;
  const act = useMemo(() => [...d.members].filter((m) => m.games > 0).sort((a, b) => b.value - a.value), [d]);
  const topGames = useMemo(() => [...act].sort((a, b) => b.games - a.games)[0], [act]);
  const topValue = act[0];
  const topSaver = useMemo(
    () => [...d.members.filter((m) => m.in_family)].sort((a, b) => b.access_value - a.access_value)[0],
    [d]
  );

  const genres = useMemo(() => {
    const c: Record<string, number> = {};
    d.games
      .filter((g) => g.is_game)
      .forEach((g) => g.genres.forEach((x) => (c[x] = (c[x] ?? 0) + 1)));
    return Object.entries(c)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 10)
      .map(([k, v]) => ({ k, v }));
  }, [d]);

  return (
    <div className="space-y-4">
      {/* 4 métricas clave en lenguaje humano */}
      <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <HeroKpi
          icon={<Gamepad2 size={18} />}
          label="Catálogo único de juegos"
          value={num(T.unique_games)}
          sub={`${T.free_games ?? 0} gratis · +${num(T.other_items)} DLC y extras · ${T.non_shareable} no compartibles`}
        />
        <HeroKpi
          icon={<Coins size={18} />}
          accent="text-[#a4d007]"
          label="Valor actual del catálogo"
          value={money(T.value, currency)}
          sub={`Sin descuentos hoy: ${money(T.value_original, currency)} · Media ${money(T.avg_price, currency)}`}
        />
        <HeroKpi
          icon={<Gift size={18} />}
          accent="text-purple-400"
          label="Ahorro familiar acumulado"
          value={money(T.savings, currency)}
          sub="Valor de juegos al que acceden los miembros sin tener que comprarlos"
        />
        <HeroKpi
          icon={<Users size={18} />}
          accent="text-amber-400"
          label="Juegos con varias copias"
          value={`${num(T.multi_owner)} títulos`}
          sub={`Permiten jugar varios a la vez · ${money(T.duplicate_spent, currency)} en copias extra`}
        />
      </div>

      {/* Tarjetas interactivas de miembros ("¿Quién aporta qué?") */}
      <Box
        t="Miembros de la familia de un vistazo"
        sub="Haz clic en cualquier miembro para explorar su perfil detallado y sus juegos más valiosos"
      >
        <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {d.members.map((m, idx) => {
            const isTopVal = topValue?.steamid === m.steamid;
            const isTopGames = topGames?.steamid === m.steamid;
            const isTopSaver = topSaver?.steamid === m.steamid && m.access_value > 0;
            return (
              <button
                key={m.steamid}
                onClick={() => onSelectMember(m.steamid)}
                className="text-left rounded-xl bg-[#131d29] hover:bg-[#192737] border border-[#2a475e] hover:border-[#66c0f4]/60 p-3.5 transition-all group"
              >
                <div className="flex items-center gap-3">
                  <Avatar m={m} s={44} />
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="font-bold text-white truncate">{m.name}</span>
                      <ArrowRight
                        size={14}
                        className="text-[#66c0f4] opacity-0 group-hover:opacity-100 transition-opacity shrink-0"
                      />
                    </div>
                    <div className="text-xs text-slate-400">
                      {m.games} juegos ({pct(m.pct_games)}) · {money(m.value, currency)}
                    </div>
                  </div>
                </div>

                {/* Barra visual de aportación al valor total */}
                <div className="mt-3 space-y-1">
                  <div className="flex justify-between text-[11px] text-slate-400">
                    <span>Aportación neta al valor</span>
                    <span className="text-slate-200 font-medium">{pct(m.pct_value)}</span>
                  </div>
                  <div className="h-1.5 bg-[#0e141b] rounded-full overflow-hidden">
                    <div
                      className="h-full rounded-full"
                      style={{
                        width: `${Math.min(100, Math.max(2, m.pct_value ?? 0))}%`,
                        backgroundColor: COL[idx % COL.length],
                      }}
                    />
                  </div>
                </div>

                <div className="flex flex-wrap gap-1 mt-2.5">
                  {isTopVal && (
                    <span className="text-[11px] px-2 py-0.5 rounded bg-amber-500/15 text-amber-300 border border-amber-500/30 inline-flex items-center gap-1">
                      <Crown size={11} /> Mayor valor
                    </span>
                  )}
                  {isTopGames && (
                    <span className="text-[11px] px-2 py-0.5 rounded bg-[#66c0f4]/15 text-[#66c0f4] border border-[#66c0f4]/30">
                      Más juegos
                    </span>
                  )}
                  {isTopSaver && (
                    <span className="text-[11px] px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                      Recibe {money(m.access_value, currency)}
                    </span>
                  )}
                  {!m.in_family && (
                    <span className="text-[11px] px-2 py-0.5 rounded bg-slate-700/50 text-slate-400">Exmiembro</span>
                  )}
                </div>
              </button>
            );
          })}
        </div>
      </Box>

      {/* Gráficos explicativos */}
      <div className="grid md:grid-cols-2 gap-4">
        <Box
          t="Valor económico aportado por miembro"
          sub="Aportación neta (reparte juegos repetidos entre sus dueños) frente al valor completo de su cuenta"
        >
          <ResponsiveContainer height={270}>
            <BarChart data={act}>
              <CartesianGrid stroke="#2a475e" strokeDasharray="3 3" />
              <XAxis dataKey="name" stroke="#8fa3bf" fontSize={12} />
              <YAxis stroke="#8fa3bf" fontSize={12} />
              <Tooltip {...TT} formatter={(v: number) => money(v, currency)} />
              <Legend />
              <Bar isAnimationActive={false} dataKey="value" name="Aportación neta (1/N)" fill="#a4d007" radius={[4, 4, 0, 0]} />
              <Bar isAnimationActive={false} dataKey="value_full" name="Valor total de su cuenta" fill="#66c0f4" radius={[4, 4, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </Box>

        <Box
          t="Juegos exclusivos frente a compartidos"
          sub="Exclusivos que solo esa persona trae a la familia vs títulos que otro miembro también tiene"
        >
          <ResponsiveContainer height={270}>
            <BarChart data={act}>
              <CartesianGrid stroke="#2a475e" strokeDasharray="3 3" />
              <XAxis dataKey="name" stroke="#8fa3bf" fontSize={12} />
              <YAxis stroke="#8fa3bf" allowDecimals={false} fontSize={12} />
              <Tooltip {...TT} />
              <Legend />
              <Bar isAnimationActive={false} dataKey="exclusive" name="Solo los tiene él/ella" stackId="a" fill="#66c0f4" />
              <Bar isAnimationActive={false} dataKey="duplicated" name="Repetidos en la familia" stackId="a" fill="#e5b143" radius={[4, 4, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </Box>

        <Box t=" Cuota del catálogo familiar" sub="Proporción de juegos que posee cada miembro">
          <ResponsiveContainer height={260}>
            <PieChart>
              <Pie
                isAnimationActive={false}
                data={act}
                dataKey="games"
                nameKey="name"
                innerRadius={58}
                outerRadius={92}
                label={(e: any) => `${e.name} (${e.pct_games.toFixed(0)}%)`}
              >
                {act.map((_, i) => (
                  <Cell key={i} fill={COL[i % COL.length]} />
                ))}
              </Pie>
              <Tooltip {...TT} />
            </PieChart>
          </ResponsiveContainer>
        </Box>

        <Box t="Géneros favoritos de la familia" sub="Haz clic en una barra para filtrar esos juegos en la Biblioteca">
          {genres.length ? (
            <ResponsiveContainer height={260}>
              <BarChart
                data={genres}
                layout="vertical"
                onClick={(ev: any) => {
                  const g = ev?.activePayload?.[0]?.payload?.k;
                  if (g) onSelectGenre(g);
                }}
                className="cursor-pointer"
              >
                <XAxis type="number" stroke="#8fa3bf" allowDecimals={false} fontSize={12} />
                <YAxis type="category" dataKey="k" width={135} stroke="#cbd5e1" fontSize={12} />
                <Tooltip {...TT} />
                <Bar isAnimationActive={false} dataKey="v" name="Juegos" fill="#c38cf5" radius={[0, 4, 4, 0]} />
              </BarChart>
            </ResponsiveContainer>
          ) : (
            <p className="text-sm text-slate-400">Sin datos de género</p>
          )}
        </Box>
      </div>

      <details className="rounded-xl bg-[#141e2a] border border-[#2a475e] px-4 py-3 text-xs text-slate-400">
        <summary className="cursor-pointer text-slate-300 font-medium">¿Cómo se calculan estas cifras?</summary>
        <ul className="list-disc ml-5 mt-2 space-y-1">
          {d.notes.map((n) => (
            <li key={n}>{n}</li>
          ))}
        </ul>
      </details>
    </div>
  );
}

// ───────────────────── Pestaña 2: Miembros ─────────────────────
function Members({
  d,
  currency,
  selectedId,
  onSelectId,
  onOpenGame,
  onViewLibrary,
}: {
  d: Data;
  currency: string;
  selectedId: string;
  onSelectId: (s: string) => void;
  onOpenGame: (appid: number) => void;
  onViewLibrary: (sid: string) => void;
}) {
  const m = d.members.find((x) => x.steamid === selectedId) ?? d.members[0];
  if (!m) return <Box>No hay miembros disponibles</Box>;

  const MiniCard = ({ label, item }: { label: string; item: Mini }) => (
    <button
      type="button"
      disabled={!item}
      onClick={() => item && onOpenGame(item.appid)}
      className="text-left rounded-lg bg-[#131d29] hover:bg-[#192738] border border-[#2a475e] p-3 transition-colors disabled:opacity-50"
    >
      <div className="text-[11px] text-slate-400 uppercase tracking-wider">{label}</div>
      {item ? (
        <div className="flex items-center gap-2.5 mt-1.5">
          {item.image && <img src={item.image} alt="" className="w-14 h-7 object-cover rounded shrink-0" />}
          <div className="min-w-0 flex-1">
            <div className="text-sm text-white font-semibold truncate">{item.name}</div>
            <div className="text-xs text-[#66c0f4]">
              {item.price != null ? money(item.price, currency) : ""}
              {item.price != null && item.date ? " · " : ""}
              {item.date || ""}
            </div>
          </div>
        </div>
      ) : (
        <div className="text-xs text-slate-500 mt-1">No disponible</div>
      )}
    </button>
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2">
        {d.members.map((x) => (
          <button
            key={x.steamid}
            onClick={() => onSelectId(x.steamid)}
            className={`flex gap-2.5 items-center rounded-xl px-3.5 py-2 border transition-all ${
              x.steamid === m.steamid
                ? "bg-[#24384d] border-[#66c0f4] text-white shadow"
                : "bg-[#1b2838] border-[#2a475e] text-slate-300 hover:text-white"
            }`}
          >
            <Avatar m={x} s={26} />
            <div className="text-left leading-tight">
              <div className="text-sm font-semibold">{x.name}</div>
              <div className="text-[11px] text-slate-400">{x.games} juegos</div>
            </div>
          </button>
        ))}
      </div>

      <Box>
        <div className="flex flex-wrap items-center justify-between gap-4 pb-4 mb-4 border-b border-[#2a475e]">
          <div className="flex gap-4 items-center">
            <Avatar m={m} s={64} />
            <div>
              <div className="disp text-3xl font-bold text-white leading-none">{m.name}</div>
              <div className="text-xs text-slate-400 mt-1.5 flex items-center gap-2">
                <button
                  onClick={() => openExternal(`https://steamcommunity.com/profiles/${m.steamid}`)}
                  className="text-[#66c0f4] hover:underline"
                >
                  Ver perfil en Steam ({m.steamid})
                </button>
                {!m.in_family && <span className="text-amber-300">· Ya no forma parte de la familia</span>}
              </div>
            </div>
          </div>
          <button
            onClick={() => onViewLibrary(m.steamid)}
            className="px-4 py-2 rounded-lg bg-[#24384d] hover:bg-[#2f4964] border border-[#66c0f4]/40 text-white text-sm font-medium flex items-center gap-2"
          >
            <Gamepad2 size={16} className="text-[#66c0f4]" />
            Ver sus {m.games} juegos en la Biblioteca →
          </button>
        </div>

        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          <div className="rounded-lg bg-[#131d29] p-3">
            <div className="text-xs text-slate-400">Juegos aportados</div>
            <div className="disp text-2xl font-bold text-white">
              {m.games} <span className="text-sm font-normal text-slate-400">({pct(m.pct_games)})</span>
            </div>
          </div>
          <div className="rounded-lg bg-[#131d29] p-3">
            <div className="text-xs text-slate-400">Aportación neta (1/N)</div>
            <div className="disp text-2xl font-bold text-[#a4d007]">{money(m.value, currency)}</div>
          </div>
          <div className="rounded-lg bg-[#131d29] p-3">
            <div className="text-xs text-slate-400">Valor total de su cuenta</div>
            <div className="disp text-2xl font-bold text-white">{money(m.value_full, currency)}</div>
          </div>
          <div className="rounded-lg bg-[#131d29] p-3">
            <div className="text-xs text-slate-400">Recibe del resto de la familia</div>
            <div className="disp text-2xl font-bold text-[#66c0f4]">{money(m.access_value, currency)}</div>
          </div>
          <div className="rounded-lg bg-[#131d29] p-3">
            <div className="text-xs text-slate-400">Exclusivos suyos</div>
            <div className="disp text-xl font-bold text-white">
              {m.exclusive} <span className="text-xs font-normal text-slate-400">({pct(m.pct_exclusive)})</span>
            </div>
          </div>
          <div className="rounded-lg bg-[#131d29] p-3">
            <div className="text-xs text-slate-400">Precio medio por juego</div>
            <div className="disp text-xl font-bold text-white">{money(m.avg_price, currency)}</div>
          </div>
          <div className="rounded-lg bg-[#131d29] p-3">
            <div className="text-xs text-slate-400">Juegos Indie / Gratis</div>
            <div className="disp text-xl font-bold text-white">
              {m.indie} indie · {m.free} gratis
            </div>
          </div>
          <div className="rounded-lg bg-[#131d29] p-3">
            <div className="text-xs text-slate-400">DLC y complementos</div>
            <div className="disp text-xl font-bold text-white">{m.dlc ?? 0}</div>
          </div>
        </div>

        <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-2.5 mt-4">
          <MiniCard label="Su juego más caro" item={m.most_expensive} />
          <MiniCard label="Su compra más económica" item={m.cheapest} />
          <MiniCard label="El más clásico" item={m.oldest} />
          <MiniCard label="El lanzamiento más reciente" item={m.newest} />
        </div>
      </Box>

      <div className="grid md:grid-cols-2 gap-4">
        <Box t="Sus géneros principales">
          {m.genres.length ? (
            <ResponsiveContainer height={290}>
              <BarChart data={m.genres.slice(0, 10).map(([k, v]) => ({ k, v }))} layout="vertical">
                <XAxis type="number" stroke="#8fa3bf" allowDecimals={false} fontSize={12} />
                <YAxis type="category" dataKey="k" width={135} stroke="#cbd5e1" fontSize={12} />
                <Tooltip {...TT} />
                <Bar isAnimationActive={false} dataKey="v" name="Juegos" fill="#66c0f4" radius={[0, 4, 4, 0]} />
              </BarChart>
            </ResponsiveContainer>
          ) : (
            <p className="text-sm text-slate-400">Sin datos</p>
          )}
        </Box>

        <Box t="Sus 10 juegos más valiosos" sub="Haz clic en un juego para abrir su ficha completa">
          {m.top_expensive.length ? (
            <ol className="space-y-1.5 text-sm">
              {m.top_expensive.map(
                (x, i) =>
                  x && (
                    <li key={x.appid}>
                      <button
                        type="button"
                        onClick={() => onOpenGame(x.appid)}
                        className="w-full flex gap-2.5 items-center p-1.5 rounded-lg hover:bg-[#131d29] text-left transition-colors"
                      >
                        <span className="w-5 text-xs font-bold text-slate-500">{i + 1}</span>
                        {x.image && (
                          <img
                            src={x.image}
                            alt=""
                            className="h-7 w-14 object-cover rounded"
                            loading="lazy"
                            onError={(e) => (e.currentTarget.style.display = "none")}
                          />
                        )}
                        <span className="flex-1 truncate text-slate-100">{x.name}</span>
                        <b className="text-white">{money(x.price, currency)}</b>
                      </button>
                    </li>
                  )
              )}
            </ol>
          ) : (
            <p className="text-sm text-slate-400">Sin juegos de pago</p>
          )}
        </Box>
      </div>
    </div>
  );
}

// ───────────────────── Pestaña 3: Biblioteca ─────────────────────
const PAGE = 60;
const QUICK_FILTERS: [string, string][] = [
  ["games", "Todos los juegos"],
  ["sale", "🔥 En oferta"],
  ["shared", "👥 Varias copias"],
  ["excl", "⭐ Exclusivos"],
  ["free", "Gratis"],
  ["indie", "Indie"],
  ["dlc", "DLC y extras"],
  ["unshare", "No compartibles"],
];

function Library({
  d,
  mm,
  currency,
  owner,
  setOwner,
  genre,
  setGenre,
  filter,
  setFilter,
  onOpenGame,
}: {
  d: Data;
  mm: Record<string, Member>;
  currency: string;
  owner: string;
  setOwner: (s: string) => void;
  genre: string;
  setGenre: (s: string) => void;
  filter: string;
  setFilter: (s: string) => void;
  onOpenGame: (g: Game) => void;
}) {
  const [q, setQ] = useState("");
  const [sort, setSort] = useState("price");
  const [view, setView] = useState<"grid" | "list">("grid");
  const [n, setN] = useState(PAGE);

  useEffect(() => setN(PAGE), [q, owner, filter, sort, genre]);

  const genres = useMemo(() => [...new Set(d.games.flatMap((g) => g.genres))].sort(), [d]);

  const list = useMemo(() => {
    const ql = q.toLowerCase().trim();
    const filt: Record<string, (g: Game) => boolean> = {
      games: (g) => g.is_game,
      all: () => true,
      excl: (g) => g.is_game && g.owners.length === 1,
      shared: (g) => g.is_game && g.owners.length > 1,
      free: (g) => g.free,
      indie: (g) => g.is_game && g.indie,
      sale: (g) => g.discount > 0,
      noprice: (g) => g.is_game && g.price == null,
      unshare: (g) => !g.shareable,
      dlc: (g) => !g.is_game,
    };
    const sorters: Record<string, (a: Game, b: Game) => number> = {
      price: (a, b) => (b.price ?? -1) - (a.price ?? -1),
      cheap: (a, b) => (a.price ?? 1e9) - (b.price ?? 1e9),
      date: (a, b) => (b.date ?? "").localeCompare(a.date ?? ""),
      old: (a, b) => (a.date ?? "9999").localeCompare(b.date ?? "9999"),
      owners: (a, b) => b.owners.length - a.owners.length,
      discount: (a, b) => b.discount - a.discount,
      name: (a, b) => a.name.localeCompare(b.name, "es"),
    };
    const fn = filt[filter] ?? filt.games;
    return d.games
      .filter(
        (g) =>
          (!ql ||
            g.name.toLowerCase().includes(ql) ||
            g.developers?.some((x) => x.toLowerCase().includes(ql)) ||
            g.tags?.some((x) => x.toLowerCase().includes(ql))) &&
          (!owner || g.owners.includes(owner)) &&
          (!genre || g.genres.includes(genre)) &&
          fn(g)
      )
      .sort(sorters[sort] ?? sorters.price);
  }, [d, q, owner, filter, sort, genre]);

  const value = useMemo(() => list.reduce((a, g) => a + (g.price ?? 0), 0), [list]);
  const hasActiveFilters = q !== "" || owner !== "" || genre !== "" || filter !== "games";

  return (
    <div className="space-y-3">
      {/* Barra de búsqueda y controles principales */}
      <div className="rounded-xl bg-[#1b2838] border border-[#2a475e] p-3.5 space-y-3">
        <div className="flex flex-wrap gap-2.5 items-center">
          <div className="relative flex-1 min-w-[230px]">
            <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              placeholder="Buscar por título, estudio o etiqueta…"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              className="w-full rounded-lg bg-[#0e141b] border border-[#2a475e] focus:border-[#66c0f4] focus:outline-none pl-9 pr-8 py-2 text-sm text-white"
            />
            {q && (
              <button
                onClick={() => setQ("")}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white"
              >
                <X size={14} />
              </button>
            )}
          </div>

          <select
            className="rounded-lg bg-[#0e141b] border border-[#2a475e] px-3 py-2 text-sm text-white"
            value={genre}
            onChange={(e) => setGenre(e.target.value)}
          >
            <option value="">Todos los géneros</option>
            {genres.map((x) => (
              <option key={x} value={x}>
                {x}
              </option>
            ))}
          </select>

          <select
            className="rounded-lg bg-[#0e141b] border border-[#2a475e] px-3 py-2 text-sm text-white"
            value={sort}
            onChange={(e) => setSort(e.target.value)}
          >
            <option value="price">Ordenar: Más caros</option>
            <option value="cheap">Ordenar: Más baratos</option>
            <option value="discount">Ordenar: Mayor oferta</option>
            <option value="owners">Ordenar: Más copias</option>
            <option value="date">Ordenar: Más recientes</option>
            <option value="old">Ordenar: Más clásicos</option>
            <option value="name">Ordenar: Nombre (A-Z)</option>
          </select>

          <div className="flex rounded-lg bg-[#0e141b] border border-[#2a475e] p-0.5">
            <button
              onClick={() => setView("grid")}
              className={`p-1.5 rounded-md ${view === "grid" ? "bg-[#24384d] text-white" : "text-slate-400 hover:text-white"}`}
              title="Vista de portadas"
            >
              <LayoutGrid size={16} />
            </button>
            <button
              onClick={() => setView("list")}
              className={`p-1.5 rounded-md ${view === "list" ? "bg-[#24384d] text-white" : "text-slate-400 hover:text-white"}`}
              title="Vista de tabla compacta"
            >
              <List size={16} />
            </button>
          </div>
        </div>

        {/* Píldoras de filtro rápido en 1 clic */}
        <div className="flex flex-wrap items-center gap-1.5">
          {QUICK_FILTERS.map(([key, label]) => (
            <button
              key={key}
              onClick={() => setFilter(key)}
              className={`px-3 py-1 rounded-full text-xs font-medium transition-colors ${
                filter === key
                  ? "bg-[#66c0f4] text-[#0e141b] font-semibold"
                  : "bg-[#131d29] text-slate-300 hover:bg-[#223448]"
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {/* Filtro visual por propietario con avatares */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#2a475e]/60">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-xs text-slate-400 mr-1">Propietario:</span>
            <button
              onClick={() => setOwner("")}
              className={`px-2.5 py-1 rounded-lg text-xs ${
                owner === "" ? "bg-[#24384d] text-white border border-[#66c0f4]/50" : "bg-[#131d29] text-slate-400 hover:text-white"
              }`}
            >
              Todos
            </button>
            {d.members.map((m) => (
              <button
                key={m.steamid}
                onClick={() => setOwner(owner === m.steamid ? "" : m.steamid)}
                className={`flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs transition-colors ${
                  owner === m.steamid
                    ? "bg-[#24384d] text-white border border-[#66c0f4]"
                    : "bg-[#131d29] text-slate-300 hover:bg-[#1f3044]"
                }`}
              >
                <Avatar m={m} s={18} />
                <span>{m.name}</span>
              </button>
            ))}
          </div>

          <div className="flex items-center gap-3 text-xs text-slate-300">
            <span>
              <b className="text-white">{num(list.length)}</b> resultados ·{" "}
              <b className="text-[#a4d007]">{money(value, currency)}</b>
            </span>
            {hasActiveFilters && (
              <button
                onClick={() => {
                  setQ("");
                  setOwner("");
                  setGenre("");
                  setFilter("games");
                }}
                className="text-[#66c0f4] hover:underline"
              >
                Limpiar filtros
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Resultados: Cuadrícula o Lista */}
      {list.length === 0 ? (
        <Box className="text-center py-12 text-slate-400">
          No hay títulos que coincidan con los filtros seleccionados.
        </Box>
      ) : view === "grid" ? (
        <div className="grid sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3">
          {list.slice(0, n).map((g) => (
            <button
              type="button"
              key={g.appid}
              onClick={() => onOpenGame(g)}
              className="text-left group rounded-xl overflow-hidden bg-[#1b2838] border border-[#2a475e] hover:border-[#66c0f4] transition-all flex flex-col shadow-sm hover:shadow-lg"
            >
              <div className="relative aspect-[460/215] bg-[#131d29] w-full">
                {g.image && (
                  <img
                    src={g.image}
                    alt=""
                    loading="lazy"
                    onError={(e) => (e.currentTarget.style.visibility = "hidden")}
                    className="w-full h-full object-cover group-hover:scale-[1.02] transition-transform"
                  />
                )}
                {g.discount > 0 && (
                  <span className="absolute top-2 right-2 rounded bg-[#4c6b22] text-[#beee11] text-xs px-1.5 py-0.5 font-bold shadow">
                    -{g.discount}%
                  </span>
                )}
                {!g.is_game && (
                  <span className="absolute top-2 left-2 rounded bg-black/75 text-xs px-1.5 py-0.5 text-slate-200">
                    {g.type}
                  </span>
                )}
                {!g.shareable && (
                  <span className="absolute bottom-2 right-2 rounded bg-amber-950/90 border border-amber-500/40 text-[11px] px-1.5 py-0.5 text-amber-200">
                    No compartible
                  </span>
                )}
              </div>
              <div className="p-3 text-sm flex-1 flex flex-col justify-between gap-2 w-full">
                <div>
                  <div className="text-white font-semibold truncate group-hover:text-[#66c0f4] transition-colors">
                    {g.name}
                  </div>
                  <div className="text-xs text-slate-400 truncate mt-0.5">
                    {g.genres.slice(0, 2).join(", ") || g.type}
                    {g.release ? ` · ${g.release}` : ""}
                  </div>
                </div>

                <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-[#2a475e]/50">
                  <div className="flex items-center gap-1">
                    {g.owners.slice(0, 4).map((x) => (
                      <span key={x} title={mm[x]?.name}>
                        <Avatar m={mm[x]} s={20} />
                      </span>
                    ))}
                    {g.owners.length > 1 && (
                      <span className="text-[11px] text-[#66c0f4] font-medium ml-1">×{g.owners.length}</span>
                    )}
                  </div>
                  <div className="text-right font-semibold text-white text-sm">
                    {g.price != null ? (
                      g.free ? (
                        <span className="text-emerald-300 text-xs">Gratis</span>
                      ) : (
                        <>
                          {g.discount > 0 && (
                            <s className="text-xs text-slate-500 font-normal mr-1.5">{money(g.initial, currency)}</s>
                          )}
                          {money(g.price, currency)}
                        </>
                      )
                    ) : (
                      <span className="text-slate-500 text-xs font-normal">Sin precio</span>
                    )}
                  </div>
                </div>
              </div>
            </button>
          ))}
        </div>
      ) : (
        <div className="rounded-xl bg-[#1b2838] border border-[#2a475e] overflow-x-auto">
          <table className="w-full text-sm text-left">
            <thead className="text-xs uppercase text-slate-400 bg-[#141e2a] border-b border-[#2a475e]">
              <tr>
                <th className="py-2.5 px-3">Título</th>
                <th className="py-2.5 px-3">Propietarios</th>
                <th className="py-2.5 px-3">Géneros</th>
                <th className="py-2.5 px-3">Lanzamiento</th>
                <th className="py-2.5 px-3 text-right">Precio</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#2a475e]/50">
              {list.slice(0, n).map((g) => (
                <tr
                  key={g.appid}
                  onClick={() => onOpenGame(g)}
                  className="hover:bg-[#233449] cursor-pointer transition-colors"
                >
                  <td className="py-2 px-3 flex items-center gap-2.5">
                    {g.image && <img src={g.image} alt="" className="w-12 h-6 object-cover rounded shrink-0" loading="lazy" />}
                    <span className="font-medium text-white">{g.name}</span>
                    {!g.shareable && <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-950 text-amber-300">No comp.</span>}
                  </td>
                  <td className="py-2 px-3">
                    <div className="flex items-center gap-1">
                      {g.owners.map((x) => (
                        <span key={x} title={mm[x]?.name}>
                          <Avatar m={mm[x]} s={20} />
                        </span>
                      ))}
                    </div>
                  </td>
                  <td className="py-2 px-3 text-xs text-slate-300">{g.genres.join(", ") || "—"}</td>
                  <td className="py-2 px-3 text-xs text-slate-400">{g.release || "—"}</td>
                  <td className="py-2 px-3 text-right font-semibold text-white whitespace-nowrap">
                    {g.discount > 0 && (
                      <span className="rounded bg-[#4c6b22] text-[#beee11] text-[11px] px-1 mr-1.5">-{g.discount}%</span>
                    )}
                    {g.price != null ? (g.free ? "Gratis" : money(g.price, currency)) : "—"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {n < list.length && (
        <div className="text-center pt-2">
          <button
            onClick={() => setN(n + PAGE)}
            className="rounded-lg bg-[#1b2838] border border-[#2a475e] px-5 py-2.5 text-sm text-white hover:border-[#66c0f4]"
          >
            Mostrar más títulos ({num(list.length - n)} restantes)
          </button>
        </div>
      )}
    </div>
  );
}

// ───────────────────── Pestaña 4: Comparador útil (Co-op y préstamos) ─────────────────────
function Compare({
  d,
  mm: _mm,
  currency,
  onOpenGame,
}: {
  d: Data;
  mm: Record<string, Member>;
  currency: string;
  onOpenGame: (g: Game) => void;
}) {
  const [ids, setIds] = useState<string[]>(() => d.members.filter((m) => m.games > 0).slice(0, 2).map((m) => m.steamid));
  const sel = d.members.filter((m) => ids.includes(m.steamid));

  const toggle = (sid: string) =>
    setIds((cur) => (cur.includes(sid) ? cur.filter((x) => x !== sid) : [...cur, sid]));

  const commonGames = useMemo(
    () =>
      sel.length < 2
        ? []
        : d.games
            .filter((g) => g.is_game && sel.every((m) => g.owners.includes(m.steamid)))
            .sort((a, b) => (b.price ?? 0) - (a.price ?? 0)),
    [d, sel]
  );

  const metrics: [string, keyof Member, (v: any) => string][] = [
    ["Juegos en su cuenta", "games", num],
    ["Aportación neta (1/N)", "value", (v) => money(v, currency)],
    ["Valor completo de sus juegos", "value_full", (v) => money(v, currency)],
    ["Exclusivos para la familia", "exclusive", num],
    ["Precio medio por juego", "avg_price", (v) => money(v, currency)],
    ["Variedad de géneros", "n_genres", num],
  ];

  return (
    <div className="space-y-4">
      <Box t="Selecciona dos o más miembros para compararlos">
        <div className="flex flex-wrap gap-2">
          {d.members.map((m) => {
            const active = ids.includes(m.steamid);
            return (
              <button
                key={m.steamid}
                onClick={() => toggle(m.steamid)}
                className={`flex items-center gap-2.5 px-3.5 py-2 rounded-xl border text-sm transition-all ${
                  active
                    ? "bg-[#24384d] border-[#66c0f4] text-white shadow"
                    : "bg-[#131d29] border-[#2a475e] text-slate-400 hover:text-white"
                }`}
              >
                <Avatar m={m} s={24} />
                <span className="font-medium">{m.name}</span>
                {active && <Check size={14} className="text-[#66c0f4]" />}
              </button>
            );
          })}
        </div>
      </Box>

      {sel.length < 2 ? (
        <Box className="text-center py-8 text-slate-400">Elige al menos 2 miembros arriba para ver la comparativa.</Box>
      ) : (
        <>
          {/* Tabla cara a cara limpia */}
          <Box t="Comparativa cara a cara">
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-[#2a475e] text-left">
                    <th className="py-2 px-3 text-xs uppercase text-slate-400">Indicador</th>
                    {sel.map((m) => (
                      <th key={m.steamid} className="py-2 px-3">
                        <div className="flex items-center gap-2 text-white">
                          <Avatar m={m} s={24} />
                          <span>{m.name}</span>
                        </div>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#2a475e]/50">
                  {metrics.map(([label, key, fmt]) => {
                    const maxVal = Math.max(...sel.map((m) => Number(m[key]) || 0));
                    return (
                      <tr key={String(key)}>
                        <td className="py-2.5 px-3 text-slate-300">{label}</td>
                        {sel.map((m) => {
                          const val = Number(m[key]) || 0;
                          const best = val > 0 && val === maxVal;
                          return (
                            <td
                              key={m.steamid}
                              className={`py-2.5 px-3 font-semibold ${best ? "text-[#a4d007]" : "text-white"}`}
                            >
                              {fmt(m[key])} {best && "★"}
                            </td>
                          );
                        })}
                      </tr>
                    );
                  })}
                  <tr>
                    <td className="py-2.5 px-3 text-slate-300">Géneros favoritos</td>
                    {sel.map((m) => (
                      <td key={m.steamid} className="py-2.5 px-3 text-xs text-slate-300">
                        {m.genres
                          .slice(0, 3)
                          .map((g) => g[0])
                          .join(", ") || "—"}
                      </td>
                    ))}
                  </tr>
                </tbody>
              </table>
            </div>
          </Box>

          {/* Juegos que todos los seleccionados poseen -> pueden jugarlos juntos simultáneamente */}
          <Box
            t={`Juegos que tienen todos los seleccionados (${commonGames.length})`}
            sub="Al tener cada uno su propia copia, podéis jugarlos juntos a la vez sin bloquearos el préstamo familiar"
          >
            {commonGames.length === 0 ? (
              <p className="text-sm text-slate-400">No tienen ningún juego repetido entre todos los seleccionados.</p>
            ) : (
              <div className="grid sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-2.5">
                {commonGames.slice(0, 24).map((g) => (
                  <button
                    key={g.appid}
                    onClick={() => onOpenGame(g)}
                    className="flex items-center gap-2.5 p-2 rounded-lg bg-[#131d29] hover:bg-[#1d2c3f] border border-[#2a475e] text-left transition-colors"
                  >
                    {g.image && <img src={g.image} alt="" className="w-14 h-7 object-cover rounded shrink-0" loading="lazy" />}
                    <div className="min-w-0 flex-1">
                      <div className="text-xs font-semibold text-white truncate">{g.name}</div>
                      <div className="text-[11px] text-slate-400">
                        {g.free ? "Gratis" : g.price != null ? money(g.price, currency) : ""}
                      </div>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </Box>
        </>
      )}
    </div>
  );
}

// ───────────────────── Pestaña 5: Rankings y Curiosidades ─────────────────────
function RankingsAndFacts({
  d,
  currency,
  onSelectMember,
}: {
  d: Data;
  currency: string;
  onSelectMember: (sid: string) => void;
}) {
  const act = d.members.filter((m) => m.games > 0);
  const ranks: [string, keyof Member, (v: any) => string][] = [
    ["Mayor aportador económico (1/N)", "value", (v) => money(v, currency)],
    ["Mayor aportador de juegos", "games", num],
    ["Cuenta individual más valiosa", "value_full", (v) => money(v, currency)],
    ["Más juegos exclusivos", "exclusive", num],
    ["Quien más gana gracias a la familia", "access_value", (v) => money(v, currency)],
    ["Precio medio más alto", "avg_price", (v) => money(v, currency)],
    ["Más títulos de 40 € o más", "expensive", num],
    ["Más juegos Indie", "indie", num],
    ["Mayor variedad de géneros", "n_genres", num],
  ];

  return (
    <div className="space-y-5">
      {/* Datos curiosos destacados */}
      {d.facts.length > 0 && (
        <Box
          t={
            <span className="flex items-center gap-2">
              <Sparkles size={18} /> Curiosidades de vuestra familia
            </span>
          }
        >
          <div className="grid md:grid-cols-2 gap-2.5">
            {d.facts.map((f, i) => (
              <div key={i} className="rounded-lg bg-[#131d29] border border-[#2a475e]/70 p-3 text-sm text-slate-100">
                {f}
              </div>
            ))}
          </div>
        </Box>
      )}

      {/* Podios */}
      <div className="grid md:grid-cols-3 gap-3.5">
        {ranks.map(([title, key, fmt]) => (
          <Box key={title} t={title}>
            <ol className="space-y-2">
              {[...act]
                .sort((a, b) => (Number(b[key]) || 0) - (Number(a[key]) || 0))
                .slice(0, 3)
                .map((m, i) => (
                  <li key={m.steamid}>
                    <button
                      onClick={() => onSelectMember(m.steamid)}
                      className="w-full flex items-center gap-2.5 p-1.5 rounded-lg hover:bg-[#131d29] text-left transition-colors"
                    >
                      <span className="text-lg w-6">{["🥇", "🥈", "🥉"][i]}</span>
                      <Avatar m={m} s={24} />
                      <span className="flex-1 truncate text-sm text-slate-200">{m.name}</span>
                      <b className="text-sm text-white">{fmt(m[key])}</b>
                    </button>
                  </li>
                ))}
            </ol>
          </Box>
        ))}
      </div>
    </div>
  );
}
