// Verifies GitHub Actions OIDC tokens. A workflow gets one by requesting it with
// `id-token: write`; it proves which repo, ref and environment the job runs for.
import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from "jose";

export const GITHUB_ISSUER = "https://token.actions.githubusercontent.com";

export type GithubClaims = {
  sub: string; // repo:owner/name:environment:production  |  repo:owner/name:ref:refs/heads/main ...
  repository: string;
  repository_owner: string;
  environment?: string;
  ref?: string;
  sha?: string;
  run_id?: string;
  workflow_ref?: string;
  actor?: string;
};

export type Verifier = (token: string) => Promise<GithubClaims>;

export function githubVerifier(audience: string, keys: JWTVerifyGetKey = createRemoteJWKSet(new URL(`${GITHUB_ISSUER}/.well-known/jwks`))): Verifier {
  return async (token) => {
    const { payload } = await jwtVerify(token, keys, {
      issuer: GITHUB_ISSUER,
      audience,
      algorithms: ["RS256"],
      clockTolerance: 30,
    });
    if (typeof payload.sub !== "string" || typeof payload.repository !== "string") throw new Error("token lacks sub/repository");
    return payload as unknown as GithubClaims;
  };
}

/** `*` matches any run of characters; everything else is literal. Case-insensitive, like GitHub names. */
export function subjectMatches(pattern: string, sub: string): boolean {
  const re = new RegExp("^" + pattern.split("*").map((p) => p.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join(".*") + "$", "i");
  return re.test(sub);
}
