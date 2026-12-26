// The real services, for live use. Each one is there only when its settings are, so a flow
// that needs another one can't start live.
//
//   FLOWS_BLOG_TOKEN       a GitHub token with "Contents: read and write" on the blog's repository only
//   FLOWS_BLOG_REPOSITORY  such as you/blog
//   FLOWS_BLOG_SITE        where the blog is read, such as https://blog.example.com
//   FLOWS_GITHUB_API       only for a GitHub that isn't github.com

import { githubBlog } from "./github-blog.js";

// The services live can have. A flow that needs another one can't be published yet.
export const LIVE = ["blog"];

export function liveConnections(settings) {
  const connections = {};
  // Node names a bad header's whole value in its error, and that would end up in a run's problem.
  if (settings.FLOWS_BLOG_TOKEN && !/^[\x21-\x7e]+$/.test(settings.FLOWS_BLOG_TOKEN)) throw new Error("FLOWS_BLOG_TOKEN has a space, a line break or another character that a token can't have.");
  if (settings.FLOWS_BLOG_TOKEN) connections.blog = githubBlog({ repository: settings.FLOWS_BLOG_REPOSITORY, token: settings.FLOWS_BLOG_TOKEN, site: settings.FLOWS_BLOG_SITE, api: settings.FLOWS_GITHUB_API || undefined });
  return connections;
}
