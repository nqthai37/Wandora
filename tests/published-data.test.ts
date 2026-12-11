import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

// SHA-256 of each published file, taken from the publishers' copies, not from ours:
// data/ from the product owners' repository DuyITLOR/ai-travel-planner at commit 50d277c
// (the version the dev set names), data/weather.json = the dev set's frozen weather, and
// travel-eval/ from the lecturer's eval as published on 10 December 2026.
// If one of these fails, the file was changed. Restore it; never update the hash to match.
const published: Record<string, string> = {
  "data/places.json":
    "c74c2d8543827468af44302c95888900240e30e171746a4960c4184cdcd0434b",
  "data/menu_items.json":
    "a230b0e51f1d59d7be6ec67123cc74960dff837198d6bcb8d4050b6937eb2e95",
  "data/travel_time_matrix.json":
    "98d14d6369938a35e51482ca44207a649cb75052dfa5ca80a9ed8d59e751f535",
  "data/README.md":
    "32e7993e36034436fa8dce8562a881b24ea2daab5bed53cfddb6592d7550b276",
  "data/weather.json":
    "cc53fbc7231e155473d54e9ebecdb3c8b510e378043b3aa8d8774d365ea559b9",
  "travel-eval/README.md":
    "d7a0d98f6603224e9ae3f89acbda6ed4dc71d8f61329219b24a044154ff90e53",
  "travel-eval/dev-set/README.md":
    "14b7cf027f419abbb1b7ee66a239f6631323dd98cdd530e0aaf0f6fedb53d46a",
  "travel-eval/dev-set/requests.jsonl":
    "893a0b6957b89aee2af5a57bf3e08b389ff878e909ff0e771925f9fe1dd9a1ea",
  "travel-eval/dev-set/weather.json":
    "cc53fbc7231e155473d54e9ebecdb3c8b510e378043b3aa8d8774d365ea559b9",
  "travel-eval/eval.mjs":
    "ce6c207a54e54de4a8e6ffbb4e42831be59bbe3edaa0e8c85a29fb5031bff559",
  "travel-eval/fixtures/README.md":
    "84349b23fdf2ab491b71dafeaefaf8ba0d93a3418500592050ebc6e027940933",
  "travel-eval/fixtures/dataset.json":
    "48f0e4b37c83a51388d09e80d86916f8315ce63f2d2f8045eb4526e3c2b5aabb",
  "travel-eval/fixtures/example/plan.jsonl":
    "9ff931f6200fb9fd04a81ae6244208e5d3cae090ab759dde748fbf9c7310877e",
  "travel-eval/fixtures/example/request.jsonl":
    "7a5cf7cf04745a481a8b92cccb49673ff3076e6dc333af9bbf6cd7bbb97d414b",
  "travel-eval/fixtures/example/tool-log.jsonl":
    "5b844f8545943cda2643246857932f75be89256ec957803c445263f519b4d8b1",
  "travel-eval/fixtures/menu.json":
    "1ade3d55929f27d07036689ec1e2c5f9debcfd9ecb1881f9f9ddd878f923e598",
  "travel-eval/fixtures/places.json":
    "ae2a7181d25096307133cf52a45566d5204c759e48a1528237b1ba3a3bc42c0e",
  "travel-eval/fixtures/requests.jsonl":
    "23007d55d127416b0194d0325e3bc75735a80174c309f4d44940b048c8569a4f",
  "travel-eval/fixtures/travel.json":
    "2bc33d4ed10cc02a52711685d9de8e25b460cd879b3cabd999881fa0b860460b",
  "travel-eval/fixtures/weather.json":
    "5c8b88fddef4b079adf1dd25d51ef81611bab136d019077612afc97d13879b84",
};

const root = join(import.meta.dirname, "..");
const sha256 = (path: string) =>
  createHash("sha256")
    .update(readFileSync(join(root, path)))
    .digest("hex");

function filesUnder(dir: string): string[] {
  return readdirSync(join(root, dir), { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) =>
      relative(root, join(entry.parentPath, entry.name)).replaceAll("\\", "/"),
    );
}

describe("published data and eval stay byte for byte", () => {
  it.each(Object.entries(published))("%s is unchanged", (path, hash) => {
    expect(sha256(path)).toBe(hash);
  });

  it("holds no file that was not published", () => {
    const present = [...filesUnder("data"), ...filesUnder("travel-eval")];
    expect(present.sort()).toEqual(Object.keys(published).sort());
  });
});
