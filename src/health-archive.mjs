import { constants } from "node:fs";
import { open, realpath } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { isAbsolute, relative, resolve, sep } from "node:path";

// Personal checkup content is never stored in this module. The dashboard reads
// it from HEALTH_ARCHIVE_PATH, which must be an absolute file outside the checkout.

const packageRoot = resolve(fileURLToPath(new URL("..", import.meta.url)));
const MAX_BYTES = 512_000;
const STATUSES = new Set(["plain", "high", "watch", "missing"]);
const KEY = /^[A-Za-z][A-Za-z0-9_]{0,40}$/;
const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const TOP_LEVEL = ["source", "summary", "referenceNotes", "metrics", "imaging", "checkups", "disclaimer", "suggestions"];

function fail(message) {
  throw Object.assign(new Error(message), { archiveFormat: true });
}

function isObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function exactKeys(value, allowed) {
  const unknown = Object.keys(value).filter((key) => !allowed.includes(key));
  if (unknown.length) fail("unexpected field");
}

function text(value, { max, required = false } = {}) {
  if (value === undefined || value === null || value === "") {
    if (required) fail("required text");
    return "";
  }
  if (typeof value !== "string") fail("expected text");
  const trimmed = value.trim();
  if (!trimmed && required) fail("required text");
  if (trimmed.length > max) fail("text too long");
  return trimmed;
}

function scalar(value, max) {
  if (typeof value === "number" && Number.isFinite(value)) return text(String(value), { max, required: true });
  return text(value, { max, required: true });
}

function insideRoot(root, file) {
  const rel = relative(resolve(root), file);
  return rel === "" || (!rel.startsWith(`..${sep}`) && rel !== ".." && !isAbsolute(rel));
}

export function healthArchivePath(environment = process.env) {
  const value = environment.HEALTH_ARCHIVE_PATH;
  if (typeof value !== "string") return "";
  return value.trim();
}

function cell(input, valueMax) {
  if (input === null) return { value: "未查", status: "missing", note: "" };
  if (!isObject(input)) fail("cell");
  exactKeys(input, ["value", "status", "note"]);
  const status = input.status === undefined ? "plain" : input.status;
  if (!STATUSES.has(status)) fail("status");
  const note = text(input.note, { max: 120 });
  if (status === "missing") return { value: "未查", status: "missing", note };
  return { value: scalar(input.value, valueMax), status, note };
}

function rows(input) {
  if (input === undefined) return [];
  if (!Array.isArray(input) || input.length > 80) fail("rows");
  const seen = new Set();
  return input.map((row) => {
    if (!isObject(row)) fail("row");
    exactKeys(row, ["key", "label", "unit"]);
    const key = text(row.key, { max: 41, required: true });
    if (!KEY.test(key) || seen.has(key)) fail("row key");
    seen.add(key);
    return {
      key,
      label: text(row.label, { max: 40, required: true }),
      unit: text(row.unit, { max: 24 })
    };
  });
}

function cells(input, rowList, valueMax) {
  if (input === undefined) return {};
  if (!isObject(input)) fail("cells");
  const allowed = rowList.map((row) => row.key);
  exactKeys(input, allowed);
  const parsed = {};
  for (const key of allowed) {
    if (input[key] !== undefined) parsed[key] = cell(input[key], valueMax);
  }
  return parsed;
}

function calendarDate(value, year) {
  if (typeof value !== "string" || !DATE.test(value) || Number(value.slice(0, 4)) !== year) fail("date");
  const month = Number(value.slice(5, 7));
  const day = Number(value.slice(8, 10));
  const parsed = new Date(Date.UTC(year, month - 1, day));
  if (parsed.getUTCFullYear() !== year || parsed.getUTCMonth() !== month - 1 || parsed.getUTCDate() !== day) fail("date");
  return value;
}

function stringList(input, { maxItems, maxLength, label }) {
  if (input === undefined) return [];
  if (!Array.isArray(input) || input.length > maxItems) fail(label);
  return input.map((item) => text(item, { max: maxLength, required: true }));
}

function suggestions(input) {
  if (input === undefined) return [];
  if (!Array.isArray(input) || input.length > 20) fail("suggestions");
  const seen = new Set();
  return input.map((item) => {
    if (!isObject(item)) fail("suggestion");
    exactKeys(item, ["id", "title", "text"]);
    const id = text(item.id, { max: 41, required: true });
    if (!KEY.test(id) || seen.has(id)) fail("suggestion id");
    seen.add(id);
    return {
      id,
      title: text(item.title, { max: 40, required: true }),
      text: text(item.text, { max: 4_000, required: true })
    };
  });
}

export function parseHealthArchive(input) {
  if (!isObject(input)) fail("archive");
  exactKeys(input, TOP_LEVEL);
  const metrics = rows(input.metrics);
  const imaging = rows(input.imaging);
  if (!Array.isArray(input.checkups) || input.checkups.length < 1 || input.checkups.length > 40) fail("checkups");
  const checkups = input.checkups.map((entry) => {
    if (!isObject(entry)) fail("checkup");
    exactKeys(entry, ["year", "date", "examNo", "place", "heightCm", "metrics", "imaging", "findings"]);
    if (!Number.isInteger(entry.year) || entry.year < 1900 || entry.year > 2100) fail("year");
    const height = entry.heightCm === undefined || entry.heightCm === null || entry.heightCm === ""
      ? ""
      : scalar(entry.heightCm, 16);
    return {
      year: entry.year,
      date: calendarDate(entry.date, entry.year),
      examNo: entry.examNo === undefined || entry.examNo === null || entry.examNo === "" ? "" : scalar(entry.examNo, 64),
      place: text(entry.place, { max: 80 }),
      heightCm: height,
      metrics: cells(entry.metrics, metrics, 80),
      imaging: cells(entry.imaging, imaging, 500),
      findings: stringList(entry.findings, { maxItems: 40, maxLength: 1_000, label: "findings" })
    };
  }).sort((left, right) => left.date < right.date ? -1 : left.date > right.date ? 1 : 0);
  return {
    source: text(input.source, { max: 80 }),
    summary: text(input.summary, { max: 2_000 }),
    referenceNotes: stringList(input.referenceNotes, { maxItems: 20, maxLength: 500, label: "reference notes" }),
    metrics,
    imaging,
    checkups,
    disclaimer: text(input.disclaimer, { max: 4_000 }),
    suggestions: suggestions(input.suggestions)
  };
}

// `null` means the path is unset and the section should be omitted.
// `{ unavailable: true }` means the daily report must still render, without archive values.
export async function readHealthArchive({ filePath, repositoryRoot = packageRoot } = {}) {
  const path = filePath === undefined ? healthArchivePath() : String(filePath).trim();
  if (!path) return null;
  if (!isAbsolute(path) || path.includes("\0")) return { unavailable: true };
  let real;
  try {
    real = await realpath(path);
  } catch {
    return { unavailable: true };
  }
  const requested = resolve(path);
  const roots = [packageRoot];
  if (repositoryRoot) roots.push(resolve(repositoryRoot));
  if (roots.some((root) => insideRoot(root, requested) || insideRoot(root, real))) return { unavailable: true };
  let handle;
  try {
    handle = await open(real, constants.O_RDONLY | constants.O_NOFOLLOW);
    const info = await handle.stat();
    if (!info.isFile() || info.size === 0 || info.size > MAX_BYTES || (info.mode & 0o077)) return { unavailable: true };
    const body = (await handle.readFile({ encoding: "utf8" })).replace(/^\uFEFF/, "");
    return parseHealthArchive(JSON.parse(body));
  } catch {
    return { unavailable: true };
  } finally {
    await handle?.close();
  }
}
