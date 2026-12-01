import { useState, type FormEvent } from "react";
import { ChevronDown, Plus, Sparkles } from "lucide-react";
import type { AgentModelBinding } from "@agentdesk/shared";
import type { CloudHost, CloudProvider } from "../../lib/cloud-api";
import { Back, Button, Notice, Status } from "./components";
import { LoadingRows } from "./LoadingRows";
import { useOnline } from "./hooks";

export function ProviderView({
  host,
  providers,
  bindings,
  allowServerCredentials,
  loading,
  busy,
  onSave,
  onTest,
  onUseForBot,
  onBack,
}: {
  host: CloudHost | null;
  providers: CloudProvider[];
  bindings: AgentModelBinding[];
  allowServerCredentials: boolean;
  loading: boolean;
  busy: boolean;
  onSave: (id: string, body: unknown) => Promise<boolean>;
  onTest: (id: string) => Promise<unknown>;
  onUseForBot: (provider: CloudProvider) => Promise<unknown>;
  onBack: () => void;
}) {
  const online = useOnline();
  const [selected, setSelected] = useState<CloudProvider | null>(null);
  const [name, setName] = useState("");
  const [apiType, setApiType] = useState<"openai-completions" | "anthropic-messages">(
    "openai-completions",
  );
  const [baseUrl, setBaseUrl] = useState("");
  const [models, setModels] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [serverCredential, setServerCredential] = useState(false);
  const [enabled, setEnabled] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const open = (provider?: CloudProvider) => {
    setSelected(provider ?? null);
    setName(provider?.name ?? "");
    setApiType(provider?.api ?? "openai-completions");
    setBaseUrl(provider?.baseUrl ?? "");
    setModels(provider?.models.join("\n") ?? "");
    setApiKey("");
    setServerCredential(false);
    setEnabled(provider?.enabled ?? true);
    setShowForm(true);
  };
  const save = async (event: FormEvent) => {
    event.preventDefault();
    const list = models
      .split(/[,\n]/)
      .map((model) => model.trim())
      .filter(Boolean);
    if (!list.length || !name.trim()) return;
    const saved = await onSave(selected?.id ?? "new", {
      name: name.trim(),
      api: apiType,
      baseUrl: baseUrl.trim(),
      models: list,
      defaultModel: list[0],
      source: "manual",
      ...(apiKey && allowServerCredentials && serverCredential
        ? { apiKey, credentialPurpose: "server-service" }
        : {}),
      enabled,
    });
    setApiKey("");
    if (saved) setShowForm(false);
  };
  return (
    <>
      <Back onClick={onBack} />
      <div className="m-form-title">
        <span className="m-overline">PROVIDERS · {host?.name}</span>
        <h2>模型配置</h2>
        <p>
          个人 API Key 请在桌面本地配置。此处展示云宿主的独立模型配置；已有云密钥仍保存在服务器。
        </p>
      </div>
      {showForm ? (
        <form className="m-form" onSubmit={(event) => void save(event)}>
          <label className="m-field">
            <span>名称</span>
            <input
              required
              maxLength={80}
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
          </label>
          <label className="m-field">
            <span>兼容协议</span>
            <select
              value={apiType}
              onChange={(event) => setApiType(event.target.value as typeof apiType)}
            >
              <option value="openai-completions">OpenAI Completions</option>
              <option value="anthropic-messages">Anthropic Messages</option>
            </select>
          </label>
          <label className="m-field">
            <span>API 地址</span>
            <input
              type="url"
              required
              maxLength={2048}
              value={baseUrl}
              onChange={(event) => setBaseUrl(event.target.value)}
              placeholder="https://api.example.com/v1"
            />
          </label>
          <label className="m-field">
            <span>
              模型 ID <small>每行一个</small>
            </span>
            <textarea
              rows={3}
              required
              value={models}
              onChange={(event) => setModels(event.target.value)}
              placeholder="model-name"
            />
          </label>
          {allowServerCredentials ? (
            <label className="m-toggle">
              <input
                type="checkbox"
                checked={serverCredential}
                onChange={(event) => {
                  setServerCredential(event.target.checked);
                  setApiKey("");
                }}
              />
              <span>配置独立服务器服务凭证，允许加密保存在云宿主</span>
            </label>
          ) : (
            <p className="m-hint">
              服务器凭证写入已关闭。电脑离线的云任务需要部署者另外配置云端凭证。
            </p>
          )}
          {allowServerCredentials && serverCredential ? (
            <label className="m-field">
              <span>服务器服务密钥 {selected?.hasKey && <small>留空保留现有云密钥</small>}</span>
              <input
                type="password"
                autoComplete="new-password"
                value={apiKey}
                onChange={(event) => setApiKey(event.target.value)}
                placeholder={selected?.hasKey ? "已加密存储" : "输入 API 密钥"}
              />
            </label>
          ) : null}
          <label className="m-toggle">
            <input
              type="checkbox"
              checked={enabled}
              onChange={(event) => setEnabled(event.target.checked)}
            />
            <span>启用此 Provider</span>
          </label>
          <div className="m-follow-actions">
            <Button type="button" variant="secondary" onClick={() => setShowForm(false)}>
              取消
            </Button>
            <Button type="submit" busy={busy} disabled={!online}>
              保存配置
            </Button>
          </div>
        </form>
      ) : (
        <>
          {loading ? (
            <LoadingRows />
          ) : (
            providers.map((provider) => (
              <div className="m-provider-row" key={provider.id}>
                <span className="settings-icon settings-purple">
                  <Sparkles size={18} />
                </span>
                <span>
                  <strong>{provider.name}</strong>
                  <small>
                    {provider.defaultModel} · {provider.hasKey ? "密钥已配置" : "缺少密钥"}
                  </small>
                </span>
                <Status value={provider.enabled ? "online" : "offline"} />
                <div className="m-provider-actions">
                  <button
                    className="m-icon-button"
                    aria-label={`编辑 ${provider.name}`}
                    onClick={() => open(provider)}
                  >
                    <ChevronDown size={17} />
                  </button>
                  <Button
                    variant="secondary"
                    busy={busy}
                    disabled={!online}
                    onClick={() => void onTest(provider.id)}
                  >
                    测试
                  </Button>
                  <Button
                    variant="secondary"
                    busy={busy}
                    disabled={!online || !provider.enabled || !provider.hasKey}
                    onClick={() => void onUseForBot(provider)}
                  >
                    {["orchestrator", "code", "reviewer"].every((agent) =>
                      bindings.some(
                        (binding) =>
                          binding.agent === agent &&
                          binding.providerId === provider.id &&
                          binding.model === provider.defaultModel,
                      ),
                    )
                      ? "Bot 当前模型"
                      : "用于 Bot 任务"}
                  </Button>
                </div>
              </div>
            ))
          )}
          <Button variant="secondary" className="m-add-provider" onClick={() => open()}>
            <Plus size={16} />
            添加 Provider
          </Button>
        </>
      )}
      <Notice>Codex 登录态是独立执行器能力，不会从这份 Provider 配置导入。</Notice>
      <Notice>
        “用于 Bot 任务”会将该 Provider 的默认模型用于规划、编码与审阅；保存配置不会发起模型请求。
      </Notice>
    </>
  );
}
