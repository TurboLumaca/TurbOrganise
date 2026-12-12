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
  options?: { label: string; color: string }[];
  /** Relazione: id del database collegato */
  relationDbId?: string;
  /** Formula: espressione, es. prop("Prezzo") * prop("Quantità") */
  formula?: string;
  /** ID: prefisso facoltativo, es. "TASK" → TASK-12 */
  prefix?: string;
}

export interface EditorBlockT {
  id: string;
  type: string;
  props?: Record<string, unknown>;
  content?: unknown;
  children?: EditorBlockT[];
}

export async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: { "Content-Type": "application/json", ...(init?.headers || {}) },
  });
  if (res.status === 401 && typeof window !== "undefined" && !url.startsWith("/api/auth")) {
    window.location.assign("/login");
  }
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error((body as { error?: string }).error || `Errore ${res.status}`);
  }
  return res.json() as Promise<T>;
}
