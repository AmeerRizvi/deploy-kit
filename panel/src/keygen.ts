// Prints a new master key. Save it to the MASTER_KEY_FILE (mode 600) and keep an offline copy:
// losing it means every stored secret is unrecoverable.
import { randomBytes } from "node:crypto";
console.log(randomBytes(32).toString("base64"));
