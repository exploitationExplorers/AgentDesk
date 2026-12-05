import js from "@eslint/js";
import prettier from "eslint-config-prettier";
import reactHooks from "eslint-plugin-react-hooks";
import globals from "globals";
import tseslint from "typescript-eslint";

const hanText = String.raw`/[\u3400-\u9fff]/`;

const localeRestrictions = [
  `JSXText[value=${hanText}]`,
  `Literal[value=${hanText}]`,
  `TemplateElement[value.raw=${hanText}]`,
];
const visibleAsciiText = "/[A-Za-z]/";
const uiCopyAttribute =
  "JSXAttribute[name.name=/^(alt|aria-label|aria-description|aria-valuetext|placeholder|title)$/]";

function requireLocaleCatalog(selectors) {
  return [
    "error",
    ...selectors.map((selector) => ({
      selector,
      message: "Move UI copy into the locale catalog for this feature.",
    })),
  ];
}

export default tseslint.config(
  {
    ignores: [
      "docs/**",
      "apps/sidecar/skills/wechat-daily-report/**",
      "**/dist/**",
      "**/dist-cloud/**",
      "**/dist-team/**",
      "**/dist-welcome/**",
      "**/bin/**",
      "**/node_modules/**",
      "**/src-tauri/target/**",
      "**/src-tauri/gen/**",
      "**/.turbo/**",
      "**/.tmp*/**",
      "**/playwright-report/**",
      "packages/autoloop-runtime/vendor/**",
      "crates/**/target/**",
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    languageOptions: {
      globals: { ...globals.node, ...globals.browser },
    },
    rules: {
      "@typescript-eslint/no-unused-vars": [
        "error",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_" },
      ],
      "@typescript-eslint/consistent-type-imports": "error",
      "no-console": ["error", { allow: ["warn", "error", "info"] }],
    },
  },
  {
    files: ["apps/desktop/**/*.{ts,tsx}", "packages/ui/**/*.{ts,tsx}"],
    plugins: { "react-hooks": reactHooks },
    rules: reactHooks.configs.recommended.rules,
  },
  {
    files: ["apps/cli/**/*.{ts,tsx,jsx}"],
    languageOptions: {
      parserOptions: { ecmaFeatures: { jsx: true } },
    },
    plugins: { "react-hooks": reactHooks },
    rules: reactHooks.configs.recommended.rules,
  },
  {
    files: [
      "apps/cli/src/interactive/{conversation-command,model-command,theme-controller,useSlashCommands,workbench-information-command}.ts",
      "apps/cli/src/interactive/slash-commands.ts",
      "apps/cli/src/interactive/App.tsx",
      "apps/cli/src/interactive/{CommandPanel,ConversationPicker,InputBar,StatusBar,TaskStatusBar}.tsx",
      "apps/cli/src/interactive/{ApprovalCard,FileDiff,RunView,StepList,TaskView}.tsx",
      "apps/cli/src/interactive/approval/{BashApproval.tsx,FileEditApproval.tsx,payload.ts}",
      "apps/cli/src/task-{commands,output}.ts",
      "apps/cli/src/connect/{autostart,commands,connector-service,credentials,pairing,protocol}.ts",
      "apps/cli/src/team/{checkout,client,commands,delivery,delivery-security,execution,operation-commands,runner,runner-process,runner-prompts,standalone,task-runner-loop}.ts",
      "apps/cli/src/{approval-commands,args,chat-command,cli-agent,client,doctor-command,engine-commands,index,lifecycle,log-command,model-setup,state,terminal,ui,update,workbench}.ts",
      "apps/cli/src/interactive/{session,task-session}.ts",
      "apps/desktop/src/features/settings/**/*.{ts,tsx}",
      "apps/desktop/src/app-shell/**/*.{ts,tsx}",
      "apps/desktop/src/components/ThemeToggle.tsx",
      "apps/desktop/src/features/approvals/**/*.ts",
      "apps/desktop/src/features/chat/ActionPrompt.tsx",
      "apps/desktop/src/features/code/CodeApprovalCard.tsx",
      "apps/desktop/src/components/PaginatedGrid.tsx",
      "apps/desktop/src/features/projects/ProjectsPage.tsx",
      "apps/desktop/src/features/projects/ProjectInsights.tsx",
      "apps/desktop/src/features/projects/ProjectKnowledge*.tsx",
      "apps/desktop/src/features/projects/{commit,import,insights,repository,starred}/**/*.{ts,tsx}",
    ],
    rules: {
      "no-restricted-syntax": requireLocaleCatalog(localeRestrictions),
    },
  },
  {
    files: ["apps/desktop/src/features/team/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-syntax": requireLocaleCatalog([
        ...localeRestrictions,
        `JSXText[value=${visibleAsciiText}][value!="AgentDesk"]`,
        `JSXElement > JSXExpressionContainer > Literal[value=${visibleAsciiText}]`,
        `${uiCopyAttribute} > Literal[value=${visibleAsciiText}]`,
        `${uiCopyAttribute} > JSXExpressionContainer > Literal[value=${visibleAsciiText}]`,
      ]),
    },
  },
  prettier,
);
