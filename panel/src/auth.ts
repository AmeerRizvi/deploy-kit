// UI login: GitHub OAuth, limited to an allow-list of usernames. The GitHub token is
// used once to learn who you are and then thrown away; the session is a signed cookie.
import type { Context, MiddlewareHandler } from "hono";
import { Hono } from "hono";
import { deleteCookie, getCookie, getSignedCookie, setCookie, setSignedCookie } from "hono/cookie";
import type { Config } from "./config";
import type { Store } from "./store";
import { LoginPage } from "./routes/layout";

const SESSION = "panel_session";
const STATE = "panel_oauth_state";
const NEXT = "panel_next";
const SESSION_HOURS = 12;

/** Only the Mac sign-in page needs to survive a login; anything else starts at the home page. */
const isConnectPage = (path: string) => path.startsWith("/devices/connect?");

export type Env = { Variables: { user: string } };

function cookieOpts(cfg: Config, maxAge: number) {
  return {
    httpOnly: true,
    secure: cfg.publicUrl.startsWith("https://"),
    // Lax, not Strict: the OAuth callback arrives as a cross-site navigation from github.com.
    // Lax still keeps the cookie off cross-site POSTs, which is what protects the forms.
    sameSite: "Lax" as const,
    path: "/",
    maxAge,
  };
}

async function startSession(c: Context, cfg: Config, login: string) {
  const exp = Math.floor(Date.now() / 1000) + SESSION_HOURS * 3600;
  await setSignedCookie(c, SESSION, `${login}|${exp}`, cfg.sessionSecret, cookieOpts(cfg, SESSION_HOURS * 3600));
}

export async function currentUser(c: Context, cfg: Config): Promise<string | null> {
  const v = await getSignedCookie(c, cfg.sessionSecret, SESSION);
  if (!v) return null;
  const [login, exp] = v.split("|");
  if (!login || !exp || Number(exp) < Date.now() / 1000) return null;
  return cfg.allowedLogins.includes(login) ? login : null;
}

export function requireUser(cfg: Config): MiddlewareHandler<Env> {
  return async (c, next) => {
    const user = await currentUser(c, cfg);
    if (!user) {
      const url = new URL(c.req.url);
      if (c.req.method === "GET" && isConnectPage(url.pathname + url.search)) setCookie(c, NEXT, url.pathname + url.search, cookieOpts(cfg, 600));
      return c.redirect("/login");
    }
    // Belt and braces against cross-site form posts.
    if (c.req.method !== "GET" && c.req.method !== "HEAD") {
      const origin = c.req.header("origin");
      if (origin && origin !== cfg.publicUrl) return c.text("cross-origin request refused", 403);
    }
    c.set("user", user);
    await next();
  };
}

/** Where to go after logging in: back to a pending Mac sign-in, else home. */
function afterLogin(c: Context): string {
  const next = getCookie(c, NEXT) ?? "";
  deleteCookie(c, NEXT, { path: "/" });
  return isConnectPage(next) ? next : "/";
}

export function authRoutes(cfg: Config, store: Store, fetchImpl: typeof fetch = fetch) {
  const r = new Hono();

  r.get("/login", (c) => {
    if (cfg.devLogin) return c.redirect("/auth/dev");
    return c.html(LoginPage());
  });

  r.get("/auth/github", (c) => {
    if (cfg.devLogin) return c.redirect("/auth/dev");
    const state = crypto.randomUUID();
    setCookie(c, STATE, state, cookieOpts(cfg, 600));
    const u = new URL("https://github.com/login/oauth/authorize");
    u.searchParams.set("client_id", cfg.githubClientId);
    u.searchParams.set("redirect_uri", `${cfg.publicUrl}/auth/callback`);
    u.searchParams.set("state", state);
    u.searchParams.set("allow_signup", "false");
    return c.redirect(u.toString());
  });

  r.get("/auth/callback", async (c) => {
    const state = getCookie(c, STATE);
    deleteCookie(c, STATE, { path: "/" });
    if (!state || c.req.query("state") !== state) return c.text("Login expired, try again.", 400);
    const code = c.req.query("code");
    if (!code) return c.text("GitHub sent no code.", 400);

    const tokenRes = await fetchImpl("https://github.com/login/oauth/access_token", {
      method: "POST",
      headers: { Accept: "application/json", "Content-Type": "application/json" },
      body: JSON.stringify({
        client_id: cfg.githubClientId,
        client_secret: cfg.githubClientSecret,
        code,
        redirect_uri: `${cfg.publicUrl}/auth/callback`,
      }),
    });
    const { access_token } = (await tokenRes.json()) as { access_token?: string };
    if (!access_token) return c.text("GitHub login failed.", 400);

    const userRes = await fetchImpl("https://api.github.com/user", {
      headers: { Authorization: `Bearer ${access_token}`, Accept: "application/vnd.github+json", "User-Agent": "deploy-panel" },
    });
    const { login } = (await userRes.json()) as { login?: string };
    const who = (login ?? "").toLowerCase();
    if (!who || !cfg.allowedLogins.includes(who)) {
      await store.audit(who || "unknown", "login.denied", null, null, "not on allow-list");
      return c.text("This GitHub account is not allowed.", 403);
    }
    await startSession(c, cfg, who);
    await store.audit(who, "login", null, null, "github");
    return c.redirect(afterLogin(c));
  });

  // Local development only (config refuses it unless PANEL_URL is localhost).
  r.get("/auth/dev", async (c) => {
    if (!cfg.devLogin) return c.notFound();
    const who = cfg.allowedLogins[0]!;
    await startSession(c, cfg, who);
    await store.audit(who, "login", null, null, "dev");
    return c.redirect(afterLogin(c));
  });

  r.post("/logout", (c) => {
    deleteCookie(c, SESSION, { path: "/" });
    return c.redirect("/login");
  });

  return r;
}
