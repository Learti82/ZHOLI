"use client";
import { generateKeys } from "@/lib/net/crypto";
import type { DeviceIdentity } from "@/lib/net/client";
import type { HostRecord } from "@/lib/net/host";
import { randomId } from "@/lib/net/crypto";
import { ROOM_CODE_ALPHABET } from "@/lib/shared/types";

const DEVICE_KEY = "zholi-device";
const NICK_KEY = "zholi-nickname";
const hostKey = (code: string) => `zholi-host-${code}`;

function read<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

/** This browser's permanent identity (id + key pair). Lets a refresh rejoin the same seat. */
export async function loadIdentity(): Promise<DeviceIdentity> {
  const existing = read<DeviceIdentity>(DEVICE_KEY);
  if (existing?.dev && existing.keys?.pub) return existing;
  const identity = { dev: randomId(14), keys: await generateKeys() };
  localStorage.setItem(DEVICE_KEY, JSON.stringify(identity));
  return identity;
}

export function loadHostRecord(code: string): HostRecord | null {
  const rec = read<HostRecord>(hostKey(code));
  return rec?.v === 1 && rec.code === code ? rec : null;
}

export function saveHostRecord(code: string, rec: HostRecord | null): void {
  try {
    if (rec) localStorage.setItem(hostKey(code), JSON.stringify(rec));
    else localStorage.removeItem(hostKey(code));
  } catch {
    // storage full or blocked: the game still runs, it just cannot resume after a reload
  }
}

export const loadNickname = () => (typeof window === "undefined" ? "" : (localStorage.getItem(NICK_KEY) ?? ""));
export const saveNickname = (n: string) => localStorage.setItem(NICK_KEY, n);

export function randomRoomCode(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(6));
  return Array.from(bytes, (b) => ROOM_CODE_ALPHABET[b % ROOM_CODE_ALPHABET.length]).join("");
}

export function roomLink(code: string): string {
  return `${window.location.origin}/room?c=${code}`;
}
