# rsl_booker

Zero-dependency Node.js script that books a table at **Highett RSL** (Bistro area) by
replaying the Obee booking widget's HTTP flow. No Puppeteer/Playwright, no headless
browser — it just posts form data the same way the browser does, with a minimal cookie jar
to keep the widget's server-side session consistent.

The flow being replayed (captured in `api-summary.json`):

1. Warm-up AJAX calls (`ajaxGetDates` / `ajaxMultiSessionAvailSittings` / `ajaxOpenHours`) to
   establish a session.
2. `POST ajax/ajaxGet_suggestions.php` — probe alternative suggestions for the requested slot.
3. `POST /highettrslclub/` — step 1 form (area / date / time / size) to obtain hidden session
   fields (`b_made`, `server_time`, `server_date`, `b_code`).
4. `POST ajax/ajaxStep2.php` plus helper endpoints (`ajaxPromosRequired`, `ajaxGetBsize`) to
   advance the widget session.
5. `POST /highettrslclub/` — confirm form with guest name/email, then parse the response for a
   confirmation banner.

## Requirements

- Node.js 20+ (uses native `fetch` and `Headers.prototype.getSetCookie()`).
- No `npm install` step — there are no runtime dependencies.

## Usage

```
node book-table.mjs 

```

Details of booking are hard coded (ish)

1. booking date is the next friday yyy-mm-dd
2. booking time is 19:30
3. email address is karen.lane@gmail.com
4. number of people is 2.



  <!-- ... existing code ... -->
<!-- In the "Layout" section, replace the existing Dockerfile bullet with: -->
- `Dockerfile` — production image: non-root user, no dependency install step.
- `.dockerignore` — keeps `.git/`, `api-summary.json`, and `dump/` out of the build context.
<!-- ... existing code ... -->

<!-- Insert a new "## Docker" section immediately before "## Notes and edge cases" -->
## Docker

The runtime image needs no `npm install` (there are no dependencies), so the build is a single
`COPY` plus `ca-certificates` for outbound TLS. The script runs as the unprivileged `nodeapp`
user (uid `10001`), and `book-table.mjs` is the `ENTRYPOINT`, so CLI flags pass straight through.

### Build

Run from the repo root — the Dockerfile expects `book-table.mjs` at the top of the build context.

```shell
cd /Users/tim/_git/rsl_booker
docker build -t rsl-booker .
```
