export interface PageNode {
  id: string;
  parentId: string | null;
  title: string;
  icon: string | null;
  isDatabase: boolean;
  visibility: "PRIVATE" | "RESTRICTED" | "WORKSPACE";
  createdBy: string;
  updatedAt: string;
  version: number;
  creator?: { name: string };
  canWrite?: boolean;
  properties?: Record<string, unknown> | null;
  createdAt?: string;
}

export interface WorkspaceInfo {
  id: string;
  name: string;
  slug: string;
  role: string;
}

export interface UserInfo {
  id: string;
  email: string;
  name: string;
  avatarUrl?: string | null;
}

export type DbColumnType =
  | "text" | "number" | "select" | "multiselect" | "date" | "user" | "checkbox" | "status" | "url"
  | "email" | "phone" | "file" | "relation" | "formula"
  | "created_time" | "created_by" | "last_edited" | "id";

export interface DbColumn {
  id: string;
  name: string;
  type: DbColumnType;
  options?: { label: string; color: string; group?: "todo" | "in_progress" | "done" }[];
  /** Relazione: id del database collegato */
  relationDbId?: string;
  /** Relazione bidirezionale: id della colonna gemella nel database collegato */
  pairColId?: string;
  /** Formula: espressione, es. prop("Prezzo") * prop("Quantità") */
  formula?: string;
  /** ID: prefisso facoltativo, es. "TASK" → TASK-12 */
  prefix?: string;
  /** Solo lettura in questa vista (Home: colonna Workspace, relazioni) */
  readOnly?: boolean;
}

export interface EditorBlockT {
  id: string;
  type: string;
  props?: Record<string, unknown>;
  content?: unknown;
  children?: EditorBlockT[];
}

/** Errore di una chiamata API: conserva stato HTTP e corpo (per es. il contenuto corrente in un 409). */
export class ApiError extends Error {
  constructor(message: string, public status: number, public body: Record<string, unknown> = {}) {
    super(message);
  }
}

export async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: { "Content-Type": "application/json", ...(init?.headers || {}) },
  });
  if (res.status === 401 && typeof window !== "undefined" && !url.startsWith("/api/auth")) {
    window.location.href = "/login";
  }
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new ApiError((body as { error?: string }).error || `Errore ${res.status}`, res.status, body as Record<string, unknown>);
  }
  return res.json() as Promise<T>;
}

/** Differenza tra due oggetti di proprietà: solo le chiavi cambiate (null = rimossa), per `propertiesPatch`. */
export function propsDiff(before: Record<string, unknown> | null | undefined, after: Record<string, unknown>) {
  const out: Record<string, unknown> = {};
  const b = before || {};
  for (const k of Object.keys(after)) if (JSON.stringify(after[k]) !== JSON.stringify(b[k])) out[k] = after[k] ?? null;
  for (const k of Object.keys(b)) if (!(k in after)) out[k] = null;
  return out;
}
