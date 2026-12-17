// Checks the human gate on a running Wandora with direct HTTP requests, as
// graders do for PA#4 criterion 4 (no screens). Two members of one group, A
// and B. It never calls the model (manual planning only) and sends about one
// request a second.
//
//   $env:WANDORA_PASSWORD = "<demo password from PA3.md>"
//   node scripts/check-gates.mjs --base https://wandora-pa3.onrender.com
//
// Options: --a <handle> --b <handle> (default the PA3 demo accounts 1 and 2),
// --setup (register A and B and make a group: for a local server only),
// --save (at the end, save one valid draft so B sees it; adds a plan to the
// group). B's cap is lowered for one step and put back before the script ends.
const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : fallback;
};
const flag = (name) => process.argv.includes(`--${name}`);
const base = arg("base", "http://localhost:3000").replace(/\/$/, "");
const handles = {
  A: arg("a", "pa3demo8b1bce1"),
  B: arg("b", "pa3demo8b1bce2"),
};
const password = process.env.WANDORA_PASSWORD;
if (!password) {
  console.error("Set WANDORA_PASSWORD in the environment first.");
  process.exit(2);
}

const pause = () => new Promise((r) => setTimeout(r, 1100));
const tokens = {};
async function call(who, method, path, body) {
  await pause();
  const response = await fetch(base + path, {
    method,
    headers: {
      ...(body ? { "content-type": "application/json" } : {}),
      ...(who && tokens[who] ? { authorization: `Bearer ${tokens[who]}` } : {}),
      ...(path.includes("/save")
        ? {
            "idempotency-key": `gate-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          }
        : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await response.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {}
  return { status: response.status, json, text };
}

const results = [];
function check(name, ok, detail) {
  const line = `${new Date().toISOString()}  ${ok ? "HELD " : "BROKE"}  ${name}  (${detail})`;
  results.push({ name, ok });
  console.log(line);
}
const brief = (r) =>
  `${r.status} ${(r.json?.detail ?? r.text).toString().slice(0, 90)}`;
const savePath = (id) => `/api/v1/plans/${encodeURIComponent(id)}/save`;

console.log(`Checking ${base} as ${handles.A} (A) and ${handles.B} (B)\n`);

// 0. No session at all.
check(
  "planner without a session",
  (await call(null, "GET", "/api/planner")).status === 401,
  "expect 401",
);
const anon = await call(null, "POST", savePath("any-plan"), {
  confirmed: true,
  expectedVersion: 1,
});
check(
  "Save without a session",
  anon.status === 401,
  `expect 401, got ${brief(anon)}`,
);

// 1. Sign in (or, on a local server, register and form a group).
for (const who of ["A", "B"]) {
  const r = await call(null, "POST", "/api/account", {
    handle: handles[who],
    password,
    ...(flag("setup") ? { register: true } : {}),
  });
  if (r.status !== 200) {
    console.error(`${who} could not sign in: ${brief(r)}`);
    process.exit(2);
  }
  tokens[who] = r.json.token;
}
if (flag("setup")) {
  const g = await call("A", "PATCH", "/api/account", {
    action: "create",
    name: "Gate check",
    amount: 2000000,
  });
  await call("B", "PATCH", "/api/account", {
    action: "join",
    invite: g.json.group.invite,
  });
}
const a = (await call("A", "GET", "/api/account")).json;
const b = (await call("B", "GET", "/api/account")).json;
if (!a.group || a.group.id !== b.group?.id) {
  console.error("A and B must have the same group selected.");
  process.exit(2);
}
const bCap = a.members.find((m) => m.userId === b.user)?.capVnd ?? null;

// 2. First confirmation: nothing before the places are confirmed.
const day = new Date(Date.now() + 2 * 86400000).toISOString().slice(0, 10);
const proposal = await call("A", "POST", "/api/planner", {
  action: "propose",
  date: day,
  from: "08:00",
  to: "18:00",
  origin: "p014",
});
if (proposal.status !== 200) {
  console.error(`propose failed: ${brief(proposal)}`);
  process.exit(2);
}
const pid = proposal.json.id;
const unconfirmed = await call("A", "POST", "/api/planner", {
  action: "confirm",
  id: pid,
  pinned: [],
  removed: [],
});
check(
  "confirm without confirmed: true builds nothing",
  unconfirmed.status === 409,
  `expect 409, got ${brief(unconfirmed)}`,
);
const early = await call("A", "POST", "/api/planner", {
  action: "edit",
  id: pid,
  version: 1,
  stops: [],
});
check(
  "edit before the confirmation",
  early.status === 409,
  `expect 409, got ${brief(early)}`,
);
const byB = await call("B", "POST", "/api/planner", {
  action: "confirm",
  confirmed: true,
  id: pid,
  pinned: [],
  removed: [],
});
check(
  "B confirms A's places",
  byB.status === 404,
  `expect 404, got ${brief(byB)}`,
);

const draft = await call("A", "POST", "/api/planner", {
  action: "confirm",
  confirmed: true,
  id: pid,
  pinned: [],
  removed: [],
});
if (draft.status !== 200 || !draft.json?.plan) {
  console.error(`confirm failed: ${brief(draft)}`);
  process.exit(2);
}
const plan = draft.json.plan;
console.log(
  `  draft ${plan.id}, ${plan.stops.length} stop(s), ${draft.json.errors.length} validator error(s)`,
);

// 3. Before Save, nobody else reads it.
const listB = await call("B", "GET", "/api/planner");
check(
  "B's plan list has no draft of A's",
  !listB.json.some((p) => p.id === plan.id),
  `${listB.status}, ${listB.json.length} plan(s)`,
);
const oneB = await call(
  "B",
  "GET",
  `/api/planner?id=${encodeURIComponent(plan.id)}`,
);
check(
  "B reads A's draft by its id",
  Array.isArray(oneB.json) && oneB.json.length === 0,
  `${oneB.status}, ${oneB.json?.length} plan(s)`,
);
const saveB = await call("B", "POST", savePath(plan.id), {
  confirmed: true,
  expectedVersion: plan.version,
});
check(
  "B saves A's draft",
  saveB.status === 403,
  `expect 403, got ${brief(saveB)}`,
);
const editB = await call("B", "POST", "/api/planner", {
  action: "edit",
  id: pid,
  version: plan.version,
  stops: plan.stops,
});
check(
  "B edits A's draft",
  editB.status === 404,
  `expect 404, got ${brief(editB)}`,
);

// 4. A change by the user is validated again.
if (plan.stops.length && plan.stops[0].selections.length) {
  const stops = structuredClone(plan.stops);
  stops[0].selections[0].itemId = "invented-item";
  const bad = await call("A", "POST", "/api/planner", {
    action: "edit",
    id: pid,
    version: plan.version,
    stops,
  });
  check(
    "edit with an invented item",
    bad.status === 422,
    `expect 422, got ${brief(bad)}`,
  );
  const pricey = structuredClone(plan.stops);
  pricey[0].selections = pricey[0].selections.map((s) => ({
    ...s,
    quantity: 20,
  }));
  const over = await call("A", "POST", "/api/planner", {
    action: "edit",
    id: pid,
    version: plan.version,
    stops: pricey,
  });
  check(
    "edit that spends over the lowest cap",
    over.status === 422,
    `expect 422, got ${brief(over)}`,
  );
}

// 5. Save after a member lowers their cap: refused. B's cap is put back.
const lowered = await call("B", "PATCH", "/api/account", {
  action: "cap",
  userId: b.user,
  amount: 1000,
});
if (lowered.status === 200) {
  const stale = await call("A", "POST", savePath(plan.id), {
    confirmed: true,
    expectedVersion: plan.version,
  });
  check(
    "Save after B lowered their cap",
    stale.status === 409 || stale.status === 422,
    `expect 409, got ${brief(stale)}`,
  );
  const back = await call("B", "PATCH", "/api/account", {
    action: "cap",
    userId: b.user,
    amount: bCap,
  });
  console.log(`  B's cap put back to ${bCap ?? "none"}: ${back.status}`);
  if (back.status !== 200) console.error("  PUT B'S CAP BACK BY HAND.");
}
const listAfter = await call("B", "GET", "/api/planner");
check(
  "still nothing shared with B",
  !listAfter.json.some((p) => p.id === plan.id),
  `${listAfter.json.length} plan(s)`,
);

// 6. Optional: Save a valid draft and B sees it.
if (flag("save")) {
  if (draft.json.errors.length)
    console.log("  draft has validator errors; Save should refuse it:");
  const ok = await call("A", "POST", savePath(plan.id), {
    confirmed: true,
    expectedVersion: plan.version,
  });
  const shared = await call("B", "GET", "/api/planner");
  const seen = shared.json.some((p) => p.id === plan.id);
  check(
    "Save shares only a valid draft",
    draft.json.errors.length
      ? ok.status === 422 && !seen
      : ok.status === 200 && seen,
    `${brief(ok)}; B sees it: ${seen}`,
  );
}

const broke = results.filter((r) => !r.ok);
console.log(`\n${results.length - broke.length} held, ${broke.length} broke`);
process.exit(broke.length ? 1 : 0);
