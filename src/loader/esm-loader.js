const SOVEREIGN_CORE_MARKER = "/@x402-sovereign/core/dist/";
const KNOWN_EXT_RE = /\.(?:m?js|cjs|json)$/i;

/**
 * Node.js 20+ ESM resolution hook.
 * @x402-sovereign/core@0.4.0 publishes extensionless relative imports (built with Bun),
 * which fail strict ESM resolution in Node.js 20. This hook appends ".js" only for
 * relative imports originating inside @x402-sovereign/core/dist/.
 */
export async function resolve(specifier, context, nextResolve) {
  const isRelative = specifier.startsWith("./") || specifier.startsWith("../");
  const fromSovereignCore =
    typeof context.parentURL === "string" &&
    context.parentURL.includes(SOVEREIGN_CORE_MARKER);

  if (isRelative && fromSovereignCore && !KNOWN_EXT_RE.test(specifier)) {
    return nextResolve(`${specifier}.js`, context);
  }

  return nextResolve(specifier, context);
}
