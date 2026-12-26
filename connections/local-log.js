// What the fake connections keep: one line for each thing they did, in a local file.

import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";

export const localLog = ({ file, now = () => new Date() }) => ({
  all: () => (existsSync(file) ? readFileSync(file, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line)) : []),
  add(entry) {
    mkdirSync(dirname(file), { recursive: true });
    appendFileSync(file, `${JSON.stringify({ at: now().toISOString(), ...entry })}\n`);
  },
});
