import express from "express";

export function createHealthRouter({ config, facilitator }) {
  const router = express.Router();

  router.get("/health", (_req, res) => {
    res.json({
      status: "ok",
      serviceMode: config.serviceMode,
      network: config.network.name,
      chainId: config.network.chainId,
      usdcAddress: config.network.usdcAddress,
      facilitatorEnabled: config.enableFacilitator,
      sellerEnabled: config.enableSeller,
      uptimeSec: Math.floor(process.uptime()),
      timestamp: new Date().toISOString(),
    });
  });

  router.get("/health/facilitator", async (_req, res) => {
    try {
      if (facilitator) {
        const snapshot = await facilitator.getHealthSnapshot();
        res.json({
          status: snapshot.lowGasWarning ? "degraded" : "ok",
          ...snapshot,
          timestamp: new Date().toISOString(),
        });
        return;
      }

      const headers = {};
      if (config.facilitator.authToken) {
        headers.Authorization = `Bearer ${config.facilitator.authToken}`;
      }
      const response = await fetch(`${config.facilitator.url}/supported`, {
        method: "GET",
        headers,
      });
      if (!response.ok) {
        res.status(503).json({
          status: "error",
          facilitatorUrl: config.facilitator.url,
          httpStatus: response.status,
        });
        return;
      }
      const supported = await response.json();
      res.json({
        status: "ok",
        facilitatorUrl: config.facilitator.url,
        supported,
        timestamp: new Date().toISOString(),
      });
    } catch (error) {
      res.status(503).json({
        status: "error",
        network: config.network.name,
        message: error instanceof Error ? error.message : "Facilitator health check failed",
        timestamp: new Date().toISOString(),
      });
    }
  });

  return router;
}
