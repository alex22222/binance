import { timingSafeEqual } from "node:crypto";
import { readHealthArchive } from "./health-archive.mjs";
import { constants } from "node:fs";
import { mkdir, open } from "node:fs/promises";
import { join, resolve } from "node:path";

// One Apple Health day, stored in the Dashboard state directory.
// `date` is the Asia/Shanghai calendar day the sample belongs to.
// Clock fields are Asia/Shanghai wall time with no offset suffix.
export const HEALTH_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
export const HEALTH_CLOCK = /^(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/;
export const HEALTH_COLUMNS = Object.freeze([
  "steps", "walking_distance_m", "active_kcal", "exercise_min", "stand_hours", "daylight_min",
  "resting_hr", "avg_hr", "max_hr", "hrv_sdnn_ms", "spo2",
  "sleep_start", "sleep_end", "in_bed_min", "asleep_min", "deep_min", "rem_min", "core_min", "awake_min",
  "sleep_hr", "sleep_spo2", "weight_kg", "vo2max", "note"
]);

const NUMERIC = {
  steps: { min: 0, max: 200_000, integer: true },
  walking_distance_m: { min: 0, max: 200_000 },
  active_kcal: { min: 0, max: 20_000 },
  exercise_min: { min: 0, max: 24 * 60 },
  stand_hours: { min: 0, max: 24, integer: true },
  daylight_min: { min: 0, max: 24 * 60 },
  resting_hr: { min: 20, max: 220 },
  avg_hr: { min: 20, max: 220 },
  max_hr: { min: 20, max: 250 },
  hrv_sdnn_ms: { min: 0, max: 400 },
  spo2: { min: 50, max: 100 },
  in_bed_min: { min: 0, max: 24 * 60 },
  asleep_min: { min: 0, max: 24 * 60 },
  deep_min: { min: 0, max: 24 * 60 },
  rem_min: { min: 0, max: 24 * 60 },
  core_min: { min: 0, max: 24 * 60 },
  awake_min: { min: 0, max: 24 * 60 },
  sleep_hr: { min: 20, max: 220 },
  sleep_spo2: { min: 50, max: 100 },
  weight_kg: { min: 20, max: 400 },
  vo2max: { min: 5, max: 100 }
};
const CLOCK = new Set(["sleep_start", "sleep_end"]);
const MAX_DAYS = 400;
const MAX_NOTE = 4_000;
const MAX_BODY = 1_500_000;

const schema = `
  CREATE TABLE IF NOT EXISTS daily (
    date TEXT PRIMARY KEY,
    steps INTEGER,
    walking_distance_m REAL,
    active_kcal REAL,
    exercise_min REAL,
    stand_hours INTEGER,
    daylight_min REAL,
    resting_hr REAL,
    avg_hr REAL,
    max_hr REAL,
    hrv_sdnn_ms REAL,
    spo2 REAL,
    sleep_start TEXT,
    sleep_end TEXT,
    in_bed_min REAL,
    asleep_min REAL,
    deep_min REAL,
    rem_min REAL,
    core_min REAL,
    awake_min REAL,
    sleep_hr REAL,
    sleep_spo2 REAL,
    weight_kg REAL,
    vo2max REAL,
    note TEXT,
    updated_at TEXT NOT NULL
  );
`;

function fail(message, statusCode = 400) {
  return Object.assign(new Error(message), { statusCode });
}

function sameSecret(left, right) {
  const leftBuffer = Buffer.from(String(left));
  const rightBuffer = Buffer.from(String(right));
  return leftBuffer.length === rightBuffer.length && timingSafeEqual(leftBuffer, rightBuffer);
}

export function healthIngestToken(environment = process.env) {
  const token = environment.HEALTH_INGEST_TOKEN;
  if (typeof token !== "string") return "";
  return token.trim();
}

// Exact `Authorization: Bearer <token>`. The token is never included in errors.
export function healthIngestAuthorized(request, environment = process.env) {
  const token = healthIngestToken(environment);
  const header = String(request?.headers?.authorization || "");
  const match = header.match(/^Bearer ([^\s]+)$/);
  if (!token || !match) return false;
  return sameSecret(match[1], token);
}

export function healthCalendarDate(value) {
  if (typeof value !== "string" || !HEALTH_DATE.test(value)) return false;
  const year = Number(value.slice(0, 4));
  const month = Number(value.slice(5, 7));
  const day = Number(value.slice(8, 10));
  if (year < 2000 || year > 2100) return false;
  const parsed = new Date(Date.UTC(year, month - 1, day));
  return parsed.getUTCFullYear() === year && parsed.getUTCMonth() === month - 1 && parsed.getUTCDate() === day;
}

function optionalNumber(value, rule, label) {
  if (value === null || value === undefined) return null;
  if (typeof value !== "number" || !Number.isFinite(value)) throw fail(`${label} 必须是数字或空值。`);
  if (rule.integer && !Number.isInteger(value)) throw fail(`${label} 必须是整数或空值。`);
  if (value < rule.min || value > rule.max) throw fail(`${label} 超出可记录范围。`);
  return value;
}

function optionalClock(value, label) {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value !== "string" || !HEALTH_CLOCK.test(value)) throw fail(`${label} 请用北京时间 HH:MM。`);
  return value;
}

export function normalizeHealthRecord(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw fail("健康日报必须是 JSON 对象。");
  const unknown = Object.keys(input).filter((key) => key !== "date" && !HEALTH_COLUMNS.includes(key));
  if (unknown.length) throw fail("健康日报包含无法识别的字段。");
  if (!healthCalendarDate(input.date)) throw fail("date 必须是 2000–2100 的 YYYY-MM-DD，按北京时间的日历日。");
  const record = { date: input.date };
  for (const key of HEALTH_COLUMNS) {
    if (CLOCK.has(key)) record[key] = optionalClock(input[key], key);
    else if (key === "note") {
      if (input.note === null || input.note === undefined || input.note === "") record.note = null;
      else if (typeof input.note !== "string") throw fail("note 必须是文本或空值。");
      else {
        const note = input.note.trim();
        if (note.length > MAX_NOTE) throw fail("note 过长。");
        record.note = note || null;
      }
    } else record[key] = optionalNumber(input[key], NUMERIC[key], key);
  }
  return record;
}

function databasePath(stateDir) {
  return join(resolve(stateDir), "personal-health.sqlite");
}

async function privateFile(path, { create = false } = {}) {
  await mkdir(resolve(path, ".."), { recursive: true, mode: 0o700 });
  const flags = create ? constants.O_CREAT | constants.O_RDWR | constants.O_NOFOLLOW : constants.O_RDWR | constants.O_NOFOLLOW;
  let handle;
  try {
    handle = await open(path, flags, 0o600);
  } catch (error) {
    if (error.code === "ENOENT" && !create) return false;
    throw error;
  }
  try {
    const info = await handle.stat();
    if (!info.isFile() || (info.mode & 0o077)) throw new Error("Health database must be a private regular file");
  } finally {
    await handle.close();
  }
  return true;
}

async function withDatabase(stateDir, { create = false } = {}, action) {
  const path = databasePath(stateDir);
  if (!(await privateFile(path, { create }))) return null;
  const { DatabaseSync } = await import("node:sqlite");
  const db = new DatabaseSync(path);
  try {
    db.exec("PRAGMA busy_timeout=5000; PRAGMA foreign_keys=ON; PRAGMA synchronous=FULL;");
    db.exec(schema);
    return await action(db);
  } finally {
    db.close();
  }
}

function rowFromRecord(record, updatedAt) {
  return [record.date, ...HEALTH_COLUMNS.map((key) => record[key]), updatedAt];
}

function recordFromRow(row) {
  const record = { date: row.date, updated_at: row.updated_at };
  for (const key of HEALTH_COLUMNS) record[key] = row[key] ?? null;
  return record;
}

export async function upsertHealthDays({ stateDir, records, now = new Date() }) {
  if (!Array.isArray(records) || records.length === 0 || records.length > MAX_DAYS) throw fail("一次最多写入 400 条健康日报。");
  const normalized = records.map((record) => normalizeHealthRecord(record));
  const updatedAt = now.toISOString();
  const placeholders = new Array(HEALTH_COLUMNS.length + 2).fill("?").join(",");
  const assignments = [...HEALTH_COLUMNS, "updated_at"].map((column) => `${column}=excluded.${column}`).join(",");
  const sql = `INSERT INTO daily (date,${HEALTH_COLUMNS.join(",")},updated_at) VALUES (${placeholders})
    ON CONFLICT(date) DO UPDATE SET ${assignments}`;
  return withDatabase(stateDir, { create: true }, (db) => {
    const existing = db.prepare("SELECT 1 FROM daily WHERE date=?");
    const write = db.prepare(sql);
    const results = [];
    db.exec("BEGIN IMMEDIATE");
    try {
      for (const record of normalized) {
        const action = existing.get(record.date) ? "replace" : "insert";
        write.run(...rowFromRecord(record, updatedAt));
        results.push({ date: record.date, action });
      }
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
    const dates = [...new Set(results.map((result) => result.date))];
    return { ok: true, written: dates.length, dates, results };
  });
}

export async function deleteHealthDays({ stateDir, dates }) {
  if (!Array.isArray(dates) || dates.length === 0 || dates.length > MAX_DAYS) throw fail("请提供要删除的日期。");
  const unique = [...new Set(dates)];
  if (unique.some((date) => !healthCalendarDate(date))) throw fail("要删除的 date 必须是 YYYY-MM-DD。");
  const removed = await withDatabase(stateDir, { create: false }, (db) => {
    const statement = db.prepare("DELETE FROM daily WHERE date=?");
    const results = [];
    db.exec("BEGIN IMMEDIATE");
    try {
      for (const date of unique) results.push({ date, deleted: statement.run(date).changes > 0 });
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
    return results;
  });
  const results = removed || unique.map((date) => ({ date, deleted: false }));
  return { ok: true, deleted: results.filter((result) => result.deleted).length, dates: unique, results };
}

export async function readHealthDays({ stateDir, limit = 4_000 } = {}) {
  const cap = Number.isInteger(limit) && limit > 0 && limit <= 4_000 ? limit : 4_000;
  const days = await withDatabase(stateDir, { create: false }, (db) => {
    db.exec(schema);
    return db.prepare(`SELECT date,${HEALTH_COLUMNS.join(",")},updated_at FROM daily ORDER BY date DESC LIMIT ?`).all(cap).map(recordFromRow).reverse();
  });
  return days || [];
}

export function shanghaiDate(now = new Date()) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

export function healthWindow(days, range, endDate) {
  const width = range === "30d" ? 30 : 7;
  const end = Date.parse(`${endDate}T00:00:00Z`);
  const start = end - (width - 1) * 86_400_000;
  return days.filter((day) => {
    const time = Date.parse(`${day.date}T00:00:00Z`);
    return time >= start && time <= end;
  });
}

function json(response, data, status = 200) {
  response.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff"
  });
  response.end(JSON.stringify(data));
}

function recordsFromBody(data) {
  if (Array.isArray(data)) return data;
  if (data && typeof data === "object") return [data];
  throw fail("健康日报必须是一条 JSON 对象，或由多条组成的数组。");
}

function datesFromDelete(data, query) {
  if (Array.isArray(data)) return data.map((item) => (item && typeof item === "object" ? item.date : item));
  if (data && typeof data === "object") return Array.isArray(data.dates) ? data.dates : [data.date];
  const date = query.get("date");
  return date ? [date] : [];
}

// The Dashboard login gate lets POST and DELETE reach this handler.
// This function always finishes the response for those paths.
export async function handlePersonalHealthRequest({ request, response, url, stateDir, theme, render = null, repositoryRoot, archivePath } = {}) {
  const path = url.pathname.replace(/\/$/, "") || "/";
  const page = path === "/health/daily";
  const api = path === "/api/health/daily";
  if (!page && !api) return false;
  try {
    if (request.method === "GET" && page) {
      const range = url.searchParams.get("range") || "7d";
      if (!["7d", "30d"].includes(range)) throw fail("趋势区间只支持 7d 或 30d。");
      const days = await readHealthDays({ stateDir });
      const archive = await readHealthArchive({
        filePath: archivePath,
        repositoryRoot
      });
      const html = (render || (await import("./personal-health-html.mjs")).personalHealthHtml)({
        days, range, today: shanghaiDate(), theme, archive
      });
      response.writeHead(200, {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
        "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; img-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
        "X-Content-Type-Options": "nosniff"
      });
      response.end(html);
      return true;
    }
    if (request.method === "GET" && api) {
      const requested = url.searchParams.get("range");
      if (requested && !["7d", "30d", "all"].includes(requested)) throw fail("读取区间只支持 7d、30d 或 all。");
      const stored = await readHealthDays({ stateDir });
      const today = shanghaiDate();
      const days = !requested || requested === "all" ? stored : healthWindow(stored, requested, today);
      json(response, { latest: stored.at(-1) || null, days, range: requested || "all" });
      return true;
    }
    if ((request.method === "POST" || request.method === "DELETE") && api) {
      if (!healthIngestAuthorized(request)) {
        json(response, { error: "Authentication required" }, 401);
        return true;
      }
      if (request.method === "POST") {
        const result = await upsertHealthDays({ stateDir, records: recordsFromBody(await readHealthJson(request)) });
        json(response, result);
        return true;
      }
      const hasBody = Number(request.headers["content-length"] || 0) > 0 || String(request.headers["content-type"] || "").includes("application/json");
      const data = hasBody ? await readHealthJson(request) : null;
      json(response, await deleteHealthDays({ stateDir, dates: datesFromDelete(data, url.searchParams) }));
      return true;
    }
    json(response, { error: page ? "个人健康页面只支持读取。" : "健康日报只支持读取、写入和按日期删除。" }, 405);
  } catch (error) {
    const status = error.statusCode || 500;
    json(response, { error: status < 500 ? error.message : "健康数据暂时无法保存或读取。" }, status);
  }
  return true;
}

export async function readHealthJson(request) {
  if (!String(request.headers["content-type"] || "").startsWith("application/json")) throw fail("请使用 JSON 提交健康日报。", 415);
  const body = await new Promise((resolveBody, reject) => {
    const chunks = [];
    let size = 0;
    request.on("data", (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY) reject(fail("健康日报过大。", 413));
      else chunks.push(chunk);
    });
    request.once("end", () => resolveBody(Buffer.concat(chunks).toString("utf8")));
    request.once("error", reject);
  });
  try {
    return JSON.parse(body);
  } catch {
    throw fail("无法读取健康日报，请检查 JSON。");
  }
}
