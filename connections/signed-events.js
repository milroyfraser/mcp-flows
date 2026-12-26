// How the fake services sign their events: with a secret both sides know, over the time and the
// exact bytes. The time is in there so that nobody can send a copy of an event much later.

import { createHmac, timingSafeEqual } from "node:crypto";

export const SIGNATURE = "fake-signature";
const OLDEST = 5 * 60_000;

const signatureOf = (secret, seconds, body) => createHmac("sha256", secret).update(`${seconds}.`).update(body).digest();

// What the sender puts along with a body.
export function signedHeaders({ secret, body, time = Date.now() }) {
  const seconds = Math.floor(time / 1000);
  return { [SIGNATURE]: `t=${seconds},v1=${signatureOf(secret, seconds, body).toString("hex")}` };
}

// Gives { id, type, data }, or null when the signature isn't right or is too old.
export function readSigned({ secret, headers, body, time }) {
  const [, seconds, given] = /^t=(\d{1,12}),v1=([0-9a-f]{64})$/.exec(headers[SIGNATURE] ?? "") ?? [];
  if (!secret || !seconds) return null;
  if (!timingSafeEqual(Buffer.from(given, "hex"), signatureOf(secret, seconds, body))) return null;
  if (Math.abs(time - Number(seconds) * 1000) > OLDEST) return null;
  const { id, type, data } = JSON.parse(body);
  return { id, type, data };
}
