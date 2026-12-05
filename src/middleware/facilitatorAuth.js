import crypto from "node:crypto";

const LOOPBACK_ADDRESSES = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);

function safeCompareToken(actual, expected) {
  const actualBuf = Buffer.from(String(actual || ""), "utf8");
  const expectedBuf = Buffer.from(String(expected || ""), "utf8");
  if (actualBuf.length !== expectedBuf.length) {
    return false;
  }
  return crypto.timingSafeEqual(actualBuf, expectedBuf);
}

export function createFacilitatorGuard({ authToken = "", localOnly = false }) {
  return function facilitatorGuard(req, res, next) {
    if (localOnly) {
      const remoteAddr = req.socket?.remoteAddress || "";
      if (!LOOPBACK_ADDRESSES.has(remoteAddr)) {
        res.status(403).json({
          error: "Forbidden: facilitator endpoint is restricted to loopback",
        });
        return;
      }
    }

    // Always allow GET /supported for capability discovery; enforce token on /verify & /settle
    if (authToken && req.method === "POST") {
      const authHeader = req.header("authorization") || "";
      const expected = `Bearer ${authToken}`;
      if (!safeCompareToken(authHeader, expected)) {
        res.status(401).json({
          error: "Unauthorized facilitator request",
        });
        return;
      }
    }

    next();
  };
}

export function buildFacilitatorClientConfig(config) {
  const { url, authToken } = config.facilitator;
  if (!authToken) {
    return { url };
  }

  const bearerHeaders = {
    Authorization: `Bearer ${authToken}`,
  };

  return {
    url,
    createAuthHeaders: async () => ({
      verify: bearerHeaders,
      settle: bearerHeaders,
      supported: bearerHeaders,
      list: bearerHeaders,
    }),
  };
}
