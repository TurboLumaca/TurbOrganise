import { NextRequest, NextResponse } from "next/server";
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { getCurrentUser } from "@/lib/auth";

/** Indirizzi privati/locali: niente richieste verso la rete interna del server. */
function isPrivate(ip: string) {
  if (ip.includes(":")) {
    const v = ip.toLowerCase();
    return v === "::1" || v.startsWith("fc") || v.startsWith("fd") || v.startsWith("fe80") || v.startsWith("::ffff:127.") || v === "::";
  }
  const [a, b] = ip.split(".").map(Number);
  return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
}

function meta(html: string, keys: string[]) {
  for (const k of keys) {
    const re = new RegExp(`<meta[^>]+(?:property|name)=["']${k}["'][^>]*>`, "i");
    const tag = html.match(re)?.[0];
    const content = tag?.match(/content=["']([^"']*)["']/i)?.[1];
    if (content) return decode(content.trim());
  }
  return "";
}
function decode(s: string) {
  return s.replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">");
}

/** GET /api/link-preview?url=… → { url, title, description, image, site } dai meta Open Graph. */
export async function GET(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Non autenticato" }, { status: 401 });
  let url: URL;
  try {
    url = new URL(req.nextUrl.searchParams.get("url") || "");
  } catch {
    return NextResponse.json({ error: "URL non valido" }, { status: 400 });
  }
  if (!/^https?:$/.test(url.protocol)) return NextResponse.json({ error: "Solo link http/https" }, { status: 400 });
  const fallback = { url: url.toString(), title: url.hostname, description: "", image: "", site: url.hostname };
  try {
    let res: Response | null = null;
    for (let hop = 0; hop < 4; hop++) {
      const host = url.hostname.replace(/^\[|\]$/g, "");
      const addrs = isIP(host) ? [{ address: host }] : await lookup(host, { all: true });
      if (addrs.some((a) => isPrivate(a.address))) return NextResponse.json({ error: "Indirizzo non consentito" }, { status: 400 });
      res = await fetch(url, {
        redirect: "manual",
        signal: AbortSignal.timeout(6000),
        headers: { "User-Agent": "Mozilla/5.0 (compatible; NCloneLinkPreview/1.0)", Accept: "text/html" },
      });
      const loc = res.status >= 300 && res.status < 400 ? res.headers.get("location") : null;
      if (!loc) break;
      url = new URL(loc, url);
      if (!/^https?:$/.test(url.protocol)) return NextResponse.json(fallback);
    }
    if (!res) return NextResponse.json(fallback);
    if (!res.ok || !(res.headers.get("content-type") || "").includes("html")) return NextResponse.json(fallback);
    const reader = res.body?.getReader();
    let html = "";
    if (reader) {
      const dec = new TextDecoder();
      while (html.length < 400_000) {
        const { done, value } = await reader.read();
        if (done) break;
        html += dec.decode(value, { stream: true });
        if (/<\/head>/i.test(html)) break;
      }
      void reader.cancel().catch(() => {});
    }
    const title = meta(html, ["og:title", "twitter:title"]) || decode(html.match(/<title[^>]*>([^<]*)<\/title>/i)?.[1]?.trim() || "") || fallback.title;
    let image = meta(html, ["og:image", "twitter:image"]);
    if (image) { try { image = new URL(image, url).toString(); } catch { image = ""; } }
    return NextResponse.json({
      url: url.toString(),
      title: title.slice(0, 300),
      description: meta(html, ["og:description", "description", "twitter:description"]).slice(0, 500),
      image: /^https?:/.test(image) ? image : "",
      site: meta(html, ["og:site_name"]) || url.hostname,
    });
  } catch {
    return NextResponse.json(fallback);
  }
}
