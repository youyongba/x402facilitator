import { Facilitator } from "@x402-sovereign/core";
import { verify as x402Verify, settle as x402Settle } from "x402/facilitator";
import { SupportedEVMNetworks } from "x402/types";
import {
  createPublicClient,
  createWalletClient,
  fallback,
  formatEther,
  getAddress,
  http,
  isAddress,
  publicActions,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";

function buildTransport(rpcUrls, { timeoutMs, retryCount }) {
  const transports = rpcUrls.map((url) =>
    http(url, {
      timeout: timeoutMs,
      retryCount,
    })
  );
  return transports.length > 1 ? fallback(transports, { rank: false }) : transports[0];
}

function getPayerFromPayload(paymentPayload) {
  return paymentPayload?.payload?.authorization?.from || undefined;
}

export class BaseSovereignFacilitator extends Facilitator {
  #settleTail = Promise.resolve();

  constructor({
    evmPrivateKey,
    chain,
    networkName,
    rpcUrls,
    rpcTimeoutMs = 15000,
    rpcRetryCount = 2,
    allowedPayTo = [],
    minEthWarn = 0.005,
    logger = console,
  }) {
    super({
      evmPrivateKey,
      networks: [chain],
    });

    this.chain = chain;
    this.networkName = networkName;
    this.rpcUrls = rpcUrls;
    this.minEthWarn = minEthWarn;
    this.logger = logger;
    this.allowedPayToSet = new Set(allowedPayTo.map((addr) => getAddress(addr)));

    this.account = privateKeyToAccount(evmPrivateKey);
    const transport = buildTransport(rpcUrls, {
      timeoutMs: rpcTimeoutMs,
      retryCount: rpcRetryCount,
    });

    this.publicClient = createPublicClient({
      chain,
      transport,
    }).extend(publicActions);

    this.walletClient = createWalletClient({
      chain,
      transport,
      account: this.account,
    }).extend(publicActions);
  }

  get facilitatorAddress() {
    return this.account.address;
  }

  #isPayToAllowed(payTo) {
    if (this.allowedPayToSet.size === 0) {
      return true;
    }
    if (!payTo || !isAddress(payTo)) {
      return false;
    }
    return this.allowedPayToSet.has(getAddress(payTo));
  }

  #enqueueSettle(task) {
    const run = this.#settleTail.then(task, task);
    this.#settleTail = run.then(
      () => undefined,
      () => undefined
    );
    return run;
  }

  async verifyPayment(paymentPayload, paymentRequirements) {
    const requestedNetwork = paymentRequirements?.network;
    const payer = getPayerFromPayload(paymentPayload);

    if (
      requestedNetwork !== this.networkName ||
      !SupportedEVMNetworks.includes(requestedNetwork)
    ) {
      return {
        isValid: false,
        invalidReason: "invalid_network",
        payer,
      };
    }

    if (!this.#isPayToAllowed(paymentRequirements?.payTo)) {
      this.logger.warn(
        `[facilitator] Rejected verify for unauthorized payTo=${paymentRequirements?.payTo}`
      );
      return {
        isValid: false,
        invalidReason: "payto_not_allowed",
        payer,
      };
    }

    const resp = await x402Verify(
      this.publicClient,
      paymentPayload,
      paymentRequirements,
      undefined
    );

    return {
      isValid: resp.isValid,
      invalidReason: resp.invalidReason,
      payer: resp.payer ?? payer,
    };
  }

  async settlePayment(paymentPayload, paymentRequirements) {
    const requestedNetwork = paymentRequirements?.network;
    const payer = getPayerFromPayload(paymentPayload);

    if (
      requestedNetwork !== this.networkName ||
      !SupportedEVMNetworks.includes(requestedNetwork)
    ) {
      return {
        success: false,
        errorReason: "invalid_network",
        transaction: "",
        network: requestedNetwork || this.networkName,
        payer,
      };
    }

    if (!this.#isPayToAllowed(paymentRequirements?.payTo)) {
      this.logger.warn(
        `[facilitator] Rejected settle for unauthorized payTo=${paymentRequirements?.payTo}`
      );
      return {
        success: false,
        errorReason: "payto_not_allowed",
        transaction: "",
        network: requestedNetwork,
        payer,
      };
    }

    // Serialize hot-wallet settlements to avoid concurrent EVM nonce collisions
    return this.#enqueueSettle(async () => {
      const startedAt = Date.now();
      const resp = await x402Settle(
        this.walletClient,
        paymentPayload,
        paymentRequirements,
        undefined
      );
      const elapsedMs = Date.now() - startedAt;

      if (resp.success) {
        this.logger.info(
          `[facilitator] Settled network=${resp.network} payer=${resp.payer} tx=${resp.transaction} elapsedMs=${elapsedMs}`
        );
      } else {
        this.logger.warn(
          `[facilitator] Settlement failed network=${resp.network} payer=${resp.payer || payer} reason=${resp.errorReason} elapsedMs=${elapsedMs}`
        );
      }

      return {
        success: resp.success,
        errorReason: resp.errorReason,
        transaction: resp.transaction,
        network: resp.network,
        payer: resp.payer ?? payer,
      };
    });
  }

  async getHealthSnapshot() {
    const [blockNumber, balanceWei] = await Promise.all([
      this.publicClient.getBlockNumber(),
      this.publicClient.getBalance({ address: this.account.address }),
    ]);

    const ethBalance = formatEther(balanceWei);
    const lowGasWarning = Number.parseFloat(ethBalance) < this.minEthWarn;

    return {
      ok: true,
      network: this.networkName,
      chainId: this.chain.id,
      facilitatorAddress: this.account.address,
      blockNumber: blockNumber.toString(),
      ethBalance,
      minEthWarn: this.minEthWarn,
      lowGasWarning,
      rpcEndpointsCount: this.rpcUrls.length,
    };
  }
}
