import { authUserId, codeParam, getRepo, handle, readJson } from "@/lib/server/http";
import { joinRoom, ServiceError } from "@/lib/server/service";
import { normalizeNickname } from "@/lib/server/validate";

/** Join a lobby, or re-attach to your seat after a refresh. */
export async function POST(req: Request, ctx: RouteContext<"/api/rooms/[code]/join">) {
  return handle(async () => {
    const userId = await authUserId(req);
    const code = codeParam((await ctx.params).code);
    const body = (await readJson(req)) as { nickname?: unknown };
    const nickname = normalizeNickname(body.nickname);
    if (!nickname) throw new ServiceError("BAD_REQUEST", 400);
    return joinRoom(getRepo(), code, userId, nickname);
  });
}
