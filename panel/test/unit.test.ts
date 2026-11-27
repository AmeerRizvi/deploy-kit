import { describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { decryptValue, encryptValue, newDataKey, unwrapDataKey } from "../src/crypto";
import { FormatError, parseDotenv, toRaw, toShell } from "../src/envfile";
import { subjectMatches } from "../src/oidc";
import { fakeGithub } from "./helpers";

describe("crypto", () => {
  const master = randomBytes(32);
  const dk = unwrapDataKey(master, newDataKey(master, "app1"), "app1");

  test("round-trips, including unicode and newlines", () => {
    const v = "pa$$w0rd 🔐\n-----BEGIN KEY-----\nabc";
    expect(decryptValue(dk, "app1", "prod", "K", encryptValue(dk, "app1", "prod", "K", v))).toBe(v);
  });

  test("same value encrypts differently each time", () => {
    expect(encryptValue(dk, "a", "e", "k", "x")).not.toBe(encryptValue(dk, "a", "e", "k", "x"));
  });

  test("ciphertext moved to another app/env/key does not decrypt", () => {
    const c = encryptValue(dk, "app1", "prod", "K", "secret");
    expect(() => decryptValue(dk, "app1", "staging", "K", c)).toThrow();
    expect(() => decryptValue(dk, "app1", "prod", "OTHER", c)).toThrow();
    expect(() => decryptValue(dk, "app2", "prod", "K", c)).toThrow();
  });

  test("data key only unwraps with the right master key and app", () => {
    const wrapped = newDataKey(master, "app1");
    expect(() => unwrapDataKey(randomBytes(32), wrapped, "app1")).toThrow();
    expect(() => unwrapDataKey(master, wrapped, "app2")).toThrow();
  });

  test("tampered ciphertext is rejected", () => {
    const c = encryptValue(dk, "a", "e", "k", "hello");
    const parts = c.split(".");
    parts[3] = Buffer.from("hellx").toString("base64");
    expect(() => decryptValue(dk, "a", "e", "k", parts.join("."))).toThrow();
  });
});

describe("env files", () => {
  test("parses common .env shapes", () => {
    const text = [
      "# comment",
      "PLAIN=value",
      "export EXPORTED=yes",
      "SPACED = padded  ",
      'DQ="has # hash and \\"quote\\""',
      "SQ='single $NOT_EXPANDED'",
      "INLINE=val # trailing comment",
      'MULTI="line1',
      'line2"',
      "EMPTY=",
      "URL=postgres://u:p@h:5432/db?ssl=true",
    ].join("\n");
    expect(parseDotenv(text)).toEqual({
      PLAIN: "value",
      EXPORTED: "yes",
      SPACED: "padded",
      DQ: 'has # hash and "quote"',
      SQ: "single $NOT_EXPANDED",
      INLINE: "val",
      MULTI: "line1\nline2",
      EMPTY: "",
      URL: "postgres://u:p@h:5432/db?ssl=true",
    });
  });

  test("rejects junk lines and unclosed quotes", () => {
    expect(() => parseDotenv("not a pair")).toThrow(FormatError);
    expect(() => parseDotenv('A="open')).toThrow(FormatError);
  });

  test("raw format is literal and refuses multi-line values", () => {
    expect(toRaw({ A: "x=$y 'z'", B: "" })).toBe("A=x=$y 'z'\nB=\n");
    expect(() => toRaw({ K: "a\nb" })).toThrow(FormatError);
  });

  test("shell format survives a real bash eval", async () => {
    const env = { A: "it's $HOME `x` \"q\"", B: "line1\nline2" };
    const p = Bun.spawn(["bash", "-c", `${toShell(env)} printf '%s|%s' "$A" "$B"`], { env: {} });
    expect(await new Response(p.stdout).text()).toBe(`${env.A}|${env.B}`);
  });
});

describe("oidc", () => {
  test("subject patterns", () => {
    expect(subjectMatches("repo:o/r:environment:production", "repo:o/r:environment:production")).toBe(true);
    expect(subjectMatches("repo:O/R:environment:production", "repo:o/r:environment:production")).toBe(true);
    expect(subjectMatches("repo:o/r:*", "repo:o/r:ref:refs/heads/main")).toBe(true);
    expect(subjectMatches("repo:o/r:environment:production", "repo:o/r:environment:production-evil")).toBe(false);
    expect(subjectMatches("repo:o/r:*", "repo:o/r2:environment:production")).toBe(false);
    expect(subjectMatches("repo:o/r.x:*", "repo:o/rax:ref:x")).toBe(false); // dots are literal
  });

  test("verifier accepts a good token and rejects bad issuer, audience or expiry", async () => {
    const gh = await fakeGithub("https://panel.test");
    const claims = gh.job("o/r");
    expect((await gh.verify(await gh.token(claims))).sub).toBe(claims.sub);
    await expect(gh.verify(await gh.token(claims, { aud: "https://other" }))).rejects.toThrow();
    await expect(gh.verify(await gh.token(claims, { iss: "https://evil.example" }))).rejects.toThrow();
    await expect(gh.verify(await gh.token(claims, { exp: "-5m" }))).rejects.toThrow();
    const other = await fakeGithub("https://panel.test"); // different signing key
    await expect(gh.verify(await other.token(claims))).rejects.toThrow();
  });
});
