import { authUserId, codeParam, getRepo, handle, readJson } from "@/lib/server/http";
import { performAction, ServiceError } from "@/lib/server/service";
import { parseClientAction } from "@/lib/server/validate";

/** Every game move goes through here and is validated by the engine. */
export async function POST(req: Request, ctx: RouteContext<"/api/rooms/[code]/action">) {
  return handle(async () => {
    const userId = await authUserId(req);
    const code = codeParam((await ctx.params).code);
    const action = parseClientAction(await readJson(req), userId);
    if (!action) throw new ServiceError("BAD_REQUEST", 400);
    return performAction(getRepo(), code, userId, action);
  });
}
