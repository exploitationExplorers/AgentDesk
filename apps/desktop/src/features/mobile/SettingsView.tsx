import {
  ArrowDownToLine,
  ArrowRight,
  Cloud,
  Code2,
  HardDrive,
  Laptop,
  LogOut,
  Sparkles,
} from "lucide-react";
import {
  type CloudHost,
  type CloudProvider,
  type CloudSession,
  type CloudExecutor,
} from "../../lib/cloud-api";
import { Notice, Status } from "./components";
import { displayTime } from "./hooks";

export function SettingsView({
  session,
  host,
  providers,
  executors,
  onProviders,
  onConnectors,
  onExecutors,
  onStorage,
  onTransfers,
  onLogout,
}: {
  session: CloudSession;
  host: CloudHost | null;
  providers: CloudProvider[];
  executors: CloudExecutor[];
  onProviders: () => void;
  onConnectors: () => void;
  onExecutors: () => void;
  onStorage: () => void;
  onTransfers: () => void;
  onLogout: () => void;
}) {
  const enabled = executors.filter((executor) => executor.available);
  return (
    <>
      <section className="m-account">
        <span className="m-account-avatar">{session.user.email[0]?.toUpperCase() ?? "A"}</span>
        <div>
          <strong>{session.user.email}</strong>
          <small>
            {session.user.role === "owner" ? "Owner" : "Member"} 账户 · 会话到期{" "}
            {displayTime(session.session.expiresAt)}
          </small>
        </div>
      </section>
      <section className="m-settings-group">
        <span className="m-overline">EXECUTION HOST</span>
        <button className="m-settings-row">
          <span className="settings-icon settings-green">
            {host?.kind === "cloud" ? <Cloud size={18} /> : <Laptop size={18} />}
          </span>
          <span>
            <strong>{host?.name ?? "尚未配置宿主"}</strong>
            <small>{enabled.length} 个可用执行器</small>
          </span>
          <Status value={host?.status ?? "offline"} />
        </button>
      </section>
      <section className="m-settings-group">
        <span className="m-overline">AI & DEVELOPMENT</span>
        <button className="m-settings-row" onClick={onProviders}>
          <span className="settings-icon settings-purple">
            <Sparkles size={18} />
          </span>
          <span>
            <strong>模型 Provider</strong>
            <small>
              {providers.filter((provider) => provider.enabled).length} 个已启用 · 密钥不可回读
            </small>
          </span>
          <ArrowRight size={17} />
        </button>
        <button className="m-settings-row" onClick={onConnectors}>
          <span className="settings-icon settings-blue">
            <Laptop size={18} />
          </span>
          <span>
            <strong>公司电脑连接</strong>
            <small>配对、撤销与连接状态</small>
          </span>
          <ArrowRight size={17} />
        </button>
        <button className="m-settings-row" onClick={onExecutors}>
          <span className="settings-icon settings-purple">
            <Code2 size={18} />
          </span>
          <span>
            <strong>Codex 授权</strong>
            <small>登录当前宿主并检查执行器状态</small>
          </span>
          <ArrowRight size={17} />
        </button>
        <button className="m-settings-row" onClick={onTransfers}>
          <span className="settings-icon settings-amber">
            <ArrowDownToLine size={18} />
          </span>
          <span>
            <strong>取回遗留改动</strong>
            <small>快照采集与隔离导入</small>
          </span>
          <ArrowRight size={17} />
        </button>
      </section>
      <section className="m-settings-group">
        <span className="m-overline">SECURITY</span>
        {session.user.role === "owner" &&
          host?.kind === "cloud" &&
          host.capabilities.includes("storage.manage") && (
            <button className="m-settings-row" onClick={onStorage}>
              <span className="settings-icon settings-blue">
                <HardDrive size={18} />
              </span>
              <span>
                <strong>云宿主存储</strong>
                <small>服务器用量、留存与清理预览</small>
              </span>
              <ArrowRight size={17} />
            </button>
          )}
        <button className="m-settings-row" onClick={onLogout}>
          <span className="settings-icon settings-red">
            <LogOut size={18} />
          </span>
          <span>
            <strong>退出登录</strong>
            <small>撤销此浏览器的会话</small>
          </span>
          <ArrowRight size={17} />
        </button>
      </section>
      <Notice>云端和办公室分别配置模型与 Git 凭据。手机页面不会保存模型密钥。</Notice>
    </>
  );
}
