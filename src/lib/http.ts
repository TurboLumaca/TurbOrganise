import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";

/** Errore HTTP «previsto»: diventa una risposta JSON con quello stato. */
export class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

/** Legge e convalida il corpo JSON: 400 se non è JSON o non rispetta lo schema (mai 500). */
export async function bodyOf<S extends z.ZodType>(req: NextRequest, schema: S): Promise<z.infer<S>> {
  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    throw new HttpError(400, "Corpo della richiesta non valido (JSON atteso)");
  }
  const r = schema.safeParse(raw);
  if (!r.success) {
    const first = r.error.issues[0];
    throw new HttpError(400, `Dati non validi${first ? `: ${first.path.join(".") || "corpo"} — ${first.message}` : ""}`);
  }
  return r.data;
}

/** Avvolge un handler: HttpError → risposta con il suo stato, altri errori → 500 pulito (e log). */
export function route<A extends unknown[]>(fn: (req: NextRequest, ...rest: A) => Promise<Response>) {
  return async (req: NextRequest, ...rest: A): Promise<Response> => {
    try {
      return await fn(req, ...rest);
    } catch (e) {
      if (e instanceof HttpError) return NextResponse.json({ error: e.message }, { status: e.status });
      console.error("Errore API", req.method, req.nextUrl.pathname, e);
      return NextResponse.json({ error: "Errore interno" }, { status: 500 });
    }
  };
}

export const str = (max = 500) => z.string().max(max);
