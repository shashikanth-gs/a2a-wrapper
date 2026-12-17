/**
 * Protection of a local agent against web pages: DNS rebinding and cross-site requests.
 *
 * A web page can point a DNS name it controls at `127.0.0.1` and then talk to a server on the visitor's machine as
 * same-origin: send it tasks, read the answers and answer its permission requests. Such a request arrives over
 * loopback and carries the page's name in `Host`, which is what this middleware refuses. Binding to `127.0.0.1` alone
 * does not help, and neither does the default `0.0.0.0`.
 *
 * A page does not need rebinding to make the browser send a "simple" request to `http://127.0.0.1:...`. It cannot read
 * the answer, but a route that acts without a body (`POST /context/build`) would still act. Browsers label such a request
 * `Sec-Fetch-Site: cross-site`, and it is refused unless its method only reads.
 *
 * Requests that did not arrive over loopback are not looked at: a container's published port, a LAN client and a proxy
 * on another machine behave as before.
 *
 * @module server/host-guard
 */

import { isIP } from "node:net";
import { hostname as machineName } from "node:os";
import type { RequestHandler } from "express";
import { createLogger } from "../utils/logger.js";

const log = createLogger("server");

/** Names that always mean this machine: they cannot be pointed here by somebody else's DNS. */
const LOCAL_NAMES = ["localhost", "host.docker.internal", "host.containers.internal"];

const READ_ONLY_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

export interface HostGuardOptions {
  /** `server.advertiseHost`: the name the agent card tells clients to use. */
  advertiseHost?: string;
  /** `server.allowedHosts`: further names to accept. `"*"` turns the check off. */
  allowedHosts?: readonly string[];
}

function isLoopbackAddress(address: string | undefined): boolean {
  if (!address) return false;
  const a = address.toLowerCase().replace(/^::ffff:/, "");
  return a === "::1" || (isIP(a) === 4 && a.startsWith("127."));
}

/** The name in a `Host` header: no port, no brackets, no trailing dot, lower case. */
export function hostName(header: string): string {
  const value = header.trim().toLowerCase();
  if (value.startsWith("[")) return value.slice(1, value.indexOf("]"));
  const name = isIP(value) === 6 ? value : value.replace(/:\d*$/, "");
  return name.replace(/\.$/, "");
}

export function createHostGuard(options: HostGuardOptions): RequestHandler {
  const allowed = new Set(
    [...LOCAL_NAMES, machineName(), options.advertiseHost ?? "", ...(options.allowedHosts ?? [])]
      .filter((name) => name !== "")
      .map(hostName),
  );
  const disabled = allowed.has("*");

  return (req, res, next) => {
    if (!isLoopbackAddress(req.socket.localAddress)) return next();
    if (req.headers["sec-fetch-site"] === "cross-site" && !READ_ONLY_METHODS.has(req.method)) {
      log.warn("Refused a cross-site browser request on a loopback connection", { method: req.method });
      res.status(403).json({ error: "Requests from another web site are not allowed on a loopback connection." });
      return;
    }
    const header = req.headers.host;
    // No `Host` at all is an HTTP/1.0 client; a browser always sends one. An IP address cannot be rebound.
    if (disabled || header === undefined) return next();
    const name = hostName(header);
    if (isIP(name) !== 0 || allowed.has(name) || name.endsWith(".localhost")) return next();
    log.warn("Refused a loopback request for an unknown Host (DNS rebinding protection)", { host: name.slice(0, 255) });
    res.status(403).json({
      error: "This Host is not allowed on a loopback connection. If it is a name of yours (a reverse proxy or tunnel on this machine), add it to server.allowedHosts.",
    });
  };
}
