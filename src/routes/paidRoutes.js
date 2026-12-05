import express from "express";
import { exact } from "x402/schemes";

function extractPayerInfo(req) {
  const rawPayment = req.header("X-PAYMENT");
  if (!rawPayment) {
    return null;
  }
  try {
    const decoded = exact.evm.decodePayment(rawPayment);
    return {
      payer: decoded?.payload?.authorization?.from || null,
      payTo: decoded?.payload?.authorization?.to || null,
      valueAtomic: decoded?.payload?.authorization?.value || null,
      nonce: decoded?.payload?.authorization?.nonce || null,
      network: decoded?.network || null,
    };
  } catch {
    return null;
  }
}

function buildResourceUrl(publicBaseUrl, path) {
  if (!publicBaseUrl) {
    return undefined;
  }
  return `${publicBaseUrl}${path}`;
}

export function buildPaidRoutesConfig(config) {
  const network = config.network.name;
  const maxTimeoutSeconds = config.seller.maxTimeoutSeconds;
  const baseUrl = config.publicBaseUrl;

  return {
    "GET /api/v1/paid/ping": {
      price: config.seller.prices.ping,
      network,
      config: {
        description: "Base Mainnet x402 connectivity & micro-payment probe",
        mimeType: "application/json",
        maxTimeoutSeconds,
        ...(buildResourceUrl(baseUrl, "/api/v1/paid/ping")
          ? { resource: buildResourceUrl(baseUrl, "/api/v1/paid/ping") }
          : {}),
      },
    },
    "GET /api/v1/paid/data": {
      price: config.seller.prices.data,
      network,
      config: {
        description: "Protected Base Mainnet paid data endpoint",
        mimeType: "application/json",
        maxTimeoutSeconds,
        ...(buildResourceUrl(baseUrl, "/api/v1/paid/data")
          ? { resource: buildResourceUrl(baseUrl, "/api/v1/paid/data") }
          : {}),
      },
    },
    "POST /api/v1/paid/order": {
      price: config.seller.prices.order,
      network,
      config: {
        description: "Protected Base Mainnet paid business order endpoint",
        mimeType: "application/json",
        maxTimeoutSeconds,
        ...(buildResourceUrl(baseUrl, "/api/v1/paid/order")
          ? { resource: buildResourceUrl(baseUrl, "/api/v1/paid/order") }
          : {}),
      },
    },
  };
}

export function createPaidRouter(config) {
  const router = express.Router();

  router.get("/api/v1/paid/ping", (req, res) => {
    res.json({
      ok: true,
      endpoint: "/api/v1/paid/ping",
      network: config.network.name,
      payment: extractPayerInfo(req),
      timestamp: new Date().toISOString(),
    });
  });

  router.get("/api/v1/paid/data", (req, res) => {
    res.json({
      ok: true,
      endpoint: "/api/v1/paid/data",
      network: config.network.name,
      payment: extractPayerInfo(req),
      data: {
        asset: "USDC",
        usdcContract: config.network.usdcAddress,
        chainId: config.network.chainId,
        deliveredAt: new Date().toISOString(),
      },
    });
  });

  router.post("/api/v1/paid/order", (req, res) => {
    const payload = req.body && typeof req.body === "object" ? req.body : {};
    res.json({
      ok: true,
      endpoint: "/api/v1/paid/order",
      network: config.network.name,
      payment: extractPayerInfo(req),
      order: {
        orderId: payload.orderId || `ord_${Date.now()}`,
        bizType: payload.bizType || "default",
        acceptedAt: new Date().toISOString(),
      },
    });
  });

  return router;
}
