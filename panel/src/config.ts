import { readFileSync } from "node:fs";

function required(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`${name} is not set`);
  return v;
}

/** Master key: 32 bytes, base64, read from a file so it never sits in the DB or env dumps. */
export function loadMasterKey(path = required("MASTER_KEY_FILE")): Buffer {
  const key = Buffer.from(readFileSync(path, "utf8").trim(), "base64");
  if (key.length !== 32) throw new Error("master key must be 32 bytes (base64). Run: bun run keygen");
  return key;
}

export type Config = {
  publicUrl: string; // e.g. https://panel.tailnet.ts.net — also the OIDC audience
  databaseUrl: string;
  sessionSecret: string;
  githubClientId: string;
  githubClientSecret: string;
  allowedLogins: string[]; // GitHub usernames allowed into the UI
  devLogin: boolean; // local-only shortcut, refused unless publicUrl is localhost
  port: number;
  githubApp: { appId: string; privateKeyPem: string; apiUrl?: string } | null; // null = deploy buttons off
  webhookSecret?: string;
};

export function loadConfig(): Config {
  const publicUrl = required("PANEL_URL").replace(/\/$/, "");
  const devLogin = process.env.PANEL_DEV_LOGIN === "1";
  const isLocal = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(publicUrl);
  if (devLogin && !isLocal) throw new Error("PANEL_DEV_LOGIN only works when PANEL_URL is localhost");
  const sessionSecret = required("SESSION_SECRET");
  if (sessionSecret.length < 32) throw new Error("SESSION_SECRET must be at least 32 characters");
  return {
    publicUrl,
    databaseUrl: required("DATABASE_URL"),
    sessionSecret,
    githubClientId: devLogin ? (process.env.GITHUB_CLIENT_ID ?? "") : required("GITHUB_CLIENT_ID"),
    githubClientSecret: devLogin ? (process.env.GITHUB_CLIENT_SECRET ?? "") : required("GITHUB_CLIENT_SECRET"),
    allowedLogins: required("ALLOWED_GITHUB_LOGINS").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean),
    devLogin,
    port: Number(process.env.PORT ?? 8080),
    githubApp: loadGithubApp(),
    webhookSecret: process.env.GITHUB_WEBHOOK_SECRET || undefined,
  };
}

function loadGithubApp(): Config["githubApp"] {
  const appId = process.env.GITHUB_APP_ID;
  const keyFile = process.env.GITHUB_APP_PRIVATE_KEY_FILE;
  if (!appId && !keyFile) return null;
  if (!appId || !keyFile) throw new Error("Set both GITHUB_APP_ID and GITHUB_APP_PRIVATE_KEY_FILE, or neither");
  return { appId, privateKeyPem: readFileSync(keyFile, "utf8"), apiUrl: process.env.GITHUB_API_URL || undefined };
}
