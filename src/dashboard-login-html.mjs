import { SITE_CSS } from "./site-shell.mjs";
import { safeDashboardReturn } from "./dashboard-navigation.mjs";

export function dashboardLoginHtml({ invalid = false, limited = false, theme = "light", next = "/" } = {}) {
  const themeAttr = theme === "dark" ? ' data-theme="dark"' : "";
  const target = safeDashboardReturn(next).replace(/&/g, "&amp;").replace(/"/g, "&quot;");
  return `<!doctype html>
<html lang="zh-CN"${themeAttr}>
<head>
  <meta charset="utf-8">
  <meta name="referrer" content="same-origin">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="color-scheme" content="light dark">
  <link rel="icon" href="/favicon.svg" type="image/svg+xml">
  <title>登录 · HQ Capital</title>
  <style>${SITE_CSS}
    * { box-sizing: border-box; }
    body { display: grid; place-items: center; padding: 24px; }
    main { width: min(100%, 390px); padding: 28px 26px 26px; border: 1px solid var(--line); border-radius: 18px; background: var(--surface); box-shadow: var(--shadow); }
    .login-brand { display: flex; align-items: center; gap: 10px; margin-bottom: 22px; color: var(--muted); font-size: 14px; font-weight: 650; }
    h1 { margin: 0 0 8px; font-size: 26px; letter-spacing: -.02em; }
    p { margin: 0 0 22px; color: var(--muted); line-height: 1.55; }
    label { display: block; margin-top: 14px; color: var(--muted); font-size: 13px; }
    input { width: 100%; min-height: 48px; margin-top: 7px; padding: 10px 12px; border: 1px solid var(--line); border-radius: 10px; color: var(--text); background: var(--bg); font: inherit; font-size: 16px; }
    input:focus-visible { outline: 2px solid var(--brand); outline-offset: 1px; border-color: transparent; }
    .remember { display: flex; align-items: center; gap: 10px; margin-top: 16px; color: var(--muted); font-size: 14px; cursor: pointer; }
    .remember input { width: 20px; height: 20px; min-height: 0; margin: 0; padding: 0; accent-color: var(--brand); }
    button { width: 100%; min-height: 50px; margin-top: 22px; border: 0; border-radius: 10px; color: var(--brand-ink); background: var(--brand); font: inherit; font-size: 16px; font-weight: 760; cursor: pointer; transition: background-color .15s ease; }
    button:hover { background: var(--brand-strong); }
    button:focus-visible { outline: 2px solid var(--text); outline-offset: 2px; }
    .error { margin: 0 0 12px; padding: 10px 12px; border-radius: 10px; color: var(--red); background: var(--red-soft); }
  </style>
</head>
<body>
  <main>
    <div class="login-brand"><span class="site-mark" aria-hidden="true">H</span><span>HQ Capital</span></div>
    <h1>登录 Dashboard</h1>
    <p>使用 Dashboard 用户名和密码。登录仅在 HTTPS 加密连接中有效。共用的电脑请取消「保持登录」。</p>
    ${limited ? '<div class="error" role="alert">登录失败次数过多，请 15 分钟后再试</div>' : ""}
    ${invalid ? '<div class="error" role="alert">用户名或密码错误</div>' : ""}
    <form method="post" action="/login">
      <input type="hidden" name="next" value="${target}">
      <label>用户名<input name="username" autocomplete="username" required></label>
      <label>密码<input name="password" type="password" autocomplete="current-password" required></label>
      <label class="remember"><input name="remember" type="checkbox" value="1">在这台设备上保持登录 30 天</label>
      <button type="submit">登录并打开 Dashboard</button>
    </form>
  </main>
</body>
</html>`;
}
