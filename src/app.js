import express from "express";
import { createExpressAdapter } from "@x402-sovereign/core";
import { paymentMiddleware } from "x402-express";
import { BaseSovereignFacilitator } from "./facilitator/baseFacilitator.js";
import {
  buildFacilitatorClientConfig,
  createFacilitatorGuard,
} from "./middleware/facilitatorAuth.js";
import { createHealthRouter } from "./routes/healthRoutes.js";
import { buildPaidRoutesConfig, createPaidRouter } from "./routes/paidRoutes.js";

export function createApp(config, { logger = console } = {}) {
  const app = express();
  app.disable("x-powered-by");

  if (config.trustProxy) {
    app.set("trust proxy", 1);
  }

  app.use(express.json({ limit: "1mb" }));

  let facilitator = null;
  if (config.enableFacilitator) {
    facilitator = new BaseSovereignFacilitator({
      evmPrivateKey: config.facilitator.privateKey,
      chain: config.network.chain,
      networkName: config.network.name,
      rpcUrls: config.network.rpcUrls,
      rpcTimeoutMs: config.network.rpcTimeoutMs,
      rpcRetryCount: config.network.rpcRetryCount,
      allowedPayTo: config.facilitator.allowedPayTo,
      minEthWarn: config.facilitator.minEthWarn,
      logger,
    });

    const facilitatorRouter = express.Router();
    facilitatorRouter.use(
      createFacilitatorGuard({
        authToken: config.facilitator.authToken,
        localOnly: config.facilitator.localOnly,
      })
    );

    createExpressAdapter(facilitator, facilitatorRouter, "");
    app.use(config.facilitator.basePath, facilitatorRouter);
  }

  app.use(createHealthRouter({ config, facilitator }));

  if (config.enableSeller) {
    const paidRoutesConfig = buildPaidRoutesConfig(config);
    const facilitatorClientConfig = buildFacilitatorClientConfig(config);

    app.use(
      paymentMiddleware(
        config.seller.payTo,
        paidRoutesConfig,
        facilitatorClientConfig
      )
    );
    app.use(createPaidRouter(config));
  }

  app.use((_req, res) => {
    res.status(404).json({
      error: "Not found",
    });
  });

  app.use((err, _req, res, _next) => {
    logger.error("[express] Unhandled error:", err);
    if (res.headersSent) {
      return;
    }
    const status = err?.status || err?.statusCode || 500;
    res.status(status).json({
      error: status >= 500 ? "Internal server error" : err.message || "Bad request",
    });
  });

  return { app, facilitator };
}
