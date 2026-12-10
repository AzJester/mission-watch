# Mission Watch

A prototype situation dashboard organised by six mission areas. It shows a map, live panels and video for each area, and it draws only on public sources. Everyone signs in with a name, a password and a code from an authenticator app.

This is a prototype. It holds public information only. Do not put contract-sensitive, export-controlled or government-controlled information into it.

## What works today (phase 1)

| Mission area | State | What it shows |
|---|---|---|
| Space Warfighting | Live | Launch schedule and countdown, space weather scales and the K index, crewed-station ground tracks, newly catalogued objects, predicted close approaches |
| Exploration + Lunar Presence | Live | Deep Space Network contacts by complex, Moon and deep-space launches, mission events |
| Critical Infrastructure Resilience | Live | Severe weather alerts by county, power outages, river flooding, earthquakes, federal disaster declarations, drought, industrial control system advisories |
| Lifecycle Management + Cyber Warfare | Partly live | Vulnerabilities known to be exploited, industrial control system advisories |
| Layered Defense, Autonomous Warfare + Integrated Fires | Planned | Video only for now |
| Integrated Air + Missile Defense | Planned | Video only for now |

Every panel names its source and says when it was last updated. A panel whose source stops answering keeps its last good figures and says they are stale. The Data sources page lists every feed, its state and the terms it is published under. `SOURCES.md` has the same list with notes.

## Run it

Node.js 22 or newer.

```bash
npm install
npm run dev
```

The page is at `http://localhost:5173` and the server at `http://localhost:7860`. Without settings, the server makes up a key for the run and the built-in administrator is off, so set at least the two values below.

### Settings

| Name | Needed | Meaning |
|---|---|---|
| `SESSION_KEY` | In production | At least 32 random characters. Sessions, setup links and stored authenticator keys all derive from it. Changing it signs everyone out and voids invited accounts' authenticators. |
| `ADMIN_PASSWORD` | To have an administrator | At least 12 characters. Changing it signs the administrator out. |
| `ADMIN_USERNAME` | No | Defaults to `admin`. |
| `DATA_DIR` | No | Folder for the accounts file. Defaults to `./data`. |
| `DATA_PERSISTS` | No | Set to `false` on hosts that wipe the disk on restart, so the Accounts page can say so. |
| `SITE_URL` | No | The public address, used when the server prints a setup link. |
| `EIA_API_KEY` | No | Reserved for the grid panel, which is not built yet. |
| `PORT` | No | Defaults to `7860`. |

Keep these in the host's settings, never in the repository.

### Build and run for real

```bash
npm run build
```

```bash
npm start
```

Or build the container:

```bash
docker build -t mission-watch .
```

The server must sit behind HTTPS in production. Its cookies are marked Secure and browsers will not send them over plain HTTP.

## Signing in

There is no self sign-up.

**The administrator.** On each start the server prints a setup link in its log, good for 72 hours. Open it, enter the administrator password, scan the code with an authenticator app and type the six digits. Only someone who can read the host's log and also knows the password can do this. `npm run setup-link` prints the same kind of link from a checkout.

**Everyone else.** The administrator opens Accounts, creates the person and gets a setup link to pass on. The link works once and for 72 hours. The person chooses their own password and scans their own code. The administrator can issue a new link, disable or delete an account.

Sign-in details:

- Passwords are stored as scrypt hashes. Authenticator keys are stored encrypted.
- Codes are standard six-digit, 30-second codes (RFC 6238), so any authenticator app works. A code cannot be used twice.
- Five wrong passwords lock a name for 15 minutes. Five wrong codes end the attempt.
- A session lasts 12 hours.

### Known limits

- Invited accounts live in one file in `DATA_DIR`. On a host that wipes its disk on restart they are lost, and people must be invited again. The built-in administrator is not affected.
- The per-address sign-in limit trusts the first address in `X-Forwarded-For`, which a client behind a permissive proxy can set. The per-name lock does not depend on it.
- There is no password reset by email. The administrator issues a new setup link.

## Checks

```bash
npm test
```

```bash
npm run typecheck
```

The tests cover the feed parsers against saved samples of each source, the sign-in rules (including the published RFC 6238 test values) and the HTTP layer: what is public, what needs a session, cookies, and cross-site request refusal.

## Layout

```
server/     HTTP server, sign-in, feed collectors
  feeds/    one file per mission area; each feed is a fetch plus a pure parser
  auth/     passwords, authenticator codes, sessions, accounts
shared/     types and the mission-area list, used by both sides
web/        the page (React, MapLibre GL)
tests/      parser, sign-in and HTTP tests with saved source samples
scripts/    setup-link
```

Adding a feed: write a parser and a `FeedDefinition` under `server/feeds/`, add it to `server/feeds/registry.ts`, name it in the mission area's `feeds` list in `shared/sections.ts`, and give it a panel in `web/src/views/sections.tsx`. Before building on a source, check what it really records and how it is filtered or delayed, and say so in the panel.

## Video

The video panels embed YouTube live streams from the channels listed in `server/video.ts`. Nothing loads from YouTube until someone presses play. A channel that is not live, or that does not allow embedding, shows as unavailable; the panel links out to YouTube for that case.
