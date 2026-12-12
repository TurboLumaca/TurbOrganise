import type { NextConfig } from "next";
import path from "node:path";
import { fileURLToPath } from "node:url";

const appRoot = path.dirname(fileURLToPath(import.meta.url));

const nextConfig: NextConfig = {
  // La cartella padre ha un altro lockfile: senza root esplicito Turbopack
  // risolve i chunk dal progetto sbagliato e il client risponde 400.
  turbopack: {
    root: appRoot,
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  // Niente cacheComponents: una shell statica vuota e le richieste RSC
  // annullate lasciavano i pulsanti senza gestori.
  devIndicators: false,
};

export default nextConfig;
