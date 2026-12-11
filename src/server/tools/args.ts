import "server-only";

import { ToolArgumentError } from "./errors";

/**
 * Checks a tool's arguments against its row in the eval's tool table
 * (travel-eval/README.md): every required argument present, each of the right
 * type, and no other argument. Refusals name the field.
 */
export type Check = { test: (v: unknown) => boolean; expect: string };

export const text: Check = {
  test: (v) => typeof v === "string" && v.length > 0 && v.length <= 100,
  expect: "a string",
};
export const id: Check = {
  test: (v) => typeof v === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(v),
  expect: "an id",
};
export const intBetween = (lo: number, hi: number): Check => ({
  test: (v) =>
    Number.isInteger(v) && (v as number) >= lo && (v as number) <= hi,
  expect: `a whole number from ${lo} to ${hi}`,
});
export const oneOf = (...values: string[]): Check => ({
  test: (v) => typeof v === "string" && values.includes(v),
  expect: `one of ${values.join(", ")}`,
});

export function strictArgs(
  args: unknown,
  spec: { required?: Record<string, Check>; optional?: Record<string, Check> },
): Record<string, unknown> {
  if (!args || typeof args !== "object" || Array.isArray(args))
    throw new ToolArgumentError("", "Arguments must be an object.");
  const given = args as Record<string, unknown>;
  const required = spec.required ?? {};
  const optional = spec.optional ?? {};
  for (const key of Object.keys(given))
    if (!Object.hasOwn(required, key) && !Object.hasOwn(optional, key))
      throw new ToolArgumentError(`/${key}`, `Unknown argument "${key}".`);
  for (const [key, check] of Object.entries(required)) {
    if (!Object.hasOwn(given, key))
      throw new ToolArgumentError(`/${key}`, `"${key}" is required.`);
    if (!check.test(given[key]))
      throw new ToolArgumentError(
        `/${key}`,
        `"${key}" must be ${check.expect}.`,
      );
  }
  for (const [key, check] of Object.entries(optional))
    if (Object.hasOwn(given, key) && !check.test(given[key]))
      throw new ToolArgumentError(
        `/${key}`,
        `"${key}" must be ${check.expect}.`,
      );
  return given;
}
