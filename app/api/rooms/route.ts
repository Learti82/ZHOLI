import { authUserId, getRepo, handle, readJson } from "@/lib/server/http";
import { createRoom, ServiceError } from "@/lib/server/service";
import { normalizeNickname } from "@/lib/server/validate";

/** Create a room; the caller becomes host in seat 0. */
export async function POST(req: Request) {
  return handle(async () => {
    const userId = await authUserId(req);
    const body = (await readJson(req)) as { nickname?: unknown };
    const nickname = normalizeNickname(body.nickname);
    if (!nickname) throw new ServiceError("BAD_REQUEST", 400);
    return createRoom(getRepo(), userId, nickname);
  });
}
