import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import "../src/loader/register.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname, "..");

const [{ loadConfig }, { createApp }, viemAccounts, x402Schemes] =
  await Promise.all([
    import("../src/config/env.js"),
    import("../src/app.js"),
    import("viem/accounts"),
    import("x402/schemes"),
  ]);

const { generatePrivateKey, privateKeyToAccount } = viemAccounts;
const { exact } = x402Schemes;

const TRANSFER_WITH_AUTHORIZATION_TYPES = {
  TransferWithAuthorization: [
    { name: "from", type: "address" },
    { name: "to", type: "address" },
    { name: "value", type: "uint256" },
    { name: "validAfter", type: "uint256" },
    { name: "validBefore", type: "uint256" },
    { name: "nonce", type: "bytes32" },
  ],
};

async function signBaseTransferAuthorization(buyerAccount, paymentReq) {
  const nowSec = Math.floor(Date.now() / 1000);
  const authorization = {
    from: buyerAccount.address,
    to: paymentReq.payTo,
    value: paymentReq.maxAmountRequired,
    validAfter: String(nowSec - 60),
    validBefore: String(nowSec + 300),
    nonce: `0x${crypto.randomBytes(32).toString("hex")}`,
  };

  const signature = await buyerAccount.signTypedData({
    domain: {
      name: paymentReq.extra?.name || "USD Coin",
      version: paymentReq.extra?.version || "2",
      chainId: 8453,
      verifyingContract: paymentReq.asset,
    },
    types: TRANSFER_WITH_AUTHORIZATION_TYPES,
    primaryType: "TransferWithAuthorization",
    message: {
      from: authorization.from,
      to: authorization.to,
      value: BigInt(authorization.value),
      validAfter: BigInt(authorization.validAfter),
      validBefore: BigInt(authorization.validBefore),
      nonce: authorization.nonce,
    },
  });

  const paymentPayload = {
    x402Version: 1,
    scheme: "exact",
    network: paymentReq.network,
    payload: {
      signature,
      authorization,
    },
  };

  return {
    paymentPayload,
    headerValue: exact.evm.encodePayment(paymentPayload),
  };
}

async function run() {
  const facilitatorKey = generatePrivateKey();
  const sellerAccount = privateKeyToAccount(generatePrivateKey());
  const unauthorizedAccount = privateKeyToAccount(generatePrivateKey());
  const buyerAccount = privateKeyToAccount(generatePrivateKey());
  const authToken = `test-token-${crypto.randomBytes(12).toString("hex")}`;

  const config = loadConfig({
    NODE_ENV: "test",
    SERVICE_MODE: "all",
    HOST: "127.0.0.1",
    PORT: "4020",
    X402_NETWORK: "base",
    BASE_RPC_URL: process.env.BASE_RPC_URL || "https://mainnet.base.org",
    FACILITATOR_PRIVATE_KEY: facilitatorKey,
    FACILITATOR_AUTH_TOKEN: authToken,
    FACILITATOR_LOCAL_ONLY: "true",
    FACILITATOR_STRICT_PAY_TO: "true",
    SELLER_PAY_TO: sellerAccount.address,
    PAID_ROUTE_PING_PRICE: "$0.001",
    PAID_ROUTE_DATA_PRICE: "$0.01",
    PAID_ROUTE_ORDER_PRICE: "$0.05",
  });

  // Start on an ephemeral IPv4 loopback port, then wire facilitator URL to the bound port
  const { app: tempApp } = createApp(config);
  let server = await new Promise((resolve) => {
    const s = tempApp.listen(0, "127.0.0.1", () => resolve(s));
  });
  const boundPort = server.address().port;
  await new Promise((resolve) => server.close(resolve));

  config.port = boundPort;
  config.facilitator.url = `http://127.0.0.1:${boundPort}${config.facilitator.basePath}`;

  const { app } = createApp(config);
  server = await new Promise((resolve) => {
    const s = app.listen(boundPort, "127.0.0.1", () => resolve(s));
  });

  const baseUrl = `http://127.0.0.1:${boundPort}`;
  console.log(`[test-e2e] Server bound on ${baseUrl}`);

  try {
    // 1. Liveness health check
    const healthRes = await fetch(`${baseUrl}/health`);
    assert.equal(healthRes.status, 200);
    const healthJson = await healthRes.json();
    assert.equal(healthJson.status, "ok");
    assert.equal(healthJson.network, "base");
    assert.equal(healthJson.chainId, 8453);
    assert.equal(
      healthJson.usdcAddress,
      "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913"
    );
    console.log("[PASS] 1. GET /health");

    // 2. Facilitator /supported
    const supportedRes = await fetch(`${baseUrl}/facilitator/supported`);
    assert.equal(supportedRes.status, 200);
    const supportedJson = await supportedRes.json();
    assert.deepEqual(supportedJson, {
      kinds: [{ x402Version: 1, scheme: "exact", network: "base" }],
    });
    console.log("[PASS] 2. GET /facilitator/supported");

    // 3. Facilitator Bearer auth guard on /verify and /settle
    const unauthVerify = await fetch(`${baseUrl}/facilitator/verify`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    assert.equal(unauthVerify.status, 401);

    const unauthSettle = await fetch(`${baseUrl}/facilitator/settle`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    assert.equal(unauthSettle.status, 401);
    console.log("[PASS] 3. Facilitator Bearer auth rejects unauthorized POST /verify & /settle");

    // 4. Protected GET /api/v1/paid/ping returns 402 challenge for Base Mainnet USDC
    const ping402Res = await fetch(`${baseUrl}/api/v1/paid/ping`);
    assert.equal(ping402Res.status, 402);
    const ping402 = await ping402Res.json();
    assert.equal(ping402.x402Version, 1);
    assert.equal(ping402.accepts.length, 1);
    const pingReq = ping402.accepts[0];
    assert.equal(pingReq.scheme, "exact");
    assert.equal(pingReq.network, "base");
    assert.equal(pingReq.asset, "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913");
    assert.equal(pingReq.payTo, sellerAccount.address);
    assert.equal(pingReq.maxAmountRequired, "1000");
    console.log("[PASS] 4. GET /api/v1/paid/ping returns Base Mainnet 402 Payment Required");

    // 5. Protected POST /api/v1/paid/order returns 402 challenge ($0.05 = 50000 atomic USDC)
    const order402Res = await fetch(`${baseUrl}/api/v1/paid/order`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ orderId: "demo-1" }),
    });
    assert.equal(order402Res.status, 402);
    const order402 = await order402Res.json();
    assert.equal(order402.accepts[0].maxAmountRequired, "50000");
    console.log("[PASS] 5. POST /api/v1/paid/order returns Base Mainnet 402 ($0.05 USDC)");

    // 6. Facilitator payTo whitelist protection
    const fakeReq = { ...pingReq, payTo: unauthorizedAccount.address };
    const { paymentPayload: fakePayload } = await signBaseTransferAuthorization(
      buyerAccount,
      fakeReq
    );
    const whitelistRes = await fetch(`${baseUrl}/facilitator/verify`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${authToken}`,
      },
      body: JSON.stringify({
        paymentPayload: fakePayload,
        paymentRequirements: fakeReq,
      }),
    });
    assert.equal(whitelistRes.status, 200);
    const whitelistJson = await whitelistRes.json();
    assert.equal(whitelistJson.isValid, false);
    assert.equal(whitelistJson.invalidReason, "payto_not_allowed");
    console.log("[PASS] 6. Facilitator payTo whitelist blocks unauthorized recipient");

    // 7. End-to-end signed EIP-712 X-PAYMENT through x402-express -> self-hosted /facilitator/verify -> Base Mainnet RPC
    const { headerValue } = await signBaseTransferAuthorization(buyerAccount, pingReq);
    const signedRes = await fetch(`${baseUrl}/api/v1/paid/ping`, {
      method: "GET",
      headers: {
        "X-PAYMENT": headerValue,
      },
    });
    assert.equal(signedRes.status, 402);
    const signedJson = await signedRes.json();
    assert.equal(signedJson.payer, buyerAccount.address);
    assert.equal(signedJson.error, "insufficient_funds");
    console.log(
      "[PASS] 7. Full EIP-712 X-PAYMENT verified via self-hosted Facilitator against Base Mainnet RPC (valid signature, 0 USDC balance => insufficient_funds)"
    );

    // 8. Tampered signature rejected with invalid_exact_evm_payload_signature
    const { paymentPayload: validPayload } = await signBaseTransferAuthorization(
      buyerAccount,
      pingReq
    );
    // 篡改 r 分量的首个半字节，确保恢复出的地址必然与付款方不同。
    // 注意：不能篡改签名的最后一个字节（v），因为 v=0 与 v=27 同为 yParity=0，
    // 篡改后签名仍可能验签通过，导致该用例出现非确定性结果。
    const originalSig = validPayload.payload.signature;
    const flipIndex = 2;
    const flippedNibble = originalSig[flipIndex] === "0" ? "1" : "0";
    const tamperedSig =
      originalSig.slice(0, flipIndex) + flippedNibble + originalSig.slice(flipIndex + 1);
    const tamperedHeader = exact.evm.encodePayment({
      ...validPayload,
      payload: {
        ...validPayload.payload,
        signature: tamperedSig,
      },
    });
    const tamperedRes = await fetch(`${baseUrl}/api/v1/paid/ping`, {
      method: "GET",
      headers: {
        "X-PAYMENT": tamperedHeader,
      },
    });
    assert.equal(tamperedRes.status, 402);
    const tamperedJson = await tamperedRes.json();
    assert.equal(tamperedJson.error, "invalid_exact_evm_payload_signature");
    console.log("[PASS] 8. Tampered signature rejected with invalid_exact_evm_payload_signature");

    // 9. Live Base Mainnet RPC health probe
    const facHealthRes = await fetch(`${baseUrl}/health/facilitator`);
    assert.equal(facHealthRes.status, 200);
    const facHealth = await facHealthRes.json();
    assert.equal(facHealth.ok, true);
    assert.equal(facHealth.chainId, 8453);
    assert.ok(BigInt(facHealth.blockNumber) > 0n);
    console.log(
      `[PASS] 9. GET /health/facilitator (Base Mainnet block=${facHealth.blockNumber}, ethBalance=${facHealth.ethBalance})`
    );
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }

  // 10. Direct entrypoint boot test (node src/server.js) + graceful SIGTERM shutdown
  const smokePort = 4099;
  const child = spawn(process.execPath, [path.join(projectRoot, "src/server.js")], {
    cwd: projectRoot,
    env: {
      ...process.env,
      NODE_ENV: "test",
      SERVICE_MODE: "all",
      HOST: "127.0.0.1",
      PORT: String(smokePort),
      X402_NETWORK: "base",
      FACILITATOR_PRIVATE_KEY: generatePrivateKey(),
      SELLER_PAY_TO: sellerAccount.address,
      FACILITATOR_AUTH_TOKEN: `smoke-${crypto.randomBytes(8).toString("hex")}`,
      FACILITATOR_LOCAL_ONLY: "true",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });

  try {
    await new Promise((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error("src/server.js startup timed out")),
        10_000
      );
      let stderrBuf = "";
      child.stdout.on("data", (chunk) => {
        if (chunk.toString().includes("server_started")) {
          clearTimeout(timer);
          resolve();
        }
      });
      child.stderr.on("data", (chunk) => {
        stderrBuf += chunk.toString();
      });
      child.once("exit", (code) => {
        clearTimeout(timer);
        reject(new Error(`src/server.js exited early (code=${code}): ${stderrBuf}`));
      });
    });

    const bootHealth = await fetch(`http://127.0.0.1:${smokePort}/health`);
    assert.equal(bootHealth.status, 200);
    const bootSupported = await fetch(
      `http://127.0.0.1:${smokePort}/facilitator/supported`
    );
    assert.equal(bootSupported.status, 200);

    const exitCode = await new Promise((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error("SIGTERM graceful shutdown timed out")),
        5000
      );
      child.once("exit", (code) => {
        clearTimeout(timer);
        resolve(code);
      });
      child.kill("SIGTERM");
    });
    assert.equal(exitCode, 0);
    console.log("[PASS] 10. Direct `node src/server.js` boot & graceful SIGTERM exit");
  } finally {
    if (child.exitCode === null) {
      child.kill("SIGKILL");
    }
  }

  console.log("\nALL 10 E2E CHECKS PASSED.");
}

run().catch((err) => {
  console.error("[test-e2e] FAILED:", err);
  process.exit(1);
});
