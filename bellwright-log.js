const path = require("node:path");
const { hasBellwrightProfileSave } = require("./bellwright-saves");

const MAX_LOG_BYTES = 8 * 1024 * 1024;
const CLOCK_TOLERANCE_MS = 2000;
const MAX_STARTUP_MS = 5 * 60 * 1000;
const MENU = /^LogLoad: LoadMap: \/Game\/Mist\/Maps\/Menu(?:\?|$)/;
const PREFIX = /^\[(\d{4})\.(\d\d)\.(\d\d)-(\d\d)\.(\d\d)\.(\d\d):(\d{3})\]\[ *\d+\]/;
const FLOW_COMPLETE = /^LogControlFlows: Verbose: ControlFlow - Executing (ControlFlow_\d+)(?:\(x\d+\))?\.(AdvanceToMainMenu|SetupGameClientSubsystem) \(FlowControlNodeCompleted\)$/;
const SAVE_LOADED = /^LogPersistence: Loaded save '(.*)' EMistSaveSlot::(\w+)\b/;
const LOGIN_PREFIX = "LogMistEngagement: Login completed during engagement flow.";
const LOGIN_SUCCESS = /^ Success: 1, UserIndex: 0, UniqueNetId: (\d{17}), Error:\s*$/;

function utcTime(prefix) {
  // Unreal's bracketed timestamps use UTC. The "Log file open" header is local time.
  const [, year, month, day, hour, minute, second, millis] = prefix;
  const iso = `${year}-${month}-${day}T${hour}:${minute}:${second}.${millis}Z`;
  const time = Date.parse(iso);
  return Number.isFinite(time) && new Date(time).toISOString() === iso ? time : NaN;
}

function isMapTransition(entry) {
  // UE tears down a temporary, untitled world while opening the first menu.
  return entry.startsWith("LogLoad: LoadMap:") ||
    entry.startsWith("LogNet: Browse:") ||
    entry.startsWith("LogGlobalStatus: UEngine::Browse Started Browse:") ||
    (entry.startsWith("LogWorld: BeginTearingDown for ") &&
      !entry.startsWith("LogWorld: BeginTearingDown for /Temp/Untitled_"));
}

function inspectBellwrightLog(text, startedAtMs) {
  return scanBellwrightLog(text, startedAtMs);
}

function scanBellwrightLog(text, startedAtMs, account) {
  if (typeof text !== "string" || !Number.isFinite(startedAtMs) || startedAtMs <= 0) {
    return { phase: "stale" };
  }

  let inSession = false;
  let firstMenuMs;
  let pastSplash = false;
  let savesReady = false;
  let menuFlow = null;
  let phase = "waiting";
  let loaded;
  for (const [line] of text.matchAll(/[^\r\n]+/g)) {
    const prefix = PREFIX.exec(line);
    const entry = prefix ? line.slice(prefix[0].length) : line;
    if (entry.startsWith("Log file open,") && inSession) return { phase: "stale" };
    if (/^(?:LogCore: Engine exit requested|LogExit:|Log file closed,)/.test(entry)) {
      return { phase: "closed" };
    }

    if (!inSession) {
      if (!entry.startsWith("LogLoad: LoadMap:")) continue;
      const elapsed = prefix ? utcTime(prefix) - startedAtMs : NaN;
      if (!Number.isFinite(elapsed) || elapsed < -CLOCK_TOLERANCE_MS || elapsed > MAX_STARTUP_MS) {
        return { phase: "stale" };
      }
      if (!MENU.test(entry)) return { phase: "left-menu" };
      inSession = true;
      firstMenuMs = utcTime(prefix);
      continue;
    }

    // Never re-arm if the player started a game manually, then returned to the menu.
    if (isMapTransition(entry)) {
      phase = "left-menu";
      continue;
    }
    if (!prefix) continue;
    const save = SAVE_LOADED.exec(entry);
    if (save) {
      loaded ||= { phase: "loaded", name: save[1], slot: save[2] };
      continue;
    }
    if (phase === "left-menu" || loaded) continue;

    // Only the native login in this menu session identifies the Steam profile.
    // The EOS login is separate. Conflicting or invalid logins stay disarmed.
    if (account && entry.startsWith(LOGIN_PREFIX)) {
      const id = LOGIN_SUCCESS.exec(entry.slice(LOGIN_PREFIX.length))?.[1];
      if (!id || !(utcTime(prefix) >= firstMenuMs) || (account.id !== undefined && account.id !== id)) {
        account.id = null;
      } else {
        account.id = id;
      }
    }

    if (entry.includes("Leaving FEngineLoop::Init()") || entry.startsWith("LogMistEngagement: Starting to load save games")) {
      pastSplash = true;
    }
    if (entry === "LogMistEngagement: Finished loading save games during engagement flow.") {
      savesReady = true;
    } else if (savesReady) {
      const flow = FLOW_COMPLETE.exec(entry);
      if (!flow) continue;
      if (flow[2] === "AdvanceToMainMenu") menuFlow = flow[1];
      if (flow[2] === "SetupGameClientSubsystem" && menuFlow === flow[1]) phase = "ready";
    }
  }
  if (loaded || !inSession || phase === "left-menu") return loaded || { phase };
  return { phase, menuOpen: true, firstMenuMs, pastSplash: pastSplash || savesReady };
}

async function readBellwrightLog({ fs, logPath, startedAtMs }) {
  // Read a bounded snapshot from one open handle. Skipping the middle of a large
  // log could lose evidence that the player has already left the first menu.
  try {
    const file = await fs.open(logPath, "r");
    try {
      const { size } = await file.stat();
      if (size > MAX_LOG_BYTES) return { phase: "stale" };
      if (!size) return { phase: "waiting" };
      const bytes = Buffer.alloc(size);
      const { bytesRead } = await file.read(bytes, 0, size, 0);
      if (bytesRead !== size || bytes[size - 1] !== 10 || (await file.stat()).size !== size) {
        return { phase: "waiting" };
      }
      const account = {};
      const state = scanBellwrightLog(bytes.toString("utf8"), startedAtMs, account);
      if (state.phase !== "ready") return state;
      const profileReady = await hasBellwrightProfileSave({
        fs, savedRoot: path.dirname(path.dirname(logPath)), profileId: account.id
      });
      if ((await file.stat()).size !== size) return { phase: "waiting" };
      return { ...state, profileReady };
    } finally {
      await file.close();
    }
  } catch (error) {
    if (["ENOENT", "EBUSY", "EACCES"].includes(error.code)) return { phase: "waiting" };
    throw error;
  }
}

module.exports = { inspectBellwrightLog, readBellwrightLog };
