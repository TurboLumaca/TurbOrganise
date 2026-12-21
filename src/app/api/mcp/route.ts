import { NextRequest, NextResponse } from "next/server";
import { getUserFromBearer, getUserFromToken } from "@/lib/auth";
import { TOOL_DEFS, executeTool, type McpUser } from "@/lib/mcp";

/**
 * MCP Server remoto (Streamable HTTP, JSON-RPC su POST).
 *
 * Autenticazione con un token personale (Impostazioni → Server MCP), in due modi:
 *  - header `Authorization: Bearer ncl_…` (Claude Code, Claude Desktop via mcp-remote, SDK);
 *  - parametro `?token=ncl_…` nell'URL, per i connettori personali di claude.ai che non
 *    permettono header personalizzati. L'URL va quindi trattato come una password.
 * Il token eredita i permessi del proprietario: l'id utente non arriva mai dal client.
 */

export const dynamic = "force-dynamic";

const SUPPORTED_VERSIONS = ["2025-06-18", "2025-03-26", "2024-11-05"];

type Rpc = { jsonrpc?: string; id?: string | number | null; method?: string; params?: Record<string, unknown> };

function methodNotAllowed() {
  return new NextResponse(null, { status: 405, headers: { Allow: "POST" } });
}
export const GET = methodNotAllowed;
export const DELETE = methodNotAllowed;

function unauthorized() {
  return NextResponse.json(
    { jsonrpc: "2.0", error: { code: -32001, message: "Token mancante o non valido" }, id: null },
    { status: 401, headers: { "WWW-Authenticate": 'Bearer realm="nclone"' } }
  );
}

async function handle(msg: Rpc, user: McpUser, baseUrl: string): Promise<object | null> {
  const { id, method, params } = msg;
  if (typeof method !== "string") {
    return { jsonrpc: "2.0", id: id ?? null, error: { code: -32600, message: "Richiesta non valida" } };
  }
  // Notifiche (nessun id): nessuna risposta
  if (id === undefined || id === null) return null;
  const ok = (result: unknown) => ({ jsonrpc: "2.0", id, result });

  switch (method) {
    case "initialize": {
      const asked = typeof params?.protocolVersion === "string" ? params.protocolVersion : "";
      return ok({
        protocolVersion: SUPPORTED_VERSIONS.includes(asked) ? asked : SUPPORTED_VERSIONS[0],
        capabilities: { tools: {} },
        serverInfo: { name: "turborganise", version: "2.1.0" },
        instructions:
          "NClone è il tuo spazio di appunti personale (pagine e database). Usa search_pages / list_databases per orientarti, get_page per leggere, create_page, append_content e update_page per scrivere. Le proprietà dei database usano il nome della colonna come chiave. Per i database: add_column, update_column, delete_column, get/set_database_views, query_database. La Home personale (Task di tutti i workspace in una vista): get_home, query_home, set_home. Workspace e persone: create_workspace (nasce con il database Task), update_workspace, list_members, invite_member, update_member_role, remove_member, revoke_invitation; move_page con workspace_id sposta una pagina in un altro workspace; cover in create_page/update_page imposta la copertina. Per le pagine: move_page, reorder_pages, delete_page (cestino, reversibile), restore_page, purge_page (definitivo). Poi commenti, versioni, condivisione e permessi, link pubblico, backlink, blocchi sincronizzati e file. Le azioni irreversibili o che rendono visibile una pagina ad altri (purge_page, delete_column, set_visibility, set_public_link, invite_member, update_member_role, remove_member) vanno prima confermate con l'utente. Markdown delle pagine: oltre a titoli, elenchi (annidati con 2 spazi), checklist, tabelle, citazioni, codice ```lang e stili **grassetto** *corsivo* ~~barrato~~ <u>sottolineato</u> <span color=\"red\" bg=\"yellow\">colore</span>, puoi usare: [[Titolo pagina]] o [[Titolo|ID]] per collegare una pagina nel testo; <page id=\"ID\">Titolo</page> su una riga per il blocco Pagina; <database id=\"ID\" view=\"nome vista\">Titolo</database> su una riga per una vista collegata di un database (anche solo <database>Titolo</database>); <mention-user id=\"ID\">Nome</mention-user>; <callout icon=\"💡\" color=\"yellow\">testo</callout>; <details><summary>Titolo</summary> … </details> per i toggle; [TOC] per l'indice; --- per il divisore; $$latex$$; <columns><column> … </column></columns>; <embed src=\"url\"/>, <bookmark src=\"url\"/>, ![didascalia](url) per le immagini. I blocchi <!--nblock … --> restituiti da get_page vanno lasciati come sono.",
      });
    }
    case "ping":
      return ok({});
    case "tools/list":
      return ok({ tools: TOOL_DEFS });
    case "tools/call": {
      const name = typeof params?.name === "string" ? params.name : "";
      if (!TOOL_DEFS.some((t) => t.name === name)) {
        return { jsonrpc: "2.0", id, error: { code: -32602, message: `Tool sconosciuto: ${name}` } };
      }
      try {
        const result = await executeTool(name, (params?.arguments as Record<string, unknown>) || {}, user, baseUrl);
        return ok({ content: [{ type: "text", text: JSON.stringify(result, null, 2) }] });
      } catch (err) {
        return ok({ content: [{ type: "text", text: `Errore: ${(err as Error).message}` }], isError: true });
      }
    }
    default:
      return { jsonrpc: "2.0", id, error: { code: -32601, message: `Metodo non supportato: ${method}` } };
  }
}

const MAX_BATCH = 20;

export async function POST(req: NextRequest) {
  const user =
    (await getUserFromBearer(req.headers.get("authorization"))) ||
    (await getUserFromToken(req.nextUrl.searchParams.get("token")));
  if (!user) return unauthorized();

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ jsonrpc: "2.0", error: { code: -32700, message: "JSON non valido" }, id: null }, { status: 400 });
  }

  const proto = req.headers.get("x-forwarded-proto") || req.nextUrl.protocol.replace(":", "");
  const host = req.headers.get("x-forwarded-host") || req.headers.get("host") || req.nextUrl.host;
  const baseUrl = `${proto}://${host}`;
  const mcpUser: McpUser = { id: user.id, name: user.name, email: user.email };

  if (Array.isArray(body)) {
    if (body.length > MAX_BATCH) {
      return NextResponse.json({ jsonrpc: "2.0", error: { code: -32600, message: `Troppe richieste in un batch (massimo ${MAX_BATCH})` }, id: null }, { status: 400 });
    }
    const out = (await Promise.all(body.map((m) => handle(m as Rpc, mcpUser, baseUrl)))).filter(Boolean);
    return out.length ? NextResponse.json(out) : new NextResponse(null, { status: 202 });
  }
  const res = await handle(body as Rpc, mcpUser, baseUrl);
  return res ? NextResponse.json(res) : new NextResponse(null, { status: 202 });
}
