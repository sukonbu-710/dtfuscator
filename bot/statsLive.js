import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import * as data from "./data.js";
import { S } from "./strings.js";

export const STATS_OWNER_ID = process.env.STATS_DM_OWNER_ID || "1428907306472570941";

const POLL_MS = 20_000;
const MIN_EDIT_INTERVAL_MS = 15_000;

const here = dirname(fileURLToPath(import.meta.url));

export const STATS_LIVE_STATE_PATH = process.env.SK_STATS_LIVE_PATH
  ? process.env.SK_STATS_LIVE_PATH
  : join(here, "..", "data", "stats-live.json");

function jstParts(date = new Date()) {
  const iso = new Date(date.getTime() + 9 * 60 * 60 * 1000).toISOString();
  return { date: iso.slice(0, 10), time: iso.slice(11, 19) };
}

function emptyStats() {
  return {
    date: jstParts().date,
    total: 0,
    guest: 0,
    user: 0,
    oneoff: 0,
    loader: 0,
    totalAll: 0,
    startedAt: null,
  };
}

function renderStats(d, updatedTime) {
  return [
    `**${S.statsPanelTitle}**`,
    S.statsPanelToday(d.date, d.total),
    S.statsPanelTotal(d.startedAt || d.date, d.totalAll),
    S.statsPanelBreakdown(d),
    S.statsPanelUpdated(updatedTime),
  ].join("\n");
}

function fingerprint(d) {
  return [d.date, d.total, d.totalAll, d.startedAt || "", d.guest, d.user, d.oneoff, d.loader].join("|");
}

function readState() {
  try {
    if (!existsSync(STATS_LIVE_STATE_PATH)) return null;
    const parsed = JSON.parse(readFileSync(STATS_LIVE_STATE_PATH, "utf8"));
    return parsed && parsed.messageId ? parsed : null;
  } catch {
    return null;
  }
}

function writeState(state) {
  try {
    const dir = dirname(STATS_LIVE_STATE_PATH);
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
    writeFileSync(STATS_LIVE_STATE_PATH, JSON.stringify(state, null, 2), "utf8");
  } catch {

  }
}

export async function startStatsLive(client) {
  let stopped = false;
  let disabled = false;
  let dmChannel = null;
  let message = null;
  let lastFingerprint = null;
  let lastEditAt = 0;

  async function resolveMessage() {
    const user = await client.users.fetch(STATS_OWNER_ID);
    dmChannel = await user.createDM();

    const saved = readState();
    if (saved && saved.messageId) {
      try {
        const fetched = await dmChannel.messages.fetch(saved.messageId);
        if (fetched && fetched.author && fetched.author.id === client.user.id) {
          message = fetched;
          return;
        }
      } catch {
        message = null;
      }
    }

    try {
      const recent = await dmChannel.messages.fetch({ limit: 50 });
      const found = recent.find(
        (m) => m.author && m.author.id === client.user.id && m.content.includes(S.statsPanelTitle)
      );
      if (found) {
        message = found;
        writeState({ messageId: found.id });
        return;
      }
    } catch {

    }

    const stats = (await data.getUsageStats().catch(() => null)) || emptyStats();
    message = await dmChannel.send(renderStats(stats, jstParts().time));
    writeState({ messageId: message.id });
    lastFingerprint = fingerprint(stats);
    lastEditAt = Date.now();
  }

  async function tick() {
    if (stopped || disabled) return;
    try {
      const stats = await data.getUsageStats();
      if (!stats) return;
      const fp = fingerprint(stats);
      if (fp === lastFingerprint) return;
      if (Date.now() - lastEditAt < MIN_EDIT_INTERVAL_MS) return;
      if (!message) await resolveMessage();
      if (!message) {
        disabled = true;
        return;
      }
      await message.edit(renderStats(stats, jstParts().time));
      lastFingerprint = fp;
      lastEditAt = Date.now();
    } catch (err) {
      if (err && err.code === 10008) {

        message = null;
        writeState({ messageId: null });
        return;
      }
      if (err && (err.code === 50007 || err.code === 50001)) {

        console.warn("[SK Bot] オーナーへ DM を送れないため、利用回数ライブ表示を停止します。");
        disabled = true;
        return;
      }
      console.warn(
        `[SK Bot] 利用回数ライブ表示の更新に失敗しました: ${err && err.message ? err.message : err}`
      );
    }
  }

  try {
    await resolveMessage();

    await tick();
    console.log("[SK Bot] 利用回数ライブ表示を開始しました（オーナーDM）。");
  } catch (err) {
    console.warn(
      `[SK Bot] 利用回数ライブ表示を開始できませんでした（Bot は継続します）: ${err && err.message ? err.message : err}`
    );
    return { stop() {} };
  }

  const timer = setInterval(() => {
    tick().catch(() => {});
  }, POLL_MS);
  if (typeof timer.unref === "function") timer.unref();
  return {
    stop() {
      stopped = true;
      clearInterval(timer);
    },
  };
}
