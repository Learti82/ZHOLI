import { authUserId, codeParam, getRepo, handle } from "@/lib/server/http";
import { startGame } from "@/lib/server/service";

export async function POST(req: Request, ctx: RouteContext<"/api/rooms/[code]/start">) {
  return handle(async () => {
    const userId = await authUserId(req);
    return startGame(getRepo(), codeParam((await ctx.params).code), userId, Date.now());
  });
}
