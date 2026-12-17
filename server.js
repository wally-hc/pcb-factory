import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";

const PORT = Number(process.env.PORT) || 3000;
const GOAL = Number(process.env.GOAL) || 300;
const AIRTABLE_PAT = process.env.AIRTABLE_PAT || "";
const AIRTABLE_BASE_ID = process.env.AIRTABLE_BASE_ID || "app3lGiYi7OSQKg4I";
const AIRTABLE_TABLE_ID = process.env.AIRTABLE_TABLE_ID || "tblEFCpescJeqSCYn";
const PUBLIC_URL = (process.env.PUBLIC_URL || "").replace(/\/+$/, "");
const COUNT_TTL_MS = 30_000;
const PUBLIC_DIR = join(fileURLToPath(new URL(".", import.meta.url)), "public");
const EMAIL_PATTERN = /^[^\s@"\\]+@[^\s@"'\\]+\.[^\s@"'\\]{2,}$/;
const RATE_LIMIT_PER_MINUTE = Number(process.env.RATE_LIMIT_PER_MINUTE) || 30;

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".mp4": "video/mp4",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".txt": "text/plain; charset=utf-8",
};

const memoryStore = new Set();
const useMemory = !AIRTABLE_PAT;
if (useMemory) console.warn("AIRTABLE_PAT is not set: RSVPs are kept in memory only.");

let cachedCount = null;
let cachedAt = 0;
let inflightCount = null;

const recentByIp = new Map();

function airtableUrl(params = "") {
  return `https://api.airtable.com/v0/${AIRTABLE_BASE_ID}/${AIRTABLE_TABLE_ID}${params}`;
}

async function airtable(path, init = {}) {
  const res = await fetch(airtableUrl(path), {
    ...init,
    headers: {
      Authorization: `Bearer ${AIRTABLE_PAT}`,
      "Content-Type": "application/json",
      ...init.headers,
    },
  });
  if (!res.ok) throw new Error(`Airtable ${res.status}: ${await res.text()}`);
  return res.json();
}

async function countFromAirtable() {
  let total = 0;
  let offset = "";
  do {
    const query = new URLSearchParams({ pageSize: "100", "fields[]": "Email" });
    if (offset) query.set("offset", offset);
    const data = await airtable(`?${query}`);
    total += data.records.length;
    offset = data.offset || "";
  } while (offset);
  return total;
}

async function getCount() {
  if (useMemory) return memoryStore.size;
  if (cachedCount !== null && Date.now() - cachedAt < COUNT_TTL_MS) return cachedCount;
  inflightCount ??= countFromAirtable()
    .then((n) => {
      cachedCount = n;
      cachedAt = Date.now();
      return n;
    })
    .finally(() => {
      inflightCount = null;
    });
  try {
    return await inflightCount;
  } catch (err) {
    if (cachedCount !== null) return cachedCount;
    throw err;
  }
}

async function emailExists(email) {
  if (useMemory) return memoryStore.has(email);
  const formula = `LOWER({Email})='${email.replace(/\\/g, "\\\\").replace(/'/g, "\\'")}'`;
  const query = new URLSearchParams({ filterByFormula: formula, maxRecords: "1", "fields[]": "Email" });
  const data = await airtable(`?${query}`);
  return data.records.length > 0;
}

async function saveRsvp(email) {
  if (useMemory) {
    memoryStore.add(email);
    return;
  }
  await airtable("", {
    method: "POST",
    body: JSON.stringify({
      records: [{ fields: { Email: email, "RSVPed At": new Date().toISOString() } }],
      typecast: true,
    }),
  });
  if (cachedCount !== null) cachedCount += 1;
}

function clientIp(req) {
  const forwarded = req.headers["x-forwarded-for"];
  if (typeof forwarded === "string" && forwarded) {
    const hops = forwarded.split(",").map((h) => h.trim()).filter(Boolean);
    if (hops.length) return hops[hops.length - 1];
  }
  return req.socket.remoteAddress || "unknown";
}

function rateLimited(ip) {
  const now = Date.now();
  const hits = (recentByIp.get(ip) || []).filter((t) => now - t < 60_000);
  hits.push(now);
  recentByIp.set(ip, hits);
  if (recentByIp.size > 10_000) recentByIp.clear();
  return hits.length > RATE_LIMIT_PER_MINUTE;
}

function normalizeEmail(raw) {
  const email = String(raw || "").trim().toLowerCase();
  const at = email.lastIndexOf("@");
  if (at < 1) return email;
  let local = email.slice(0, at).split("+")[0];
  let domain = email.slice(at + 1);
  if (domain === "googlemail.com") domain = "gmail.com";
  if (domain === "gmail.com") local = local.replace(/\./g, "");
  return local ? `${local}@${domain}` : email;
}

function sendJson(res, status, body) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
  res.end(JSON.stringify(body));
}

function sendPage(res, status, title, message) {
  res.writeHead(status, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
  res.end(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${title}</title><link rel="stylesheet" href="/styles.css"></head><body><main class="plain"><h1>${title}</h1><p>${message}</p><p><a href="/">Back to the page</a></p></main></body></html>`);
}

async function readBody(req, limit = 4096) {
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw Object.assign(new Error("too large"), { status: 413 });
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
}

const MESSAGES = {
  busy: "Too many tries from your network. Wait a minute and try again.",
  bad: "That doesn’t look like an email address.",
  broken: "Something went wrong sending that. Try again.",
  failed: "We couldn’t save your RSVP just now. Try again in a minute.",
};

async function handleRsvp(req, res) {
  const isForm = String(req.headers["content-type"] || "").includes("application/x-www-form-urlencoded");
  const reply = (status, body) => {
    if (!isForm) return sendJson(res, status, body);
    if (body.error) return sendPage(res, status, "That didn’t work", body.error);
    return sendPage(res, 200, body.already ? "You’re already on the list" : "You’re in!", `That’s ${body.count} of ${body.goal} RSVPs.`);
  };

  if (rateLimited(clientIp(req))) return reply(429, { error: MESSAGES.busy });

  let payload;
  try {
    const raw = await readBody(req);
    payload = isForm ? Object.fromEntries(new URLSearchParams(raw)) : JSON.parse(raw);
  } catch (err) {
    return reply(err.status || 400, { error: MESSAGES.broken });
  }

  if (payload.hp_x7) {
    console.warn("Honeypot field filled; RSVP not saved.");
    return reply(200, { ok: true, count: await getCount(), goal: GOAL });
  }

  const email = normalizeEmail(payload.email);
  if (!EMAIL_PATTERN.test(email) || email.length > 254) return reply(400, { error: MESSAGES.bad });

  try {
    const already = await emailExists(email);
    if (!already) await saveRsvp(email);
    return reply(200, { ok: true, already, count: await getCount(), goal: GOAL });
  } catch (err) {
    console.error(err);
    return reply(502, { error: MESSAGES.failed });
  }
}

function siteOrigin(req) {
  if (PUBLIC_URL) return PUBLIC_URL;
  const proto = String(req.headers["x-forwarded-proto"] || "http").split(",")[0].trim();
  const host = String(req.headers.host || "localhost").replace(/[^a-zA-Z0-9.:-]/g, "");
  return `${proto === "https" ? "https" : "http"}://${host}`;
}

async function serveStatic(req, res) {
  const url = new URL(req.url, "http://localhost");
  const pathname = decodeURIComponent(url.pathname).replace(/\/+$/, "") || "/";
  const path = pathname === "/" ? "/index.html" : extname(pathname) ? pathname : `${pathname}.html`;
  const filePath = normalize(join(PUBLIC_DIR, path));
  if (!filePath.startsWith(PUBLIC_DIR)) {
    res.writeHead(403);
    return res.end();
  }
  try {
    let data = await readFile(filePath);
    const type = MIME[extname(filePath)] || "application/octet-stream";
    const cache = type.startsWith("text/") ? "no-cache" : "public, max-age=86400";
    if (type.startsWith("text/html")) {
      data = Buffer.from(data.toString("utf8").replaceAll("{{origin}}", siteOrigin(req)));
    }
    const headers = { "Content-Type": type, "Cache-Control": cache, "Accept-Ranges": "bytes" };
    const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || "");
    if (range && (range[1] || range[2])) {
      const size = data.length;
      let start = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]));
      let end = range[1] && range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
      if (start > end || start >= size) {
        res.writeHead(416, { "Content-Range": `bytes */${size}` });
        return res.end();
      }
      res.writeHead(206, { ...headers, "Content-Range": `bytes ${start}-${end}/${size}`, "Content-Length": end - start + 1 });
      return res.end(req.method === "HEAD" ? undefined : data.subarray(start, end + 1));
    }
    res.writeHead(200, { ...headers, "Content-Length": data.length });
    res.end(req.method === "HEAD" ? undefined : data);
  } catch {
    res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("Not found");
  }
}

const server = createServer(async (req, res) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  const { pathname } = new URL(req.url, "http://localhost");

  if (pathname === "/api/count" && req.method === "GET") {
    try {
      return sendJson(res, 200, { count: await getCount(), goal: GOAL });
    } catch (err) {
      console.error(err);
      return sendJson(res, 502, { error: "Count unavailable" });
    }
  }
  if (pathname === "/api/rsvp") {
    if (req.method !== "POST") return sendJson(res, 405, { error: "Use POST" });
    return handleRsvp(req, res);
  }
  if (pathname === "/healthz") return sendJson(res, 200, { ok: true });
  if (req.method !== "GET" && req.method !== "HEAD") return sendJson(res, 405, { error: "Method not allowed" });
  return serveStatic(req, res);
});

server.listen(PORT, () => console.log(`Listening on http://localhost:${PORT}`));
