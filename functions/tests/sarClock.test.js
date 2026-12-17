const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const server = require("../services/sarClock");
const { planDueNotifications } = require("../services/dueNotificationService");

// 07:30 London on Fri 2 Oct 2026.
const NOW = new Date(Date.UTC(2026, 9, 2, 6, 30));
const due = (n, londonHour = 12) => new Date(Date.UTC(2026, 9, 2 + n, londonHour - 1, 0));
const sar = (over = {}) => ({ id: "s1", reference: "SAR-2026-007", status: "in_progress", requestTypeLabel: "Subject access", assignedToUid: "craig", managerUid: "liz", dueDate: due(1), ...over });

test("the server's clock gives the same answers as the app's, case by case", async () => {
  const client = await import(pathToFileURL(path.join(__dirname, "../../src/modules/governance/sarClock.js")).href);
  assert.deepEqual(server.PAUSING_REASONS, client.PAUSING_REASONS);
  const cases = [
    { status: "awaiting_response", awaitingAskedOn: "2026-09-28", awaitingReasons: ["identity"], awaitingClockFrom: "2026-09-28", dueDate: due(3) },
    { status: "awaiting_response", awaitingAskedOn: "2026-09-30", awaitingReasons: ["clarify", "other"], dueDate: due(-1) },
    { status: "awaiting_response", awaitingAskedOn: "2026-10-02", awaitingReasons: ["other"], dueDate: due(5) },
    { status: "in_progress", awaitingClockFrom: "2026-09-28", dueDate: due(2) },
    { status: "awaiting_response", awaitingAskedOn: "2026-09-28", awaitingReasons: ["authority"], dueDate: null },
  ];
  for (const c of cases) {
    assert.equal(server.clockFrom(c), client.clockFrom(c), JSON.stringify(c));
    assert.equal(server.clockStopped(c), client.clockStopped(c));
    const a = server.sarDue(c, NOW); const b = client.sarDue(c, NOW);
    assert.equal(a instanceof Date ? a.getTime() : a, b instanceof Date ? b.getTime() : b, `due date for ${JSON.stringify(c)}`);
  }
  for (const [from, until] of [["2026-05-15", "2026-05-18"], ["2026-07-02", "2026-07-02"], ["2026-12-30", "2027-01-02"], ["", "2026-05-18"]]) assert.equal(server.daysStopped(from, until), client.daysStopped(from, until));
});

test("a SAR whose clock is stopped is not reminded about, however near or far its stored due date is", () => {
  const waiting = (over) => sar({ status: "awaiting_response", awaitingAskedOn: "2026-09-30", awaitingReasons: ["identity"], awaitingClockFrom: "2026-09-30", ...over });
  assert.deepEqual(planDueNotifications({ sars: [waiting({ dueDate: due(1) })], now: NOW }), [], "due tomorrow, but stopped");
  assert.deepEqual(planDueNotifications({ sars: [waiting({ dueDate: due(-3) })], now: NOW }), [], "past its stored date, but stopped: not overdue");
  const running = sar({ status: "awaiting_response", awaitingAskedOn: "2026-09-30", awaitingReasons: ["other"], dueDate: due(1) });
  assert.equal(planDueNotifications({ sars: [running], now: NOW }).length, 1, "waiting for something that does not stop the clock: still reminded");
  assert.equal(planDueNotifications({ sars: [sar({ dueDate: due(1) })], now: NOW }).length, 1, "an ordinary SAR is unchanged");
});

test("the stopped due date moves a day for each day waited, in London days", () => {
  const waiting = sar({ status: "awaiting_response", awaitingReasons: ["identity"], awaitingClockFrom: "2026-09-30", dueDate: due(1) });
  // 30 Sep, 1 Oct, 2 Oct = 3 days stopped by 2 October: the 3rd becomes the 6th
  assert.equal(server.daysStopped("2026-09-30", "2026-10-02"), 3);
  const d = server.sarDue(waiting, NOW);
  assert.equal(d.getTime(), due(4).getTime());
});
