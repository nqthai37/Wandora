import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import ReviewForm from "@/app/review-form";

const form = (entry?: object) =>
  renderToStaticMarkup(
    createElement(ReviewForm, {
      entry: entry as never,
      busy: false,
      submit: () => {},
    }),
  );
const entry = { place: "p001", wish: 0, stars: null, note: null };

it("lets a visitor try to review before a check-in, and says it is needed", () => {
  const html = form();
  expect(html).toContain("Publish review");
  expect(html).toContain("Check in first");
});

it("drops the hint after a check-in and shows the earlier review", () => {
  expect(form({ ...entry, visited: "2026-12-24" })).not.toContain("Check in");
  const html = form({
    ...entry,
    visited: "2026-12-24",
    stars: 4,
    note: "Quiet",
  });
  expect(html).toContain("Update review");
  expect(html).toContain('value="Quiet"');
});
