import {
  applyAction,
  createMatch,
  nextDeadline,
  toPrivateHands,
  toPublicState,
  type Action,
  type ErrorCode,
  type GameEvent,
  type GameState,
} from "@/lib/engine";
import { ROOM_CODE_ALPHABET } from "@/lib/shared/types";
import { RepoError, type Repo } from "./repo";

export type ServiceErrorCode =
  | ErrorCode
  | "ROOM_NOT_FOUND"
  | "ROOM_STARTED"
  | "ROOM_FULL"
  | "NOT_IN_ROOM"
  | "NOT_ENOUGH_PLAYERS"
  | "GAME_NOT_STARTED"
  | "CONFLICT"
  | "BAD_REQUEST"
  | "UNAUTHORIZED";

export class ServiceError extends Error {
  constructor(
    public code: ServiceErrorCode,
    public status: number,
  ) {
    super(code);
  }
}

const MAX_RETRIES = 4;

export function randomRoomCode(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(6));
  return Array.from(bytes, (b) => ROOM_CODE_ALPHABET[b % ROOM_CODE_ALPHABET.length]).join("");
}

function mapRepoError(e: unknown): never {
  if (e instanceof RepoError) {
    if (e.code === "ROOM_NOT_FOUND") throw new ServiceError("ROOM_NOT_FOUND", 404);
    if (e.code === "ROOM_STARTED") throw new ServiceError("ROOM_STARTED", 409);
    if (e.code === "ROOM_FULL") throw new ServiceError("ROOM_FULL", 409);
  }
  throw e;
}

export async function createRoom(repo: Repo, userId: string, nickname: string) {
  for (let i = 0; i < 5; i++) {
    const code = randomRoomCode();
    try {
      const roomId = await repo.createRoom(code, userId, nickname);
      return { roomId, code };
    } catch (e) {
      if (e instanceof RepoError && e.code === "CODE_TAKEN") continue;
      throw e;
    }
  }
  throw new Error("Could not allocate a room code");
}

export async function joinRoom(repo: Repo, code: string, userId: string, nickname: string) {
  try {
    return { roomId: await repo.joinRoom(code, userId, nickname) };
  } catch (e) {
    mapRepoError(e);
  }
}

async function requireRoom(repo: Repo, code: string) {
  const room = await repo.getRoomByCode(code);
  if (!room) throw new ServiceError("ROOM_NOT_FOUND", 404);
  return room;
}

export async function leaveRoom(repo: Repo, code: string, userId: string) {
  const room = await requireRoom(repo, code);
  try {
    await repo.leaveRoom(room.id, userId);
  } catch (e) {
    mapRepoError(e);
  }
}

function commitPayload(state: GameState, events: GameEvent[]) {
  return {
    state,
    publicState: { ...toPublicState(state), lastEvents: events },
    hands: toPrivateHands(state),
    deadline: nextDeadline(state),
  };
}

export async function startGame(repo: Repo, code: string, userId: string, now: number) {
  const room = await requireRoom(repo, code);
  if (room.hostId !== userId) throw new ServiceError("NOT_HOST", 403);
  if (room.status !== "lobby") throw new ServiceError("ROOM_STARTED", 409);
  const players = await repo.listPlayers(room.id);
  if (players.length < 2 || players.length > 6) throw new ServiceError("NOT_ENOUGH_PLAYERS", 400);
  if (!(await repo.beginStart(room.id, userId))) throw new ServiceError("ROOM_STARTED", 409);
  try {
    // Re-read after locking the lobby so late joiners are included.
    const seated = (await repo.listPlayers(room.id)).sort((a, b) => a.seat - b.seat);
    const state = createMatch({
      players: seated.map((p) => ({ id: p.playerId, name: p.nickname })),
      hostId: userId,
      seed: crypto.randomUUID(),
      now,
    });
    const version = await repo.commitGame(room.id, 0, commitPayload(state, [
      { type: "round_started", round: 1, starterId: state.players[state.turn.playerIndex].id },
    ]));
    if (version < 0) throw new ServiceError("ROOM_STARTED", 409);
    return { version };
  } catch (e) {
    if (!(e instanceof ServiceError)) await repo.revertStart(room.id);
    throw e;
  }
}

const ENGINE_ERROR_STATUS: Partial<Record<ErrorCode, number>> = {
  NOT_A_PLAYER: 403,
  NOT_HOST: 403,
  NOT_YOUR_TURN: 409,
  GAME_NOT_ACTIVE: 409,
};

/** Load → apply → commit with optimistic concurrency; retries when another write wins the race. */
async function runAction(
  repo: Repo,
  code: string,
  userId: string,
  makeAction: (state: GameState) => Action,
  now: () => number,
): Promise<{ version: number; events: GameEvent[] } | { error: ErrorCode }> {
  const room = await requireRoom(repo, code);
  for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
    const game = await repo.loadGame(room.id);
    if (!game) throw new ServiceError("GAME_NOT_STARTED", 409);
    if (!game.state.players.some((p) => p.id === userId)) throw new ServiceError("NOT_IN_ROOM", 403);
    const res = applyAction(game.state, makeAction(game.state), { now: now() });
    if (!res.ok) return { error: res.error };
    const version = await repo.commitGame(room.id, game.version, commitPayload(res.state, res.events));
    if (version >= 0) return { version, events: res.events };
  }
  throw new ServiceError("CONFLICT", 409);
}

export async function performAction(repo: Repo, code: string, userId: string, action: Action, now = Date.now) {
  const res = await runAction(repo, code, userId, () => action, now);
  if ("error" in res) throw new ServiceError(res.error, ENGINE_ERROR_STATUS[res.error] ?? 400);
  return { version: res.version };
}

/** Called by any client when a deadline passes; applies TIMEOUT only if it is really due. */
export async function tick(repo: Repo, code: string, userId: string, now = Date.now) {
  const res = await runAction(repo, code, userId, () => ({ type: "TIMEOUT" }), now);
  if ("error" in res) return { changed: false };
  return { changed: true, version: res.version };
}
