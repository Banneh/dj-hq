/** Random identities for things that must be recognised on every computer: a collection root,
 *  a library (playlist). The local ids ("r1", "lib1") are per computer and are renumbered by a
 *  configuration import; a uid stays with the thing wherever it is synced or imported.
 *  16 lowercase hex digits: a safe file name everywhere ([a-z0-9]), never a local id.
 *
 *  A computer's own id (store.machineId: machines/<id>.json in the sync folder) is a random
 *  UUID, lower case. */
import * as crypto from "crypto";

export const UID_RE = /^[0-9a-f]{16}$/;
export const newUid = (): string => crypto.randomBytes(8).toString("hex");
export const isUid = (v: unknown): v is string => typeof v === "string" && UID_RE.test(v);

export const MACHINE_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const newMachineUuid = (): string => crypto.randomUUID().toLowerCase();
export const isMachineId = (v: unknown): v is string => typeof v === "string" && MACHINE_ID_RE.test(v);
