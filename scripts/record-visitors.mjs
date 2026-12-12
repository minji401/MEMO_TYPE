import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const DAILY_BADGE_URL =
  "https://visitor-badge.laobi.icu/badge?page_id=minji401.MEMO_TYPE.daily_v1&query_only=true&left_text=Daily";
export const SESSION_BADGE_URL =
  "https://visitor-badge.laobi.icu/badge?page_id=minji401.MEMO_TYPE.session_v1&query_only=true&left_text=Session";

const KST_OFFSET_MS = 9 * 60 * 60 * 1000;

export function kstDateString(date) {
  const shifted = new Date(date.getTime() + KST_OFFSET_MS);
  const y = shifted.getUTCFullYear();
  const m = String(shifted.getUTCMonth() + 1).padStart(2, "0");
  const d = String(shifted.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function kstIsoString(date) {
  const shifted = new Date(date.getTime() + KST_OFFSET_MS);
  const y = shifted.getUTCFullYear();
  const m = String(shifted.getUTCMonth() + 1).padStart(2, "0");
  const d = String(shifted.getUTCDate()).padStart(2, "0");
  const hh = String(shifted.getUTCHours()).padStart(2, "0");
  const mm = String(shifted.getUTCMinutes()).padStart(2, "0");
  const ss = String(shifted.getUTCSeconds()).padStart(2, "0");
  return `${y}-${m}-${d}T${hh}:${mm}:${ss}+09:00`;
}

/**
 * Determine which KST calendar date a snapshot belongs to.
 * - "midnight": an on-time external trigger (cron-job.org etc.) fired around
 *   00:00 KST. Snap to the nearest KST midnight and record the day that just
 *   ended, so a few seconds early/late (or up to ±12h) still lands correctly.
 * - "schedule": GitHub's own cron, which is often hours late. Attribute it to
 *   the previous KST calendar date (fallback only, see shouldSkipRecord).
 * - Anything else (manual workflow_dispatch / local run): today in KST.
 */
export function resolveRecordDate(now, eventName = "workflow_dispatch") {
  const d = now instanceof Date ? now : new Date();
  if (eventName === "midnight") {
    return kstDateString(new Date(d.getTime() - 12 * 60 * 60 * 1000));
  }
  if (eventName === "schedule") {
    return kstDateString(new Date(d.getTime() - 24 * 60 * 60 * 1000));
  }
  return kstDateString(d);
}

/**
 * GitHub's delayed cron run is only a fallback: if the on-time midnight
 * trigger already recorded that date, don't overwrite it with a late count.
 */
export function shouldSkipRecord(history, date, eventName) {
  if (eventName !== "schedule") return false;
  const entries = Array.isArray(history && history.entries) ? history.entries : [];
  return entries.some((e) => e && e.date === date);
}

/**
 * Extract the integer visitor count from a visitor-badge.laobi.icu SVG response.
 */
export function parseVisitorBadgeSvg(svg) {
  const text = String(svg || "");
  const matches = Array.from(text.matchAll(/<text\b[^>]*>([^<]+)<\/text>/gi));
  for (let i = matches.length - 1; i >= 0; i -= 1) {
    const raw = matches[i][1].trim().replace(/,/g, "");
    if (/^\d+$/.test(raw)) {
      return Number(raw);
    }
  }
  throw new Error("Could not parse numeric visitor count from badge SVG");
}

/**
 * Upsert a daily snapshot into history.
 * Today's count = max(0, currentCumulative - previousDayCumulative).
 * If no prior day exists, baseline cumulative is 0.
 */
export function applyVisitorSnapshot(history, snapshot) {
  const baseEntries = Array.isArray(history && history.entries)
    ? history.entries
        .filter((e) => e && typeof e.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(e.date))
        .map((e) => ({
          date: e.date,
          daily: Math.max(0, Math.floor(Number(e.daily) || 0)),
          session: Math.max(0, Math.floor(Number(e.session) || 0)),
          dailyTotal: Math.max(0, Math.floor(Number(e.dailyTotal) || 0)),
          sessionTotal: Math.max(0, Math.floor(Number(e.sessionTotal) || 0))
        }))
    : [];

  const targetDate = snapshot.date;
  const dailyTotal = Math.max(0, Math.floor(Number(snapshot.dailyTotal) || 0));
  const sessionTotal = Math.max(0, Math.floor(Number(snapshot.sessionTotal) || 0));

  const sortedBefore = baseEntries
    .filter((e) => e.date < targetDate)
    .sort((a, b) => a.date.localeCompare(b.date));
  const prev = sortedBefore.length ? sortedBefore[sortedBefore.length - 1] : null;
  const prevDailyTotal = prev ? prev.dailyTotal : 0;
  const prevSessionTotal = prev ? prev.sessionTotal : 0;

  const nextRow = {
    date: targetDate,
    daily: Math.max(0, dailyTotal - prevDailyTotal),
    session: Math.max(0, sessionTotal - prevSessionTotal),
    dailyTotal,
    sessionTotal
  };

  const merged = baseEntries.filter((e) => e.date !== targetDate).concat(nextRow);
  merged.sort((a, b) => a.date.localeCompare(b.date));

  return {
    timezone: "Asia/Seoul",
    recordRule: "midnight_00_kst_diff",
    updatedAt: snapshot.updatedAt || kstIsoString(new Date()),
    entries: merged
  };
}

async function fetchCount(url) {
  const res = await fetch(url, {
    headers: { "User-Agent": "MEMO_TYPE-visitor-recorder/1.0" }
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} fetching ${url}`);
  }
  const svg = await res.text();
  return parseVisitorBadgeSvg(svg);
}

export function writeHistoryFiles(rootDir, data) {
  const jsonPath = path.join(rootDir, "visitor-history.json");
  const jsPath = path.join(rootDir, "visitor-history.js");
  const jsonText = JSON.stringify(data, null, 2) + "\n";
  const jsText =
    "// Auto-generated by scripts/record-visitors.mjs. Do not edit manually.\n" +
    "window.MEMOTYPE_VISITOR_HISTORY = " +
    JSON.stringify(data, null, 2) +
    ";\n";
  fs.writeFileSync(jsonPath, jsonText, "utf8");
  fs.writeFileSync(jsPath, jsText, "utf8");
}

async function main() {
  const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const jsonPath = path.join(rootDir, "visitor-history.json");
  let existing = { timezone: "Asia/Seoul", entries: [] };
  if (fs.existsSync(jsonPath)) {
    existing = JSON.parse(fs.readFileSync(jsonPath, "utf8"));
  }

  const now = new Date();
  const dateArgIdx = process.argv.indexOf("--date");
  const customDate = dateArgIdx !== -1 ? process.argv[dateArgIdx + 1] : "";
  const eventName = process.env.EVENT_NAME || "workflow_dispatch";
  const targetDate = /^\d{4}-\d{2}-\d{2}$/.test(customDate)
    ? customDate
    : resolveRecordDate(now, eventName);

  if (!customDate && shouldSkipRecord(existing, targetDate, eventName)) {
    console.log(`Skip: ${targetDate} was already recorded on time; ignoring delayed ${eventName} run.`);
    return;
  }

  const [dailyTotal, sessionTotal] = await Promise.all([
    fetchCount(DAILY_BADGE_URL),
    fetchCount(SESSION_BADGE_URL)
  ]);

  const updated = applyVisitorSnapshot(existing, {
    date: targetDate,
    dailyTotal,
    sessionTotal,
    updatedAt: kstIsoString(now)
  });

  writeHistoryFiles(rootDir, updated);
  const recorded = updated.entries.find((e) => e.date === targetDate);
  console.log(
    `Recorded ${targetDate}: daily=+${recorded.daily} (total ${recorded.dailyTotal}), session=+${recorded.session} (total ${recorded.sessionTotal})`
  );
}

const isMain =
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isMain) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
