import { randomBytes } from "node:crypto";
import type { Context } from "hono";
import { Hono } from "hono";
import { getCookie, setCookie } from "hono/cookie";
import { bodyLimit } from "hono/body-limit";
import { AppError, ErrorCode, OwnerEmail, httpStatusOf } from "@agentdesk/shared";
import { z } from "zod";
import type { GatewayConfig } from "./config";
import type { GatewayAuth } from "./auth/service";
import { authHeaders, clientAddress, csrfToken, requireSession, verifyCsrf } from "./auth/access";
import type { GatewayStore } from "./db/store";
import type { RunnerClient } from "./remote/client";
import type { RemoteGatewayService } from "./remote/service";
import type { RemoteRoutingStore } from "./remote/store";
import { registerCloudAssets } from "./static";
import type { DeviceRelay } from "./devices/relay";
import { registerDeviceRoutes } from "./devices/routes";
import { GatewayTransfers } from "./remote/transfers";
import { GatewayEvents } from "./remote/events";
import { registerStorageRoutes } from "./storage-routes";
import { registerHostRoutes } from "./remote/host-routes";
const EmailInput = z.strictObject({ email: OwnerEmail });
const VerifyInput = EmailInput.extend({ otp: z.string().regex(/^\d{6}$/) });
export function createGatewayApp(deps: {
  config: GatewayConfig;
  auth: GatewayAuth;
  store: GatewayStore;
  runner: RunnerClient;
  remote: RemoteGatewayService;
  routing: RemoteRoutingStore;
  staticDir?: string;
  devices?: DeviceRelay;
  transfers?: GatewayTransfers;
  shutdownSignal?: AbortSignal;
  peerAddress: (context: Context) => string;
}) {
  const { config, auth, store } = deps;
  const events = new GatewayEvents(deps.runner, deps.routing);
  deps.shutdownSignal?.addEventListener("abort", () => events.closeAll(), { once: true });
  const app = new Hono<{
    Variables: {
      clientIp: string;
    };
  }>();
  // 一个身份库一个写进程；串行 OTP 发行／验证也防止旧请求覆盖刚轮换的新 challenge。
  let authTail: Promise<unknown> = Promise.resolve();
  function serialize<T>(action: () => Promise<T>): Promise<T> {
    const result = authTail.then(action);
    authTail = result.catch(() => undefined);
    return result;
  }
  app.use("*", async (c, next) => {
    if (deps.shutdownSignal?.aborted)
      return c.json(new AppError(ErrorCode.ServiceUnavailable, "服务正在关闭").toBody(), 503);
    c.header("Cache-Control", "no-store");
    c.header("X-Content-Type-Options", "nosniff");
    c.header("Referrer-Policy", "no-referrer");
    c.header(
      "Content-Security-Policy",
      "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
    );
    await next();
  });
  app.get("/health/live", (c) => c.json({ status: "ok" }));
  app.get("/health/ready", async (c) => {
    try {
      await store.db.prepare("SELECT 1 AS ready").get();
      return c.json({ status: "ok", database: store.db.dialect });
    } catch {
      return c.json({ status: "unavailable" }, 503);
    }
  });
  app.use(
    "/api/*",
    bodyLimit({
      maxSize: 128 * 1024,
      onError: (c) => c.json(new AppError(ErrorCode.BadRequest, "请求过大").toBody(), 413),
    }),
  );
  app.use("/api/*", async (c, next) => {
    c.set("clientIp", clientAddress(c, config, deps.peerAddress(c)));
    if (!["GET", "HEAD"].includes(c.req.method)) {
      if (
        c.req.header("origin") !== config.publicOrigin ||
        c.req.header("content-type")?.split(";")[0]?.trim().toLowerCase() !== "application/json"
      )
        throw new AppError(ErrorCode.Forbidden, "请求来源或类型无效");
    }
    await next();
  });
  app.get("/api/v1/auth/csrf", (c) => {
    const nonce = `${Date.now()}.${randomBytes(32).toString("hex")}`;
    setCookie(c, "__Host-agentdesk_login", nonce, {
      secure: true,
      httpOnly: true,
      sameSite: "Strict",
      path: "/",
      maxAge: 600,
    });
    return c.json({ csrfToken: csrfToken(`login:${nonce}`, config.sessionSecret) });
  });
  app.use("/api/v1/auth/otp/*", async (c, next) => {
    const nonce = getCookie(c, "__Host-agentdesk_login") ?? "";
    if (!/^\d{13}\.[a-f0-9]{64}$/.test(nonce))
      throw new AppError(ErrorCode.Forbidden, "请刷新登录页");
    const age = Date.now() - Number(nonce.split(".")[0]);
    if (age < 0 || age >= 600000) throw new AppError(ErrorCode.Forbidden, "登录页已过期，请刷新");
    verifyCsrf(c.req.header("x-csrf-token"), `login:${nonce}`, config.sessionSecret);
    await next();
  });
  app.post("/api/v1/auth/otp/request", async (c) => {
    const { email } = EmailInput.parse(await c.req.json());
    await store.limit([
      { key: `send-email:${email}`, max: 1, windowMs: 60000 },
      { key: `send-ip:${c.get("clientIp")}`, max: 10, windowMs: 600000 },
      { key: "send-total", max: 100, windowMs: 600000 },
    ]);
    await serialize(async () => {
      if (!config.authMultiUser && email !== config.ownerEmail) return;
      const context = await auth.$context;
      // 库的 rotate 默认依赖 identifier 唯一性；显式废弃旧 challenge 后再发行。
      await context.internalAdapter.deleteVerificationByIdentifier(`sign-in-otp-${email}`);
      try {
        // 库的发送接口会吞掉 SMTP 异常；使用其 server-only 发行接口，再显式等待投递。
        const otp = await auth.api.createVerificationOTP({ body: { email, type: "sign-in" } });
        await auth.deliverOtp(email, otp);
      } catch {
        await context.internalAdapter.deleteVerificationByIdentifier(`sign-in-otp-${email}`);
        await store.audit("auth.otp.request", "delivery_failed");
        throw new AppError(ErrorCode.ServiceUnavailable, "邮件暂时无法发送，请稍后重试");
      }
    });
    return c.json(
      {
        message: config.authMultiUser
          ? "如果邮箱有效，你将收到验证码。"
          : "如果该邮箱允许登录，你将收到验证码。",
      },
      202,
    );
  });
  app.post("/api/v1/auth/otp/verify", async (c) => {
    const { email, otp } = VerifyInput.parse(await c.req.json());
    await store.limit([
      { key: `verify-ip:${c.get("clientIp")}`, max: 30, windowMs: 300000 },
      { key: `verify-email:${email}`, max: 20, windowMs: 300000 },
    ]);
    return serialize(async () => {
      if (!config.authMultiUser && email !== config.ownerEmail)
        throw new AppError(ErrorCode.Unauthorized, "验证码无效或已过期");
      const previous = await auth.api.getSession({
        headers: authHeaders(c, config),
        query: { disableRefresh: true },
      });
      const response = await auth.api.signInEmailOTP({
        body: { email, otp },
        headers: authHeaders(c, config),
        asResponse: true,
      });
      if (!response.ok) {
        await store.audit("auth.otp.verify", "rejected");
        throw new AppError(ErrorCode.Unauthorized, "验证码无效或已过期");
      }
      if (previous) await store.removeSession(previous.session.id);
      for (const cookie of response.headers.getSetCookie())
        c.header("Set-Cookie", cookie, { append: true });
      const sessionCookie = response.headers
        .getSetCookie()
        .map((value) => value.split(";", 1)[0])
        .join("; ");
      const sessionResult = await auth.api.getSession({
        headers: new Headers({ origin: config.publicOrigin, cookie: sessionCookie }),
      });
      if (sessionResult)
        await store.markSessionAuthenticated(sessionResult.user.id, sessionResult.session.id);
      await store.audit("auth.otp.verify", "authenticated");
      // 不转发库返回的 bearer token，只通过 HttpOnly Cookie 交付。
      return c.json({ authenticated: true });
    });
  });
  app.get("/api/v1/session", async (c) => {
    const { session, user } = await requireSession(auth, store, authHeaders(c, config), config);
    const recentAuthAt = await store.sessionAuthenticatedAt(user.id, session.id);
    return c.json({
      user: {
        id: user.id,
        email: user.email,
        role: user.email === config.ownerEmail ? "owner" : "member",
      },
      session: { id: session.id, expiresAt: session.expiresAt, recentAuthAt },
      csrfToken: csrfToken(session.id, config.sessionSecret),
    });
  });
  const loggedIn = async (c: Context) => {
    const result = await requireSession(auth, store, authHeaders(c, config), config);
    if (!["GET", "HEAD"].includes(c.req.method))
      verifyCsrf(c.req.header("x-csrf-token"), result.session.id, config.sessionSecret);
    return {
      actor: {
        userId: result.user.id,
        sessionId: result.session.id,
        recentAuthAt:
          (await store.sessionAuthenticatedAt(result.user.id, result.session.id)) ??
          new Date(0).toISOString(),
      },
      result,
    };
  };
  if (deps.devices) registerDeviceRoutes(app, { ...deps, relay: deps.devices, loggedIn });
  registerStorageRoutes(app, {
    runner: deps.runner,
    store,
    loggedIn: async (c) => {
      const { actor, result } = await loggedIn(c);
      return { actor, isOwner: result.user.email === config.ownerEmail };
    },
  });
  const transfers = deps.transfers ?? new GatewayTransfers(store.db, deps.remote, deps.routing);
  app.get("/api/v1/transfers", async (c) =>
    c.json({ transfers: await transfers.list((await loggedIn(c)).actor) }),
  );
  app.post("/api/v1/transfers", async (c) =>
    c.json(await transfers.create((await loggedIn(c)).actor, await c.req.json()), 202),
  );
  app.get("/api/v1/transfers/:id", async (c) =>
    c.json(await transfers.get((await loggedIn(c)).actor, c.req.param("id"))),
  );
  app.post("/api/v1/transfers/:id/resume", async (c) =>
    c.json(await transfers.resume((await loggedIn(c)).actor, c.req.param("id")), 202),
  );
  app.post("/api/v1/transfers/:id/import", async (c) => {
    const { actor } = await loggedIn(c);
    const body = z
      .strictObject({ manifestDigest: z.string().regex(/^[a-f0-9]{64}$/) })
      .parse(await c.req.json());
    return c.json(await transfers.import(actor, c.req.param("id"), body.manifestDigest));
  });
  registerHostRoutes(app, { ...deps, events, loggedIn });
  for (const path of ["logout", "sessions/revoke-all"]) {
    app.post(`/api/v1/${path}`, async (c) => {
      const { session, user } = await requireSession(auth, store, authHeaders(c, config), config);
      verifyCsrf(c.req.header("x-csrf-token"), session.id, config.sessionSecret);
      if (path === "sessions/revoke-all") await store.revokeAll(user.id);
      else {
        await store.removeSession(session.id);
        await store.audit("session.logout", "revoked", user.id);
      }
      events.closeSession(session.id);
      void deps.remote.renew();
      c.header(
        "Set-Cookie",
        "__Host-agentdesk_session=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax",
      );
      return c.json({ success: true });
    });
  }
  if (deps.staticDir) registerCloudAssets(app, deps.staticDir);
  app.notFound((c) => c.json(new AppError(ErrorCode.NotFound, "接口不存在").toBody(), 404));
  app.onError((error, c) => {
    if (error instanceof AppError) return c.json(error.toBody(), httpStatusOf(error.code) as 400);
    if (error instanceof z.ZodError || error instanceof SyntaxError)
      return c.json(new AppError(ErrorCode.BadRequest, "参数校验失败").toBody(), 400);
    // 身份库与 SMTP 错误可能包含敏感内容，不打印原始错误对象。
    console.error("[gateway] request failed");
    return c.json(new AppError(ErrorCode.Internal, "请求暂时无法完成").toBody(), 500);
  });
  return app;
}
