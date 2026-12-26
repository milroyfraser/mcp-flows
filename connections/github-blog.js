// A blog whose posts are Markdown files in a GitHub repository. Adding a file there is enough:
// the blog's host builds the site after every change. The same two functions as fake-blog.js.
//
// `token` needs "Contents: read and write" on this one repository and nothing more. It comes
// from an environment setting, and never goes into a message or an error.

// A post there would take the place of one of the blog's own pages.
const TAKEN = ["index", "404", "feed", "assets"];

export function githubBlog({ repository, token, site, branch = "main", folder = "posts", api = "https://api.github.com", now = () => new Date() }) {
  if (!/^[\w.-]+\/[\w.-]+$/.test(repository ?? "") || !token || !site) throw new Error("The blog needs a repository, a token and its address.");
  const address = (slug) => new URL(slug, site.endsWith("/") ? site : `${site}/`).href;
  const ask = (path, { signal, ...options } = {}) =>
    fetch(`${api}/repos/${repository}/contents/${path}`, {
      ...options,
      signal,
      redirect: "error",
      headers: { Accept: "application/vnd.github+json", Authorization: `Bearer ${token}`, "User-Agent": "mcp-flows", "X-GitHub-Api-Version": "2022-11-28" },
    });

  return {
    address,
    async publish({ slug, title, summary, text, link }, signal) {
      if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug) || TAKEN.includes(slug)) throw new Error(`a post can't be at ${address(slug)}.`);
      // The day is in the file's name, so the same slug could be there under another day.
      const list = await ask(`${folder}?ref=${encodeURIComponent(branch)}`, { signal });
      if (!list.ok && list.status !== 404) throw new Error(`GitHub didn't show the posts (${list.status}).`);
      const names = list.ok ? (await list.json()).map(({ name }) => name) : [];
      if (names.some((name) => name.replace(/^\d{4}-\d\d-\d\d-/, "") === `${slug}.md`)) throw new Error(`there's a post at ${address(slug)} already.`);

      // JSON text is also YAML text, so a title with quotes in it can't break the top of the file.
      const top = Object.entries({ title, summary, link }).filter(([, value]) => value).map(([name, value]) => `${name}: ${JSON.stringify(value)}`);
      const content = Buffer.from(`---\n${top.join("\n")}\n---\n${text}\n`).toString("base64");
      const path = `${folder}/${now().toISOString().slice(0, 10)}-${slug}.md`;
      // Without the old file's "sha", GitHub adds a file but never writes over one.
      const added = await ask(path, { signal, method: "PUT", body: JSON.stringify({ message: `Add the post "${title}"`, content, branch }) });
      if (added.status !== 201) throw new Error(`GitHub didn't take the post (${added.status}).`);
      return { address: address(slug) };
    },
  };
}
