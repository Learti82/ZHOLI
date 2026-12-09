"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { mqttBus } from "@/lib/net/bus";
import { ClientController } from "@/lib/net/client";
import { HostController, type ActResult } from "@/lib/net/host";
import type { ClientAction, RoomView } from "@/lib/net/protocol";
import { loadHostRecord, loadIdentity, saveHostRecord } from "./storage";

/**
 * Connects this browser to a room. If this browser created the room it becomes the
 * host (runs the game); otherwise it joins as a player.
 */
export function useRoomConnection(code: string, name: string | null) {
  const [view, setView] = useState<RoomView | null>(null);
  const ctrl = useRef<HostController | ClientController | null>(null);

  useEffect(() => {
    if (!code) return;
    const rec = loadHostRecord(code);
    if (!rec && !name) return;
    let cancelled = false;
    let c: HostController | ClientController | null = null;
    let wakeLock: { release: () => Promise<void> } | null = null;
    (async () => {
      if (rec) {
        c = new HostController(rec, { bus: mqttBus, now: Date.now, save: (r) => saveHostRecord(code, r), onView: setView });
        // Keep the host's screen on: their device runs the game.
        try {
          wakeLock = await (navigator as Navigator & { wakeLock?: { request: (t: string) => Promise<typeof wakeLock> } }).wakeLock?.request("screen") ?? null;
        } catch {}
      } else {
        const identity = await loadIdentity();
        c = new ClientController(code, identity, name!, { bus: mqttBus, now: Date.now, onView: setView });
      }
      if (cancelled) return;
      ctrl.current = c;
      await c.start();
    })();
    return () => {
      cancelled = true;
      c?.stop();
      void wakeLock?.release().catch(() => {});
      ctrl.current = null;
    };
  }, [code, name]);

  const act = useCallback(async (action: ClientAction): Promise<ActResult> => {
    return ctrl.current ? ctrl.current.act(action) : { ok: false, error: "NETWORK" };
  }, []);

  const startGame = useCallback(async (): Promise<ActResult> => {
    const c = ctrl.current;
    return c instanceof HostController ? c.startGame() : { ok: false, error: "NOT_HOST" };
  }, []);

  const addBot = useCallback(async (): Promise<ActResult> => {
    const c = ctrl.current;
    return c instanceof HostController ? c.addBot() : { ok: false, error: "NOT_HOST" };
  }, []);

  const removeBot = useCallback(async (pid: string): Promise<ActResult> => {
    const c = ctrl.current;
    return c instanceof HostController ? c.removeBot(pid) : { ok: false, error: "NOT_HOST" };
  }, []);

  const leave = useCallback(async () => {
    const c = ctrl.current;
    if (c instanceof HostController) await c.close();
    else c?.leave();
  }, []);

  return { view, act, startGame, addBot, removeBot, leave };
}
