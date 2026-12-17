# PCB Factory

RSVP site for making circuit boards at Hack Club HQ. Visitors RSVP with their email; the page shows progress toward 300 RSVPs.

## Run locally

```sh
node server.js
```

Open http://localhost:3000. Without `AIRTABLE_PAT`, RSVPs are kept in memory and lost on restart.

## Environment

| Variable | Default | Purpose |
| --- | --- | --- |
| `AIRTABLE_PAT` | none | Airtable token with read and write access to the RSVP table |
| `AIRTABLE_BASE_ID` | `app3lGiYi7OSQKg4I` | FixHackClub base |
| `AIRTABLE_TABLE_ID` | `tblEFCpescJeqSCYn` | PCB Machine RSVPs table |
| `GOAL` | `300` | RSVPs needed to unlock |
| `PORT` | `3000` | Port the server listens on |
| `PUBLIC_URL` | from the request | Site address for link previews, e.g. `https://pcb.hackclub.com` |
| `RATE_LIMIT_PER_MINUTE` | `30` | RSVP attempts allowed per network per minute |

## API

- `GET /api/count` returns `{ count, goal }`, cached for 30 seconds.
- `POST /api/rsvp` with `{ "email": "..." }` saves one RSVP per email.
- `GET /healthz` returns `{ ok: true }`.

## Deploy

Built from the Dockerfile on Orchard, in the Clubs-Infra project. The container listens on port 3000.
