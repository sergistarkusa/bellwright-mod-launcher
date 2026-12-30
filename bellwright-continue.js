const path = require("node:path");
const { spawn } = require("node:child_process");
const { createInterface } = require("node:readline");
const { readBellwrightLog } = require("./bellwright-log");

const START_TIMEOUT = 120_000;
const MENU_TIMEOUT = 35_000;
const CONFIRM_TIMEOUT = 60_000;
// Preserve the helper's positional argument for all modes. Detection uses menu geometry.
const MENU_LANGUAGE = "auto";
const RETRYABLE = new Set(["no-match", "not-focused", "changed", "input-busy", "intro-visible"]);
const RESULTS = new Set([...RETRYABLE, "deferred", "sent", "intro-sent", "cancelled", "unconfirmed"]);
const METRIC = /^(?:(?:frames|matches|lines|header|welcome|body|ok|blocked|continue|new|load|options|target|x|y|pointerStable|onTarget|covered|hoverRisk|recheck|heldFrame|layout|rows|dialog|button|crest|bright|gap|divider|enabled|panel|ink|bands|step|single|center|contrast)=(?:\d{1,10}|true|false)|target=(?:intro|continue)|(?:motion|mouseButton|wheel|background)=(?:true|false))$/i;
const STOP_REASON = /^stop=(?:process|focus|geometry|input|modifiers|window|owner|label|timeout|authorization|pointer|hover|keydown|keyup|capture|dismissed|exited)$/;
const noClick = "Automatic Continue stopped. Use the Bellwright menu.";
const noProfileSave = "ExOne couldn't confirm a save for the active Bellwright profile. Check the game menu.";
const noConfirmation = "Bellwright hasn't confirmed loading a save. Check the game. ExOne won't send Enter again.";

function record(trace, line) {
  // Diagnostics are optional and must never change authorization or retry behavior.
  try { trace?.(line)?.catch?.(() => {}); } catch {}
}

// The first map starts loading before the login and save discovery finish.
// Paint only over this game client, and close the window on any exit path.
function openLoadingScreen({ helperPath, pid, startedAtMs, executable, language = MENU_LANGUAGE, firstMenuMs, trace, dismiss, spawnHelper = spawn }) {
  return new Promise((resolve, reject) => {
    const args = ["--loading", String(pid), String(startedAtMs), executable, language];
    if (Number.isSafeInteger(firstMenuMs)) args.push(String(firstMenuMs));
    const child = spawnHelper(helperPath, args,
      { windowsHide: true, timeout: 49_000, stdio: ["pipe", "pipe", "ignore"] });
    let shown = false;
    let closing = false;
    const timer = setTimeout(() => { close(); reject(new Error("Loading screen timed out.")); }, 10500);
    function close(travelling = false) {
      if (closing) return;
      closing = true;
      clearTimeout(timer);
      child.stdin.end(travelling ? "world\n" : "close\n");
    }
    child.stdin.on("error", () => {});
    child.on("error", () => { clearTimeout(timer); reject(new Error("Loading screen unavailable.")); });
    const lines = createInterface({ input: child.stdout, crlfDelay: Infinity });
    lines.on("line", line => {
      if (line.startsWith("trace ")) {
        const item = line.slice(6);
        if (METRIC.test(item) || STOP_REASON.test(item)) record(trace, "screen " + item);
        return;
      }
      if (line === "late" && !shown && !closing) { close(); resolve(null); return; }
      const match = /^shown ([1-9]\d{0,14})$/.exec(line);
      if (!match || shown || closing) return;
      clearTimeout(timer);
      shown = true;
      resolve({ pid: child.pid, handle: match[1], close });
    });
    child.on("close", () => {
      clearTimeout(timer);
      if (!shown) resolve(null);
      else if (!closing) dismiss();
    });
  });
}

// One challenge and one matching acknowledgement per helper. After a grant,
// only a clean "deferred" reply guarantees no key event was attempted.
function invokeMenu({ helperPath, pid, startedAtMs, executable, language = MENU_LANGUAGE, screen, afterIntro = false, authorize, trace, spawnHelper = spawn }) {
  return new Promise((resolve, reject) => {
    const mode = afterIntro ? "--after-intro" : "--continue";
    const args = [mode, String(pid), String(startedAtMs), executable, language];
    if (screen) args.push(String(screen.pid), screen.handle);
    const child = spawnHelper(helperPath, args,
      { windowsHide: true, timeout: 12_000, stdio: ["pipe", "pipe", "pipe"] });
    let challenge = "";
    let granted = false;
    let closed = false;
    let invalid = false;
    let answer = "";
    let diagnostic = "";
    child.on("error", error => { closed = true; reject(error); });
    child.stderr.on("data", data => { diagnostic = (diagnostic + data).slice(-400); });
    child.stdin.on("error", () => {}); // early exit, handled on close
    const lines = createInterface({ input: child.stdout, crlfDelay: Infinity });
    lines.on("line", async line => {
      if (line.startsWith("trace ")) {
        // The helper reserves this channel for diagnostic counters and flags.
        // Never forward arbitrary stdout, stderr, screenshots or menu text.
        const metrics = line.slice(6);
        if (metrics.length <= 300 && metrics.split(" ").every(item => METRIC.test(item) || STOP_REASON.test(item))) record(trace, "helper " + metrics);
        return;
      }
      if (closed || invalid || answer) { invalid = true; return; }
      if (line !== "ready" && line !== "ready-intro") {
        if (!line || (challenge && !granted)) invalid = true;
        answer = line;
        return;
      }
      if (challenge) { invalid = true; return; }
      challenge = line;
      let allowed = false;
      try {
        allowed = line === "ready" ? await authorize() : !afterIntro && await authorize("intro");
      } catch {}
      if (!closed && !child.stdin.destroyed) {
        granted = allowed === true && !invalid;
        child.stdin.end(granted ? "go\n" : "stop\n");
      }
    });
    child.on("close", code => {
      closed = true;
      if (code !== 0) {
        reject(new Error(diagnostic.trim() || "Menu recognition was interrupted."));
      } else if (!invalid && answer === "deferred" && (!challenge || granted)) {
        resolve("deferred");
      } else if (!invalid && granted && answer === (challenge === "ready-intro" ? "intro-sent" : "sent")) {
        resolve(answer);
      } else {
        resolve(!invalid && !challenge && RETRYABLE.has(answer) ? answer : "cancelled");
      }
    });
  });
}

// Driven by ExOne's existing single-flight process watcher after native mods
// are handled. Nothing is armed for ordinary Launch or a manual Steam start.
class BellwrightContinue {
  constructor({ fs, savedRoot, helperPath, notify, now = Date.now, inspect = readBellwrightLog, invoke = invokeMenu, openScreen, trace }) {
    Object.assign(this, { fs, savedRoot, helperPath, notify, now, inspect, invoke, openScreen });
    this.trace = line => record(trace, line);
    this.request = null;
  }

  get pending() { return Boolean(this.request); }

  start({ executable, expectedMods = [] }) {
    if (this.pending) throw new Error("Bellwright is already starting.");
    const started = this.now();
    this.request = { executable, language: MENU_LANGUAGE, expectedMods, started, deadline: started + START_TIMEOUT, attempts: 0, introSent: false };
    this.trace("event=start expectedMods=" + expectedMods.length);
    this.notify({ pending: true, message: "Starting Bellwright. You can switch apps while ExOne continues your game." });
  }

  finish(message = noClick, error = true) {
    if (!this.pending) return;
    this.closeScreen(this.request, !error);
    this.request = null;
    this.trace(error ? "event=stopped" : "event=success");
    this.notify({ pending: false, error, message });
  }

  closeScreen(req, travelling = false) {
    if (!req.screen) return;
    req.screen.close(travelling);
    req.screen = null;
    this.trace("event=screen-hidden");
  }

  expired(req) {
    if (this.now() < req.deadline) return false;
    const stage = req.sent ? "confirmation" : req.deadline === req.started + START_TIMEOUT ? "startup" : "menu";
    this.trace("event=timeout stage=" + stage);
    this.finish(req.sent ? noConfirmation : noClick);
    return true;
  }

  async poll(game, runtime) {
    const req = this.request;
    if (!req || req.busy) return;
    req.busy = true;
    try {
      if (this.expired(req)) return;
      // Steam can briefly report BellwrightGame.exe before the real game client.
      if (!game || game.path?.toLowerCase() !== req.executable.toLowerCase()) {
        if (req.pid) this.finish(req.sent ? noConfirmation : noClick);
        return;
      }
      const startedAtMs = Date.parse(game.startTime);
      if (!Number.isSafeInteger(game.pid) || game.pid <= 0 || !Number.isFinite(startedAtMs) ||
          startedAtMs < req.started || startedAtMs > this.now() + 1000 ||
          (req.pid && (req.pid !== game.pid || req.startedAtMs !== startedAtMs))) {
        return this.finish();
      }
      if (!req.pid) {
        req.pid = game.pid;
        req.startedAtMs = startedAtMs;
        this.trace("event=game pid=" + req.pid);
        this.notify({ pending: true, message: "Waiting for Bellwright's saves, menu and selected mods." });
      }
      const inspect = () => this.inspect({ fs: this.fs, logPath: path.join(this.savedRoot, "Logs", "Bellwright.log"), startedAtMs });
      const snapshot = await inspect();
      if (this.request !== req || this.expired(req)) return;
      this.trace("event=poll log=" + snapshot.phase + " native=" + (runtime?.phase ?? "unknown") +
        " total=" + (runtime?.total ?? 0) + " loaded=" + (runtime?.loaded ?? 0));
      if (snapshot.phase === "loaded") {
        return this.finish("Bellwright loaded " + snapshot.name + " (" + snapshot.slot + ").", false);
      }
      if (req.sent) {
        if (snapshot.phase === "left-menu" || this.now() >= req.revealAt) this.closeScreen(req, snapshot.phase === "left-menu");
        if (snapshot.phase === "closed") this.finish(noConfirmation);
        return;
      }
      if (["left-menu", "closed"].includes(snapshot.phase)) return this.finish();
      if (snapshot.phase === "ready" && snapshot.profileReady === false) return this.finish(noProfileSave);
      if (["blocked", "partial", "failed", "approval-required"].includes(runtime?.phase)) {
        return this.finish("Check your native mods. ExOne stopped automatic Continue.");
      }
      if (this.openScreen && snapshot.menuOpen && !req.triedScreen && !snapshot.pastSplash) {
        req.triedScreen = true;
        let dismissed = false;
        const screen = await this.openScreen({
          helperPath: this.helperPath, executable: req.executable, language: req.language,
          firstMenuMs: snapshot.firstMenuMs, trace: this.trace,
          pid: req.pid, startedAtMs: req.startedAtMs,
          dismiss: () => {
            if (this.request !== req || dismissed) return;
            dismissed = true;
            this.trace("event=screen-dismissed");
            // Only the cover ended. Any in-flight key still needs its own reply.
            this.closeScreen(req);
          }
        });
        if (this.request !== req || this.expired(req)) { screen?.close(); return; }
        if (dismissed) screen?.close();
        req.screen = dismissed ? null : screen;
        this.trace(req.screen ? "event=screen-shown" : "event=screen-skipped");
      }
      if (snapshot.phase !== "ready" || !runtime) return;
      const nativeReady = (runtime.phase === "inactive" && runtime.total === 0) ||
        (runtime.phase === "loaded" && runtime.total > 0 && runtime.loaded === runtime.total);
      if (!nativeReady) return;
      const loadedMods = new Set(runtime.mods?.filter(m => m.phase === "loaded").map(m => m.identity || m.id));
      if (req.expectedMods.some(id => !loadedMods.has(id))) return this.finish("Selected native mods are missing. Check Bellwright.");
      if (!req.attempts) {
        // The dialog and menu share one scan budget, bounded by the startup deadline.
        req.deadline = Math.min(req.deadline, this.now() + MENU_TIMEOUT);
        this.notify({ pending: true, message: "Looking for the Early Access notice or Continue in Bellwright." });
      }
      await this.scan(req, inspect);
    } catch (error) {
      if (this.request === req) {
        this.trace("event=error attempt=" + req.attempts);
        this.finish(req.continueGranted ? noConfirmation : noClick + " " + error.message);
      }
    } finally {
      req.busy = false;
    }
  }

  async scan(req, inspect) {
    const attempt = ++req.attempts;
    this.trace("event=scan attempt=" + attempt + " afterIntro=" + req.introSent);
    let open = true;
    let challenged = false;
    let granted = null;
    const authorize = async (kind = "continue") => {
      if (!open || challenged || this.request !== req || this.expired(req)) return false;
      challenged = true;
      if (kind !== "continue" && (kind !== "intro" || req.introSent)) return false;
      const fresh = await inspect();
      if (!open || this.request !== req || this.expired(req) || fresh.phase !== "ready") return false;
      if (fresh.profileReady === false) {
        this.finish(noProfileSave);
        return false;
      }
      granted = kind;
      req.continueGranted = kind === "continue";
      this.trace("event=authorize attempt=" + attempt + " action=" + kind);
      return true;
    };
    let result;
    try {
      result = await this.invoke({
        helperPath: this.helperPath, pid: req.pid, startedAtMs: req.startedAtMs, executable: req.executable,
        language: req.language, screen: req.screen, afterIntro: req.introSent, authorize, trace: this.trace
      });
    } finally {
      open = false; // an expired helper cannot authorize itself on a subsequent poll
    }
    if (this.request !== req) return;
    this.trace("event=helper attempt=" + attempt + " result=" + (RESULTS.has(result) ? result : "unknown"));
    if (result === "deferred" && (!challenged || granted)) {
      req.continueGranted = false;
      this.expired(req);
      return;
    }
    if (!challenged && RETRYABLE.has(result)) {
      // Never leave an unfamiliar dialog hidden behind the loading screen.
      if (req.screen && result !== "not-focused" && result !== "input-busy") {
        const settling = result === "changed" || (req.introSent && result === "intro-visible");
        if (!settling || req.rechecked) return this.finish();
        req.rechecked = true;
      }
      this.expired(req);
      return;
    }
    if (granted === "intro" && result === "intro-sent") {
      req.introSent = true;
      req.rechecked = false;
      if (!this.expired(req)) this.notify({ pending: true, message: "Early Access acknowledged. Waiting for Continue." });
      return;
    }
    if (granted !== "continue" || result !== "sent") return this.finish(req.continueGranted ? noConfirmation : noClick);
    req.sent = true;
    req.revealAt = this.now() + 3000;
    req.deadline = this.now() + CONFIRM_TIMEOUT;
    this.notify({ pending: true, message: "Continue sent. Waiting for Bellwright to confirm the save load." });
  }
}

module.exports = { BellwrightContinue, invokeMenu, openLoadingScreen };
