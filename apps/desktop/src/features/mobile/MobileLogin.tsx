import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { ArrowRight, Cloud, Code2, ShieldCheck } from "lucide-react";
import { errorMessage, type CloudApi, type CloudSession } from "../../lib/cloud-api";
import { Button, Notice } from "./components";
import { LoginAtmosphere } from "./LoginAtmosphere";
import { OtpVerification } from "./leibox/otp-verification/OtpVerification";

const EMAIL_STORAGE_KEY = "agentdesk.cloud.email";
const readStoredEmail = () => {
  try {
    return localStorage.getItem(EMAIL_STORAGE_KEY) ?? "";
  } catch {
    return "";
  }
};
const rememberEmail = (value: string) => {
  const normalized = value.trim().toLowerCase();
  try {
    if (normalized) localStorage.setItem(EMAIL_STORAGE_KEY, normalized);
    else localStorage.removeItem(EMAIL_STORAGE_KEY);
  } catch {
    /* private mode / quota */
  }
};

export function MobileLogin({
  api,
  notice,
  clearNotice,
  onSession,
}: {
  api: CloudApi;
  notice: string;
  clearNotice: () => void;
  onSession: (value: CloudSession) => void;
}) {
  const [email, setEmail] = useState(readStoredEmail);
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const emailRef = useRef(email);
  emailRef.current = email;
  const clearNoticeRef = useRef(clearNotice);
  clearNoticeRef.current = clearNotice;
  const onSessionRef = useRef(onSession);
  onSessionRef.current = onSession;

  useEffect(() => {
    void api.loginCsrf().catch((error: unknown) => setMessage(errorMessage(error)));
  }, [api]);

  const otpOptions = useMemo(
    () => ({
      autoPlay: false as const,
      onVerify: async (code: string) => {
        clearNoticeRef.current();
        setMessage("");
        try {
          await api.request("/api/v1/auth/otp/verify", {
            email: emailRef.current.trim().toLowerCase(),
            otp: code,
          });
          return true;
        } catch (error) {
          setMessage(errorMessage(error));
          return false;
        }
      },
      onSuccess: async () => {
        try {
          rememberEmail(emailRef.current);
          const current = await api.session();
          onSessionRef.current(current);
        } catch (error) {
          setMessage(errorMessage(error));
        }
      },
    }),
    [api],
  );

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (sent) return;
    clearNotice();
    setMessage("");
    setBusy(true);
    try {
      const normalized = email.trim().toLowerCase();
      await api.request("/api/v1/auth/otp/request", { email: normalized });
      rememberEmail(normalized);
      setSent(true);
      setMessage("如果邮箱有效，验证码将发送至收件箱。请在 5 分钟内完成验证。");
    } catch (error) {
      setMessage(errorMessage(error));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="m-login">
      <div className="m-login-panel">
        <div className="m-login-brand">
          <span className="m-brand-mark">
            <Code2 size={24} />
          </span>
          <span>AgentDesk</span>
          <span className="m-login-cloud">
            <Cloud size={16} /> CLOUD
          </span>
        </div>
        <p className="m-overline">YOUR PERSONAL BUILD DESK</p>
        <h1>
          从手机接上
          <br />
          你的工作现场。
        </h1>
        <p className="m-login-copy">安全查看项目进度、审批操作并继续开发任务。</p>
        {!sent ? (
          <form onSubmit={(event) => void submit(event)} className="m-login-form">
            <label className="m-field">
              <span>邮箱地址</span>
              <input
                type="email"
                autoComplete="email"
                required
                maxLength={254}
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                placeholder="name@example.com"
              />
            </label>
            {message && <Notice error={!message.startsWith("如果")}>{message}</Notice>}
            {notice && <Notice error>{notice}</Notice>}
            <Button type="submit" busy={busy} className="m-login-submit">
              发送登录验证码
              <ArrowRight size={17} />
            </Button>
          </form>
        ) : (
          <div className="m-login-otp">
            <div className="m-login-otp-meta">
              <span className="m-overline">VERIFY</span>
              <strong>{email.trim().toLowerCase()}</strong>
              <button
                className="m-inline-action"
                type="button"
                onClick={() => {
                  setSent(false);
                  setMessage("");
                }}
              >
                更换邮箱
              </button>
            </div>
            <OtpVerification className="m-otp-host" options={otpOptions} />
            {message && <Notice error={!message.startsWith("如果")}>{message}</Notice>}
            {notice && <Notice error>{notice}</Notice>}
          </div>
        )}
        <div className="m-login-foot">
          <ShieldCheck size={16} />
          <span>支持邮箱验证码登录</span>
          <span className="m-foot-dot" />
          <span>验证码 5 分钟有效</span>
        </div>
      </div>
      <div className="m-login-side">
        <LoginAtmosphere />
        <div className="m-login-side-copy">
          <div className="m-side-index">01 / PRIVATE WORKSPACE</div>
          <strong>Work moves with you.</strong>
          <span>REMOTE · REVIEW · RESUME</span>
        </div>
      </div>
    </div>
  );
}
