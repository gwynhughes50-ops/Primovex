import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DEFAULT_OPEN, groupOfPath, isOpen, opened, parseStored, toggled } from "../src/config/sidebarGroups.js";
import { SIDEBAR_SECTIONS, getVisibleRouteManifest, sidebarGroups } from "../src/config/routeManifest.js";

let n = 0;
const t = (name, fn) => { fn(); n += 1; console.log(`ok  ${name}`); };
const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

t("My work and Daily start open, every other group starts folded", () => {
  assert.deepEqual(DEFAULT_OPEN, ["mywork", "daily"]);
  for (const key of ["mywork", "daily"]) assert.equal(isOpen({}, key), true);
  for (const key of ["stock", "governance", "documents", "people", "system"]) assert.equal(isOpen({}, key), false);
  assert.equal(isOpen(undefined, "daily"), true);
});

t("what a person opens or folds is kept, and beats the default", () => {
  assert.equal(isOpen({ operations: true }, "operations"), true);
  assert.equal(isOpen({ daily: false }, "daily"), false);
  const folded = toggled({}, "daily");
  assert.deepEqual(folded, { daily: false });
  assert.deepEqual(toggled(folded, "daily"), { daily: true });
  assert.deepEqual(toggled({}, "system"), { system: true });
  assert.deepEqual(toggled({ daily: false }, "operations"), { daily: false, operations: true }, "the others are left as they were");
});

t("arriving at a page opens its group and changes nothing when it is already open", () => {
  const stored = { daily: true };
  assert.equal(opened(stored, "daily"), stored, "the same object back: nothing to save");
  assert.deepEqual(opened({}, "operations"), { operations: true });
  assert.equal(opened({}, "mywork") && Object.keys(opened({}, "mywork")).length, 0, "open by default: nothing to record");
  assert.deepEqual(opened({ operations: false }, "operations"), { operations: true });
});

t("what was saved on the device is read safely", () => {
  assert.deepEqual(parseStored('{"core":false,"operations":true}'), { core: false, operations: true });
  assert.deepEqual(parseStored(null), {});
  assert.deepEqual(parseStored("rubbish"), {});
  assert.deepEqual(parseStored("[1,2]"), {});
  assert.deepEqual(parseStored('{"core":"yes","system":true}'), { system: true }, "only true or false is kept");
});

const groups = [
  { key: "mywork", items: [{ path: "/my-timesheet" }, { path: "/mileage" }] },
  { key: "core", items: [{ path: "/governance/concerns" }, { path: "/governance/sars" }, { path: "/governance" }] },
  { key: "operations", items: [{ path: "/timesheets" }] },
];

t("the group holding a page is found from its address, including pages inside it", () => {
  assert.equal(groupOfPath("/my-timesheet", groups), "mywork");
  assert.equal(groupOfPath("/mileage/new", groups), "mywork");
  assert.equal(groupOfPath("/governance/sars/", groups), "core");
  assert.equal(groupOfPath("/timesheets", groups), "operations");
  assert.equal(groupOfPath("/timesheets-other", groups), "", "a longer name is not inside it");
  assert.equal(groupOfPath("/nowhere", groups), "");
  assert.equal(groupOfPath("", groups), "");
});

t("My work holds the four personal pages, first in the menu, for anyone signed in", () => {
  assert.equal(SIDEBAR_SECTIONS[0].key, "mywork");
  assert.equal(SIDEBAR_SECTIONS[0].label, "My work");
  const staff = getVisibleRouteManifest({ isAdmin: false, capabilities: [] });
  const mine = staff.filter((r) => r.section === "mywork").map((r) => r.label);
  assert.deepEqual(mine, ["Timesheet", "Annual leave", "My training", "Mileage", "From ClinFlow"]);
  const elsewhere = staff.filter((r) => r.section !== "mywork").map((r) => r.label);
  for (const label of mine) assert.ok(!elsewhere.includes(label), `${label} is only under My work`);
  assert.ok(staff.every((r) => SIDEBAR_SECTIONS.some((s) => s.key === r.section) || r.section === "developer"), "every visible page is in a group the menu shows");
});

t("the menu folds: headings are buttons that say whether they are open, and the choice is remembered", () => {
  const src = read("src/components/navigation/DesktopSidebar.jsx");
  assert.match(src, /aria-expanded=\{open\}/);
  assert.match(src, /aria-controls=\{`sidebar-group-\$\{section\.key\}`\}/);
  assert.match(src, /saveStored\(next\)/);
  assert.match(src, /groupOfPath\(pathname, standardSections\)/);
  assert.match(src, /const open = collapsed \|\| isOpen\(stored, section\.key\)/, "the narrow icon-only menu still shows every page");
});

t("the menu is seven groups, each page in the group that matches the job, in a sensible order", () => {
  assert.deepEqual(SIDEBAR_SECTIONS.map((s) => s.label), ["My work", "Daily", "Stock and buying", "Governance", "Documents", "People and premises", "System"]);
  const all = getVisibleRouteManifest({ isAdmin: true, capabilities: ["*"], developer: false, dynamic: ["sarsToChase"] });
  const groups = Object.fromEntries(sidebarGroups(all).map((g) => [g.key, g.items.map((r) => r.label)]));
  assert.deepEqual(groups.daily, ["Dashboard", "Alerts", "Spaces & Sense", "Temperature", "Connected Practice"]);
  assert.deepEqual(groups.stock, ["Inventory", "Stock take", "Reorder Centre", "Purchasing", "Book in a delivery", "Suppliers"]);
  assert.deepEqual(groups.governance, ["Concerns", "SARs", "Significant events", "Compliance", "Audit and assurance", "Clinical waste", "Inspection pack"]);
  assert.deepEqual(groups.documents.slice(0, 2), ["Add a document", "Send to Anima"]);
  assert.deepEqual(groups.people, ["Reception rota", "Timesheets", "Staff training", "Facilities", "IT equipment"]);
  assert.deepEqual(groups.system.slice(0, 3), ["Reports", "Practice Admin", "Advanced Administration"]);
  assert.ok(!groups.daily.includes("Sense"), "Sense is listed once");
  assert.equal(all.filter((r) => r.label === "Sense").length, 0);
});

t("a group a person has nothing in is left out, and no two pages share an icon", () => {
  const none = sidebarGroups(getVisibleRouteManifest({ isAdmin: false, capabilities: [] })).map((g) => g.key);
  assert.ok(none.includes("mywork") && !none.includes("stock") && !none.includes("governance"));
  const all = getVisibleRouteManifest({ isAdmin: true, capabilities: ["*"], developer: false, dynamic: ["sarsToChase"] }).filter((r) => r.section !== "developer");
  const byIcon = {};
  for (const r of all) (byIcon[r.iconKey] ||= []).push(r.label);
  const shared = Object.entries(byIcon).filter(([, labels]) => labels.length > 1).map(([key]) => key).sort();
  assert.deepEqual(shared, ["governance", "sar", "training"], "only pages that are the same thing in two places share one: concerns, significant events and From ClinFlow; SARs and SARs to chase; staff training and My training");
});

console.log(`\n${n} passed`);
