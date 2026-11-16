import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

const repository = path.resolve(__dirname, "..", "..", "..");

function script(name: string): string {
  return readFileSync(path.join(repository, "scripts", name), "utf8");
}

describe("Spec 003 canonical script safety", () => {
  it("uses validated role-specific free-disk thresholds and fails closed below them", () => {
    const preflight = script("preflight-spec003.ps1");
    const thresholds: Record<"implementation" | "acceptance", number> = {
      implementation: Number.NaN,
      acceptance: Number.NaN,
    };
    for (const match of preflight.matchAll(
      /^\s*(implementation|acceptance)\s*=\s*(\d+)\s*$/gmu,
    )) {
      const role = match[1];
      const threshold = match[2];
      if (
        (role === "implementation" || role === "acceptance") &&
        threshold !== undefined
      ) {
        thresholds[role] = Number(threshold);
      }
    }
    const diskConditionPasses = (
      role: "implementation" | "acceptance",
      freeGb: number,
    ): boolean => freeGb >= thresholds[role];

    expect(thresholds).toEqual({ implementation: 10, acceptance: 5 });
    expect(preflight).toContain(
      "[ValidateSet('implementation', 'acceptance')]",
    );
    expect(preflight).toContain(
      "$requiredFreeDiskGb = $minimumFreeDiskGbByRole[$Role]",
    );
    expect(preflight).toMatch(/\$freeGb\s+-ge\s+\$requiredFreeDiskGb/u);
    expect(preflight).not.toMatch(/\$freeGb\s+-ge\s+10\b/u);
    expect(preflight).not.toMatch(
      /\[(?:int|double|decimal)\]\s*\$(?:minimum|required)?freeDisk/iu,
    );
    const parameterBlock = preflight.slice(
      0,
      preflight.indexOf("$ErrorActionPreference"),
    );
    expect(
      [...parameterBlock.matchAll(/\$(\w+)/gu)].map((match) => match[1]),
    ).toEqual(["ComposeProject", "Role"]);
    expect(preflight).not.toMatch(/\$env:[^\r\n]*(?:free.?disk|threshold)/iu);
    expect(preflight).toContain("role=$Role");
    expect(preflight).toContain("free disk=${freeGb}GB");
    expect(preflight).toContain("required free disk>=${requiredFreeDiskGb}GB");

    expect(diskConditionPasses("acceptance", 7.35)).toBe(true);
    expect(diskConditionPasses("implementation", 7.35)).toBe(false);
    expect(diskConditionPasses("acceptance", 10)).toBe(true);
    expect(diskConditionPasses("implementation", 10)).toBe(true);
    expect(diskConditionPasses("acceptance", 4.99)).toBe(false);
    expect(diskConditionPasses("acceptance", 5)).toBe(true);
    expect(diskConditionPasses("implementation", 9.99)).toBe(false);
    expect(diskConditionPasses("implementation", 10)).toBe(true);

    const diskGateOwners = readdirSync(path.join(repository, "scripts"))
      .filter((name) => /spec003/iu.test(name))
      .filter((name) =>
        /\b(?:freeGb|requiredFreeDiskGb|minimumFreeDiskGbByRole)\b/u.test(
          script(name),
        ),
      );
    expect(diskGateOwners).toEqual(["preflight-spec003.ps1"]);

    const auditedThresholdSources = [
      ...readdirSync(path.join(repository, "scripts"))
        .filter((name) => /spec003/iu.test(name))
        .map((name) => script(name)),
      ...readdirSync(path.join(repository, "apps", "desktop", "tests"))
        .filter((name) => /spec003/iu.test(name))
        .map((name) =>
          readFileSync(
            path.join(repository, "apps", "desktop", "tests", name),
            "utf8",
          ),
        ),
    ];
    for (const source of auditedThresholdSources) {
      expect(source).not.toMatch(/(?<!\\)\$freeGb\s+-ge\s+10\b/u);
    }
  });

  it("pins every gate to its isolated Compose project", () => {
    const preflight = script("preflight-spec003.ps1");
    const tests = script("test-spec003.ps1");
    const acceptance = script("accept-spec003.ps1");

    expect(preflight).toContain("jobpilot-spec003-impl");
    expect(preflight).toContain("jobpilot-spec003-acceptance");
    expect(preflight).toContain("refuse the product Compose project");
    expect(tests).toContain("$ProjectName -ne 'jobpilot-spec003-impl'");
    expect(tests).toContain("refuse the product Compose project");
    expect(acceptance).toContain(
      "$ProjectName -ne 'jobpilot-spec003-acceptance'",
    );
  });

  it("never removes volumes, prunes Docker or terminates host processes", () => {
    for (const name of [
      "preflight-spec003.ps1",
      "test-spec003.ps1",
      "accept-spec003.ps1",
    ]) {
      const source = script(name);
      expect(source).not.toMatch(/docker\s+(?:container\s+)?(?:kill|rm)\b/iu);
      expect(source).not.toMatch(/docker\s+volume\s+rm\b/iu);
      expect(source).not.toMatch(/docker\s+system\s+prune\b/iu);
      expect(source).not.toMatch(/\bdown\b[^\r\n]*\s-v\b/iu);
      expect(source).not.toMatch(/\b(?:Stop-Process|taskkill)\b/iu);
      expect(source).not.toMatch(/Remove-Item[^\r\n]*-(?:Recurse|r)\b/iu);
    }
  });

  it("stops only the isolated acceptance project when G4 fails", () => {
    const acceptance = script("accept-spec003.ps1");

    expect(acceptance).toContain("$g4Passed = $false");
    expect(acceptance).toContain("if (-not $g4Passed)");
    expect(acceptance).toContain("$g4Passed = $true");
    expect(acceptance).toContain(
      "label=com.docker.compose.project=$ProjectName",
    );
    expect(acceptance).toContain("docker container stop");
    expect(acceptance).toContain(
      "G4 failure cleanup could not stop the isolated acceptance project.",
    );
    expect(acceptance.indexOf("$ProjectName -ne")).toBeLessThan(
      acceptance.indexOf("label=com.docker.compose.project=$ProjectName"),
    );
  });

  it("routes G4 only through the packaged synthetic desktop fixture", () => {
    const acceptance = script("accept-spec003.ps1");
    const desktopE2e = readFileSync(
      path.join(repository, "apps", "desktop", "tests", "desktop.e2e.ts"),
      "utf8",
    );
    expect(acceptance).toContain("tests/desktop.e2e.ts");
    expect(desktopE2e).toContain("BossFixtureServer");
    expect(desktopE2e).toContain("JOBPILOT_ACCEPTANCE_FIXTURE_ORIGIN");
    expect(desktopE2e).not.toContain("https://www.zhipin.com");
    expect(desktopE2e).toContain(
      'args: options.developerMode ? ["--developer-mode"] : []',
    );
    expect(desktopE2e).toContain(
      "fresh-cold-start-auto-auth-guide-interrupted",
    );
    expect(desktopE2e).toContain(
      "synthetic-search-detail-contact-without-manual-sync",
    );
    expect(desktopE2e).toContain(
      "real-port-conflict-recovers-without-owner-modification",
    );
    expect(desktopE2e).toContain(
      "synthetic-spec002-correct-key-upgrade-preserves-data",
    );
    expect(desktopE2e).toContain(
      "synthetic-spec002-wrong-key-fails-closed-zero-fingerprint-write",
    );
    expect(desktopE2e).toContain("realBossWrites: 0");
    expect(acceptance).toContain("spec003-g4-evidence.json");
    expect(acceptance).toContain("G4 canonical command executions");
  });

  it("owns all seven packaged processes and publishes evidence atomically", () => {
    const desktopE2e = readFileSync(
      path.join(repository, "apps", "desktop", "tests", "desktop.e2e.ts"),
      "utf8",
    );

    expect(
      desktopE2e.match(/await withDesktopApplication\(/gu) ?? [],
    ).toHaveLength(7);
    expect(desktopE2e.match(/\belectron\.launch\(/gu) ?? []).toHaveLength(1);
    expect(desktopE2e).not.toContain("launchDesktop");
    expect(desktopE2e).not.toContain("safeClose");
    expect(desktopE2e).not.toMatch(/electronApp\.process\(/u);
    expect(desktopE2e.match(/await quitThroughBridge\(/gu) ?? []).toHaveLength(
      6,
    );
    expect(desktopE2e.match(/\.waitForCloseAfter\(/gu) ?? []).toHaveLength(2);
    expect(desktopE2e.match(/\bbridge\.quit\(\)/gu) ?? []).toHaveLength(1);
    expect(desktopE2e).toContain("window.setTimeout(() => {");
    expect(desktopE2e).toContain("void bridge.quit();");
    expect(desktopE2e).toContain('return "desktop_quit_initiated";');
    expect(desktopE2e).not.toMatch(/(?:await|return)\s+bridge\.quit\(\)/u);
    expect(desktopE2e).not.toMatch(/Target (?:page|closed)/iu);
    expect(
      readFileSync(
        path.join(repository, "apps", "desktop", "playwright.config.ts"),
        "utf8",
      ),
    ).not.toMatch(/\bretries\s*:/u);
    expect(desktopE2e).toContain("expect(evidence.packagedExecutions).toBe(7)");
    expect(desktopE2e).toContain("expect(evidence.scenarios).toHaveLength(11)");
    expect(desktopE2e).toContain(
      "writeEvidenceLedgerAtomically(userDataRoot, evidence)",
    );
    expect(desktopE2e).toContain("renameSync(temporary, target)");
    expect(desktopE2e.indexOf("expect(evidence.scenarios)")).toBeLessThan(
      desktopE2e.indexOf("writeEvidenceLedgerAtomically(userDataRoot"),
    );
  });

  it("uses accessible control semantics instead of treating form values as text nodes", () => {
    const desktopE2e = readFileSync(
      path.join(repository, "apps", "desktop", "tests", "desktop.e2e.ts"),
      "utf8",
    );
    const automationSettings = readFileSync(
      path.join(
        repository,
        "apps",
        "web",
        "src",
        "views",
        "AutomationSettingsView.vue",
      ),
      "utf8",
    );

    expect(automationSettings).toContain('aria-label="任务名称"');
    expect(desktopE2e).not.toContain('getByText("Spec 003 合成工程岗位")');
    expect(desktopE2e).toMatch(
      /getByRole\("textbox",\s*\{\s*name: "任务名称",\s*exact: true,?\s*\}\)/u,
    );
    expect(desktopE2e).toContain('toHaveValue("Spec 003 合成工程岗位")');
    expect(desktopE2e).not.toContain(
      'getByRole("heading", { name: "Connector 只读诊断" })',
    );
    expect(desktopE2e).toContain(
      'getByText("Connector 只读诊断", { exact: true })',
    );

    const formAttributeValues = new Set(
      [
        ...automationSettings.matchAll(
          /(?:aria-label|placeholder)="([^"]+)"/gu,
        ),
      ].map((match) => match[1]),
    );
    const literalTextQueries = [
      ...desktopE2e.matchAll(/getByText\(\s*"([^"]+)"/gu),
    ].map((match) => match[1]);
    for (const query of literalTextQueries) {
      expect(formAttributeValues.has(query)).toBe(false);
    }
    expect(new Set(literalTextQueries)).toEqual(
      new Set(["已自动连接", "已就绪", "Connector 只读诊断"]),
    );

    expect(desktopE2e).not.toMatch(/\.textContent\b/u);
    expect(desktopE2e.match(/\.innerText\(\)/gu) ?? []).toHaveLength(1);
    expect(desktopE2e).toContain('main.locator("body").innerText()');
    expect(desktopE2e).not.toContain("allInnerTexts");
    expect(desktopE2e).not.toContain('locator("button:visible")');
    expect(desktopE2e).toContain(
      'getByRole("button", { name: label, exact: true })',
    );
    expect(desktopE2e).toContain('formalNavigation.getByRole("link", {');
  });

  it("pins the single formal BOSS workspace entry to the global Vue shell", () => {
    const app = readFileSync(
      path.join(repository, "apps", "web", "src", "App.vue"),
      "utf8",
    );
    const automationSettings = readFileSync(
      path.join(
        repository,
        "apps",
        "web",
        "src",
        "views",
        "AutomationSettingsView.vue",
      ),
      "utf8",
    );
    const frontendTests = readFileSync(
      path.join(repository, "apps", "web", "tests", "automation.spec.ts"),
      "utf8",
    );
    const desktopE2e = readFileSync(
      path.join(repository, "apps", "desktop", "tests", "desktop.e2e.ts"),
      "utf8",
    );
    const frontendSource = path.join(repository, "apps", "web", "src");
    const formalVueSources = [
      { name: "App.vue", source: app },
      ...readdirSync(path.join(frontendSource, "views"))
        .filter((name) => name.endsWith(".vue"))
        .map((name) => ({
          name: `views/${name}`,
          source: readFileSync(
            path.join(frontendSource, "views", name),
            "utf8",
          ),
        })),
    ];
    const exactEntryLocations = formalVueSources.flatMap(({ name, source }) =>
      [...source.matchAll(/打开\/返回 BOSS 工作区/gu)].map(() => name),
    );

    expect(exactEntryLocations).toEqual(["App.vue"]);
    expect(app.match(/打开\/返回 BOSS 工作区/gu) ?? []).toHaveLength(1);
    expect(app).toContain('@click="desktop.openBoss"');
    expect(automationSettings).not.toContain("打开/返回 BOSS 工作区");
    expect(automationSettings).toContain('@click="desktop.takeOverBoss"');
    expect(automationSettings).toContain('@click="desktop.clearBossSession"');
    expect(frontendTests).toContain(
      "keeps one exact BOSS workspace entry in the global shell on the settings route",
    );
    expect(frontendTests).toMatch(
      /buttonsWithExactAccessibleName\(\s*settingsSurface\.element as HTMLElement,\s*'打开\/返回 BOSS 工作区'/u,
    );
    expect(desktopE2e).toContain('main.locator("button.el-button:visible")');
    expect(desktopE2e).toContain(
      'main.locator("main.main").getByRole("button", {',
    );
    expect(desktopE2e).toMatch(
      /\.locator\(\s*'section\[aria-label="桌面运行状态"\]'\s*\)/u,
    );
  });

  it("observes packaged Session partitions through public identity and storage APIs", () => {
    const companionTests = path.join(repository, "apps", "desktop", "tests");
    const securityProbeSources = readdirSync(companionTests)
      .filter((name) => name.endsWith(".ts"))
      .map((name) => ({
        name,
        source: readFileSync(path.join(companionTests, name), "utf8"),
      }));
    const desktopE2e = securityProbeSources.find(
      ({ name }) => name === "desktop.e2e.ts",
    )?.source;

    expect(desktopE2e).toBeDefined();
    if (!desktopE2e) throw new Error("desktop_e2e_source_missing");

    for (const { source } of securityProbeSources) {
      expect(source).not.toMatch(
        /getLastWebPreferences\(\)\s*\.\s*partition/gu,
      );
      expect(source).not.toMatch(
        /\b(?:product|boss)Preferences\s*\.\s*partition\b/gu,
      );
      expect(source).not.toMatch(/\b(?:product|boss)Partition\b/gu);
      expect(source).not.toMatch(/\.partition\s*\?\?\s*["']{2}/gu);
    }

    expect(desktopE2e).toContain("({ BrowserWindow, session }, origins)");
    expect(desktopE2e).toContain(
      "productContents.session === session.defaultSession",
    );
    expect(desktopE2e).toContain(
      'session.fromPartition(\n                "persist:jobpilot-boss",',
    );
    expect(desktopE2e).toContain(
      "bossContents.session === expectedBossSession",
    );
    expect(desktopE2e).toContain(
      "productContents.session !== bossContents.session",
    );
    expect(desktopE2e).toContain("productContents.session.isPersistent()");
    expect(desktopE2e).toContain("bossContents.session.isPersistent()");
    expect(desktopE2e).toContain("productContents.session.getStoragePath()");
    expect(desktopE2e).toContain("bossContents.session.getStoragePath()");
    expect(desktopE2e).toContain("expectedBossSession.getStoragePath()");
    expect(desktopE2e).toContain("bossStoragePathMatchesExpected");
    expect(desktopE2e).toContain("storagePathsSeparated");
    expect(desktopE2e).toContain(
      "expect(evidence.productBossPartitionsSeparated).toBe(true)",
    );
  });

  it("proves the packaged preload boundary without private preferences echo", () => {
    const companionTests = path.join(repository, "apps", "desktop", "tests");
    const testSources = readdirSync(companionTests)
      .filter((name) => name.endsWith(".ts"))
      .map((name) => readFileSync(path.join(companionTests, name), "utf8"));
    const desktopE2e = readFileSync(
      path.join(companionTests, "desktop.e2e.ts"),
      "utf8",
    );
    const desktopSecurity = readFileSync(
      path.join(companionTests, "desktop-security.spec.ts"),
      "utf8",
    );
    const contractBuild = script("test-spec003.ps1");

    for (const source of testSources) {
      expect(source).not.toMatch(
        /getLastWebPreferences\(\)\s*\.\s*preload\b/gu,
      );
      expect(source).not.toMatch(
        /\b(?:product|boss)Preferences\s*\.\s*preload\b/gu,
      );
    }
    expect(desktopE2e).not.toContain("getLastWebPreferences()");
    expect(desktopE2e).toContain(
      "const authenticatedProductBridgeState = await state(main)",
    );
    expect(desktopE2e).toContain(
      "expect(authenticatedProductBridgeState).toMatchObject",
    );
    expect(desktopE2e).toContain('desktopBridge: "undefined"');
    expect(desktopE2e).toContain('legacyBridge: "undefined"');
    expect(desktopE2e.match(/nodeProcess: "undefined"/gu) ?? []).toHaveLength(
      2,
    );
    expect(desktopE2e.match(/nodeRequire: "undefined"/gu) ?? []).toHaveLength(
      2,
    );
    expect(desktopSecurity).toContain(
      'productWindowBlock).toContain("preload: resources.preloadScript")',
    );
    expect(desktopSecurity).toContain(
      'bossWindowBlock).not.toContain("preload:")',
    );
    expect(contractBuild).toContain("dist/src/preload.js");
  });
});
