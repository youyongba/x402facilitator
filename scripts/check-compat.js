import os from "node:os";
import "../src/loader/register.js";

function parseNodeSemver(version) {
  const [major, minor, patch] = version.replace(/^v/, "").split(".").map(Number);
  return { major, minor, patch };
}

function isSupportedNode(version) {
  const { major, minor } = parseNodeSemver(version);
  return major > 20 || (major === 20 && minor >= 18);
}

async function main() {
  const nodeVersion = process.version;
  const nodeOk = isSupportedNode(nodeVersion);

  const [
    expressMod,
    sovereignMod,
    x402ExpressMod,
    x402SharedMod,
    viemChains,
    viemAccounts,
    facilitatorMod,
  ] = await Promise.all([
    import("express"),
    import("@x402-sovereign/core"),
    import("x402-express"),
    import("x402/shared"),
    import("viem/chains"),
    import("viem/accounts"),
    import("../src/facilitator/baseFacilitator.js"),
  ]);

  const { base } = viemChains;
  const atomic = x402SharedMod.processPriceToAtomicAmount("$0.01", "base");
  if ("error" in atomic) {
    throw new Error(`Failed to resolve Base Mainnet USDC price: ${atomic.error}`);
  }

  const ephemeralKey = viemAccounts.generatePrivateKey();
  const facilitator = new facilitatorMod.BaseSovereignFacilitator({
    evmPrivateKey: ephemeralKey,
    chain: base,
    networkName: "base",
    rpcUrls: ["https://mainnet.base.org"],
  });

  const supported = facilitator.listSupportedKinds();
  const baseSupported = supported.kinds.some(
    (k) => k.x402Version === 1 && k.scheme === "exact" && k.network === "base"
  );
  if (!baseSupported) {
    throw new Error(`Base Mainnet not listed in supported kinds: ${JSON.stringify(supported)}`);
  }

  const report = {
    ok: nodeOk,
    platform: `${os.platform()}/${os.arch()}`,
    nodeVersion,
    nodeRequirement: ">=20.18.0",
    expressLoaded: typeof expressMod.default === "function",
    sovereignCoreLoaded:
      typeof sovereignMod.Facilitator === "function" &&
      typeof sovereignMod.createExpressAdapter === "function",
    x402ExpressLoaded: typeof x402ExpressMod.paymentMiddleware === "function",
    baseMainnetChainId: base.id,
    baseUsdcAddress: atomic.asset.address,
    sampleAtomic0_01Usd: atomic.maxAmountRequired,
    supportedKinds: supported.kinds,
  };

  console.log(JSON.stringify(report, null, 2));

  if (!nodeOk) {
    console.error(
      `Node.js ${nodeVersion} does not satisfy >=20.18.0 (required by x402 transitive deps).`
    );
    process.exit(1);
  }
}

main().catch((err) => {
  console.error("[check-compat] FAILED:", err);
  process.exit(1);
});
