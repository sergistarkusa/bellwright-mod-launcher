const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { app, BrowserWindow } = require("electron");
const { listGames, publicGame } = require("../game-registry");
const packageInfo = require("../package.json");

const projectRoot = path.resolve(__dirname, "..");
const outputRoot = path.resolve(projectRoot, "..", "_build", "LauncherLayoutTests");

function stateFor(game, mods = [], conflicts = []) {
  const latestSave = game.id === "warhammer3"
    ? {
        name: "Wissenland & Nuln_Quick Save.121311096706.save",
        path: "C:\\Users\\Tester\\AppData\\Roaming\\The Creative Assembly\\Warhammer3\\save_games\\Wissenland & Nuln_Quick Save.121311096706.save",
        lastChanged: 300
      }
    : { name: "Tester_auto.sav", path: "C:\\Test\\Tester_auto.sav", mtimeMs: 300 };
  return {
    game,
    gameRoot: "",
    modsRoot: "",
    workshopRoot: "",
    modLoadOrderPath: "",
    appId: game.id === "warhammer3" ? "1142710" : "1812450",
    gameRunning: false,
    continuePending: false,
    latestSave,
    nativeRuntime: { phase: "idle", label: "Idle", message: "", loaded: 0, total: 0, mods: [] },
    mods,
    conflicts,
    activeConflictCount: conflicts.filter((conflict) => conflict.bothActive).length,
    pathSummary: game.id === "warhammer3"
      ? "Workshop files stay in place | Managed through used_mods.txt"
      : "Local preview paths"
  };
}

function missingInstallationStateFor(game) {
  const installationMessage = `${game.label} is not installed. Install it through Steam, then click Refresh.`;
  return {
    ...stateFor(game),
    gameInstalled: false,
    installationMessage,
    pathSummary: installationMessage,
    latestSave: null,
    nativeRuntime: {
      phase: "unavailable",
      label: "Game not installed",
      message: installationMessage,
      loaded: 0,
      total: 0,
      mods: []
    }
  };
}

function bellwrightPreview(game) {
  const mods = [
    {
      title: "Faster Town NPCs", folderName: "3755403578", modName: "FasterTownNPCs",
      source: "workshop", status: "active", loadOrderIndex: 0
    },
    {
      title: "Settlement Immigration", folderName: "SettlementImmigration",
      source: "local", status: "active", loadOrderIndex: 1
    },
    {
      title: "Free Travel Signs", folderName: "FreeTravelSigns",
      source: "local", status: "disabled"
    },
    {
      title: "Spoiled Food Decay", folderName: "AutomaticSpoiledFoodDecay",
      source: "local", status: "disabled"
    }
  ];
  return {
    ...stateFor(game, mods),
    pathSummary: "Continue from last save · Sample mods and save"
  };
}

app.whenReady().then(async () => {
  const window = new BrowserWindow({
    width: 1120,
    height: 760,
    show: false,
    backgroundColor: "#101111",
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false
    }
  });

  await window.loadFile(path.join(projectRoot, "renderer", "index.html"));
  await new Promise((resolve) => setTimeout(resolve, 250));
  await fs.mkdir(outputRoot, { recursive: true });

  const descriptors = listGames().map(publicGame);

  // The hidden window has no launcher preload. Supply fixture data only.
  const preview = await window.webContents.executeJavaScript(`(async () => {
    games = ${JSON.stringify(descriptors)};
    appVersion.textContent = ${JSON.stringify("v" + packageInfo.version)};
    state = ${JSON.stringify(bellwrightPreview(descriptors[0]))};
    closeGameMenu();
    render();
    renderPresets();
    await document.fonts.ready;
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    return {
      version: appVersion.textContent,
      menuClosed: gameSwitcherMenu.hidden,
      ready: !continueButton.hidden && !continueButton.disabled,
      active: activeList.querySelectorAll(".modCard").length,
      available: availableList.querySelectorAll(".modCard").length
    };
  })()`);
  assert.deepEqual(preview, {
    version: "v" + packageInfo.version, menuClosed: true, ready: true, active: 2, available: 2
  });
  // Hidden Electron windows can take an extra compositor frame on high-DPI screens.
  await new Promise(resolve => setTimeout(resolve, 550));
  await fs.writeFile(
    path.join(outputRoot, "bellwright-continue-preview.png"),
    (await window.webContents.capturePage()).resize({ width: 1108, quality: "best" }).toPNG()
  );

  await window.webContents.executeJavaScript(`
    state = ${JSON.stringify(stateFor(descriptors[0]))};
    render();
  `);
  await new Promise((resolve) => setTimeout(resolve, 150));

  const bellwrightMetrics = await window.webContents.executeJavaScript(`(() => {
    const heading = document.querySelector("#gameHeading");
    const headingRect = heading.getBoundingClientRect();
    const statusStrip = document.querySelector(".statusStrip");
    const statusStripRect = statusStrip.getBoundingClientRect();
    const visibleStatusRects = [...statusStrip.querySelectorAll(".statusItem")]
      .filter((item) => !item.hidden)
      .map((item) => item.getBoundingClientRect());
    document.querySelector("#gameSwitcherButton").click();
    const menu = document.querySelector("#gameSwitcherMenu");
    const menuRect = menu.getBoundingClientRect();
    return {
      applicationTitle: document.title,
      applicationBrand: document.querySelector(".windowIdentity span")?.textContent,
      applicationIcon: document.querySelector(".windowIdentity img")?.getAttribute("src"),
      headingText: heading.textContent,
      headingHeight: headingRect.height,
      headingClientHeight: heading.clientHeight,
      headingScrollHeight: heading.scrollHeight,
      menuHidden: menu.hidden,
      menuExpanded: document.querySelector("#gameSwitcherButton").getAttribute("aria-expanded"),
      menuItemCount: menu.querySelectorAll(".gameSwitcherOption").length,
      menuBottom: menuRect.bottom,
      viewportHeight: window.innerHeight,
      nativeRuntimeHidden: document.querySelector("#nativeRuntimeStatusItem").hidden,
      visibleStatusCount: visibleStatusRects.length,
      statusColumnWidths: visibleStatusRects.map((rect) => rect.width),
      statusLastRight: visibleStatusRects.at(-1).right,
      statusStripRight: statusStripRect.right,
      continueHidden: document.querySelector("#continueButton").hidden,
      continueDisabled: document.querySelector("#continueButton").disabled,
      continueTitle: document.querySelector("#continueButton").title
    };
  })()`);
  assert.equal(bellwrightMetrics.applicationTitle, "ExOne Mod Launcher");
  assert.equal(bellwrightMetrics.applicationBrand, "ExOne Mod Launcher");
  assert.equal(bellwrightMetrics.applicationIcon, "./assets/branding/exone-lion-titlebar-24.png");
  assert.equal(bellwrightMetrics.headingText, "Bellwright Mod Launcher");
  assert.ok(bellwrightMetrics.headingClientHeight >= bellwrightMetrics.headingScrollHeight);
  assert.equal(bellwrightMetrics.menuHidden, false);
  assert.equal(bellwrightMetrics.menuExpanded, "true");
  assert.equal(bellwrightMetrics.menuItemCount, 2);
  assert.ok(bellwrightMetrics.menuBottom <= bellwrightMetrics.viewportHeight);
  assert.equal(bellwrightMetrics.nativeRuntimeHidden, false);
  assert.equal(bellwrightMetrics.visibleStatusCount, 5);
  assert.ok(Math.max(...bellwrightMetrics.statusColumnWidths) - Math.min(...bellwrightMetrics.statusColumnWidths) <= 1);
  assert.ok(Math.abs(bellwrightMetrics.statusLastRight - bellwrightMetrics.statusStripRight) <= 1);
  assert.equal(bellwrightMetrics.continueHidden, false);
  assert.equal(bellwrightMetrics.continueDisabled, false);
  assert.match(bellwrightMetrics.continueTitle, /Bellwright chooses the save.*main menu by its layout.*You can switch apps/);
  assert.match(bellwrightMetrics.continueTitle, /Tester_auto\.sav/);
  await fs.writeFile(
    path.join(outputRoot, "game-switcher-bellwright.png"),
    (await window.webContents.capturePage()).toPNG()
  );

  const resumeChecks = await window.webContents.executeJavaScript(`(() => {
    closeGameMenu();
    const button = document.querySelector("#continueButton");
    const launch = document.querySelector("#launchButton");
    const snapshot = () => [button.disabled, launch.disabled, button.getAttribute("aria-busy")];
    state.latestSave = null;
    render();
    const noSaves = snapshot();
    state.latestSave = { name: "Current profile" };
    state.continuePending = true;
    render();
    const restored = snapshot();
    state.continuePending = false;
    handleBellwrightContinueStatus({ pending: true, message: "Waiting for the menu" });
    render();
    const waiting = snapshot();
    const progress = document.querySelector("#pathLine").textContent;
    handleBellwrightContinueStatus({ pending: false, message: "Check the game", error: true });
    const stopped = snapshot();
    const error = document.querySelector("#toast").classList.contains("error");
    document.querySelector("#toast").hidden = true;
    state.gameRunning = true;
    render();
    return { noSaves, restored, waiting, progress, stopped, error, running: snapshot() };
  })()`);
  assert.deepEqual(resumeChecks.noSaves, [true, false, "false"]);
  assert.deepEqual(resumeChecks.restored, [true, true, "true"]);
  assert.deepEqual(resumeChecks.waiting, [true, true, "true"]);
  assert.equal(resumeChecks.progress, "Waiting for the menu");
  assert.deepEqual(resumeChecks.stopped, [false, false, "false"]);
  assert.equal(resumeChecks.error, true);
  assert.deepEqual(resumeChecks.running, [true, true, "false"]);

  const warhammerMods = [
    {
      folderName: "111",
      displayFolderName: "example_active.pack",
      modName: "example_active.pack",
      title: "Example Active Mod",
      description: "",
      author: "Unknown",
      tag: "Steam Workshop",
      status: "active",
      source: "workshop",
      sourceRoot: "C:\\Workshop",
      workshopId: "111",
      steamId: 111,
      loadOrderIndex: 0,
      priority: 1,
      packageCount: 1,
      activeConflictCount: 1,
      conflictCount: 1,
      conflictSeverity: "medium"
    },
    {
      folderName: "222",
      displayFolderName: "example_available.pack",
      modName: "example_available.pack",
      title: "Example Available Mod",
      description: "",
      author: "Unknown",
      tag: "Steam Workshop",
      status: "disabled",
      source: "workshop",
      sourceRoot: "C:\\Workshop",
      workshopId: "222",
      steamId: 222,
      loadOrderIndex: null,
      priority: null,
      packageCount: 1,
      activeConflictCount: 0,
      conflictCount: 0
    },
    {
      folderName: "333",
      displayFolderName: "weather_overhaul.pack",
      modName: "weather_overhaul.pack",
      title: "Weather Overhaul",
      description: "",
      author: "Unknown",
      tag: "Steam Workshop",
      status: "active",
      source: "workshop",
      sourceRoot: "C:\\Workshop",
      workshopId: "333",
      steamId: 333,
      loadOrderIndex: 1,
      priority: 2,
      packageCount: 1,
      activeConflictCount: 1,
      conflictCount: 1,
      conflictSeverity: "medium"
    }
  ];
  const warhammerConflicts = [
    {
      id: "workshop:111|workshop:333",
      kind: "pack-file-overlap",
      severity: "medium",
      bothActive: true,
      duplicateInstall: false,
      assetCount: 2,
      resolution: "load-order",
      resolutionNote: "Load order applies to these matching files; priority #1 is highest.",
      resolutionCounts: { loadOrder: 2, database: 0, movie: 0 },
      assets: [
        {
          path: "script\\campaign\\shared.lua",
          leftOperations: ["packed file"],
          rightOperations: ["packed file"]
        },
        {
          path: "variantmeshes\\shared.model",
          leftOperations: ["packed file"],
          rightOperations: ["packed file"]
        }
      ],
      mods: [
        { key: "workshop:111", title: "Example Active Mod", loadOrderIndex: 0 },
        { key: "workshop:333", title: "Weather Overhaul", loadOrderIndex: 1 }
      ],
      winner: { key: "workshop:111", title: "Example Active Mod", loadOrderIndex: 0 }
    }
  ];
  const warhammerMetrics = await window.webContents.executeJavaScript(`(() => {
    closeGameMenu();
    state = ${JSON.stringify(stateFor(descriptors[1], warhammerMods, warhammerConflicts))};
    render();
    const heading = document.querySelector("#gameHeading");
    const conflictBadge = document.querySelector("#activeList .conflictBadge");
    const firstActiveMod = state.mods.find((mod) => mod.status === "active");
    const statusStrip = document.querySelector(".statusStrip");
    const statusStripRect = statusStrip.getBoundingClientRect();
    const visibleStatusRects = [...statusStrip.querySelectorAll(".statusItem")]
      .filter((item) => !item.hidden)
      .map((item) => item.getBoundingClientRect());
    const badgeRect = conflictBadge.getBoundingClientRect();
    showConflictTooltip(firstActiveMod, {
      currentTarget: conflictBadge,
      clientX: badgeRect.right,
      clientY: badgeRect.top
    });
    return {
      headingText: heading.textContent,
      headingClientHeight: heading.clientHeight,
      headingScrollHeight: heading.scrollHeight,
      availableAction: document.querySelector("#availableList .toggleButton span")?.textContent,
      activeAction: document.querySelector("#activeList .toggleButton span")?.textContent,
      activeOrderControls: document.querySelectorAll("#activeList .orderButton").length,
      logoSource: document.querySelector("#gameMark img")?.getAttribute("src"),
      launchDisabled: document.querySelector("#launchButton")?.disabled,
      continueDisabled: document.querySelector("#continueButton")?.disabled,
      continueHidden: document.querySelector("#continueButton")?.hidden,
      continueTitle: document.querySelector("#continueButton")?.getAttribute("title"),
      nativeRuntimeHidden: document.querySelector("#nativeRuntimeStatusItem")?.hidden,
      visibleStatusCount: visibleStatusRects.length,
      statusColumnWidths: visibleStatusRects.map((rect) => rect.width),
      statusLastRight: visibleStatusRects.at(-1).right,
      statusStripRight: statusStripRect.right,
      folderDisabled: document.querySelector("#folderButton")?.disabled,
      presetDisabled: document.querySelector("#savePresetButton")?.disabled,
      conflictBadgeText: conflictBadge.textContent.trim(),
      conflictCountForFirstActive: getConflictsForMod(firstActiveMod).length,
      conflictTooltipHidden: document.querySelector("#conflictTooltip").hidden,
      conflictTooltipText: document.querySelector("#conflictTooltip").textContent
    };
  })()`);
  assert.equal(warhammerMetrics.headingText, "WARHAMMER III Mod Launcher");
  assert.ok(warhammerMetrics.headingClientHeight >= warhammerMetrics.headingScrollHeight);
  assert.equal(warhammerMetrics.availableAction, "Activate");
  assert.equal(warhammerMetrics.activeAction, "Deactivate");
  assert.equal(warhammerMetrics.activeOrderControls, 4);
  assert.equal(warhammerMetrics.logoSource, "./assets/games/warhammer3-icon.png");
  assert.equal(warhammerMetrics.launchDisabled, false);
  assert.equal(warhammerMetrics.continueDisabled, false);
  assert.equal(warhammerMetrics.continueHidden, false);
  assert.match(warhammerMetrics.continueTitle, /Wissenland & Nuln_Quick Save\.121311096706\.save/);
  assert.equal(warhammerMetrics.nativeRuntimeHidden, true);
  assert.equal(warhammerMetrics.visibleStatusCount, 4);
  assert.ok(Math.max(...warhammerMetrics.statusColumnWidths) - Math.min(...warhammerMetrics.statusColumnWidths) <= 1);
  assert.ok(Math.abs(warhammerMetrics.statusLastRight - warhammerMetrics.statusStripRight) <= 1);
  assert.equal(warhammerMetrics.folderDisabled, false);
  assert.equal(warhammerMetrics.presetDisabled, false);
  assert.equal(warhammerMetrics.conflictBadgeText, "1");
  assert.equal(warhammerMetrics.conflictCountForFirstActive, 1);
  assert.equal(warhammerMetrics.conflictTooltipHidden, false);
  assert.match(warhammerMetrics.conflictTooltipText, /Active file overlap/);
  assert.match(warhammerMetrics.conflictTooltipText, /shared internal files/);
  assert.match(warhammerMetrics.conflictTooltipText, /Priority winner: Example Active Mod/);
  assert.match(warhammerMetrics.conflictTooltipText, /priority #1 is highest/);
  window.setSize(900, 640);
  await new Promise((resolve) => setTimeout(resolve, 100));
  const compactMetrics = await window.webContents.executeJavaScript(`(() => {
    const topbar = document.querySelector(".topbar");
    const actions = document.querySelector(".actions");
    const launch = document.querySelector("#launchButton");
    const resume = document.querySelector("#continueButton");
    const topbarRect = topbar.getBoundingClientRect();
    const actionsRect = actions.getBoundingClientRect();
    return {
      topbarClientWidth: topbar.clientWidth,
      topbarScrollWidth: topbar.scrollWidth,
      actionsRight: actionsRect.right,
      topbarRight: topbarRect.right,
      launchRight: launch.getBoundingClientRect().right,
      continueLeft: resume.getBoundingClientRect().left
    };
  })()`);
  assert.ok(compactMetrics.topbarScrollWidth <= compactMetrics.topbarClientWidth + 1);
  assert.ok(compactMetrics.actionsRight <= compactMetrics.topbarRight + 1);
  assert.ok(compactMetrics.continueLeft >= compactMetrics.launchRight);
  await new Promise((resolve) => setTimeout(resolve, 150));
  await fs.writeFile(
    path.join(outputRoot, "game-switcher-warhammer3-900.png"),
    (await window.webContents.capturePage()).toPNG()
  );

  const missingInstallationMetrics = [];
  for (const game of descriptors) {
    const missingState = missingInstallationStateFor(game);
    const metrics = await window.webContents.executeJavaScript(`(() => {
      closeGameMenu();
      hideConflictTooltip();
      state = ${JSON.stringify(missingState)};
      render();
      return {
        gameId: state.game.id,
        gameState: document.querySelector("#gameState")?.textContent,
        pathLine: document.querySelector("#pathLine")?.textContent,
        availableTitle: document.querySelector("#availableColumnTitle")?.textContent,
        availableHint: document.querySelector("#availableColumnHint")?.textContent,
        activeTitle: document.querySelector("#activeColumnTitle")?.textContent,
        activeHint: document.querySelector("#activeColumnHint")?.textContent,
        availableEmpty: document.querySelector("#availableEmpty")?.textContent,
        activeEmpty: document.querySelector("#activeEmpty")?.textContent,
        launchDisabled: document.querySelector("#launchButton")?.disabled,
        folderDisabled: document.querySelector("#folderButton")?.disabled,
        searchDisabled: document.querySelector("#searchInput")?.disabled,
        presetDisabled: document.querySelector("#savePresetButton")?.disabled,
        continueDisabled: document.querySelector("#continueButton")?.disabled,
        continueHidden: document.querySelector("#continueButton")?.hidden,
        refreshDisabled: document.querySelector("#refreshButton")?.disabled
      };
    })()`);
    assert.equal(metrics.gameId, game.id);
    assert.equal(metrics.gameState, "Not installed");
    assert.equal(metrics.pathLine, missingState.installationMessage);
    assert.equal(metrics.availableTitle, "Game not installed");
    assert.equal(metrics.availableHint, "Install it through Steam, then click Refresh.");
    assert.equal(metrics.activeTitle, "No changes made");
    assert.equal(metrics.activeHint, "No game files were created or changed.");
    assert.equal(metrics.availableEmpty, missingState.installationMessage);
    assert.equal(metrics.activeEmpty, "No game files were created or changed.");
    assert.equal(metrics.launchDisabled, true);
    assert.equal(metrics.folderDisabled, true);
    assert.equal(metrics.searchDisabled, true);
    assert.equal(metrics.presetDisabled, true);
    assert.equal(metrics.continueDisabled, true);
    assert.equal(metrics.continueHidden, false);
    assert.equal(metrics.refreshDisabled, false);
    missingInstallationMetrics.push(metrics);
    await window.webContents.executeJavaScript(
      "new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))"
    );
    await fs.writeFile(
      path.join(outputRoot, `game-switcher-${game.id}-not-installed.png`),
      (await window.webContents.capturePage()).toPNG()
    );
  }

  console.log(JSON.stringify({
    preview,
    bellwright: bellwrightMetrics,
    resumeChecks,
    warhammer3: warhammerMetrics,
    compact: compactMetrics,
    missingInstallations: missingInstallationMetrics
  }, null, 2));
  window.destroy();
  app.quit();
}).catch((error) => {
  console.error(error);
  app.exitCode = 1;
  app.quit();
});
