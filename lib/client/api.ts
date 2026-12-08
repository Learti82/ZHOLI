"use client";
import { getBrowserSupabase } from "@/lib/supabase/browser";

let clockOffset = 0;

/** Server time estimate (ms), corrected by the offset seen in API responses. */
export function serverNow(): number {
  return Date.now() + clockOffset;
}

export type ApiResult<T = Record<string, unknown>> = ({ ok: true } & T) | { ok: false; error: string };

export async function apiPost<T = Record<string, unknown>>(path: string, body: unknown = {}): Promise<ApiResult<T>> {
  try {
    const { data } = await getBrowserSupabase().auth.getSession();
    const token = data.session?.access_token;
    const started = Date.now();
    const res = await fetch(path, {
      method: "POST",
      headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify(body),
    });
    const json = (await res.json()) as { serverNow?: number } & ApiResult<T>;
    if (typeof json.serverNow === "number") {
      const rtt = Date.now() - started;
      clockOffset = json.serverNow + rtt / 2 - Date.now();
    }
    return json;
  } catch {
    return { ok: false, error: "NETWORK" };
  }
}

const NICK_KEY = "zholi-nickname";
export const loadNickname = () => (typeof window === "undefined" ? "" : (localStorage.getItem(NICK_KEY) ?? ""));
export const saveNickname = (n: string) => localStorage.setItem(NICK_KEY, n);
