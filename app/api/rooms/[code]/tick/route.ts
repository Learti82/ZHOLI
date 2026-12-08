import { authUserId, codeParam, getRepo, handle } from "@/lib/server/http";
import { tick } from "@/lib/server/service";

/** Clients call this when a turn/round deadline has passed; the server re-checks the clock. */
export async function POST(req: Request, ctx: RouteContext<"/api/rooms/[code]/tick">) {
  return handle(async () => {
    const userId = await authUserId(req);
    return tick(getRepo(), codeParam((await ctx.params).code), userId);
  });
}
