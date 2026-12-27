// Shapes of data: the input of a flow or a tool, what a tool gives back, what a view shows
// and what its buttons send. A shape is a flat list of named fields, each with one type:
//
//   { "order_id": "string", "amount": "money", "note": "text?", "size": ["small", "large"] }
//
// A `?` means the field can be left out. A list of words is a fixed set: one of them, exactly.
// There's nothing more to it on purpose. A flow file isn't a programming language.

import { visibleText } from "./text.js";

const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const isUrl = (value) => {
  try {
    return ["https:", "http:"].includes(new URL(value).protocol);
  } catch {
    return false;
  }
};
const isDate = (value) => /^\d{4}-\d\d-\d\d$/.test(value) && !Number.isNaN(Date.parse(value)) && new Date(value).toISOString().startsWith(value);

const TYPES = {
  string: [(value) => typeof value === "string" && value.length <= 500 && !value.includes("\n"), "one line of up to 500 characters"],
  text: [(value) => typeof value === "string" && value.length <= 50_000, "text of up to 50,000 characters"],
  integer: [(value) => Number.isSafeInteger(value), "a whole number"],
  number: [(value) => Number.isFinite(value), "a number"],
  boolean: [(value) => typeof value === "boolean", "true or false"],
  url: [(value) => typeof value === "string" && value.length <= 2000 && isUrl(value), "a web address"],
  date: [(value) => typeof value === "string" && isDate(value), "a date, such as 2026-12-31"],
  // Whole cents, never a fraction, so a sum is always exact.
  money: [(value) => isObject(value) && Object.keys(value).length === 2 && Number.isSafeInteger(value.cents) && typeof value.currency === "string" && /^[A-Z]{3}$/.test(value.currency), 'money, such as { "cents": 1250, "currency": "EUR" }'],
};

const FIELD = /^[a-z][a-z0-9_]{0,39}$/;
export const isOptional = (type) => typeof type === "string" && type.endsWith("?");
export const baseType = (type) => (isOptional(type) ? type.slice(0, -1) : type);
const isSet = (type) => Array.isArray(type) && type.length > 0 && type.every((one) => typeof one === "string" && one) && new Set(type).size === type.length;

// What's wrong with the shape itself.
export function shapeProblems(shape, where) {
  if (!isObject(shape)) return [`${where} must be a list of fields and their types.`];
  return Object.entries(shape).flatMap(([field, type]) => {
    if (!FIELD.test(field)) return [`${where}: "${field}" isn't a field name. Use small letters, numbers and _.`];
    if (!isSet(type) && !Object.hasOwn(TYPES, String(baseType(type)))) return [`${where}: "${field}" has an unknown type.`];
    return [];
  });
}

// What's wrong with a value that should have this shape. Unknown fields are refused too.
export function valueProblems(shape, value) {
  if (!isObject(value)) return ["The data must be an object."];
  const problems = Object.keys(value).filter((field) => !Object.hasOwn(shape, field)).map((field) => `"${field}" isn't expected here.`);
  for (const [field, type] of Object.entries(shape)) {
    const held = Object.hasOwn(value, field) ? value[field] : undefined;
    if (held === undefined) {
      if (!isOptional(type)) problems.push(`"${field}" is missing.`);
    } else if (Array.isArray(type)) {
      if (!type.includes(held)) problems.push(`"${field}" must be one of: ${type.join(", ")}.`);
    } else {
      const [check, words] = TYPES[baseType(type)];
      if (!check(held)) problems.push(`"${field}" must be ${words}.`);
    }
  }
  return problems;
}

// A copy of a person's words without the characters they can't see.
export const cleaned = (value) => (isObject(value) ? Object.fromEntries(Object.entries(value).map(([field, held]) => [field, typeof held === "string" ? visibleText(held) : held])) : value);

// Whether a field of one type can be passed to a field of another.
export function fits(from, to) {
  if (Array.isArray(from)) return Array.isArray(to) ? from.every((one) => to.includes(one)) : ["string", "text"].includes(baseType(to));
  if (Array.isArray(to)) return false;
  const [a, b] = [baseType(from), baseType(to)];
  return a === b || (b === "text" && ["string", "url", "date"].includes(a)) || (b === "number" && a === "integer");
}

// A shape as a JSON schema, for an AI client or a model.
const JSON_TYPES = {
  string: { type: "string", maxLength: 500 },
  text: { type: "string", maxLength: 50_000 },
  integer: { type: "integer" },
  number: { type: "number" },
  boolean: { type: "boolean" },
  url: { type: "string", format: "uri" },
  date: { type: "string", format: "date" },
  money: { type: "object", properties: { cents: { type: "integer" }, currency: { type: "string", pattern: "^[A-Z]{3}$" } }, required: ["cents", "currency"], additionalProperties: false },
};
export const jsonSchemaOf = (shape) => ({
  type: "object",
  properties: Object.fromEntries(Object.entries(shape).map(([field, type]) => [field, Array.isArray(type) ? { type: "string", enum: [...type] } : structuredClone(JSON_TYPES[baseType(type)])])),
  required: Object.keys(shape).filter((field) => !isOptional(shape[field])),
  additionalProperties: false,
});
