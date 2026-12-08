"use client";
import { useEffect, useState } from "react";
import { getBrowserSupabase } from "@/lib/supabase/browser";

export type SessionState = { status: "loading" } | { status: "ready"; userId: string } | { status: "error"; error: string };

/**
 * Anonymous Supabase session. It is persisted in localStorage, so a refresh
 * (or reopening the link later) restores the same user id → same seat & hand.
 */
export function useSession(): SessionState {
  const [state, setState] = useState<SessionState>({ status: "loading" });
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const supabase = getBrowserSupabase();
        const { data } = await supabase.auth.getSession();
        let userId = data.session?.user.id;
        if (!userId) {
          const res = await supabase.auth.signInAnonymously();
          if (res.error || !res.data.user) throw new Error(res.error?.message ?? "auth failed");
          userId = res.data.user.id;
        }
        if (!cancelled) setState({ status: "ready", userId });
      } catch (e) {
        if (!cancelled) setState({ status: "error", error: e instanceof Error && e.message.includes("env") ? "CONFIG" : "NETWORK" });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);
  return state;
}
