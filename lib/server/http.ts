import { getAdminSupabase } from "@/lib/supabase/admin";
import { SupabaseRepo } from "./supabaseRepo";
import { ServiceError } from "./service";
import { normalizeRoomCode } from "./validate";
import type { Repo } from "./repo";

export function getRepo(): Repo {
  return new SupabaseRepo(getAdminSupabase());
}

/** Verifies the Supabase access token from the Authorization header and returns the user id. */
export async function authUserId(req: Request): Promise<string> {
  const header = req.headers.get("authorization") ?? "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : null;
  if (!token) throw new ServiceError("UNAUTHORIZED", 401);
  const { data, error } = await getAdminSupabase().auth.getUser(token);
  if (error || !data.user) throw new ServiceError("UNAUTHORIZED", 401);
  return data.user.id;
}

export async function readJson(req: Request): Promise<unknown> {
  try {
    return await req.json();
  } catch {
    return {};
  }
}

export function codeParam(raw: string): string {
  const code = normalizeRoomCode(raw);
  if (!code) throw new ServiceError("ROOM_NOT_FOUND", 404);
  return code;
}

/** Runs a handler and maps errors to JSON responses. Every response carries the server clock. */
export async function handle(fn: () => Promise<object | void>): Promise<Response> {
  try {
    const body = (await fn()) ?? {};
    return Response.json({ ok: true, serverNow: Date.now(), ...body });
  } catch (e) {
    if (e instanceof ServiceError) {
      return Response.json({ ok: false, error: e.code, serverNow: Date.now() }, { status: e.status });
    }
    console.error(e);
    return Response.json({ ok: false, error: "SERVER_ERROR", serverNow: Date.now() }, { status: 500 });
  }
}
