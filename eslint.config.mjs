import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

export default defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    // React Compiler readiness rules (eslint-plugin-react-hooks v6+). Existing code predates them;
    // they are warnings until the components are refactored (tracked in docs/production/21 — tech debt).
    // Rules of Hooks and the Next.js rules stay errors.
    rules: {
      "react-hooks/static-components": "warn",
      "react-hooks/purity": "warn",
      "react-hooks/set-state-in-effect": "warn",
      "react-hooks/immutability": "warn",
      "react-hooks/refs": "warn",
    },
  },
  globalIgnores([".next/**", ".next-*/**", "out/**", "build/**", "next-env.d.ts", "backend/**", "screenshots/**", "scripts/**", "coverage/**"]),
]);
