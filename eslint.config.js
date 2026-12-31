import js from "@eslint/js";
import eslintConfigPrettier from "eslint-config-prettier";
import globals from "globals";
import tseslint from "typescript-eslint";

export default [
  {
    ignores: [
      "node_modules/**",
      "dist/**",
      "dist.staging*/**",
      "dist.previous*/**",
      "dist-build/**",
      ".build-cache/**",
      "docs/**",
      "content/**",
      "public/**",
      "components/pages/vps/flags.json",
      "components/pages/vps/map.json",
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ["**/*.{js,mjs,cjs,ts}"],
    languageOptions: {
      ecmaVersion: "latest",
      sourceType: "module",
      globals: { ...globals.node, Bun: "readonly" },
    },
    rules: {
      "no-unused-vars": "off",
      "@typescript-eslint/no-unused-vars": [
        "error",
        {
          argsIgnorePattern: "^_",
          varsIgnorePattern: "^_",
          caughtErrorsIgnorePattern: "^_",
        },
      ],
      "@typescript-eslint/no-explicit-any": "error",
      "no-empty": ["error", { allowEmptyCatch: true }],
      "prefer-const": "error",
      "no-var": "error",
      eqeqeq: ["error", "smart"],
      "no-console": "off",
      "no-control-regex": "off",
    },
  },
  {
    files: ["components/**/*.ts"],
    languageOptions: {
      globals: { ...globals.browser, Bun: "readonly" },
    },
  },
  eslintConfigPrettier,
];
