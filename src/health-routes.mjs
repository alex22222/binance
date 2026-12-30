import {
  dashboardAllowedOrigins, dashboardAuthConfig, dashboardBasicAuthorized,
  dashboardCredentialsAuthorized, dashboardSessionAuthorized, dashboardSessionCookie
} from "./health-auth.mjs";
import { handlePersonalHealthRequest, healthIngestAuthorized } from "./personal-health.mjs";
import { personalHealthHtml } from "./personal-health-html.mjs";

const page = "/health/daily";
const api = "/api/health/daily";
const signedOut = "dashboard_session=signed-out";
const loginTargets = new Set([page, page + "?range=7d", page + "?range=30d"]);
const formType = "application/x-www-form-urlencoded";

function loginTarget(value) {
  return loginTargets.has(value) ? value : page;
}

function send(response, status, body = "", headers = {}) {
  response.writeHead(status, {
    "Content-Type": "text/plain; charset=utf-8",
    "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", ...headers
  });
  response.end(body);
  return true;
}

function unauthorized(response, challenge = false) {
  return send(response, 401, JSON.stringify({ error: "Authentication required" }), {
    "Content-Type": "application/json; charset=utf-8",
    ...(challenge ? { "WWW-Authenticate": 'Basic realm="Agentic Wallet Dashboard", charset="UTF-8"' } : {})
  });
}

function loginPage(response, status, next, localDashboard) {
  const error = status === 429 ? "登录失败次数过多，请 15 分钟后再试。" : "用户名或密码错误。";
  const title = status === 503 ? "健康日报登录尚未配置" : "登录健康日报";
  const help = localDashboard
    ? "请在看板服务的环境变量中设置 <code>DASHBOARD_USERNAME</code> 和 <code>DASHBOARD_PASSWORD</code>，重新启动看板服务后再试。"
    : "请联系管理员配置登录后再试。";
  return send(response, status, `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light dark">
<title>${title}</title><style>
*{box-sizing:border-box}body{margin:0;min-height:100vh;display:grid;place-items:center;padding:20px;font:16px/1.5 system-ui,sans-serif}
main{width:min(100%,360px)}h1{font-size:26px}label{display:block;margin:16px 0 4px}input:not([type=checkbox]),button{font:inherit;width:100%;padding:10px;border:1px solid GrayText;border-radius:8px}
button{margin-top:20px;background:#4054ce;color:white;border:0;cursor:pointer}
a{display:inline-block;margin-top:12px;padding:10px 0}code{overflow-wrap:anywhere}
</style></head><body><main><h1>${title}</h1>
${status === 401 || status === 429 ? `<p role="alert">${error}</p>` : ""}
${status === 503 ? `<p>${help}</p>` : `
<form method="post" action="/login"><input type="hidden" name="next" value="${next}">
<label>用户名<input name="username" autocomplete="username" required></label>
<label>密码<input name="password" type="password" autocomplete="current-password" required></label>
<label><input name="remember" type="checkbox" value="1">在这台设备上保持登录 30 天</label>
<button type="submit">登录</button></form>`}
${localDashboard ? '<a href="/">返回实时看板</a>' : ""}</main></body></html>`, {
    "Content-Type": "text/html; charset=utf-8",
    "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
    ...(status === 429 ? { "Retry-After": "900" } : {})
  });
}

async function readLoginForm(request) {
  const chunks = [];
  let length = 0;
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    length += chunk.length;
    if (length > 4096) {
      request.resume();
      return null;
    }
    chunks.push(chunk);
  }
  return new URLSearchParams(Buffer.concat(chunks).toString("utf8"));
}

export function createHealthRouter({ host, port, stateDir, repositoryRoot }) {
  const config = dashboardAuthConfig();
  const origins = dashboardAllowedOrigins({ host, port });
  // Both password entry points serve one private account and share eight
  // attempts per 15 minutes. Valid signed sessions need no password check.
  let failures = [];
  function passwordStatus(authorized) {
    const now = Date.now();
    failures = failures.filter((at) => at > now - 15 * 60_000);
    if (failures.length >= 8) return 429;
    if (authorized()) {
      failures.length = 0;
      return 200;
    }
    failures.push(now);
    return failures.length >= 8 ? 429 : 401;
  }

  return async function routeHealth(request, response) {
    const path = request.url.split("?", 1)[0].replace(/\/$/, "");
    const { method, headers } = request;
    const write = path === api && (method === "POST" || method === "DELETE");
    // The legacy Dashboard has unauthenticated loopback controls. An ingest
    // client's token must never fall through to a different action.
    if (![page, api, "/login", "/logout"].includes(path)) {
      return healthIngestAuthorized(request) ? unauthorized(response) : false;
    }
    if (!write && /^Bearer(?:\s|$)/i.test(headers.authorization || "")) return unauthorized(response);

    const url = new URL(request.url, "http://localhost");
    if (write) return handlePersonalHealthRequest({ request, response, url, stateDir, repositoryRoot });
    // A health-only reverse proxy need not serve the local control dashboard.
    const localDashboard = [`${host}:${port}`, `localhost:${port}`].includes(headers.host) &&
      !headers.forwarded && !headers["x-forwarded-host"] && !headers["x-forwarded-proto"] && !headers["x-forwarded-for"];
    if (!config.enabled) {
      if (method === "GET" && [page, "/login"].includes(path)) return loginPage(response, 503, page, localDashboard);
      return send(response, 503, "健康日报登录尚未配置。");
    }

    const cookies = (headers.cookie || "").split(";").map((part) => part.trim());
    if (method === "POST" && (path === "/login" || path === "/logout")) {
      const origin = headers.origin;
      if ((path === "/logout" && !origin) || (origin && !origins.has(origin)) || headers["sec-fetch-site"] === "cross-site") {
        return send(response, 403, "Cross-origin request rejected");
      }
    }
    if (path === "/logout") {
      if (method !== "POST") return send(response, 405, "", { Allow: "POST" });
      return send(response, 303, "", {
        Location: "/login", "Set-Cookie": `${signedOut}; Path=/; Max-Age=2592000; HttpOnly; Secure; SameSite=Lax`
      });
    }
    if (path === "/login") {
      let next = loginTarget(url.searchParams.get("next"));
      if (method === "GET") {
        if (!cookies.includes(signedOut) && dashboardSessionAuthorized(request, config)) return send(response, 303, "", { Location: next });
        return loginPage(response, 200, next, localDashboard);
      }
      if (method !== "POST") return send(response, 405, "", { Allow: "GET, POST" });
      if (headers["content-type"]?.split(";")[0].trim().toLowerCase() !== formType) return send(response, 415, "Form submission required");
      const body = await readLoginForm(request);
      if (!body) return send(response, 413, "Request body too large");
      next = loginTarget(body.get("next"));
      const status = passwordStatus(() => dashboardCredentialsAuthorized(body.get("username"), body.get("password"), config));
      if (status !== 200) return loginPage(response, status, next, localDashboard);
      return send(response, 303, "", {
        Location: next, "Set-Cookie": dashboardSessionCookie(config, Date.now(), { remember: body.get("remember") === "1" })
      });
    }
    const loggedOut = cookies.includes(signedOut);
    let authenticated = !loggedOut && dashboardSessionAuthorized(request, config);
    if (!authenticated && !loggedOut && /^Basic /i.test(headers.authorization || "")) {
      const status = passwordStatus(() => dashboardBasicAuthorized(request, config));
      if (status === 429) return send(response, 429, "Too many login attempts", { "Retry-After": "900" });
      authenticated = status === 200;
    }
    if (!authenticated) {
      if (method === "GET" && path === page && !headers.accept?.includes("application/json")) {
        return send(response, 303, "", { Location: `/login?next=${encodeURIComponent(loginTarget(request.url))}` });
      }
      const browserFetch = headers["sec-fetch-mode"] && headers["sec-fetch-mode"] !== "navigate";
      return unauthorized(response, !browserFetch && !loggedOut);
    }
    const theme = cookies.includes("hq-theme=dark") ? "dark" : cookies.includes("hq-theme=light") ? "light" : undefined;
    return handlePersonalHealthRequest({
      request, response, url, stateDir, theme, repositoryRoot,
      render: (options) => personalHealthHtml({ ...options, localDashboard })
    });
  };
}
