# Godsforge Online

An online version of your dice-and-card game. You can play with 2–4 friends, each in their own browser. The server enforces every rule: dice, costs, Veilstones, Reveal effects, attacks and eliminations. Nobody has to track anything by hand.

## How a game works

1. One person opens the site, types their name and clicks **Create a new game**. They get a 4-letter code.
2. Everyone else opens the same site, enters the code (or uses the **Copy invite link** button) and joins.
3. In the lobby, the host can **kick** a player (they can rejoin with the code if you let them) and change everyone's **starting life** by typing any number from 1 to 100 (or clicking "Use standard"). The default is standard: 30 for 2 players, 25 for 3, 20 for 4. Life can't go above 30, or above the starting life if that's higher.
4. The host can also turn on a **turn timer**, from 0:30 to 5:00 in 15-second steps. Every decision then gets its own countdown, and if time runs out the game chooses for that player:
   - **Forge Roll:** the cards they had selected are crafted if they can afford them; otherwise they take 4 Veilstones.
   - **Everything else:** discards are skipped, no empowers or sacrifices are made, optional destroys are skipped, and required picks (like Doppelganger's copy) take the first option.
   - Each time-out is noted in the game log. If you Unready, you keep your remaining time, but always get at least 15 seconds to choose again.
5. The host clicks **Start game**. Seats are shuffled, and each player attacks the next player in seat order. The screen shows who attacks whom.

During the game:

- **Upkeep:** you draw up to your hand size first, then choose 0–2 cards to discard, then draw back up. In the first round there's an extra step before that: you can throw back any cards with a Godstone or Veilstone cost and draw replacements, once. Each player moves on to their own Forge Roll as soon as they finish Upkeep, without waiting for anyone else.
- **Ready / Unready:** once you lock in your Forge Roll choice or your attack choices, you can click **Unready** to change them until everyone is ready. When someone readies up, a "*Name* is ready" message flashes for a second on the screen of anyone who isn't ready yet.
- **Forge Roll:** click a die to re-roll it (two re-rolls). Then click the cards you want to craft. The game works out the best way to pay automatically. It uses Etherium, Veilstone shifts, Jade Clover, Veil Harp and Philosopher's Stone, and collects Veilstones from leftover dice. Each die shows the job it's doing.
- **Game log:** shows everything that happens, including what each player paid Veilstones for (e.g. "Bob pays 3 Veilstones: 2 Veilstones on Oakenshield for +4 prevention; 1 Veilstone on Regeneration Orb for +2 life") and what each sacrifice was for.
- **Attack:** first you choose your attack options. Then you see exactly what damage is coming at you, with a preview of your resulting life, before you choose prevention empowers or sacrifices.
- If someone's browser closes, they can reopen the link and they're right back in. Their seat is remembered in that browser.
- The **Fix table** button lets the host correct a life or Veilstone total. Every fix is written to the log. The host can also concede on behalf of a player who left for good.
- **End room** (host only) gives two options. **Start a new room with everyone** moves all players into a fresh lobby with a new code, keeping the settings. **Close the room for everyone** sends everyone back to the title screen. At the end of a game, the host can also pick **Rematch** or **New room**.

## Do I need to host it? Yes — pick one option

The game needs a small server running somewhere that everyone can reach. There are two easy ways to do that.

### Option A — free cloud hosting (recommended: friends can play any time, your computer can be off)

1. Make a free account at **github.com**. Create a new repository (e.g. `godforge`) and upload the *contents* of this folder (**Add file → Upload files**). Don't upload `node_modules` if you have it.
2. Make a free account at **render.com**. Choose **New → Web Service** and connect the GitHub repository.
3. Use these settings:
   - Runtime: **Node**
   - Build command: `npm install`
   - Start command: `npm start`
   - Instance type: **Free**
4. Click create. After a minute or two Render gives you an address like `https://godforge-xxxx.onrender.com`. Send that address to your friends.

Notes on the free tier: it goes to sleep after a while with no visitors, so the first visit can take about a minute to wake it up. Open the site a minute before game night. Games are kept in the server's memory, so a restart or redeploy ends any game in progress. Free-plan details can change; check Render's site.

### Option B — run it on your own computer

1. Install **Node.js** (the "LTS" version) from nodejs.org.
2. Open a terminal in this folder and run:
   ```
   npm install
   npm start
   ```
3. Open `http://localhost:3000`.
   - **Friends on the same Wi-Fi** can open `http://YOUR-COMPUTER'S-LOCAL-IP:3000` (e.g. `http://192.168.1.23:3000`).
   - **Friends elsewhere:** the easiest way is a free Cloudflare "quick tunnel". Install `cloudflared` (search "cloudflared download") and, while the game is running, open a second terminal and run:
     ```
     cloudflared tunnel --url http://localhost:3000
     ```
     It prints an address ending in `trycloudflare.com`. Send that to your friends. ngrok (`ngrok http 3000`) works the same way.
   - Your computer and both terminal windows must stay open for the whole game.

## Rulings built into the game

These follow the rulebook. Where it was silent or a card was hidden in the photos, these choices were made (several were confirmed by you):

- **Ruination:** at the end of the round, destroy two Creations.
- **Crystal Barrier:** prevents 15 damage.
- **Empowering spells:** Fireball, Earthquake and Elemental Storm can take at most 4 extra Veilstones, so Elemental Storm can go up to +10. Drain Life can take any number. Each one gives +1 life with no limit, but the attack bonus stops at +4.
- **Destroy effects are optional.** This covers Shatter, Nature's Revenge, Ruination, Banish and Topaz Basilisk. Spellbind is optional too.
- **The 7 extra endgame damage can't be prevented.** It applies to every remaining player in every Attack phase after the round of the first elimination.
- **The Veilstone supply is unlimited.**
- **Attack phase order:** everyone first makes their attack choices at once (Mischievous Imp mode, Weal or Woe, Divine Wrath's "pay 3 to hit all opponents", sacrificing Lightning Sword). Imp steals happen, Chaos Rings roll, then everyone sees their incoming damage and chooses prevention empowers, sacrifices and life empowers (Veil Harp, Regeneration Orb). It all resolves at once. This matches the rulebook's sacrifice example, where you know the damage before you sacrifice.
- **Playing more than one card:** select all the cards at once during the Forge Roll. Spawn of Flame, Channel Veilstones and Weal or Woe each allow one more paid card. Dimension Door makes up to two cards without Godstone costs free, and they can still be empowered. A card played for free by Winds of Fate can't be empowered. Its "play another card" text does nothing because the Forge Roll is over. If that card is Dimension Door, you pick up to two more cards from your hand to play free.
- **Upkeep order:** draw first, then discard 0–2, then draw back up. In the first round, the Godstone/Veilstone throw-back comes first and happens only once: replacements that also have those costs are kept.
- **Doppelganger:** you choose what to copy after all other cards are revealed, including Winds of Fate's free card. The copied Reveal effects then happen. It stays a copy until it leaves play.
- **Philosopher's Stone:** if you don't use it to set a die, you automatically get its Veilstone, including when you craft nothing.
- **Shadow Gorgon** blocks every life gain for the rest of the round it's revealed, including other Reveal effects that happen at the same moment.
- **Earthquake** gives the die penalty to whoever was targeting the caster that round, even if Winds of Fate reversed the direction.
- **Ties:** if everyone left dies at the same time, the player closest to zero wins. If that's still a tie, the game declares a tie and the host can start a rematch. The rulebook asks the tied players to play one more round.

## Editing cards

All card data (costs, attack, prevention, text) is in `public/shared/cards.js`. Card behaviour is in `server/engine.js`, which looks cards up by their `key`.

## Tests

`npm test` runs three checks: the cost checker against every example in the rulebook, 40+ card-effect checks, and hundreds of full simulated games with random bots.
