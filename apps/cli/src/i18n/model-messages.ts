import { cliLocale } from "./locale.js";

const en = {
  defaultModel: "Default model",
  unconfigured: "Not configured",
  invalidModel: "Invalid model. Use /model providerId/model.",
  ambiguousModel:
    "Multiple providers offer this model. Use /model providerId/model or the /model menu.",
  noModels:
    "No models available. Run agentdesk init or enable a provider and configure its API key in the workbench.",
  providerError: (provider: string, error: string) => `${provider}: ${error}`,
  refreshWarnings: (warnings: string) =>
    `Some providers could not refresh. Configured models are still available:\n${warnings}`,
  menuTitle: (model: string) => `Select model · Current: ${model}`,
  currentSelection: (model: string, providerId: string) =>
    `Current model: ${model} (${providerId})`,
  currentDefault: (model: string) => `Current model: ${model} (default)`,
  switched: (model: string) => `Switched this session to ${model}.`,
  restored: (model: string) => `Restored default model: ${model}.`,
  failed: (error: string) => `Command failed: ${error}`,
};

const zhCN = {
  defaultModel: "默认模型",
  unconfigured: "未配置",
  invalidModel: "模型格式无效，请使用 /model providerId/模型。",
  ambiguousModel:
    "多个 Provider 提供同名模型，请用 /model providerId/模型 指定，或从 /model 菜单选择。",
  noModels: "没有可用模型。请先运行 agentdesk init，或在工作台配置并启用 Provider 和 API Key。",
  providerError: (provider, error) => `${provider}：${error}`,
  refreshWarnings: (warnings) => `部分 Provider 刷新失败，已保留已配置的模型：\n${warnings}`,
  menuTitle: (model) => `选择模型 · 当前 ${model}`,
  currentSelection: (model, providerId) => `当前模型：${model}（${providerId}）`,
  currentDefault: (model) => `当前模型：${model}（默认）`,
  switched: (model) => `当前会话已切换到 ${model}。`,
  restored: (model) => `已恢复默认模型：${model}。`,
  failed: (error) => `执行失败：${error}`,
} satisfies typeof en;

export function modelMessages() {
  return cliLocale() === "en" ? en : zhCN;
}
