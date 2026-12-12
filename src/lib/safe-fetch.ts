import http from "node:http";
import https from "node:https";
import { BlockList, isIP } from "node:net";
import type { LookupFunction } from "node:net";

/** Intervalli non pubblici: la richiesta viene rifiutata. */
const blocked = new BlockList();
for (const [net, bits] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16],
  ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["224.0.0.0", 3],
] as const) blocked.addSubnet(net, bits, "ipv4");
for (const [net, bits] of [["::", 128], ["::1", 128], ["fc00::", 7], ["fe80::", 10], ["ff00::", 8]] as const) blocked.addSubnet(net, bits, "ipv6");

/** Estrae l'IPv4 incorporato in indirizzi IPv6 mappati (::ffff:a.b.c.d / ::ffff:7f00:1) o NAT64 (64:ff9b::/96). */
function embeddedV4(ip: string): string | null {
  const v = ip.toLowerCase();
  const dotted = v.match(/(\d+\.\d+\.\d+\.\d+)$/);
  if (dotted && (v.startsWith("::ffff:") || v.startsWith("64:ff9b::") || v.startsWith("::"))) return dotted[1];
  const hex = v.match(/^(?:::ffff:|64:ff9b::|::)([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
  if (hex) {
    const hi = parseInt(hex[1], 16), lo = parseInt(hex[2], 16);
    return `${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`;
  }
  return null;
}

export function isPrivateAddress(ip: string): boolean {
  const fam = isIP(ip);
  if (!fam) return true;
  if (fam === 6) {
    const v4 = embeddedV4(ip);
    if (v4) return isPrivateAddress(v4);
    return blocked.check(ip, "ipv6");
  }
  return blocked.check(ip, "ipv4");
}

/** `lookup` per http(s): risolve e convalida l'indirizzo che verrà DAVVERO usato per connettersi (niente DNS rebinding). */
const safeLookup: LookupFunction = (hostname, options, cb) => {
  import("node:dns").then(({ lookup }) => {
    lookup(hostname, { ...options, all: true }, (err, addrs) => {
      if (err) return (cb as (e: Error | null, a?: unknown, f?: number) => void)(err);
      const list = addrs as { address: string; family: number }[];
      const bad = list.find((a) => isPrivateAddress(a.address));
      if (bad || list.length === 0) return (cb as (e: Error | null) => void)(Object.assign(new Error("Indirizzo non consentito"), { code: "EBLOCKED" }));
      if ((options as { all?: boolean }).all) return (cb as (e: null, a: unknown) => void)(null, list);
      (cb as (e: null, a: string, f: number) => void)(null, list[0].address, list[0].family);
    });
  });
};

export type SafeResponse = { status: number; headers: http.IncomingHttpHeaders; body: http.IncomingMessage };

/** GET su http(s) con controllo degli indirizzi al momento della connessione. Non segue i redirect. */
export function safeGet(url: URL, headers: Record<string, string>, timeoutMs: number): Promise<SafeResponse> {
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (isIP(host) && isPrivateAddress(host)) return Promise.reject(Object.assign(new Error("Indirizzo non consentito"), { code: "EBLOCKED" }));
  const mod = url.protocol === "https:" ? https : http;
  return new Promise((resolve, reject) => {
    const req = mod.request(url, { method: "GET", headers, lookup: safeLookup, timeout: timeoutMs }, (res) =>
      resolve({ status: res.statusCode || 0, headers: res.headers, body: res })
    );
    req.on("timeout", () => req.destroy(new Error("timeout")));
    req.on("error", reject);
    req.end();
  });
}
