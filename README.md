# Zholi — online

A real-time, multiplayer **Zholi** (Albanian rummy) for 2–6 friends in the browser. One player
creates a room and shares the link; everyone else joins with a nickname (no signup).
The whole UI is in Albanian.

**Stack:** Next.js (App Router, TypeScript strict) · Tailwind CSS · Supabase (Postgres, Realtime,
anonymous auth) · Vitest · deploys to Vercel.

---

## Cost: everything runs on free tiers

| Service | Plan | What we use | Free-tier limits that matter |
|---|---|---|---|
| **Supabase** | Free | Postgres, Realtime, anonymous sign-ins | 500 MB DB, 200 concurrent realtime connections, 2 M realtime messages/month, 50 k monthly active users. **A free project pauses after 7 days without activity**: open the dashboard and click *Restore* (free). |
| **Vercel** | Hobby | Hosting + API routes | Free for personal, non-commercial use. No cron jobs or paid add-ons are needed. |

You never need a credit card for either. To keep the database small, rooms that have been idle
for 3 days are deleted automatically whenever a new room is created.

---

## Deploy (step by step)

### 1. Supabase project
1. Create an account at <https://supabase.com> and click **New project**, choosing the **Free** plan
   and the region closest to your players. Save the database password somewhere.
2. **Enable anonymous sign-ins:** *Authentication → Sign In / Providers → Allow anonymous sign-ins* → on → Save.
3. **Create the tables:** open *SQL Editor → New query*, paste the full contents of
   [`supabase/migrations/20261208000000_init.sql`](supabase/migrations/20261208000000_init.sql) and click **Run**.
   - *Alternative (CLI):* `npx supabase login`, `npx supabase link --project-ref <ref>`, then `npx supabase db push`.
4. **Copy the keys:** *Project Settings → API Keys*. You need:
   - the Project URL (`https://<ref>.supabase.co`),
   - the **Publishable** key (`sb_publishable_…`),
   - the **Secret** key (`sb_secret_…`). This one is server-only; never expose it.

   (Older projects show `anon` and `service_role` keys instead. Those work too; see `.env.example`.)

### 2. Vercel
1. Push this repository to GitHub, then go to <https://vercel.com/new> and import it. Choose the **Hobby** plan.
2. Under *Environment Variables* add:

   | Name | Value |
   |---|---|
   | `NEXT_PUBLIC_SUPABASE_URL` | Project URL |
   | `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Publishable key |
   | `SUPABASE_SECRET_KEY` | Secret key |

3. Click **Deploy**. Open the URL, create a room and share the link.
4. (Optional) In Supabase *Authentication → URL Configuration*, set *Site URL* to your Vercel URL.

---

## Local development

Requirements: Node 20+, and Docker if you want a local Supabase.

```bash
npm install
npx supabase start          # local Supabase in Docker; prints URL + keys
cp .env.example .env.local  # fill in the values printed above
npm run dev                 # http://localhost:3000
```

`supabase/config.jsonc` already enables anonymous sign-ins for the local stack. To test with
several players, open a second browser profile or a private window (each one is a separate player).

| Script | What it does |
|---|---|
| `npm test` | Unit tests: engine rules, full-match simulations, server service layer |
| `npm run typecheck` | `next typegen` + `tsc --noEmit` |
| `npm run lint` | ESLint |
| `npm run test:sql` | Runs the migration + RLS tests against any Postgres (`PGHOST`/`PGPORT`/`PGUSER` env) |
| `npx tsx --env-file=.env.local scripts/rig-hand.ts CODE TS#0 JS#0 …` | **Local only.** Gives the current player a chosen hand, for UI testing |

---

## Architecture

```
Browser ──POST /api/rooms/[code]/action──▶ Next.js route handler (Vercel)
   ▲                                          │ verify Supabase JWT
   │                                          │ load full state (service role)
   │                                          │ engine.applyAction(state, action)  ← pure, rules only
   │                                          ▼ commit_game_state(version check, one transaction)
   └──── Supabase Realtime ◀── games (public projection) + hands (one row per player, RLS)
```

- **Server-authoritative.** The client only sends intents (`DRAW_DECK`, `OPEN`, `DISCARD`…).
  Every one is validated by the engine on the server. The player id always comes from the
  verified session, never from the request body.
- **Hidden information stays hidden.**
  - `game_secrets` holds the deck order, every hand and the RNG seed. It has RLS on and no
    policies, so only the service role can read it.
  - `hands` is readable only by its owner (`player_id = auth.uid()`).
  - `games.public_state` has hand *counts*, melds, the top discard, scores and the turn.
    Clients have no write access to any table.
- **Optimistic concurrency.** Each commit checks the `version` column. If a concurrent write won,
  the server reloads and retries.
- **Turn timer without cron.** The deadline is stored with the game. When it passes, any client in
  the room calls `/tick`, and the server re-checks the clock before auto-playing
  (auto-draw + discard the drawn card).
- **Reconnect.** The anonymous session persists in localStorage, so a refresh brings the same
  user back to the same seat and hand. The hand *order* you arrange is saved locally.

```
lib/engine/        pure rules: types, config, cards, rng, melds, scoring, engine, projection (+ tests)
lib/server/        service layer (rooms, start, actions, tick), Supabase + in-memory repos, validation
lib/client/        browser hooks: session, room data/realtime, auto-tick, hand order, event log
lib/i18n/sq.ts     every user-facing string (Albanian)
components/        Landing, RoomScreen, lobby/, game/ (table, hand, melds, modals)
app/api/rooms/…    route handlers
supabase/          migrations, local config, SQL/RLS tests
```

---

## Rules implemented

- 2 decks + 4 jokers (108 cards; `deckCount`/`jokerCount` in `lib/engine/config.ts`). 14 cards each,
  15 for the starter, whose first turn is discard-only. The starter rotates clockwise each round.
- Points: 2–9 face value; 10/J/Q/K/A = 10; a joker left in hand = 25. Ace low in A-2-3 (1 point),
  high in Q-K-A (10). No wrap-around.
- Runs: 3+ consecutive cards of one suit. Sets: 3–4 cards of one rank in different suits (no
  duplicate cards). A joker takes the value of the card it replaces.
- Opening: the first needs ≥ 51; later openers need ≥ previous opening + 1 (`nextThreshold` in config).
- Taking the discard requires having opened, or opening in that same turn with that card.
- Closing: −50; Han (open and close in the same turn) −100 with losers doubled; closing by
  discarding a joker −150. Unopened losers pay 100; opened losers pay their hand.
- Rounds = 2 × players. Lowest total wins.

### Defaults chosen for ambiguous rules
1. The starter may open, meld, or even close (Han) on their discard-only first turn.
2. Next threshold = previous opening's actual value + 1. It resets to 51 each round.
3. An unopened player takes the discard with one atomic *take & open* action. The card must be in
   the opening melds.
4. You may not discard the card you just took from the pile (unless it is your last card).
5. A meld needs ≥ 2 natural cards. Sets max 4 including jokers. Jokers on the table are fixed and
   can't be swapped out.
6. A joker at the end of a run goes to the higher-value end (not past the ace).
7. Max run length 13. An ace is low or high, never both.
8. An ace is 1 only inside a low run; everywhere else it is 10.
9. Once opened you may lay off onto **any** player's melds, including in your opening turn.
   Layoffs don't count toward the opening value.
10. Han still has to meet the opening threshold.
11. Han + joker close: winner gets −150 (bonuses don't stack); losers are still doubled.
12. A joker close means the closing **discard** is a joker.
13. Deck and discard both exhausted: the round ends with no winner bonus and everyone is scored as a loser.
14. Timeout: auto-draw + discard the drawn card. If you already drew, it discards the drawn card,
    or your highest non-joker if the drawn card is gone.
15. The round-1 starter is random. Between rounds the host can continue, or it continues
    automatically after 30 s.
16. Joining is locked once the game starts. Disconnected players keep their seat; their turns time out.
