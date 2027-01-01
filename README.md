# Photo Collage

One QR code per wedding. Guests scan, take a photo, and it joins the couple's collage. No app, no sign-up.

| Page | Who |
| --- | --- |
| `/e/<code>` | Guests, from the QR code |
| `/login` | Couples: photos, QR card, collage maker, live wall, settings |
| `/admin` | You: create logins, storage limits, pause, download, delete |
| `/wall/<id>` | Full-screen live wall for a projector (double-click for full screen) |

`/pg/login` and `/pg/admin` work too.

## Run

Needs PostgreSQL 16+ and a `.env` (see `.env.example`). Tables are created on start.

```sh
npm install && npm --prefix web install && npm --prefix web run build
node --env-file=.env server/index.js
```

Tests: `DATABASE_URL=postgresql://.../something_test npm test` (wipes that database). In `web/`, `npm run build && npm run test:browser` drives the real pages (also needs a throwaway database).

## Deploy

Every push to `main` runs the tests and publishes `ghcr.io/bavi2005/photo-collage`. On the server:

```sh
cd ~/photo-collage && docker compose pull photo-collage && docker compose up -d
```

`deploy/` holds the compose file and gateway config used there. Photos live in the `edge_photos` volume, and everything else is in PostgreSQL. Back up both.
