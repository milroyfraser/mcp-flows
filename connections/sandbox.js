// Everything the sandbox has in place of real services. `folder` is where they keep their files,
// and the secrets are what the services sign their events with.

import { join } from "node:path";
import { fakeBlog } from "./fake-blog.js";
import { fakeCrm } from "./fake-crm.js";
import { fakeMail } from "./fake-mail.js";
import { fakeOrders } from "./fake-orders.js";
import { fakePayments } from "./fake-payments.js";

export const sandboxConnections = (folder, { paymentsSecret, crmSecret } = {}) => ({
  blog: fakeBlog({ file: join(folder, "fake-blog.jsonl") }),
  crm: fakeCrm({ file: join(folder, "fake-crm.jsonl"), secret: crmSecret }),
  mail: fakeMail({ file: join(folder, "fake-mail.jsonl") }),
  orders: fakeOrders({ file: join(folder, "fake-orders.jsonl") }),
  payments: fakePayments({ file: join(folder, "fake-payments.jsonl"), secret: paymentsSecret }),
});
