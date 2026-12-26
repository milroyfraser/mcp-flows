// Two checks on words that came from a person, an outside system or a model.

// The common shapes of a key or token. A hint, not a promise.
const SECRET = /\bsk-[A-Za-z0-9_-]{20,}|\b[sr]k_(live|test)_[A-Za-z0-9]{10,}|\bwhsec_[A-Za-z0-9]{10,}|\bgh[pousr]_[A-Za-z0-9]{20,}|github_pat_\w{20,}|\bpat-[a-z]{2}\d-[0-9a-f-]{20,}|\bAKIA[0-9A-Z]{16}\b|\bxox[abprs]-[A-Za-z0-9-]{10,}|-----BEGIN [A-Z ]*PRIVATE KEY-----/;
export const looksLikeSecret = (text) => typeof text === "string" && SECRET.test(text);

// Takes out what a person can't see: control characters, private-use and unassigned ones, and
// format characters such as the tag letters a model reads and a person doesn't. Line breaks
// and tabs stay, and so do the two joiners some scripts and emoji need.
const UNSEEN = /(?![\n\t])\p{Cc}|\p{Co}|\p{Cs}|\p{Cn}|(?![‌‍])\p{Cf}/gu;
export const visibleText = (text) => text.replace(UNSEEN, "");
