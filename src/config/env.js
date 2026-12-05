import { getAddress, isAddress } from "viem";
import { base, baseSepolia } from "viem/chains";

const PRIVATE_KEY_RE = /^0x[0-9a-fA-F]{64}$/;

const SUPPORTED_NETWORKS = {
  base: {
    name: "base",
    chain: base,
    chainId: base.id,
    defaultRpcUrl: "https://mainnet.base.org",
    usdcAddress: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
  },
  "base-sepolia": {
    name: "base-sepolia",
    chain: baseSepolia,
    chainId: baseSepolia.id,
    defaultRpcUrl: "https://sepolia.base.org",
    usdcAddress: "0x036CbD53842c5426634e7929541eC2318f3dCF7e",
  },
};

function parseBoolean(value, fallback = false) {
  if (value === undefined || value === "") {
    return fallback;
  }
  const normalized = String(value).trim().toLowerCase();
  return normalized === "true" || normalized === "1" || normalized === "yes";
}

function parsePositiveInt(value, fallback, name) {
  if (value === undefined || value === "") {
    return fallback;
  }
  const parsed = Number.parseInt(String(value), 10);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    throw new Error(`Invalid positive integer for ${name}: ${value}`);
  }
  return parsed;
}

function parseCsvList(value) {
  if (!value) {
    return [];
  }
  return String(value)
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
}

function normalizeBasePath(rawPath) {
  const trimmed = (rawPath || "/facilitator").trim();
  const withLeadingSlash = trimmed.startsWith("/") ? trimmed : `/${trimmed}`;
  return withLeadingSlash.length > 1
    ? withLeadingSlash.replace(/\/+$/, "")
    : withLeadingSlash;
}

function normalizeAddressList(rawList, envName) {
  return parseCsvList(rawList).map((addr) => {
    if (!isAddress(addr)) {
      throw new Error(`Invalid EVM address in ${envName}: ${addr}`);
    }
    return getAddress(addr);
  });
}

export function loadConfig(env = process.env) {
  const serviceMode = (env.SERVICE_MODE || "all").trim().toLowerCase();
  if (!["all", "facilitator", "seller"].includes(serviceMode)) {
    throw new Error(
      `Unsupported SERVICE_MODE "${serviceMode}". Expected: all | facilitator | seller`
    );
  }

  const networkName = (env.X402_NETWORK || "base").trim().toLowerCase();
  const networkSpec = SUPPORTED_NETWORKS[networkName];
  if (!networkSpec) {
    throw new Error(
      `Unsupported X402_NETWORK "${networkName}". Expected: ${Object.keys(SUPPORTED_NETWORKS).join(" | ")}`
    );
  }

  const host = (env.HOST || "0.0.0.0").trim();
  const port = parsePositiveInt(env.PORT, 4020, "PORT");
  const trustProxy = parseBoolean(env.TRUST_PROXY, true);
  const facilitatorBasePath = normalizeBasePath(env.FACILITATOR_BASE_PATH);
  const enableFacilitator = serviceMode === "all" || serviceMode === "facilitator";
  const enableSeller = serviceMode === "all" || serviceMode === "seller";

  const rawPrivateKey = (env.FACILITATOR_PRIVATE_KEY || "").trim();
  if (enableFacilitator && !PRIVATE_KEY_RE.test(rawPrivateKey)) {
    throw new Error(
      "FACILITATOR_PRIVATE_KEY is required in all/facilitator mode and must be a 0x-prefixed 64-hex private key"
    );
  }

  const rawPayTo = (env.SELLER_PAY_TO || "").trim();
  if (enableSeller && !isAddress(rawPayTo)) {
    throw new Error(
      "SELLER_PAY_TO is required in all/seller mode and must be a valid EVM address"
    );
  }
  const sellerPayTo = rawPayTo && isAddress(rawPayTo) ? getAddress(rawPayTo) : null;

  const primaryRpcUrl = (env.BASE_RPC_URL || networkSpec.defaultRpcUrl).trim();
  const fallbackRpcUrls = parseCsvList(env.BASE_FALLBACK_RPC_URLS);
  const rpcUrls = [primaryRpcUrl, ...fallbackRpcUrls.filter((u) => u !== primaryRpcUrl)];

  const allowedPayToList = normalizeAddressList(
    env.FACILITATOR_ALLOWED_PAY_TO,
    "FACILITATOR_ALLOWED_PAY_TO"
  );
  const strictPayTo = parseBoolean(env.FACILITATOR_STRICT_PAY_TO, false);
  const effectiveAllowedPayTo =
    allowedPayToList.length > 0
      ? allowedPayToList
      : strictPayTo && sellerPayTo
        ? [sellerPayTo]
        : [];

  const facilitatorAuthToken = (env.FACILITATOR_AUTH_TOKEN || "").trim();
  const facilitatorLocalOnly = parseBoolean(env.FACILITATOR_LOCAL_ONLY, false);

  // Use explicit IPv4 loopback 127.0.0.1 instead of localhost to avoid Node 18+/20+ IPv6 ::1 resolution issues
  const defaultInternalFacilitatorUrl = `http://127.0.0.1:${port}${facilitatorBasePath}`;
  const facilitatorUrl = (env.FACILITATOR_URL || defaultInternalFacilitatorUrl)
    .trim()
    .replace(/\/+$/, "");

  if (serviceMode === "seller" && !env.FACILITATOR_URL) {
    throw new Error("FACILITATOR_URL is required when SERVICE_MODE=seller");
  }

  const publicBaseUrl = (env.PUBLIC_BASE_URL || "").trim().replace(/\/+$/, "");
  const minEthWarn = Number.parseFloat(env.FACILITATOR_MIN_ETH_WARN || "0.005");

  return {
    nodeEnv: (env.NODE_ENV || "production").trim(),
    serviceMode,
    enableFacilitator,
    enableSeller,
    host,
    port,
    trustProxy,
    publicBaseUrl,
    network: {
      name: networkSpec.name,
      chain: networkSpec.chain,
      chainId: networkSpec.chainId,
      usdcAddress: networkSpec.usdcAddress,
      rpcUrls,
      rpcTimeoutMs: parsePositiveInt(env.RPC_TIMEOUT_MS, 15000, "RPC_TIMEOUT_MS"),
      rpcRetryCount: parsePositiveInt(env.RPC_RETRY_COUNT, 2, "RPC_RETRY_COUNT"),
    },
    facilitator: {
      privateKey: rawPrivateKey || null,
      basePath: facilitatorBasePath,
      url: facilitatorUrl,
      authToken: facilitatorAuthToken,
      localOnly: facilitatorLocalOnly,
      allowedPayTo: effectiveAllowedPayTo,
      minEthWarn: Number.isFinite(minEthWarn) ? minEthWarn : 0.005,
    },
    seller: {
      payTo: sellerPayTo,
      maxTimeoutSeconds: parsePositiveInt(
        env.PAYMENT_MAX_TIMEOUT_SECONDS,
        120,
        "PAYMENT_MAX_TIMEOUT_SECONDS"
      ),
      prices: {
        ping: (env.PAID_ROUTE_PING_PRICE || "$0.001").trim(),
        data: (env.PAID_ROUTE_DATA_PRICE || "$0.01").trim(),
        order: (env.PAID_ROUTE_ORDER_PRICE || "$0.05").trim(),
      },
    },
  };
}
