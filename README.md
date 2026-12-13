# Avengers Doomsday: setup guide

You do not need to paste any code into the project files. They are ready.
You only paste two things: the SQL (into Supabase) and your two keys (into `.env`).

## What is in the folder

| File | What it does |
| --- | --- |
| `server.js` | Web server, rooms, exit and rejoin |
| `game.js` | All game rules (auction, battle, re-buy) |
| `db.js` | Talks to Supabase |
| `supabase.sql` | Every SQL command, in one file |
| `heroes.json` | Backup fighter list, used only when Supabase is not set up |
| `public/` | The website: `index.html`, `style.css`, `app.js` |
| `.env.example` | Template for your keys |

## Step 1: Install Node.js

Download Node.js **22 or newer** (the LTS version) from https://nodejs.org and install it.
Check it in a terminal: `node -v`

## Step 2: Set up Supabase

1. Go to https://supabase.com, sign in, and create a **New project**. Wait until it is ready.
2. In the left menu open **SQL Editor**, then **New query**.
3. Open `supabase.sql`, copy **all of it**, paste it in, and press **Run**.
   You should see "Success". In **Table Editor**, `heroes` now has 26 rows.

## Step 3: Get your two keys

- **Project URL**: press **Connect** at the top of the dashboard. It looks like `https://abcd1234.supabase.co`
- **Secret key**: **Settings > API Keys**. It starts with `sb_secret_`. Create one if there is none.

Use the **secret** key, not the publishable one. Never share it or put it inside `public/`.

## Step 4: Create the .env file

In the project folder, copy `.env.example`, rename the copy to `.env`, and fill it in:

```
SUPABASE_URL=https://your-project.supabase.co
SUPABASE_SECRET_KEY=sb_secret_your_key_here
PORT=3000
```

## Step 5: Run it

Open a terminal inside the project folder:

```
npm install
npm start
```

You should see `Supabase connected. 26 fighters`. Open http://localhost:3000

To test alone, open a second browser tab, or add computer players in the lobby.
Friends on the same Wi-Fi can use `http://YOUR-COMPUTER-IP:3000`
(find the IP with `ipconfig` on Windows or `ifconfig` on Mac).

## Step 6: Put it online for friends anywhere (Render)

1. Put the folder in a GitHub repository. `.env` and `node_modules` are skipped automatically
   if you use GitHub Desktop or `git`. If you upload through the website, do **not** upload them.
2. On https://render.com choose **New > Web Service** and pick the repository.
3. Set **Build Command** to `npm install`, **Start Command** to `npm start`, and pick the Free plan.
4. Under **Environment**, add `SUPABASE_URL` and `SUPABASE_SECRET_KEY`. Do not add `PORT`.
5. Deploy, then send friends the link Render gives you.

A free Render service sleeps after 15 minutes without traffic and takes about a minute to wake.

## How rooms work

- **Create room** gives a code like `DOOM-7KQ2`. Friends type their name and the code, then **Join room**.
- Up to 6 players. The host starts the game.
- **Exit room**, a closed tab or a lost connection keeps your seat once the game has started.
  Join again with the same code and name. You watch until the next lot or round.
  A quick page refresh (under 8 seconds) costs no turn.
- While you are away the game picks your fighter for you and does not bid for you.
- If everyone leaves, the game pauses. Empty rooms are deleted after 2 hours.

## Changing fighters

In Supabase, open **Table Editor > heroes** and edit prices or stats. For portraits, put a full
image link in `image_url`. Restart the server afterwards. Running `supabase.sql` again resets stats.

## If something goes wrong

| Message | Fix |
| --- | --- |
| `Could not start: ... heroes ...` | Step 2 was skipped. Run `supabase.sql`. |
| `Invalid API key` or `permission denied` | Use the `sb_secret_` key and check there are no spaces. |
| `No Supabase keys in .env` | The file must be named `.env`, not `.env.txt`. |
| `Node.js ... WebSocket` error | Update Node.js to version 22 or newer. |
