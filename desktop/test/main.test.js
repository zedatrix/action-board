const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { readFileSync } = require("node:fs");
const { setImmediate } = require("node:timers/promises");
const { runInNewContext } = require("node:vm");
const test = require("node:test");

const source = readFileSync(require.resolve("../main"), "utf8");

function desktop(env = {}) {
  const loads = [];
  const scripts = [];
  const editItems = [];
  const timers = new Map();
  let clock = 0;
  let nextTimer = 0;
  let crashes = 0;
  let menu;
  let webPreferences;
  const contents = Object.assign(new EventEmitter(), {
    isDestroyed: () => false,
    forcefullyCrashRenderer() {
      crashes += 1;
      contents.emit("render-process-gone", {}, { reason: "killed" });
    },
    setWindowOpenHandler() {},
    executeJavaScript(script) {
      scripts.push(script);
      return Promise.resolve([]);
    },
  });
  class TestWindow extends EventEmitter {
    constructor(options) {
      super();
      webPreferences = options.webPreferences;
    }

    webContents = contents;
    isDestroyed = () => false;
    isMinimized = () => false;
    show() {}
    focus() {}
    loadURL(url) {
      loads.push(url);
      return Promise.resolve();
    }
  }
  const electron = {
    app: {
      isPackaged: false,
      setPath() {},
      setName() {},
      requestSingleInstanceLock: () => true,
      on() {},
      whenReady: () => ({ then() {} }),
      focus() {},
    },
    BrowserWindow: TestWindow,
    Menu: {
      buildFromTemplate(template) {
        const edit = template.find(({ role }) => role === "editMenu");
        edit.submenu = { append: (item) => editItems.push(item) };
        return { getMenuItemById: (id) => template.find((item) => item.id === id) };
      },
      setApplicationMenu(value) { menu = value; },
    },
    MenuItem: class { constructor(item) { Object.assign(this, item); } },
    nativeImage: { createFromPath: () => ({}) },
    shell: { openExternal: () => assert.fail("Unexpected external navigation") },
  };
  runInNewContext(source + "\ncreateWindow(false); buildMenu();", {
    require: (id) => id === "electron" ? electron : id === "./logic" ? require("../logic") : require(id),
    __dirname: require("node:path").dirname(require.resolve("../main")),
    process: { env: { ACTION_BOARD_URL: "http://127.0.0.1:8085", ...env }, platform: "linux" },
    console: { log() {} },
    URL,
    AbortSignal,
    performance: { now: () => clock },
    fetch: async () => ({ ok: true }),
    setTimeout(fn, ms) {
      const id = ++nextTimer;
      timers.set(id, { fn, time: clock + ms });
      return id;
    },
    clearTimeout: (id) => timers.delete(id),
  });
  return {
    contents, loads, scripts, editItems, menu, webPreferences,
    get crashes() { return crashes; },
    advance(ms) {
      const end = clock + ms;
      while (timers.size) {
        const [id, { fn, time }] = [...timers].sort((a, b) => a[1].time - b[1].time)[0];
        if (time > end) break;
        clock = time;
        timers.delete(id);
        fn();
      }
      clock = end;
    },
  };
}

const gone = (contents, reason = "crashed") => contents.emit("render-process-gone", {}, { reason });
const boardLoads = (loads) => loads.filter((url) => url === "http://127.0.0.1:8085").length;

test("disables background throttling only in smoke mode", () => {
  assert.equal(desktop().webPreferences.backgroundThrottling, undefined);
  assert.equal(desktop({ ACTION_BOARD_SMOKE: "1" }).webPreferences.backgroundThrottling, false);
});

test("the Edit menu opens board search and leaves Cmd-K to the renderer", async () => {
  const { menu, editItems, scripts } = desktop();
  assert.equal(menu.getMenuItemById("edit").role, "editMenu");
  const search = editItems.find(({ label }) => label === "Search…   ⌘K");
  assert.ok(search);
  assert.equal(search.accelerator, undefined);
  search.click();
  assert.deepEqual(scripts, ["window.actionBoardSearch?.()"]);
});

test("reloads three times in a minute, then waits for the Reload link", async () => {
  const { contents, loads } = desktop();

  gone(contents, "clean-exit");
  assert.equal(loads.length, 0);
  for (let i = 1; i <= 3; i++) {
    gone(contents);
    await setImmediate();
    assert.equal(boardLoads(loads), i);
  }

  gone(contents);
  const fallback = decodeURIComponent(loads.at(-1));
  assert.match(fallback, /Automatic reloads have stopped/);
  assert.match(fallback, /href="action-board:\/\/retry">Reload</);
  gone(contents);
  assert.equal(boardLoads(loads), 3);
  assert.equal(decodeURIComponent(loads.at(-1)), fallback);

  let prevented = false;
  contents.emit("will-navigate", { preventDefault() { prevented = true; } }, "action-board://retry");
  await setImmediate();
  assert.ok(prevented);
  assert.equal(boardLoads(loads), 4);
});

test("expires automatic reloads outside the rolling minute", async () => {
  const { contents, loads, advance } = desktop();
  for (let i = 0; i < 3; i++) {
    gone(contents);
    await setImmediate();
    advance(20_000);
  }
  gone(contents);
  await setImmediate();
  assert.equal(boardLoads(loads), 4);
});

test("cancels the watchdog when responsive and forces a crash after a ten-second hang", async () => {
  const fixture = desktop();
  const { contents, loads, advance } = fixture;
  contents.emit("unresponsive");
  advance(9_999);
  contents.emit("responsive");
  advance(1);
  assert.equal(fixture.crashes, 0);

  contents.emit("unresponsive");
  advance(9_999);
  assert.equal(fixture.crashes, 0);
  contents.emit("unresponsive");
  advance(1);
  await setImmediate();
  assert.equal(fixture.crashes, 1);
  assert.equal(boardLoads(loads), 1);
});

test("ignores aborted loads and cancels retries after a successful navigation", async () => {
  const { contents, loads, advance } = desktop();
  contents.emit("did-fail-load", {}, -3, "aborted", "", true);
  contents.emit("did-fail-load", {}, -2, "failed", "", false);
  advance(2_000);
  assert.equal(loads.length, 0);

  contents.emit("did-fail-load", {}, -2, "failed", "", true);
  contents.emit("did-navigate");
  advance(2_000);
  assert.equal(loads.length, 0);

  contents.emit("did-fail-load", {}, -2, "failed", "", true);
  advance(2_000);
  await setImmediate();
  assert.equal(boardLoads(loads), 1);
});
