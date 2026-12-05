#!/usr/bin/env node
/**
 * Node.js 版本自适应启动器（本地 macOS 与韩国 CentOS 8.5 通用）
 *
 * 背景：
 * - 项目要求 Node.js >= 20.18.0（x402 传递依赖约束，且依赖 node:module 的 module.register）
 * - 本地默认 shell 的 node 可能是 v18.x；韩国云主机常有多版本 Node 并存（ABI 冲突高发）
 *
 * 行为：
 * 1. 若当前 node 已满足 >= 20.18.0，直接以当前 node 运行目标脚本
 * 2. 否则自动在常见 Node 版本管理目录中挑选满足条件的**最低**版本运行目标脚本
 *    （优先贴近生产环境使用的 Node 20 LTS，避免本地与韩国服务器行为漂移）
 * 3. 均不可用时输出明确指引并以退出码 1 结束
 *
 * 用法：
 *   node scripts/launch.mjs src/server.js
 *   node scripts/launch.mjs --watch src/server.js
 *
 * 显式指定 Node 解释器：
 *   X402_NODE_BIN=/path/to/node20/bin/node node scripts/launch.mjs src/server.js
 */

import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const MIN_MAJOR = 20;
const MIN_MINOR = 18;

function parseVersion(rawVersion) {
  const matched = /^v?(\d+)\.(\d+)\.(\d+)/.exec(String(rawVersion || "").trim());
  if (!matched) {
    return null;
  }
  return {
    major: Number(matched[1]),
    minor: Number(matched[2]),
    patch: Number(matched[3]),
  };
}

function compareVersion(a, b) {
  if (a.major !== b.major) return a.major - b.major;
  if (a.minor !== b.minor) return a.minor - b.minor;
  return a.patch - b.patch;
}

function isSupported(version) {
  if (!version) return false;
  if (version.major > MIN_MAJOR) return true;
  if (version.major < MIN_MAJOR) return false;
  return version.minor >= MIN_MINOR;
}

function readNodeVersion(binPath) {
  try {
    const output = execFileSync(binPath, ["-v"], {
      encoding: "utf8",
      timeout: 5000,
      stdio: ["ignore", "pipe", "ignore"],
    });
    return parseVersion(output);
  } catch {
    return null;
  }
}

function collectCandidateRoots() {
  const home = os.homedir();
  const roots = [
    process.env.NVM_DIR && path.join(process.env.NVM_DIR, "versions", "node"),
    path.join(home, ".nvm", "versions", "node"),
    path.join(home, ".volta", "tools", "image", "node"),
    "/usr/local/n/versions/node",
    "/opt/homebrew/opt/nvm/versions/node",
    "/usr/local/opt/nvm/versions/node",
    "/opt/homebrew/opt/node/bin",
    "/usr/local/opt/node/bin",
  ].filter(Boolean);
  return roots;
}

function collectCandidates() {
  const candidates = [];

  if (process.env.X402_NODE_BIN) {
    candidates.push(process.env.X402_NODE_BIN);
  }

  for (const root of collectCandidateRoots()) {
    let entries = [];
    try {
      entries = fs.readdirSync(root, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (!entry.isDirectory() && !entry.isSymbolicLink()) {
        continue;
      }
      candidates.push(path.join(root, entry.name, "bin", "node"));
      candidates.push(path.join(root, entry.name, "node"));
    }
    candidates.push(path.join(root, "node"));
  }

  // 始终把当前 node 作为兜底候选，便于统一走同一套版本判定逻辑
  candidates.push(process.execPath);

  return [...new Set(candidates)];
}

function resolveNodeBinary() {
  const currentVersion = parseVersion(process.version);
  if (isSupported(currentVersion)) {
    return { bin: process.execPath, version: currentVersion, reusedCurrent: true };
  }

  let best = null;
  for (const candidate of collectCandidates()) {
    if (!fs.existsSync(candidate)) {
      continue;
    }
    const version = readNodeVersion(candidate);
    if (!isSupported(version)) {
      continue;
    }
    if (!best || compareVersion(version, best.version) < 0) {
      best = { bin: candidate, version, reusedCurrent: false };
    }
  }

  return best;
}

const MIN_VERSION_TEXT = `${MIN_MAJOR}.${MIN_MINOR}.0`;

function printMissingNodeGuide() {
  console.error(
    [
      "",
      `[launch] 当前 Node.js 版本为 ${process.version}，但本项目要求 >= v${MIN_VERSION_TEXT}。`,
      "[launch] 未在常见版本管理目录中找到可用版本。请任选一种方式处理：",
      "",
      "  1) 安装并使用 Node.js 20 LTS：",
      "       nvm install 20 && nvm use 20",
      "",
      "  2) 显式指定已有解释器：",
      "       X402_NODE_BIN=/path/to/node/bin/node npm start",
      "",
      "  3) 韩国云主机（多版本 Node 并存）建议通过 nvm 安装 20 LTS，",
      "     并使用 PM2_NODE_INTERPRETER 显式指定解释器路径后再交给 PM2 托管。",
      "",
    ].join("\n")
  );
}

function main() {
  const rawArgs = process.argv.slice(2);
  const nodeFlags = [];
  let scriptPath = null;
  const scriptArgs = [];

  for (const arg of rawArgs) {
    if (!scriptPath && arg.startsWith("-")) {
      nodeFlags.push(arg);
      continue;
    }
    if (!scriptPath) {
      scriptPath = arg;
      continue;
    }
    scriptArgs.push(arg);
  }

  if (!scriptPath) {
    console.error("[launch] 用法: node scripts/launch.mjs [--nodeFlag] <script> [scriptArgs...]");
    process.exit(1);
  }

  const absoluteScript = path.resolve(process.cwd(), scriptPath);
  if (!fs.existsSync(absoluteScript)) {
    console.error(`[launch] 目标脚本不存在: ${absoluteScript}`);
    process.exit(1);
  }

  const resolved = resolveNodeBinary();
  if (!resolved) {
    printMissingNodeGuide();
    process.exit(1);
  }

  const displayVersion = `v${resolved.version.major}.${resolved.version.minor}.${resolved.version.patch}`;
  if (resolved.reusedCurrent) {
    console.log(`[launch] 使用当前 Node.js ${displayVersion}`);
  } else {
    console.log(`[launch] 当前 Node.js ${process.version} 不满足要求，自动切换至 ${displayVersion} (${resolved.bin})`);
  }

  const child = spawn(resolved.bin, [...nodeFlags, absoluteScript, ...scriptArgs], {
    cwd: process.cwd(),
    env: process.env,
    stdio: "inherit",
  });

  const forward = (signal) => {
    if (!child.killed) {
      child.kill(signal);
    }
  };
  process.on("SIGINT", () => forward("SIGINT"));
  process.on("SIGTERM", () => forward("SIGTERM"));

  child.on("exit", (code, signal) => {
    if (signal) {
      process.kill(process.pid, signal);
      return;
    }
    process.exit(code === null ? 1 : code);
  });

  child.on("error", (error) => {
    console.error("[launch] 启动子进程失败:", error);
    process.exit(1);
  });
}

main();
