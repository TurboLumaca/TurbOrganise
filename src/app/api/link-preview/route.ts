import { NextRequest, NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { safeGet, type SafeResponse } from "@/lib/safe-fetch";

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
    let res: SafeResponse | null = null;
    for (let hop = 0; hop < 4; hop++) {
      try {
        res = await safeGet(url, { "User-Agent": "Mozilla/5.0 (compatible; NCloneLinkPreview/1.0)", Accept: "text/html" }, 6000);
      } catch (e) {
        if ((e as { code?: string }).code === "EBLOCKED") return NextResponse.json({ error: "Indirizzo non consentito" }, { status: 400 });
        throw e;
      }
      const loc = res.status >= 300 && res.status < 400 ? res.headers.location : null;
      if (!loc) break;
      res.body.destroy();
      url = new URL(loc, url);
      if (!/^https?:$/.test(url.protocol)) return NextResponse.json(fallback);
    }
    if (!res) return NextResponse.json(fallback);
    if (res.status < 200 || res.status >= 300 || !String(res.headers["content-type"] || "").includes("html")) {
      res.body.destroy();
      return NextResponse.json(fallback);
    }
    let html = "";
    const dec = new TextDecoder();
    for await (const chunk of res.body) {
      html += dec.decode(chunk as Buffer, { stream: true });
      if (html.length >= 400_000 || /<\/head>/i.test(html)) break;
    }
    res.body.destroy();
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
