// Offline only. Read archived logs, substitute the window helper and simulate
// an advancing game clock. Never start Steam, a game, a watcher or a helper.
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { BellwrightContinue } = require("../bellwright-continue");
const { inspectBellwrightLog } = require("../bellwright-log");

async function replay(text) {
  const header = /Log file open, (\d\d)\/(\d\d)\/(\d\d) (\d\d):(\d\d):(\d\d)/.exec(text);
  if (!header) return "unknown header";
  const [, month, day, year, hour, minute, second] = header;
  const start = new Date(2000 + Number(year), month - 1, day, hour, minute, second).getTime();
  const executable = "mock/BellwrightGame-Win64-Shipping.exe";
  const processInfo = { pid: 1, path: executable, startTime: new Date(start).toISOString() };
  const prefix = /^\[(\d{4})\.(\d\d)\.(\d\d)-(\d\d)\.(\d\d)\.(\d\d):(\d{3})\]/;
  const chunks = text.split(/(?<=\n)/);
  const events = [];
  let offset = 0, ready = false, actions = 0, ms = start - 1000;
  const monitor = new BellwrightContinue({
    savedRoot: "mock", now: () => ms, notify: e => events.push(e),
    inspect: async () => inspectBellwrightLog(text.slice(0, offset), start),
    invoke: async ({ authorize }) => {
      assert.equal(ready, true);
      assert.equal(await authorize(), true);
      actions++;
      return "sent";
    }
  });
  monitor.start({ executable });
  for (const line of chunks) {
    offset += line.length;
    const stamp = prefix.exec(line);
    if (!stamp) continue;
    if (!/LogLoad: LoadMap:|Load map complete |loading save games during|AdvanceToMainMenu|SetupGameClientSubsystem|BeginTearingDown|Loaded save '|Engine exit requested/.test(line)) continue;
    const [, y, m, d, h, min, sec, milli] = stamp;
    ms = Date.UTC(+y, m - 1, +d, +h, +min, +sec, +milli);
    if (line.includes(".SetupGameClientSubsystem (FlowControlNodeCompleted)")) ready = true;
    await monitor.poll(processInfo, { phase: "inactive", total: 0, loaded: 0 });
    if (!monitor.pending) break;
  }
  assert.ok(actions <= 1);
  if (!ready) assert.equal(actions, 0);
  const confirmedWithinTimeout = events.at(-1)?.error === false;
  const recordedLoad = text.includes("LogPersistence: Loaded save '");
  assert.equal(actions, Number(ready), "Each completed startup should produce exactly one simulated action");
  return { ready, simulatedActions: actions, recordedLoad, confirmedWithinTimeout };
}

async function main() {
  const dir = process.argv[2] || path.join(process.env.LOCALAPPDATA, "Bellwright", "Saved", "Logs");
  const names = (await fs.readdir(dir)).filter(n => /^Bellwright-backup-[\d.-]+\.log$/i.test(n)).sort();
  if (!names.length) throw new Error("No archived Bellwright logs found.");
  for (const name of names) {
    const text = await fs.readFile(path.join(dir, name), "utf8");
    console.log(name, await replay(text));
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
