import { defineConfig } from "vite-plus";
import { lintConfig } from "./vite.config";

export default defineConfig({
  lint: {
    ...lintConfig,
    rules: {
      ...lintConfig.rules,
      "eslint/complexity": ["warn", 12],
    },
  },
});
