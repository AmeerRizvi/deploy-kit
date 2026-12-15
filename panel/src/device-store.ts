// Sign-in for the Mac app. The browser (already logged in with GitHub) approves the Mac and hands
// it a one-time code; the app swaps the code for a long-lived token kept in the macOS Keychain.
// PKCE ties the two halves together, so a code seen by anything else is useless.
import type { SQL } from "bun";
import { createHash, randomBytes } from "node:crypto";

export type Device = { id: string; login: string; name: string; createdAt: Date; lastUsedAt: Date };

/** A Mac that hasn't been used for this long has to sign in again. */
export const IDLE_DAYS = 30;

const hash = (v: string) => createHash("sha256").update(v).digest("hex");
export const challengeFor = (verifier: string) => createHash("sha256").update(verifier).digest("base64url");

const toDevice = (r: any): Device => ({ id: r.id, login: r.login, name: r.name, createdAt: r.created_at, lastUsedAt: r.last_used_at });

export class DeviceStore {
  constructor(private readonly sql: SQL) {}

  async createCode(login: string, name: string, challenge: string): Promise<string> {
    const code = randomBytes(32).toString("base64url");
    await this.sql`delete from device_codes where expires_at < now()`;
    await this.sql`insert into device_codes (code_hash, login, name, challenge, expires_at)
                   values (${hash(code)}, ${login}, ${name}, ${challenge}, now() + interval '2 minutes')`;
    return code;
  }

  /** Null when the code is unknown, expired, already used, or belongs to another app instance. */
  async redeem(code: string, verifier: string): Promise<{ token: string; device: Device } | null> {
    return this.sql.begin(async (tx) => {
      // Deleting first makes the code single-use even when the verifier is wrong.
      const [c] = await tx`delete from device_codes where code_hash = ${hash(code)} returning login, name, challenge, expires_at > now() as valid`;
      if (!c || !c.valid || c.challenge !== challengeFor(verifier)) return null;
      const token = `opsd_${randomBytes(32).toString("base64url")}`;
      const [d] = await tx`insert into devices (login, name, token_hash) values (${c.login}, ${c.name}, ${hash(token)}) returning *`;
      await tx`insert into audit (actor, action, detail) values (${c.login}, 'device.connect', ${c.name})`;
      return { token, device: toDevice(d) };
    });
  }

  async authenticate(token: string): Promise<Device | null> {
    const [d] = await this.sql`
      update devices set last_used_at = now()
      where token_hash = ${hash(token)} and last_used_at > now() - make_interval(days => ${IDLE_DAYS}) returning *`;
    return d ? toDevice(d) : null;
  }

  async list(login: string): Promise<Device[]> {
    return (await this.sql`select * from devices where login = ${login} order by last_used_at desc`).map(toDevice);
  }

  async revoke(id: string, login: string) {
    await this.sql.begin(async (tx) => {
      const [d] = await tx`delete from devices where id = ${id} and login = ${login} returning name`;
      if (d) await tx`insert into audit (actor, action, detail) values (${login}, 'device.revoke', ${d.name})`;
    });
  }
}
