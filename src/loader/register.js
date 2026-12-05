import { register } from "node:module";

const REGISTERED_KEY = Symbol.for("x402.sovereign.esmLoaderRegistered");

export function ensureSovereignEsmLoader() {
  if (globalThis[REGISTERED_KEY]) {
    return;
  }
  register("./esm-loader.js", import.meta.url);
  globalThis[REGISTERED_KEY] = true;
}

ensureSovereignEsmLoader();
