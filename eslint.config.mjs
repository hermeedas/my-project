import { defineConfig, globalIgnores } from "eslint/config";
import nextCoreWebVitals from "eslint-config-next/core-web-vitals";
import jsxA11y from "eslint-plugin-jsx-a11y";

export default defineConfig([
  // Keep the starter on the flat config export that actually runs under the pinned ESLint/Next toolchain.
  ...nextCoreWebVitals,

  // Accessibility gate.
  //
  // The codebase was brought from 111 jsx-a11y findings to 0, so these rules
  // are enforced as errors to keep it there. Rules are listed explicitly (as
  // severities only) rather than by spreading jsxA11y.flatConfigs.recommended,
  // because eslint-config-next already registers the jsx-a11y plugin and
  // re-registering it throws "Cannot redefine plugin".
  //
  // The handful of places where a rule cannot see a valid sibling
  // htmlFor/id association carry a targeted eslint-disable-next-line with a
  // comment explaining why.
  {
    files: ["**/*.{jsx,tsx}"],
    rules: Object.fromEntries(
      Object.entries(jsxA11y.flatConfigs.recommended.rules)
        // label-has-for is deprecated and contradicts label-has-associated-control.
        .filter(([rule]) => rule !== "jsx-a11y/label-has-for")
        .map(([rule, level]) => [rule, level === "off" ? "off" : "error"])
    ),
  },

  globalIgnores([".next/**", "out/**", "build/**", "next-env.d.ts"]),
]);
