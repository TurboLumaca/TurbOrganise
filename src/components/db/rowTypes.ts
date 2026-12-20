export interface RowT {
  id: string;
  parentId: string;
  title: string;
  icon: string | null;
  coverUrl?: string | null;
  properties: Record<string, unknown> | null;
  updatedAt: string;
  createdAt?: string;
  creator?: { name: string } | null;
}
