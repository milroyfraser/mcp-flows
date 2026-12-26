// Mail that isn't sent, for the sandbox. Each message becomes one line in a local file, and
// nothing leaves this computer. Every mail connection has this function:
//
//   send({ to, subject, text })  sends it, and gives { message }, its ID

import { randomUUID } from "node:crypto";
import { localLog } from "./local-log.js";

export function fakeMail(options) {
  const log = localLog(options);
  return {
    send(mail) {
      const message = `message-${randomUUID()}`;
      log.add({ message, ...mail });
      return { message };
    },
    sent: log.all,
  };
}
