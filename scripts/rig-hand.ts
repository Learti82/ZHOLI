/**
 * DEV ONLY: give the current player of a room a specific hand (for local UI testing).
 * Usage: npx tsx --env-file=.env.local scripts/rig-hand.ts <ROOMCODE> <card> <card> ...
 * Card ids look like "TS#0", "7H#1", "JK#2". Card conservation is preserved by swapping.
 */
import { currentPlayerId, toPrivateHands, toPublicState, nextDeadline, type CardId } from "../lib/engine";
import { getAdminSupabase } from "../lib/supabase/admin";
import { SupabaseRepo } from "../lib/server/supabaseRepo";

async function main() {
  const [code, ...wanted] = process.argv.slice(2);
  if (process.env.NODE_ENV === "production" || !process.env.NEXT_PUBLIC_SUPABASE_URL?.includes("127.0.0.1")) {
    throw new Error("rig-hand only runs against a local Supabase");
  }
  const repo = new SupabaseRepo(getAdminSupabase());
  const room = await repo.getRoomByCode(code);
  if (!room) throw new Error("room not found");
  const game = await repo.loadGame(room.id);
  if (!game) throw new Error("no game");
  const s = game.state;
  const pid = currentPlayerId(s);
  const pool = s.hands[pid].filter((id) => !wanted.includes(id));
  const lists: CardId[][] = [s.deck, s.discard, ...Object.entries(s.hands).filter(([p]) => p !== pid).map(([, h]) => h)];
  for (const id of wanted) {
    if (s.hands[pid].includes(id)) continue;
    const list = lists.find((l) => l.includes(id));
    if (!list) throw new Error(`card ${id} not available`);
    list[list.indexOf(id)] = pool.pop()!;
  }
  s.hands[pid] = [...wanted];
  // Leftover pool cards go on the deck bottom so nothing is lost.
  s.deck.unshift(...pool);
  const v = await repo.commitGame(room.id, game.version, {
    state: s,
    publicState: { ...toPublicState(s), lastEvents: [] },
    hands: toPrivateHands(s),
    deadline: nextDeadline(s),
  });
  console.log(`rigged ${pid} hand (${wanted.length} cards), version ${v}`);
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
