# SECRET — Anonymous Community Platform (Render/Vercel)

**Your Secret. Your Identity. Your Freedom.**

Guest-only anonymous community platform: communities (s/<name>), posts,
upvote/downvote scoring, Hot/New/Top/Rising feeds, comments, community
polls and a clearly-labeled AI Post Helper. No login, no signup, no fake
posts, no fake engagement. Stored category values are legacy/internal and
display-mapped to neutral community names so older posts keep working.

## Architecture

- `public/` — static frontend (vanilla JS SPA, hash routing, mobile-first,
  bottom nav on phones, dark discussion-first theme). Assets are
  cache-busted with `?v=` — bump the version in `public/index.html` on
  every `app.js`/`styles.css` release.
- `api/[...slug].js` — one Vercel serverless function; all logic lives in
  `lib/handler.js`.
- `lib/store.js` — data layer.
  - `DATABASE_URL` set → Postgres (Neon works). Tables are auto-created
    (`guests`, `confessions`, `reactions`, `comments`, `comment_reactions`,
    `polls`, `poll_options`, `poll_votes`, `saved_posts`, `notifications`,
    `reports`, `blocked_users`, `moderation_logs`, `appeals`, `votes`,
    `comment_votes`,
    `rate_events`, `site_settings`, `categories`), each
    `(id TEXT PK, data JSONB)`. Requests run in a transaction under an
    advisory lock and write back only changed collections — simple and
    safe at launch scale; move hot collections to typed columns as
    traffic grows.
  - `DATABASE_URL` unset → in-memory store, **only** for local tests.
    `/api/health` reports `db: "memory"` honestly. In production you must
    set `DATABASE_URL` or data resets on cold starts.
- `server.js` — local dev server only (static + API). Not used on Vercel.
- Only dependency: `pg`.

## Environment variables (Vercel → Project → Settings → Environment Variables)

| Name | Purpose |
|---|---|
| `DATABASE_URL` | Postgres connection string (Neon). Required in production. |
| `SESSION_SECRET` | Long random string; HMAC-signs guest tokens. Required in production. |
| `ADMIN_SETUP_CODE` | One-time code to claim admin. Set before first deploy, claim, then it can stay — after the claim it no longer grants admin to anyone. |

Never commit real values. `.env.example` lists names only.

## Neon setup (free)

1. Create a project at neon.tech (or via Vercel → Storage → Neon).
2. Copy the pooled connection string.
3. Set it as `DATABASE_URL` in Vercel. Tables auto-create on first request.
4. Verify after deploy: `GET /api/health` must return `db: "postgres"`.

## Deploy to Vercel

Option A — GitHub: push this folder to a repo, import it in Vercel
(framework preset: **Other**, no build command, output = default).
Set the three env vars, deploy.

Option B — CLI: `npm i -g vercel && vercel --prod` from this folder
(set env vars in the dashboard first or via `vercel env add`).

`vercel.json` handles SPA rewrites (deep links like `/#/post/S-XXXXXX`
work), security headers (CSP, nosniff, frame denial, referrer policy)
and no-store caching for `/api/*`.

## Claim admin (do this first, before sharing the link)

1. Open the deployed site once (creates your guest identity).
2. Go to **Admin** (footer link) and enter the `ADMIN_SETUP_CODE`.
3. Your guest becomes the only admin. The code can no longer grant admin
   to anyone else, and the admin URL alone gives no access.
4. Save your guest code from **Settings** — it restores your admin guest
   on another device. Anyone with that code becomes you; keep it private.

## Features

- Guest-only identity (browser localStorage), guest code copy/restore,
  start-fresh. Per-post random aliases; private identity never exposed.
- Confessions: 11 categories, mood, tags, compressed image upload
  (JPG/PNG/WebP, canvas-compressed, strict size cap), unique public ID,
  edit/delete own, share deep links.
- 6 reactions (one per guest, changeable), nested anonymous comments
  with comment reactions, report/block, delete own.
- Crush Zone (featured by real engagement + love polls), Secret Polls
  (expiry, one vote per guest, result bars, trending), Trending score
  (reactions + comments + recency, reported posts penalized), Search
  with Latest/Trending/Most Discussed/Most Loved.
- AI Assistant: clearly labeled, on-device template help (title ideas,
  polish, supportive replies, safety check). No external AI key, never
  poses as human, never invents confessions.
- Dashboard (my secrets, saved, my polls, blocked, appeals),
  notifications (comments/replies/reactions/poll results/moderation).
- Moderation: report queues, auto-hold for phone/email/contact details,
  duplicate-post detection, per-guest rate limits, suspend/unsuspend,
  appeals, moderation log, self-harm supportive guidance.
- Admin: real stats, held queue, reports, content/poll/guest/category/
  site-settings management. About, Privacy, Terms, Community Guidelines.

## Security checklist

- [x] No login/signup endpoints at all (they return 404)
- [x] Guest code stored only as SHA-256 hash; tokens HMAC-signed
- [x] All user text escaped in the frontend (no raw `innerHTML` of user data)
- [x] Input validation + length caps; image type/size validated both sides
- [x] Parameterized SQL only; no secrets in frontend code
- [x] Security headers + CSP via `vercel.json`; API responses no-store
- [x] Rate limiting per guest (posts, comments, reactions, reports, AI, admin claim)
- [ ] Set strong `SESSION_SECRET` + `ADMIN_SETUP_CODE` in Vercel (deploy step)
- [ ] Claim admin before sharing the public link (deploy step)
- [ ] Confirm `/api/health` shows `db: "postgres"` after deploy

## Local run & tests

```bash
npm install
npm run dev        # http://localhost:4173 (in-memory DB)
npm test           # 55-check smoke suite against a local server
```

Smoke suite covers: health, absence of auth routes, guest create/restore
(invalid code rejected), confession publish/public ID/identity hiding,
duplicate-post block, reaction change without duplicates, nested
comments, poll vote + duplicate-vote block, search, trending, phone
auto-hold, report/save/notifications, AI titles + safety, block/unblock,
admin claim (wrong code, one-time claim, second claim denied), stats,
approve/remove content, suspend/appeal/unsuspend, edit/delete ownership.

The Postgres path was additionally exercised locally against an
in-memory Postgres emulation (pg-mem, not shipped): health, guest,
post, feed, reaction persistence all passed. Real Neon verification
happens after deploy via `/api/health`.
