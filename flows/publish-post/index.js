// Publish a post. There's no prompt in it: the draft is written before the flow starts.
// The view shows what the check gave back, and the same values are published, so what a person
// approves is exactly what goes out.

const isLink = (text) => {
  try {
    return new URL(text).protocol === "https:";
  } catch {
    return false;
  }
};

// "Crème brûlée, again!" as "creme-brulee-again".
export const slugOf = (title) =>
  title
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .slice(0, 80)
    .replace(/^-+|-+$/g, "");

export const tools = {
  "post.check": {
    description: "Checks a draft for the blog, and gives the address it will get.",
    labels: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    deterministic: true,
    connections: ["blog"],
    input: { title: "string", text: "text", summary: "string?", link: "string?" },
    output: { title: "string", text: "text", summary: "string", link: "string", slug: "string", address: "url?", to_fix: "text?", ready: "boolean" },
    run({ input, connections }) {
      const [title, text, summary, link] = [input.title, input.text, input.summary ?? "", input.link ?? ""].map((one) => one.trim());
      const slug = slugOf(title);
      const problems = [];
      if (!title) problems.push("The title is empty.");
      else if (!slug) problems.push("The title needs some letters or numbers from the Latin alphabet, for the post's address.");
      if (title.length > 120) problems.push(`The title has ${title.length} characters. Use up to 120.`);
      if (!text) problems.push("The text is empty.");
      if (summary.length > 200) problems.push(`The summary has ${summary.length} characters. Use up to 200.`);
      if (link && !isLink(link)) problems.push("The link must be a web address that starts with https://.");
      return { title, text, summary, link, slug, ready: !problems.length, ...(slug ? { address: connections.blog.address(slug) } : {}), ...(problems.length ? { to_fix: problems.join("\n") } : {}) };
    },
  },
  "blog.publish": {
    description: "Publishes a post on the blog. It's public, so it can't be undone.",
    labels: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
    deterministic: true,
    connections: ["blog"],
    input: { slug: "string", title: "string", summary: "string", text: "text", link: "string" },
    output: { address: "url" },
    run: ({ input, connections, signal }) => connections.blog.publish(input, signal),
  },
};

export const rules = {
  draftIsReady: ({ check }) => check.ready,
};

export const views = {
  draft: {
    shows: { to_fix: "text?", title: "string", summary: "string", text: "text", link: "string", address: "url?" },
    actions: {
      publish: {},
      save_changes: { title: "string", summary: "string", text: "text", link: "string" },
      posted_by_hand: { posted_at: "url" },
      cancel: {},
    },
    labels: { to_fix: "Fix this first", address: "Goes to", posted_by_hand: "I posted it myself", posted_at: "Where is it?", cancel: "Don't publish" },
    text: ({ to_fix, title, summary, text, link, address }) => [to_fix && `Fix this first:\n${to_fix}\n`, `Title: ${title}`, summary && `Summary: ${summary}`, link && `Link: ${link}`, address && `Goes to: ${address}`, `\n${text}`].filter(Boolean).join("\n"),
  },
  published: {
    shows: { title: "string", address: "url" },
    actions: {},
    labels: { address: "Read it at" },
    text: ({ title, address }) => `"${title}" is at ${address}`,
  },
};
