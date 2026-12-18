import { defineConfig, type UserConfig } from "vite-plus";

const ignorePatterns = [
  "**/bin/**",
  "**/dist*/**",
  "**/generated/**",
  "**/node_modules/**",
  "**/.tmp*/**",
  "**/.turbo/**",
  "**/playwright-report/**",
  "**/test-results/**",
  "**/vendor/**",
  "**/src-tauri/gen/**",
  "**/src-tauri/target/**",
];

export const lintConfig = {
  ignorePatterns,
  plugins: ["typescript", "react"],
  categories: {
    correctness: "off",
  },
  rules: {
    "eslint/no-fallthrough": "error",
    "typescript/consistent-type-imports": "error",
    "typescript/no-explicit-any": "error",
    "typescript/no-for-in-array": "error",
  },
  overrides: [
    {
      files: [
        "apps/cli/**/*.{ts,tsx,jsx}",
        "apps/desktop/**/*.{ts,tsx}",
        "packages/ui/**/*.{ts,tsx}",
      ],
      rules: {
        "react/jsx-no-duplicate-props": "error",
        "react/jsx-no-undef": "error",
        "react-hooks/rules-of-hooks": "error",
        "react-hooks/exhaustive-deps": "warn",
      },
    },
  ],
  options: {
    typeAware: true,
  },
} satisfies NonNullable<UserConfig["lint"]>;

export default defineConfig({
  lint: lintConfig,
  fmt: {
    ignorePatterns,
    printWidth: 100,
    singleQuote: false,
    semi: true,
    trailingComma: "all",
    sortPackageJson: false,
  },
});
