import { loadEnvFiles } from "./config/loadEnv.js";

const MIN_NODE = { major: 20, minor: 18, patch: 0 };
const MIN_NODE_TEXT = `${MIN_NODE.major}.${MIN_NODE.minor}.0`;

function parseNodeVersion(rawVersion) {
  const matched = /^v?(\d+)\.(\d+)\.(\d+)/.exec(String(rawVersion || ""));
  if (!matched) {
    return null;
  }
  return {
    major: Number(matched[1]),
    minor: Number(matched[2]),
    patch: Number(matched[3]),
  };
}

function assertNodeVersion() {
  const current = parseNodeVersion(process.version);
  const supported =
    current &&
    (current.major > MIN_NODE.major ||
      (current.major === MIN_NODE.major && current.minor >= MIN_NODE.minor));
  if (supported) {
    return;
  }
  console.error(
    [
      "",
      `[server] Node.js ${process.version} 不满足本项目要求（>= v${MIN_NODE_TEXT}）。`,
      "[server] 请使用 npm start / npm run dev（会自动切换可用版本），",
      `[server] 或先执行 nvm use ${MIN_NODE.major}。`,
      "",
    ].join("\n")
  );
  process.exit(1);
}

assertNodeVersion();

const envResult = loadEnvFiles();

// ESM 解析钩子必须在加载 @x402-sovereign/core 之前注册
await import("./loader/register.js");

const [{ loadConfig }, { createApp }] = await Promise.all([
  import("./config/env.js"),
  import("./app.js"),
]);

function maskUrl(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.pathname && parsed.pathname.length > 16) {
      return `${parsed.origin}/${parsed.pathname.slice(1, 8)}...`;
    }
    return parsed.origin + parsed.pathname;
  } catch {
    return "[invalid-url]";
  }
}

const config = loadConfig(process.env);
const { app, facilitator } = createApp(config);

const server = app.listen(config.port, config.host, () => {
  console.info(
    JSON.stringify({
      event: "server_started",
      nodeEnv: config.nodeEnv,
      envFiles: envResult.loadedFiles,
      serviceMode: config.serviceMode,
      listen: `http://${config.host}:${config.port}`,
      network: config.network.name,
      chainId: config.network.chainId,
      usdcAddress: config.network.usdcAddress,
      rpcEndpoints: config.network.rpcUrls.map(maskUrl),
      facilitatorEnabled: config.enableFacilitator,
      facilitatorAddress: facilitator ? facilitator.facilitatorAddress : null,
      facilitatorBasePath: config.enableFacilitator ? config.facilitator.basePath : null,
      facilitatorUrl: config.enableSeller ? config.facilitator.url : null,
      facilitatorAuthProtected: Boolean(config.facilitator.authToken),
      facilitatorLocalOnly: config.facilitator.localOnly,
      allowedPayToCount: config.facilitator.allowedPayTo.length,
      sellerEnabled: config.enableSeller,
      sellerPayTo: config.seller.payTo,
      nodeVersion: process.version,
    })
  );
});

server.keepAliveTimeout = 65_000;
server.headersTimeout = 66_000;

let shuttingDown = false;
function shutdown(signal) {
  if (shuttingDown) {
    return;
  }
  shuttingDown = true;
  console.info(`[server] Received ${signal}, shutting down gracefully...`);
  server.close((err) => {
    if (err) {
      console.error("[server] Error during close:", err);
      process.exit(1);
    }
    process.exit(0);
  });
  setTimeout(() => {
    console.error("[server] Force exit after shutdown timeout");
    process.exit(1);
  }, 10_000).unref();
}

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));
