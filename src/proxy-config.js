export function resolveTrustProxy(env = process.env) {
  const configured = env.TRUST_PROXY_HOPS?.trim();
  if (configured) {
    const hops = Number(configured);
    if (!/^\d+$/.test(configured) || !Number.isSafeInteger(hops)) {
      throw new Error('TRUST_PROXY_HOPS must be a non-negative integer, such as 1.');
    }
    return hops;
  }
  // Vercel controls the final forwarding hop. Never enable blanket trust.
  return env.VERCEL === '1' ? 1 : false;
}
