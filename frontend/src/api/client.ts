import axios from "axios";

export const OPS_API_BASE = (import.meta.env.VITE_OPS_API_URL || "/api/ops").replace(/\/$/, "");
export const ML_API_BASE = (import.meta.env.VITE_ML_API_URL || "/api/ml").replace(/\/$/, "");

export function getMlWsBase(): string {
  const custom = import.meta.env.VITE_ML_WS_URL;
  if (custom) return String(custom).replace(/\/$/, "");
  const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
  return `${proto}//${window.location.host}/ws/ml`;
}

export const opsHttp = axios.create({
  baseURL: OPS_API_BASE,
  timeout: 30000,
  headers: {
    "Content-Type": "application/json",
    Accept: "application/json",
  },
});

export const mlHttp = axios.create({
  baseURL: ML_API_BASE,
  timeout: 15000,
  headers: {
    "Content-Type": "application/json",
    Accept: "application/json",
  },
});

export function extractApiError(err: unknown): string {
  if (axios.isAxiosError(err)) {
    const data = err.response?.data as { detail?: unknown; error?: unknown } | undefined;
    if (Array.isArray(data?.detail)) {
      return data.detail
        .map((d: any) => (typeof d?.msg === "string" ? `${Array.isArray(d.loc) ? d.loc.join(".") : "field"}: ${d.msg}` : JSON.stringify(d)))
        .join("; ");
    }
    if (data?.detail) return typeof data.detail === "string" ? data.detail : JSON.stringify(data.detail);
    if (data?.error) return typeof data.error === "string" ? data.error : JSON.stringify(data.error);
    if (err.code === "ECONNABORTED") return "Request timed out while contacting local backend.";
    return err.message || "Backend request failed";
  }
  if (err instanceof Error) return err.message;
  return "Unknown API error";
}
