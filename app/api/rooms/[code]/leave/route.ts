import { authUserId, codeParam, getRepo, handle } from "@/lib/server/http";
import { leaveRoom } from "@/lib/server/service";

export async function POST(req: Request, ctx: RouteContext<"/api/rooms/[code]/leave">) {
  return handle(async () => {
    const userId = await authUserId(req);
    await leaveRoom(getRepo(), codeParam((await ctx.params).code), userId);
  });
}
