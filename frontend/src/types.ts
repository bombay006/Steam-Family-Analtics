export type Mini = {
  appid: number;
  name: string;
  price: number | null;
  date: string | null;
  image?: string;
} | null;

export type Member = {
  steamid: string;
  name: string;
  avatar?: string | null;
  in_family: boolean;
  role?: number | string | null;
  games: number;
  pct_games: number;
  value: number;
  value_full: number;
  pct_value: number | null;
  avg_price: number | null;
  priced?: number;
  exclusive: number;
  duplicated: number;
  pct_exclusive: number | null;
  free: number;
  indie: number;
  expensive: number;
  dlc: number;
  access_value: number;
  n_genres: number;
  genres: [string, number][];
  most_expensive: Mini;
  cheapest: Mini;
  oldest: Mini;
  newest: Mini;
  top_expensive: Mini[];
  top_cheap?: Mini[];
};

export type Game = {
  appid: number;
  name: string;
  owners: string[];
  price: number | null;
  initial: number | null;
  discount: number;
  currency?: string | null;
  genres: string[];
  tags: string[];
  release: string | null;
  date: string | null;
  image?: string;
  store_url: string;
  free: boolean;
  shareable: boolean;
  exclude_reason?: number | null;
  in_store: boolean;
  is_game: boolean;
  type: string;
  indie: boolean;
  price_note: string | null;
  developers: string[];
  publishers?: string[];
};

export type Totals = {
  members: number;
  unique_games: number;
  copies: number;
  contributors: number;
  multi_owner: number;
  value: number;
  value_original: number;
  priced: number;
  avg_price: number | null;
  non_shareable: number;
  other_items: number;
  other_value: number;
  free_games: number;
  duplicate_spent: number;
  savings: number;
  currency?: string;
};

export type Data = {
  synced_at: number;
  partial: boolean;
  currency?: string;
  country_code?: string;
  family: { id?: string; name?: string };
  members: Member[];
  games: Game[];
  totals: Totals;
  facts: string[];
  notes: string[];
};

export type AuthFlow = {
  state: "idle" | "waiting_steam" | "validating" | "error";
  message?: string | null;
};

export type Status = {
  state?: string;
  done?: number;
  total?: number;
  step?: string;
  error?: string | null;
  version?: number;
  authenticated?: boolean;
  has_data?: boolean;
  steamid?: string | null;
  user_name?: string | null;
  user_avatar?: string | null;
  expires_at?: number | null;
  saved_in_vault?: boolean;
  expired_saved_session?: boolean;
  remember_token?: boolean;
  has_api_key?: boolean;
  vault_backend?: string;
  desktop_mode?: boolean;
  auth_flow?: AuthFlow;
};

export type AppSettings = {
  remember_token: boolean;
  country_code: string;
  language: string;
  store_ttl_hours: number;
  has_api_key: boolean;
  api_key_masked: string | null;
  api_key_source: "vault" | "env" | null;
  saved_in_vault: boolean;
  has_family_data?: boolean;
  vault_backend: string;
  data_dir: string;
  cached_apps: number;
};

export const COL = ["#66c0f4", "#a4d007", "#e5b143", "#c38cf5", "#f2806b", "#4fd1c5", "#f4a6c8", "#8fa3bf"];

export const TT = {
  contentStyle: { background: "#16202d", border: "1px solid #2a475e", borderRadius: 8, fontSize: 13 },
  itemStyle: { color: "#e2e8f0" },
  labelStyle: { color: "#66c0f4", fontWeight: 600 },
};

export function money(v?: number | null, currency = "EUR"): string {
  if (v == null) return "Sin precio";
  try {
    return v.toLocaleString("es-ES", { style: "currency", currency });
  } catch {
    return `${v.toFixed(2)} ${currency}`;
  }
}

export const pct = (v?: number | null) => (v == null ? "—" : `${v.toFixed(1)} %`);
export const num = (v?: number | null) => (v == null ? "—" : v.toLocaleString("es-ES"));

export function timeLeft(exp?: number | null): string | null {
  if (!exp) return null;
  const s = exp - Date.now() / 1000;
  if (s <= 0) return "caducada";
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return h ? `${h} h ${m} min` : `${m} min`;
}

export function relativeTime(tsSeconds: number): string {
  const diff = Math.max(0, Math.floor(Date.now() / 1000 - tsSeconds));
  if (diff < 60) return "hace unos segundos";
  if (diff < 3600) return `hace ${Math.floor(diff / 60)} min`;
  if (diff < 86400) return `hace ${Math.floor(diff / 3600)} h`;
  const days = Math.floor(diff / 86400);
  return days === 1 ? "ayer" : `hace ${days} días`;
}

export function getLocalAuthToken(): string {
  return document.querySelector('meta[name="sfa-token"]')?.getAttribute("content") || "";
}

export async function api<T = any>(p: string, o?: RequestInit): Promise<T> {
  let r: Response;
  const headers = new Headers(o?.headers || {});
  const tok = getLocalAuthToken();
  if (tok) headers.set("X-SFA-Token", tok);
  try {
    r = await fetch("/api" + p, { ...o, headers });
  } catch {
    throw new Error("No se puede conectar con el motor local de la aplicación.");
  }
  const j = await r.json().catch(() => null);
  if (!r.ok) {
    throw new Error(typeof j?.detail === "string" ? j.detail : `Error ${r.status}`);
  }
  return j;
}

export async function openExternal(url: string): Promise<void> {
  try {
    await api("/open-external", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url }),
    });
  } catch {
    window.open(url, "_blank", "noopener,noreferrer");
  }
}
