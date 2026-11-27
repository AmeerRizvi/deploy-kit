import { SQL } from "bun";
import { randomBytes } from "node:crypto";
import { exportJWK, generateKeyPair, SignJWT, createLocalJWKSet } from "jose";
import { createPanel } from "../src/app";
import type { Config } from "../src/config";
import { GITHUB_ISSUER, githubVerifier } from "../src/oidc";
import { Store } from "../src/store";

const ADMIN_URL = process.env.TEST_DATABASE_URL ?? "postgres://postgres:dev@localhost:55439/postgres";

/** A throwaway database per test file. */
export async function freshDb() {
  const name = `panel_test_${randomBytes(4).toString("hex")}`;
  const admin = new SQL(ADMIN_URL);
  await admin.unsafe(`create database ${name}`);
  const url = ADMIN_URL.replace(/\/[^/]*$/, `/${name}`);
  return {
    url,
    async drop() {
      await admin.unsafe(`drop database if exists ${name} with (force)`);
      await admin.close();
    },
  };
}

/** Fake GitHub OIDC issuer: signs tokens with a local key the verifier trusts. */
export async function fakeGithub(audience: string) {
  const { publicKey, privateKey } = await generateKeyPair("RS256");
  const jwk = { ...(await exportJWK(publicKey)), kid: "test", alg: "RS256" };
  const verify = githubVerifier(audience, createLocalJWKSet({ keys: [jwk] }));
  async function token(claims: Record<string, unknown>, opts: { aud?: string; iss?: string; exp?: string } = {}) {
    return new SignJWT(claims)
      .setProtectedHeader({ alg: "RS256", kid: "test" })
      .setIssuer(opts.iss ?? GITHUB_ISSUER)
      .setAudience(opts.aud ?? audience)
      .setIssuedAt()
      .setExpirationTime(opts.exp ?? "5m")
      .sign(privateKey);
  }
  /** Claims as GitHub sends them for a job bound to an environment. */
  const job = (repo: string, environment = "production") => ({
    sub: `repo:${repo}:environment:${environment}`,
    repository: repo,
    repository_owner: repo.split("/")[0],
    environment,
    ref: "refs/heads/main",
    sha: "0123456789abcdef",
    run_id: "42",
  });
  return { verify, token, job };
}

export const testConfig = (): Config => ({
  publicUrl: "http://localhost:8080",
  databaseUrl: "unused",
  sessionSecret: randomBytes(32).toString("hex"),
  githubClientId: "",
  githubClientSecret: "",
  allowedLogins: ["ameer"],
  devLogin: true,
  port: 0,
  githubApp: null,
});

export async function setup(opts: { githubApp?: Config["githubApp"]; githubFetch?: typeof fetch; webhookSecret?: string } = {}) {
  const db = await freshDb();
  const master = randomBytes(32);
  const store = await Store.open(db.url, master);
  const cfg = { ...testConfig(), githubApp: opts.githubApp ?? null, webhookSecret: opts.webhookSecret };
  const gh = await fakeGithub(cfg.publicUrl);
  const { app, deploys } = createPanel({ cfg, store, verify: gh.verify, githubFetch: opts.githubFetch });
  return {
    db, store, cfg, gh, app, master, deploys,
    async teardown() {
      await store.close();
      await db.drop();
    },
  };
}
