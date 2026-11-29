import js from "@eslint/js";
import tseslint from "typescript-eslint";

export default tseslint.config(
  {
    ignores: [
      "product/src/index.js",
      "mkdocs-site/site/**",
      "node_modules/**",
      "product/static/**",
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ["**/*.jsx"],
    languageOptions: {
      globals: { document: "readonly" },
      parserOptions: { ecmaFeatures: { jsx: true } },
    },
  },
);
