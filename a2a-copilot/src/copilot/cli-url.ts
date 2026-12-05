/**
 * `copilot.cliUrl` as the host and port SDK 2 connects to. Accepts what SDK 1 accepted: `port`, `host:port`,
 * `[ipv6]:port`, each optionally with `http://`. The connection is plain TCP, so `https://` is refused.
 */
export function parseCliUrl(url: string): { host: string; port: number } {
  if (/^https:\/\//i.test(url)) {
    throw new Error("copilot.cliUrl cannot use https: the connection to the Copilot CLI server is plain TCP");
  }
  const address = url.replace(/^http:\/\//i, "").replace(/\/+$/, "");
  const match = /^(?:(?:\[([^\]]+)\]|([^:/[\]]*)):)?(\d+)$/.exec(address);
  const port = Number(match?.[3]);
  if (!match || port < 1 || port > 65535) {
    throw new Error(`Invalid copilot.cliUrl "${url}": expected "host:port"`);
  }
  return { host: match[1] || match[2] || "localhost", port };
}
