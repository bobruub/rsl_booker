/**
 * book-table.mjs
 *
 * Zero-dependency Node.js script that books a table at Highett RSL (Bistro
 * area) via the Obee booking widget, replaying the flow captured in
 * api-summary.json:
 *
 *   1. Warm-up AJAX calls (ajaxGetDates / sittings / open hours) to establish a session
 *   2. POST ajax/ajaxGet_suggestions.php   - probe suggestions for the slot
 *   3. POST /highettrslclub/ (step 1 form) - pick date/time/size, get session fields
 *   4. POST ajax/ajaxStep2.php (+ helper endpoints) - advance the widget session
 *   5. POST /highettrslclub/ (confirm form) - submit name/email, get confirmation
 *
 * Debugging: run with DUMP_RESPONSES=1 to write every response to ./dump/.
 *
 * Native fetch does not persist cookies, so a minimal cookie jar is used.
 *
 * Usage:
 *   node book-table.mjs --date 2026-12-11 --time 19:30 --size 2 \
 *     --name Karen --surname Lane --mobile 0425707616 --email you@example.com
 *
 * Defaults for guest details can also be set via env vars:
 *   OBEE_NAME, OBEE_SURNAME, OBEE_MOBILE, OBEE_EMAIL
 */

import fs from "node:fs";

const BASE_URL = "https://obee.com.au/highettrslclub";
const USER_AGENT =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 " +
  "(KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";

// Set DUMP_RESPONSES=1 to write every response to dump/<step>.html for debugging.
const DUMP = process.env.DUMP_RESPONSES === "1";

const FRIDAY = 5; // Date.getDay(): 0=Sun ... 5=Fri, 6=Sat
function pad2(n) {
    return String(n).padStart(2, '0');
  }
  
  /**
   * Format a local-time Date as YYYY-MM-DD.
   * Uses getFullYear/getMonth/getDate (not toISOString) so the printed day
   * matches the machine's zone instead of UTC.
   *
   * @param {Date} date
   * @returns {string}
   */
  export function formatYmd(date) {
    return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
  }
  
  /**
   * @param {Date} [from]
   * @param {{ inclusive?: boolean }} [options] inclusive=true -> if today is
   *        Friday, return today. Default: strictly the following Friday.
   * @returns {string} YYYY-MM-DD
   */
  export function nextFridayYmd(from = new Date(), options = {}) {
    let inclusive = false;
    if (options && options.inclusive === true) {
      inclusive = true;
    }
       
  // Normalize to local midnight so day arithmetic can't land on the wrong day.
  const date = new Date(from.getFullYear(), from.getMonth(), from.getDate());
  let delta = (FRIDAY - date.getDay() + 7) % 7;

  if (delta === 0) {
    if (inclusive) {
      delta = 0;
    } else {
      delta = 7;
    }
  }

  date.setDate(date.getDate() + delta);
  return formatYmd(date);
}


/**
 * Date of the next Friday strictly after `from` (today's Friday -> next week).
 *
 * Built from local calendar components rather than by adding milliseconds,
 * so month/year rollover is handled by Date itself and DST offsets can't
 * push the result into the wrong calendar day.
 *
 * @param {Date} [from]
 * @returns {Date} local-midnight Date on that Friday
 */
export function nextFriday(from = new Date()) {
    const date = new Date(from.getFullYear(), from.getMonth(), from.getDate());
    const delta = (FRIDAY - date.getDay() + 7) % 7;
  
    if (delta === 0) {
      // Today is Friday; "following" means the next week's.
      date.setDate(date.getDate() + 7);
    } else {
      date.setDate(date.getDate() + delta);
    }
  
    return date;
  }
  

// ---------------------------------------------------------------------------
// Config & CLI
// ---------------------------------------------------------------------------

function parseArgs(argv) {
  const config = {
    date: null, // YYYY-MM-DD
    time: null, // HH:mm (24h)
    size: 2,
    area: 1, // Bistro
    name: process.env.OBEE_NAME || "Karen",
    surname: process.env.OBEE_SURNAME || "Lane",
    mobile: process.env.OBEE_MOBILE || "0425707616",
    email: process.env.OBEE_EMAIL || "karen.lane@gmail.com",
    comments: "",
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    let key = null;
    let value = null;

    if (!arg.startsWith("--")) {
      continue;
    }

    const eq = arg.indexOf("=");
    if (eq !== -1) {
      key = arg.slice(2, eq);
      value = arg.slice(eq + 1);
    } else {
      key = arg.slice(2);
      if (i + 1 < argv.length) {
        value = argv[i + 1];
        i++;
      }
    }

    config.date = nextFridayYmd();
    config.time = "19:30";
    config.size = "2";

    switch (key) {
      case "date":
        config.date = value;
        break;
      case "time":
        config.time = value;
        break;
      case "size":
        config.size = Number(value);
        break;
      case "area":
        config.area = Number(value);
        break;
      case "name":
        config.name = value;
        break;
      case "surname":
        config.surname = value;
        break;
      case "mobile":
        config.mobile = value;
        break;
      case "email":
        config.email = value;
        break;
      case "comments":
        config.comments = value;
        break;
      default:
        throw new Error(`Unknown option: --${key}`);
    }
  }

  validateConfig(config);
  return config;
}

function validateConfig(config) {
  if (!config.date || !/^\d{4}-\d{2}-\d{2}$/.test(config.date)) {
    throw new Error("--date is required and must be YYYY-MM-DD");
  }
  if (!config.time || !/^\d{2}:\d{2}$/.test(config.time)) {
    throw new Error("--time is required and must be HH:mm (24h)");
  }
  if (!Number.isInteger(config.size) || config.size < 1 || config.size > 15) {
    throw new Error("--size must be an integer between 1 and 15");
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(config.email)) {
    throw new Error("--email must be a valid email address");
  }
  if (!/^[+\d][\d\s-]{7,14}$/.test(config.mobile)) {
    throw new Error("--mobile must be a plausible phone number");
  }
}

// ---------------------------------------------------------------------------
// HTTP client with a minimal cookie jar
// ---------------------------------------------------------------------------

class HttpClient {
  constructor() {
    this.cookies = new Map();
  }

  cookieHeader() {
    const pairs = [];
    for (const [name, value] of this.cookies) {
      pairs.push(`${name}=${value}`);
    }
    if (pairs.length === 0) {
      return {};
    }
    return { cookie: pairs.join("; ") };
  }

  absorbCookies(response) {
    let raw = [];
    if (typeof response.headers.getSetCookie === "function") {
      raw = response.headers.getSetCookie();
    }
    for (const cookie of raw) {
      const first = cookie.split(";")[0];
      const eq = first.indexOf("=");
      if (eq === -1) {
        continue;
      }
      const name = first.slice(0, eq).trim();
      const value = first.slice(eq + 1).trim();
      if (value === "") {
        this.cookies.delete(name);
      } else {
        this.cookies.set(name, value);
      }
    }
  }

  headers(extra) {
    return {
      "user-agent": USER_AGENT,
      origin: "https://obee.com.au",
      referer: `${BASE_URL}/`,
      ...this.cookieHeader(),
      ...extra,
    };
  }

  async postForm(url, fields, label = "post") {
    const body = new URLSearchParams(fields).toString();
    const response = await fetch(url, {
      method: "POST",
      headers: this.headers({
        "content-type": "application/x-www-form-urlencoded",
        "x-requested-with": "XMLHttpRequest",
      }),
      body,
    });
    if (!response.ok) {
      throw new Error(`POST ${url} failed: ${response.status} ${response.statusText}`);
    }
    this.absorbCookies(response);
    const text = await response.text();
    dumpResponse(label, text);
    return text;
  }

  async getPage(label = "page") {
    const response = await fetch(`${BASE_URL}/`, {
      headers: this.headers({ accept: "text/html" }),
    });
    if (!response.ok) {
      throw new Error(`GET ${BASE_URL}/ failed: ${response.status} ${response.statusText}`);
    }
    this.absorbCookies(response);
    const text = await response.text();
    dumpResponse(label, text);
    return text;
  }
}

function dumpResponse(label, text) {
  if (!DUMP) {
    return;
  }
  fs.mkdirSync("dump", { recursive: true });
  fs.writeFileSync(`dump/${label}.html`, text);
}

// ---------------------------------------------------------------------------
// HTML helpers (regex-based; avoids pulling in a parser dependency)
// ---------------------------------------------------------------------------

/** Extract an input's value by name, handling both attribute orders. */
function extractInputValue(html, name) {
  const patterns = [
    new RegExp(`name=["']${name}["'][^>]*value=["']([^"']*)["']`, "i"),
    new RegExp(`value=["']([^"']*)["'][^>]*name=["']${name}["']`, "i"),
  ];
  for (const pattern of patterns) {
    const match = html.match(pattern);
    if (match) {
      return match[1];
    }
  }
  return null;
}

/** Pull the hidden session fields the confirm form echoes back. */
function extractSessionFields(html) {
  return {
    bMade: extractInputValue(html, "b_made"),
    serverTime: extractInputValue(html, "server_time"),
    serverDate: extractInputValue(html, "server_date"),
    bCode: extractInputValue(html, "b_code"),
  };
}

/**
 * Detect a genuine booking failure in the returned HTML.
 *
 * Kept intentionally narrow: the page embeds jQuery library code whose
 * internal error strings (e.g. "Invalid attempt to iterate non-iterable
 * instance") would produce false positives with loose keywords like
 * "invalid". Only phrases that are unambiguous booking rejections match.
 */
function findPageError(html) {
  const patterns = [
    /fully\s+booked/i,
    /no\s+longer\s+(?:available|take)/i,
    /already\s+(?:booked|taken)/i,
    /sorry[,.][^<]{0,120}(?:book|reserv)/i,
    /(?:booking|session)\s+(?:expired|has\s+expired)/i,
  ];
  for (const pattern of patterns) {
    const match = html.match(pattern);
    if (match) {
      return match[0].trim();
    }
  }
  return null;
}

/** Detect confirmation keywords in the final response. */
function detectConfirmation(html) {
  const patterns = [
    /(?:your (?:booking|table|reservation)[^<]{0,80}(?:confirmed|booked))[^<]*/i,
    /(?:confirmation|reference|booking)\s*(?:number|#|code)[:\s]*([A-Za-z0-9-]+)/i,
    /thank you[^<]{0,120}/i,
  ];
  for (const pattern of patterns) {
    const match = html.match(pattern);
    if (match) {
      return match[0].trim();
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// Booking flow
// ---------------------------------------------------------------------------

async function warmUpSession(client, config) {
  // Mirror the captured flow's initial calls so the server-side session
  // (and any cookies) is established before the booking POSTs.
  const [year, month] = config.date.split("-");
  await client.postForm(`${BASE_URL}/ajax/ajaxGetDates.php`, {
    date: config.date,
    admin: 0,
  }, "warm-getdates");
  await client.postForm(`${BASE_URL}/ajax/ajaxMultiSessionAvailSittings.php`, {
    area_id: config.area,
    starttime: "00:00:00",
    endttime: "23:59:59",
    month,
    year,
  }, "warm-sittings");
  await client.postForm(`${BASE_URL}/ajax/ajaxOpenHours.php`, {
    date: config.date,
  }, "warm-openhours");
}

async function probeSuggestions(client, config) {
  console.log(`Checking suggestions for ${config.date} at ${config.time}...`);
  const body = await client.postForm(`${BASE_URL}/ajax/ajaxGet_suggestions.php`, {
    area_id: config.area,
    date: config.date,
    time: config.time,
    bsize: config.size,
    length: 1440,
  }, "suggestions");
  if (body.trim() === "") {
    console.warn("Warning: suggestions endpoint returned an empty payload.");
  }
}

async function step1SelectSlot(client, config) {
  console.log("Submitting step 1 (area/date/time/size)...");
  const html = await client.postForm(`${BASE_URL}/`, {
    show_wl: "false",
    wl_label: "Join Waiting List",
    bsize: config.size,
    date: config.date,
    time: config.time,
    step1Submitform: "Continue",
  }, "step1");

  const error = findPageError(html);
  if (error) {
    throw new Error(`Step 1 rejected: ${error}`);
  }

  const session = extractSessionFields(html);
  if (!session.bMade || !session.serverTime) {
    console.warn(
      "Warning: b_made/server_time not found in the step-1 page; " +
        "falling back to values scraped from the page if present later."
    );
  }
  return session;
}

async function step2AdvanceSession(client, config, session) {
  console.log("Advancing to the details step...");
  // These mirror the captured browser flow; they keep the widget's server-side
  // session state consistent before the final confirm POST.
  if (session.bCode) {
    await client.postForm(`${BASE_URL}/ajax/ajaxStep2.php`, { b_code: session.bCode }, "step2");
  }
  await client.postForm(`${BASE_URL}/ajax/ajaxPromosRequired.php`, {}, "promos");
  await client.postForm(`${BASE_URL}/ajax/ajaxGetBsize.php`, {}, "bsize");

  return {
    b_made: session.bMade,
    server_time: session.serverTime,
    server_date: session.serverDate || config.date,
    b_code: session.bCode || "",
    area: config.area,
    area_name: "Bistro",
    single_area_res: "1",
  };
}

async function confirmBooking(client, config, session) {
  console.log("Confirming booking...");
  const fields = {
    ...session,
    date: config.date,
    time: config.time,
    bsize: config.size,
    waitlist: "",
    agree_tacs: "",
    show_wl: "false",
    section: "",
    session_expire_message_shown: "0",
    name: config.name,
    surname: config.surname,
    mobile: config.mobile,
    "step2-email": config.email,
    landline: "",
    promo_code: "",
    comments: config.comments,
    submitform: "Confirm",
  };

  const html = await client.postForm(`${BASE_URL}/`, fields, "confirm");

  const error = findPageError(html);
  if (error) {
    throw new Error(`Confirmation rejected: ${error}`);
  }

  return detectConfirmation(html);
}

async function bookTable(config) {
  const client = new HttpClient();

  if (DUMP) {
    console.log("DUMP_RESPONSES=1: writing response snapshots to ./dump/");
  }

  await warmUpSession(client, config);
  await probeSuggestions(client, config);
  const session = await step1SelectSlot(client, config);
  const details = await step2AdvanceSession(client, config, session);
  const confirmation = await confirmBooking(client, config, details);

  console.log("");
  console.log("=== Result ===");
  console.log(`Requested: ${config.size}p, ${config.date} ${config.time}, area ${config.area}`);
  console.log(`Guest: ${config.name} ${config.surname} <${config.email}>`);
  if (confirmation) {
    console.log(`Confirmation: ${confirmation}`);
  } else {
    console.warn(
      "Warning: no explicit confirmation banner found in the response. " +
        "Check the venue site or your email to verify the booking went through."
    );
  }

}

// ---------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------

try {
  const config = parseArgs(process.argv.slice(2));
  while(true) {
    await bookTable(config);
    await sleep(7 * 24 * 60 * 60 * 1000, { signal: ac.signal });
  }

} catch (err) {
  console.error(`Error: ${err.message}`);
  process.exitCode = 1;
}