# Home poker table

Texas Hold'em for friends, with our house rules. Open the link, type a name, sit down. No accounts.

## Put it online (one-time, about 5 minutes, free)

1. Click this button: [![Deploy to Render](https://render.com/images/deploy-to-render-button.svg)](https://render.com/deploy?repo=https://github.com/evanhinetech/poker)
2. Sign up to Render with **"GitHub"** (no card needed for the free plan).
3. Give the service a name if asked, then press **Deploy Blueprint** / **Apply**.
4. After a couple of minutes Render shows a link like `https://home-poker-table.onrender.com`. That's your poker site.

Every time a change is merged into `main`, Render updates the site by itself.

**Free plan catch:** after 15 minutes with nobody playing, the server goes to sleep. The next person to open the link waits up to a minute while it wakes up. Tables are kept in memory, so they also reset when it sleeps or updates (everyone goes back to 100,000).

## Playing

1. Open your site and press **Start a new table**. You get a link like `.../t/K7QPX`.
2. Type your name and sit down. You're the dealer (first person seated).
3. Press **Copy invite link** and send it to your friends. They open it, type a name, and sit down.
4. Press **Deal next hand**. You can also set the blinds and add three computer players.

The game runs on the server, so it keeps going if the dealer closes their tab. If the dealer disappears, anyone seated can press **Take over dealing**. Each browser only ever gets its own two cards from the server; nobody can peek.

## Changing things

| What | Where |
|---|---|
| Chip colours and values, blinds, buy-in, starting stack (everyone starts with £100,000) | `CONFIG` at the top of `public/engine.js` |
| Betting rules, hand ranking, computer players | `public/engine.js` |
| Table colours | `--felt`, `--rail`, `--brass` near the top of `public/index.html` |
| Turn timer (10 s) | `TURN_SECONDS` in both `server.js` and `public/index.html` |
| Rules text shown in the Rules box | search for `$('rules').innerHTML` in `public/index.html` |

You can edit files right on github.com (pencil icon). Render redeploys when the change lands on `main`.

## Run it on your own computer

Install [Node.js](https://nodejs.org) 18 or newer, then:

```
npm install
npm start
```

and open http://localhost:3000. `npm test` plays three quick hands against the server to check nothing is broken.
