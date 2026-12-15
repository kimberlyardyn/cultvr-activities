// A small stand-in for Supabase (sign-in and the database), so the browser
// tests run without touching the real project. It keeps rows in memory.
//
//   POST /__reset   empty every table
//   GET  /__state   every table, as JSON (tests check what was saved), and
//                   how many times a sign-in was renewed
//
// Sign in with any email and the password "right-password".
import { randomUUID } from "node:crypto";
import http from "node:http";

const PORT = Number(process.env.MOCK_SUPABASE_PORT ?? 54321);
export const PASSWORD = "right-password";
const USER_ID = "00000000-0000-4000-8000-000000000001";

let tables = {};
let users = {};
// Refresh tokens, like Supabase: each works once (a reuse within 10 seconds
// gets the token that replaced it; later reuse is refused).
let refreshTokens = {};
let refreshCount = 0;

function reset() {
  tables = {};
  users = {};
  refreshTokens = {};
  refreshCount = 0;
}
reset();

const b64 = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");

function userFor(email) {
  if (!users[email]) {
    const now = new Date().toISOString();
    users[email] = {
      id: Object.keys(users).length ? randomUUID() : USER_ID,
      aud: "authenticated",
      role: "authenticated",
      email,
      email_confirmed_at: now,
      phone: "",
      app_metadata: { provider: "email", providers: ["email"] },
      user_metadata: { full_name: "Test Student" },
      identities: [],
      created_at: now,
      updated_at: now,
      last_sign_in_at: now,
    };
  }
  return users[email];
}

function session(user) {
  const now = Math.floor(Date.now() / 1000);
  const claims = {
    sub: user.id,
    email: user.email,
    role: "authenticated",
    aud: "authenticated",
    iat: now,
    exp: now + 3600,
    session_id: randomUUID(),
  };
  return {
    access_token: `${b64({ alg: "HS256", typ: "JWT" })}.${b64(claims)}.c2lnbmF0dXJl`,
    token_type: "bearer",
    expires_in: 3600,
    expires_at: now + 3600,
    refresh_token: issueRefreshToken(user.email),
    user,
  };
}

function issueRefreshToken(email) {
  const token = `refresh-${randomUUID()}`;
  refreshTokens[token] = { email, usedAt: null, replacedBy: null };
  return token;
}

function refresh(token) {
  const record = refreshTokens[token];
  if (!record) return null;
  if (record.usedAt) {
    if (Date.now() - record.usedAt > 10_000) return null;
    return { ...session(users[record.email]), refresh_token: record.replacedBy };
  }
  refreshCount += 1;
  const next = session(users[record.email]);
  record.usedAt = Date.now();
  record.replacedBy = next.refresh_token;
  return next;
}

function userFromToken(header) {
  const token = (header ?? "").replace(/^Bearer\s+/i, "");
  const [, payload] = token.split(".");
  if (!payload) return null;
  try {
    const { email } = JSON.parse(Buffer.from(payload, "base64url").toString());
    return email ? userFor(email) : null;
  } catch {
    return null;
  }
}

function send(res, status, body, headers = {}) {
  const text = body === undefined ? "" : JSON.stringify(body);
  res.writeHead(status, {
    "Content-Type": "application/json",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "*",
    "Access-Control-Allow-Methods": "*",
    "Access-Control-Expose-Headers": "Content-Range",
    ...headers,
  });
  res.end(text);
}

async function readBody(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const text = Buffer.concat(chunks).toString();
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return Object.fromEntries(new URLSearchParams(text));
  }
}

// ---- Auth ----------------------------------------------------------------

async function auth(req, res, url) {
  const path = url.pathname.replace(/^\/auth\/v1/, "");
  if (path === "/token" && req.method === "POST") {
    const body = (await readBody(req)) ?? {};
    const grant = url.searchParams.get("grant_type");
    if (grant === "password") {
      if (body.password !== PASSWORD) {
        return send(res, 400, {
          code: "invalid_credentials",
          error_code: "invalid_credentials",
          msg: "Invalid login credentials",
          message: "Invalid login credentials",
        });
      }
      return send(res, 200, session(userFor(String(body.email).toLowerCase())));
    }
    if (grant === "refresh_token") {
      const next = refresh(String(body.refresh_token ?? ""));
      if (!next) {
        return send(res, 400, {
          code: "refresh_token_already_used",
          error_code: "refresh_token_already_used",
          msg: "Invalid Refresh Token: Already Used",
        });
      }
      return send(res, 200, next);
    }
  }
  if (path === "/user" && req.method === "GET") {
    const user = userFromToken(req.headers.authorization);
    return user ? send(res, 200, user) : send(res, 401, { code: "bad_jwt", msg: "invalid JWT" });
  }
  if (path === "/logout") return send(res, 204);
  if (path.startsWith("/admin/users")) {
    return send(res, 200, { users: Object.values(users), aud: "authenticated" });
  }
  return send(res, 200, {});
}

// ---- Database (a small slice of PostgREST) ---------------------------------

function parseValue(raw) {
  if (raw === "null") return null;
  if (raw === "true") return true;
  if (raw === "false") return false;
  return raw;
}

function matches(row, column, expression) {
  const negate = expression.startsWith("not.");
  const expr = negate ? expression.slice(4) : expression;
  const dot = expr.indexOf(".");
  const op = expr.slice(0, dot);
  const raw = expr.slice(dot + 1);
  const value = row[column];
  let result;
  switch (op) {
    case "eq":
      result = String(value) === raw;
      break;
    case "neq":
      result = String(value) !== raw;
      break;
    case "is":
      result = raw === "null" ? value == null : value === parseValue(raw);
      break;
    case "in": {
      const list = raw.replace(/^\(|\)$/g, "").split(",").map((v) => v.replace(/^"|"$/g, ""));
      result = list.includes(String(value));
      break;
    }
    case "gt":
      result = value > raw;
      break;
    case "gte":
      result = value >= raw;
      break;
    case "lt":
      result = value < raw;
      break;
    case "lte":
      result = value <= raw;
      break;
    case "ilike":
    case "like": {
      const pattern = new RegExp(`^${raw.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/[*%]/g, ".*")}$`, op === "ilike" ? "i" : "");
      result = pattern.test(String(value ?? ""));
      break;
    }
    default:
      result = true;
  }
  return negate ? !result : result;
}

const RESERVED = new Set(["select", "order", "limit", "offset", "on_conflict", "columns", "or", "and"]);

function filtered(name, params) {
  let rows = tables[name] ?? [];
  for (const [key, expression] of params) {
    if (RESERVED.has(key)) continue;
    rows = rows.filter((row) => matches(row, key, expression));
  }
  return rows;
}

/** Fill embedded relations (`select=*,goals(*)`) with empty lists. */
function shape(rows, select) {
  const embedded = [...(select ?? "").matchAll(/(?:^|,)(?:(\w+):)?(\w+)(?:!\w+)?\(/g)].map((m) => m[1] ?? m[2]);
  if (!embedded.length) return rows;
  return rows.map((row) => {
    const copy = { ...row };
    for (const key of embedded) if (!(key in copy)) copy[key] = [];
    return copy;
  });
}

function ordered(rows, order) {
  if (!order) return rows;
  const [column, direction] = order.split(",")[0].split(".");
  const sign = direction === "desc" ? -1 : 1;
  return [...rows].sort((a, b) => (a[column] > b[column] ? sign : a[column] < b[column] ? -sign : 0));
}

function respondRows(req, res, rows, total) {
  const prefer = String(req.headers.prefer ?? "");
  const headers = {};
  if (/count=/.test(prefer)) headers["Content-Range"] = `${rows.length ? `0-${rows.length - 1}` : "*"}/${total ?? rows.length}`;
  if (req.method !== "GET" && req.method !== "HEAD" && !/return=representation/.test(prefer)) {
    return send(res, req.method === "POST" ? 201 : 204, undefined, headers);
  }
  if (String(req.headers.accept ?? "").includes("vnd.pgrst.object")) {
    if (rows.length !== 1) {
      return send(res, 406, {
        code: "PGRST116",
        details: `The result contains ${rows.length} rows`,
        hint: null,
        message: "JSON object requested, multiple (or no) rows returned",
      });
    }
    return send(res, 200, rows[0], headers);
  }
  if (req.method === "HEAD") return send(res, 200, undefined, headers);
  return send(res, req.method === "POST" ? 201 : 200, rows, headers);
}

async function rest(req, res, url) {
  const name = url.pathname.replace(/^\/rest\/v1\//, "");
  if (name.startsWith("rpc/")) {
    const fn = name.slice(4);
    return send(res, 200, fn.startsWith("match_") ? [] : null);
  }
  const params = [...url.searchParams.entries()];
  const select = url.searchParams.get("select");
  tables[name] ??= [];

  if (req.method === "GET" || req.method === "HEAD") {
    const all = ordered(filtered(name, params), url.searchParams.get("order"));
    const offset = Number(url.searchParams.get("offset") ?? 0);
    const limit = url.searchParams.get("limit");
    const page = all.slice(offset, limit ? offset + Number(limit) : undefined);
    return respondRows(req, res, shape(page, select), all.length);
  }

  if (req.method === "POST") {
    const body = await readBody(req);
    const incoming = Array.isArray(body) ? body : [body];
    const prefer = String(req.headers.prefer ?? "");
    const upsert = /resolution=(merge|ignore)-duplicates/.test(prefer);
    const keys = (url.searchParams.get("on_conflict") ?? "id").split(",");
    const now = new Date().toISOString();
    const saved = [];
    for (const row of incoming) {
      const existing = upsert
        ? tables[name].find((r) => keys.every((k) => row[k] !== undefined && String(r[k]) === String(row[k])))
        : null;
      if (existing) {
        if (!/ignore-duplicates/.test(prefer)) Object.assign(existing, row);
        saved.push(existing);
      } else {
        const created = { id: randomUUID(), created_at: now, updated_at: now, ...row };
        tables[name].push(created);
        saved.push(created);
      }
    }
    return respondRows(req, res, shape(saved, select));
  }

  if (req.method === "PATCH") {
    const body = (await readBody(req)) ?? {};
    const rows = filtered(name, params);
    rows.forEach((row) => Object.assign(row, body));
    return respondRows(req, res, shape(rows, select));
  }

  if (req.method === "DELETE") {
    const rows = filtered(name, params);
    tables[name] = tables[name].filter((row) => !rows.includes(row));
    return respondRows(req, res, shape(rows, select));
  }

  return send(res, 405, { message: "Method not allowed" });
}

// ---- Server ------------------------------------------------------------------

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", `http://${req.headers.host}`);
  try {
    if (req.method === "OPTIONS") return send(res, 204);
    if (url.pathname === "/__reset") {
      reset();
      return send(res, 200, { ok: true });
    }
    if (url.pathname === "/__state") return send(res, 200, { tables, users, refreshCount });
    if (url.pathname.startsWith("/auth/v1")) return await auth(req, res, url);
    if (url.pathname.startsWith("/rest/v1/")) return await rest(req, res, url);
    if (url.pathname.startsWith("/storage/v1")) return send(res, 200, []);
    return send(res, 404, { message: `Mock Supabase has no ${url.pathname}` });
  } catch (error) {
    console.error("mock-supabase:", error);
    return send(res, 500, { message: String(error) });
  }
});

server.listen(PORT, "127.0.0.1", () => {
  console.log(`Mock Supabase listening on http://127.0.0.1:${PORT}`);
});
