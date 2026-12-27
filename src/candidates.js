// When a person changes a prompt tool's answer on a card, that's a likely new example: the
// model's input, and what the person says is right. It waits here until the owner of the
// examples confirms it or drops it. Until then it isn't part of any set.
//
// The map says where an answer is changed: a field on the card takes its value straight from a
// prompt tool's state, and the person sends another value for that field. An answer that went
// through a code tool first isn't followed.

import { isDeepStrictEqual } from "node:util";
import { Refusal } from "./refusal.js";
import { valueProblems } from "./shape.js";

export function createCandidates({ store, definitionOf, now }) {
  // The permission that may decide, or null when that version of the flow isn't loaded.
  const ownerOf = (candidate) => {
    try {
      return definitionOf(candidate).tools[candidate.tool].examplesOwner;
    } catch {
      return null;
    }
  };

  function decide(id, status, user) {
    return store.together(() => {
      const candidate = store.candidates().find(({ call }) => call === id);
      if (!candidate) throw new Refusal(404, "no_candidate", "There's no such example.");
      const permission = ownerOf(candidate);
      if (!user.permissions.includes(permission)) throw new Refusal(403, "not_allowed", "Only the owner of these examples can decide this.");
      if (candidate.status !== "waiting") throw new Refusal(409, "decided_already", "Someone has decided this already.");
      const { answer, changed_by, changed_at } = candidate;
      store.putCandidate({ call: id, answer, changed_by, changed_at, status, decided_by: user.id, decided_permission: permission, decided_at: now() });
      return { input: candidate.input, answer, checked: status === "confirmed" ? { by: user.id, permission } : null };
    });
  }

  return {
    // Called by the engine on each press, inside its transaction. `shown` is what the card
    // showed, and `sent` what the person gave.
    save(run, shown, sent, user) {
      const { manifest, tools } = definitionOf(run);
      const takes = manifest.states[run.state].takes ?? {};
      for (const [field, value] of Object.entries(sent)) {
        if (!Object.hasOwn(takes, field) || isDeepStrictEqual(value, shown[field])) continue;
        for (const path of [takes[field]].flat()) {
          const [from, name] = path.split(".");
          const tool = tools[manifest.states[from]?.tool];
          if (!tool || tool.deterministic || run.data[from]?.[name] === undefined) continue;
          const { id: call, output } = store.lastCall(run.id, from);
          const held = store.candidates().find((one) => one.call === call);
          // The owner has decided about this one. A later change on the card doesn't undo that.
          if (held && held.status !== "waiting") break;
          const answer = { ...(held?.answer ?? output), [name]: value };
          // Back to what the model said: there's nothing to learn after all.
          if (isDeepStrictEqual(answer, output)) store.removeCandidate(call);
          else if (!valueProblems(tool.output, answer).length) store.putCandidate({ call, answer, changed_by: user.id, changed_at: now(), status: "waiting" });
          break;
        }
      }
    },

    // The ones this person may decide on. `given` is what the model said.
    list: (user, { status = "waiting" } = {}) =>
      store
        .candidates()
        .filter((candidate) => candidate.status === status && user.permissions.includes(ownerOf(candidate)))
        .map(({ call, output, ...rest }) => ({ id: call, given: output, ...rest })),
    // Gives the example as it can join the set, with who checked it.
    confirm: (id, user) => decide(id, "confirmed", user),
    drop: (id, user) => decide(id, "dropped", user),
  };
}
