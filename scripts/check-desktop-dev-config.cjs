const { existsSync, linkSync, mkdtempSync, readFileSync, rmSync, writeFileSync } = require("node:fs");
const path = require("node:path");
const { assertRuntimeConfig } = require("../apps/desktop/dist/src/runtime-config.js");

function createConfigIfMissing(configPath) {
  if (existsSync(configPath)) return;

  const directory = mkdtempSync(path.join(path.dirname(configPath), ".env-init-"));
  const staged = path.join(directory, ".env");
  try {
    writeFileSync(staged, readFileSync(configPath + ".example"), { mode: 0o600 });
    // Publish the complete file only if another start has not already created it.
    linkSync(staged, configPath);
  } catch (error) {
    if (error.code !== "EEXIST") throw error;
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

function checkDevelopmentConfig() {
  const configPath = path.resolve(__dirname, "..", ".env");
  try {
    createConfigIfMissing(configPath);
  } catch {
    console.error("无法从 .env.example 创建 .env，请检查模板文件和项目目录的写入权限。");
    process.exitCode = 1;
    return;
  }
  try {
    assertRuntimeConfig(configPath);
  } catch {
    console.error("开发数据库配置无效，请核对 .env 中的 PostgreSQL 用户名、密码和数据库连接地址。");
    process.exitCode = 1;
  }
}

// Acceptance mode connects to its own backend without the Compose runtime.
if (process.env.JOBPILOT_ACCEPTANCE_MODE !== "1") checkDevelopmentConfig();
