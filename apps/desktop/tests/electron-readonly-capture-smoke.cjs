const { mkdtempSync, rmSync } = require("node:fs");
const { tmpdir } = require("node:os");
const path = require("node:path");

const { app, BrowserWindow } = require("electron");
const { BossConnector } = require("../dist/src/connectors/boss/connector.js");
const {
  createBossReadOnlyJobIndexProbeScript,
} = require("../dist/src/connectors/boss/read-only-job-index.js");
const {
  BossReadOnlyNetworkCapture,
} = require("../dist/src/connectors/boss/read-only-network-capture.js");
const {
  createBossReadOnlyValueProbeScript,
} = require("../dist/src/connectors/boss/value-probe.js");
const { BossFixtureServer } = require("../dist/tests/fixture-server.js");

const smokeUserData = mkdtempSync(
  path.join(tmpdir(), "jobpilot-readonly-capture-"),
);
app.setPath("userData", smokeUserData);

app.whenReady().then(async () => {
  const fixture = new BossFixtureServer();
  let window;
  let capture;
  let exitCode = 0;
  try {
    await fixture.start();
    window = new BrowserWindow({
      show: false,
      webPreferences: {
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        webSecurity: true,
      },
    });
    await window.loadURL(`${fixture.origin}/web/geek/jobs`);
    const electronDebugger = window.webContents.debugger;
    const debuggerPort = {
      attach: (version) => electronDebugger.attach(version),
      detach: () => electronDebugger.detach(),
      isAttached: () => electronDebugger.isAttached(),
      off: (event, listener) => electronDebugger.off(event, listener),
      on: (event, listener) => electronDebugger.on(event, listener),
      sendCommand: (method, params, sessionId) =>
        sessionId
          ? electronDebugger.sendCommand(method, params, sessionId)
          : electronDebugger.sendCommand(method, params),
    };
    capture = new BossReadOnlyNetworkCapture(debuggerPort, fixture.origin);
    capture.navigate(window.webContents.getURL());
    await capture.start();
    const loaded = new Promise((resolve, reject) => {
      const timeout = setTimeout(
        () => reject(new Error("fixture_reload_timeout")),
        10_000,
      );
      window.webContents.once("did-finish-load", () => {
        clearTimeout(timeout);
        resolve();
      });
    });
    window.webContents.reload();
    await loaded;
    const captureDeadline = Date.now() + 5_000;
    while (
      capture.getLatestJobs().length === 0 &&
      Date.now() < captureDeadline
    ) {
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
    const connector = new BossConnector(
      window.webContents,
      window.webContents.session,
      () => {},
      fixture.origin,
    );
    connector.setCapturedJobCandidatesProvider(() => capture.getLatestJobs());
    connector.resumeReadOnly();
    const productionCapability = await connector.detectCapability();
    const productionJobs = await connector.scanVisibleResults(50);
    const probe = await window.webContents.executeJavaScript(
      createBossReadOnlyJobIndexProbeScript(
        fixture.origin,
        capture.getLatestJobs(),
      ),
    );
    const detailAccess = probe.records[0] ?? null;
    await window.loadURL(
      `${fixture.origin}/web/geek/jobs-production-no-capture`,
    );
    connector.setCapturedJobCandidatesProvider(() => []);
    connector.resumeReadOnly();
    const noCaptureCapability = await connector.detectCapability();
    const noCaptureJobs = await connector.scanVisibleResults(50);
    await window.loadURL(
      `${fixture.origin}/job_detail/synthetic-e2e-primary.html?readonlyApi=1`,
    );
    const detailProbe = await window.webContents.executeJavaScript(
      createBossReadOnlyValueProbeScript(fixture.origin, detailAccess),
    );
    await window.loadURL(`${fixture.origin}/web/chat/index?readonlyValues=1`);
    const conversationProbe = await window.webContents.executeJavaScript(
      createBossReadOnlyValueProbeScript(fixture.origin),
    );
    const output = {
      capturedRecordCount: capture.getLatestJobs().length,
      productionCapability: productionCapability.kind,
      productionCapabilityReason: productionCapability.reason,
      productionJobCount: productionJobs.length,
      noCaptureCapability: noCaptureCapability.kind,
      noCaptureJobCount: noCaptureJobs.length,
      indexReason: probe.reason,
      indexVisibleRecordCount: probe.visible_record_count,
      indexJobIdMatchCount: probe.job_id_match_count,
      indexTitleMatchCount: probe.title_match_count,
      indexCompanyMatchCount: probe.company_match_count,
      indexIdentityMatchCount: probe.identity_match_count,
      indexReady: probe.ready,
      detailApiIdentityMatchCount:
        detailProbe.detail?.api_identity_match_count ?? 0,
      detailApiSearchIndexMatchCount:
        detailProbe.detail?.api_search_index_match_count ?? 0,
      detailReady: detailProbe.ready,
      detailReason: detailProbe.reason,
      detailValueSource: detailProbe.detail?.value_source ?? "none",
      conversationDirectPlatformTimeCount:
        conversationProbe.conversation?.direct_platform_time_count ?? 0,
      conversationInheritedPlatformTimeCount:
        conversationProbe.conversation?.inherited_platform_time_count ?? 0,
      conversationPlatformTimeCount:
        conversationProbe.conversation?.platform_time_count ?? 0,
      conversationReady: conversationProbe.ready,
      network: capture.getTelemetry(),
      writeActionsExecuted:
        probe.write_actions_executed +
        detailProbe.write_actions_executed +
        conversationProbe.write_actions_executed,
    };
    process.stdout.write(`${JSON.stringify(output)}\n`);
    if (
      output.capturedRecordCount !== 2 ||
      output.productionCapability !== "search" ||
      output.productionCapabilityReason !== "unique_search_root" ||
      output.productionJobCount !== 2 ||
      output.noCaptureCapability !== "search" ||
      output.noCaptureJobCount !== 2 ||
      output.indexIdentityMatchCount !== 2 ||
      output.indexReady !== true ||
      output.detailApiIdentityMatchCount !== 1 ||
      output.detailApiSearchIndexMatchCount !== 1 ||
      output.detailReady !== true ||
      output.detailValueSource !== "same_origin_api" ||
      output.conversationDirectPlatformTimeCount !== 1 ||
      output.conversationInheritedPlatformTimeCount !== 1 ||
      output.conversationPlatformTimeCount !== 2 ||
      output.conversationReady !== true ||
      output.writeActionsExecuted !== 0
    ) {
      exitCode = 1;
    }
  } catch (error) {
    process.stderr.write(
      `${JSON.stringify({ error: error instanceof Error ? error.message : "unknown" })}\n`,
    );
    exitCode = 1;
  } finally {
    if (capture) await capture.stop();
    if (window && !window.isDestroyed()) window.destroy();
    await fixture.close();
    try {
      rmSync(smokeUserData, { force: true, recursive: true });
    } catch {
      // Windows may keep Chromium profile files locked until process exit.
    }
    app.exit(exitCode);
  }
});
