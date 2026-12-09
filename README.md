# Zholi — online

A real-time, multiplayer **Zholi** (Albanian rummy) for 2–6 friends in the browser. One player
creates a room and sends the link (or the 6-character code) by WhatsApp or Viber. Everyone else
opens it, types a name and plays. No accounts are needed, and the whole UI is in Albanian.

**Free, with no server and no database.** It works like *Pronat e Kosovës* (monopoly-kosova): the
site is just static files on Vercel, and players connect through free public MQTT relays.

---

## How online play works

```
 Host's browser (the room creator)              Players' browsers
 ┌──────────────────────────────┐               ┌───────────────────────┐
 │ game engine (rules)          │◀── actions ───│ "draw", "discard"…    │
 │ deck, every hand             │   (encrypted) │                       │
 │ 60 s turn timer              │── public ────▶│ table, scores, turn   │
 │ saved in localStorage        │── your hand ─▶│ your cards only       │
 └──────────────────────────────┘  (encrypted)  └───────────────────────┘
                 ▲                                        ▲
                 └──── wss:// public MQTT relays (3 at once) ────┘
             broker.emqx.io · broker.hivemq.com · mqtt.eclipseprojects.io
```

- **The host's device runs the game.** Every move is checked by the same pure rules engine
  (`lib/engine`). A player's browser only sends a request, and the host accepts or rejects it.
- **Hands stay secret.** Every device has its own key pair (ECDH P-256). Each hand is encrypted
  (AES-GCM) for its owner only, so other players and anyone else on the relay see only scrambled
  data. Moves are encrypted too, so nobody can play on someone else's behalf.
- **Three relays are used at once**, the same ones as monopoly-kosova. As long as one works, the
  game continues. Every phone connects outward over secure WebSockets, so it works on mobile data
  and on any Wi-Fi.
- **Refreshing is safe.**
  - The host's full game is saved in their browser, so reloading the page carries on where it left off.
  - A player who refreshes gets their seat and cards back.
  - A player who switches device can take back their seat by typing the same name once their old
    seat shows as away (after about 25 s).
- **What to know:** the host must keep the page open (a "keep screen on" request is made
  automatically). If the host disappears, the game pauses and continues when they come back.
  Since the host's browser holds the deck, the host could in theory dig it out with developer
  tools. The game never shows it.

---

## Deploy (free)

The site is a static export (`output: "export"`). There are no environment variables to set.

**Vercel:** import the GitHub repo at <https://vercel.com/new> (Hobby plan, free) and press
**Deploy**. Next.js is detected automatically. Every push to the branch redeploys.

GitHub Pages or any static host works too: run `npm run build` and upload the `out/` folder.

---

## Local development

```bash
npm install
npm run dev        # http://localhost:3000 (uses the public relays)
```

To play against yourself, open a second browser profile or a private window. Each one is a
separate player.

To use your own relay instead of the public ones (for example offline testing), run Mosquitto
with a WebSocket listener and set `NEXT_PUBLIC_MQTT_BROKERS=ws://127.0.0.1:9001` (comma-separated
for several).

| Script | What it does |
|---|---|
| `npm test` | Unit tests. Rules engine: the required cases, plus full simulated matches for 2–6 players. Online protocol: join, hidden hands, forged moves, timeouts, reconnects, host reload. |
| `npm run typecheck` | `next typegen` + `tsc --noEmit` |
| `npm run lint` | ESLint |
| `npm run build` | Static site in `out/` |

```
lib/engine/        pure rules: cards, melds, scoring, turns, rounds, match (+ tests)
lib/net/           online play: MQTT bus, encryption, host controller, player controller (+ tests)
lib/client/        browser glue: device identity, saved host game, hand order, event log
lib/i18n/sq.ts     every user-facing string (Albanian)
components/        Landing, RoomScreen, lobby/, game/ (table, hand, melds, modals)
app/               /  and  /room?c=CODE
```

---

## Rules implemented

- 2 decks + 4 jokers (108 cards; `deckCount`/`jokerCount` in `lib/engine/config.ts`). 14 cards each,
  15 for the starter, whose first turn is discard-only. The starter rotates clockwise each round.
- Points: 2–9 face value; 10/J/Q/K/A = 10; a joker left in hand = 25. Ace low in A-2-3 (1 point),
  high in Q-K-A (10). No wrap-around.
- Runs: 3+ consecutive cards of one suit. Sets: 3–4 cards of one rank in different suits (no
  duplicate cards). A joker takes the value of the card it replaces.
- Opening: the first needs ≥ 51; everyone after needs ≥ the round's first opening + 1 (`nextThreshold` in
  config). Later, bigger openings don't raise it further.
- Joker swap: once opened, a player holding the natural card a table joker stands for may put it in the
  joker's place and take the joker into their hand.
- Taking the discard requires having opened, or opening in that same turn with that card.
- Closing: −50; Han (open and close in the same turn, using only your own melds) −100 with losers
  doubled. Laying off on (or swapping a joker from) another player's meld that turn makes it a normal
  −50 close. Closing by discarding a joker −150. Unopened losers pay 100; opened losers pay their hand.
- Rounds = 2 × players. Lowest total wins.

### Defaults chosen for ambiguous rules
1. The starter may open, meld, or even close (Han) on their discard-only first turn.
2. Threshold = the round's first opening's actual value + 1, for everyone else. It resets to 51 each round.
3. An unopened player takes the discard with one atomic *take & open* action. The card must be in
   the opening melds.
4. A card taken from the pile is yours: you may discard any card afterwards, that one included.
5. A meld needs ≥ 2 natural cards. Sets max 4 including jokers. A table joker can only leave
   by a swap: in a run it stands for the card at its position; in a set, for any missing suit.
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
16. Players who join after the start watch as spectators. A disconnected player keeps their seat
    and their turns time out.
