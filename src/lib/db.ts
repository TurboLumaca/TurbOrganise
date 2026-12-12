import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@/generated/prisma/client";

/**
 * Client Prisma su Postgres (Neon). Nessun query engine binario e nessun fallback a file
 * SQLite: la connessione arriva solo da DATABASE_URL, letta lato server al primo uso
 * (così `next build` non richiede il database).
 */
function createClient() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL non impostata: serve la connection string Postgres di Neon.");
  const adapter = new PrismaPg({ connectionString: url, max: 5 });
  return new PrismaClient({ adapter, log: ["warn", "error"] });
}

const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient };

function client(): PrismaClient {
  return (globalForPrisma.prisma ??= createClient());
}

export const prisma = new Proxy({} as PrismaClient, {
  get(_target, prop) {
    const c = client();
    const value = Reflect.get(c, prop, c);
    return typeof value === "function" ? value.bind(c) : value;
  },
});
