import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    rules: {
      // Navigazione volutamente a pagina intera (cambio workspace, login/logout): serve un reload completo.
      "@next/next/no-location-assign-relative-destination": "off",
      // Regole "React Compiler" (non lo usiamo): segnalano pattern voluti (caricamento dati in effect,
      // ref letti negli handler, ricorsione di save).
      "react-hooks/set-state-in-effect": "off",
      "react-hooks/refs": "off",
      "react-hooks/immutability": "off",
    },
  },
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
  ]),
]);

export default eslintConfig;
