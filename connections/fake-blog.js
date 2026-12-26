// A blog that isn't one, for the sandbox. Each post becomes one line in a local file, and
// nothing leaves this computer. Every blog connection has these two functions:
//
//   address(slug)        where a post will be
//   publish(post)        puts it there, and gives { address }. Refuses a slug that's taken.

import { localLog } from "./local-log.js";

export function fakeBlog(options) {
  const log = localLog(options);
  const address = (slug) => `https://blog.example/${slug}`;
  return {
    address,
    publish(post) {
      if (log.all().some(({ slug }) => slug === post.slug)) throw new Error(`there's a post at ${address(post.slug)} already.`);
      log.add(post);
      return { address: address(post.slug) };
    },
    posts: log.all,
  };
}
