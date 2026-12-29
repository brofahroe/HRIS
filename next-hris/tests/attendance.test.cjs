const assert = require("node:assert/strict");
const fs = require("node:fs");
const Module = require("node:module");
const { test } = require("node:test");
const ts = require("typescript");

require.extensions[".ts"] = (module, filename) => {
  const source = fs.readFileSync(filename, "utf8");
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS },
  });
  module._compile(outputText, filename);
};

const { getAttendanceNotification, getAttendanceNotificationDismissalKey } = require("../src/lib/attendanceNotifications.ts");
const { getWIBDate, getWIBWeekday } = require("../src/lib/wib.ts");
const { checkOffDay } = require("../src/lib/holidayHelper.ts");
const { calculateOvertimeHours } = require("../src/lib/overtime.ts");

function wibTime(time) {
  return new Date(`2026-12-29T${time}:00Z`);
}

test("attendance reminders use the minute and do not repeat checkout after completion", () => {
  assert.equal(getAttendanceNotification(wibTime("07:29"), false, null), null);
  assert.equal(getAttendanceNotification(wibTime("07:30"), false, null).type, "checkin");
  assert.equal(getAttendanceNotification(wibTime("08:00"), false, null).urgency, "warning");
  assert.equal(getAttendanceNotification(wibTime("08:30"), false, null), null);
  assert.equal(getAttendanceNotification(wibTime("15:30"), false, { check_in_time: "in" }).type, "checkout");
  assert.equal(getAttendanceNotification(wibTime("15:30"), false, { check_in_time: "in", check_out_time: "out" }), null);
  assert.equal(getAttendanceNotification(wibTime("16:30"), false, { check_in_time: "in" }), null);
  assert.equal(getAttendanceNotification(wibTime("07:30"), true, null), null);
});

test("reminder dismissal is scoped to the type and WIB calendar date", () => {
  assert.equal(getAttendanceNotificationDismissalKey("checkin", "2026-12-29"), "att-notif-dismissed-2026-12-29-checkin");
  assert.notEqual(getAttendanceNotificationDismissalKey("checkout", "2026-12-29"), getAttendanceNotificationDismissalKey("checkin", "2026-12-29"));
  assert.notEqual(getAttendanceNotificationDismissalKey("checkin", "2026-12-30"), getAttendanceNotificationDismissalKey("checkin", "2026-12-29"));
});

test("WIB calendar dates and weekdays are independent of the host timezone", (t) => {
  t.mock.method(Date, "now", () => new Date("2026-12-28T17:00:00Z").getTime());
  assert.equal(getWIBDate(), "2026-12-29");
  assert.equal(getWIBWeekday("2026-12-27"), 0);
  assert.equal(getWIBWeekday("2026-12-28"), 1);
});

test("holiday helper recognizes Sunday in negative timezones and national holidays", async (t) => {
  const originalTZ = process.env.TZ;
  process.env.TZ = "America/Los_Angeles";
  t.after(() => { if (originalTZ === undefined) delete process.env.TZ; else process.env.TZ = originalTZ; });
  t.mock.method(global, "fetch", async (url) => ({
    ok: true,
    json: async () => ({
      data: url.includes("2026-12-25")
        ? { isHoliday: true, holidays: [{ isNationalHoliday: true, localName: "Natal" }] }
        : { isHoliday: false },
    }),
  }));

  assert.deepEqual(await checkOffDay("2026-12-27"), { isOffDay: true, isSunday: true, isHoliday: false, holidayName: undefined });
  assert.deepEqual(await checkOffDay("2026-12-25"), { isOffDay: true, isSunday: false, isHoliday: true, holidayName: "Natal" });
  assert.deepEqual(await checkOffDay("2026-12-28"), { isOffDay: false, isSunday: false, isHoliday: false, holidayName: undefined });
});

test("holiday helper does not cache failed lookups", async (t) => {
  let requests = 0;
  t.mock.method(console, "error", () => {});
  t.mock.method(global, "fetch", async () => {
    requests++;
    if (requests === 1) return { ok: false, status: 503 };
    return { ok: true, json: async () => ({ data: { isHoliday: true, holidays: [{ isNationalHoliday: true, name: "Holiday" }] } }) };
  });
  assert.equal((await checkOffDay("2026-12-24")).isOffDay, false);
  assert.equal((await checkOffDay("2026-12-24")).holidayName, "Holiday");
  assert.equal(requests, 2);
});

test("overtime is twice actual work hours and is not calculated without checkout", () => {
  assert.equal(calculateOvertimeHours("2026-12-29T01:00:00Z", "2026-12-29T05:30:00Z"), 9);
  assert.equal(calculateOvertimeHours("2026-12-29T01:00:00Z", null), null);
  assert.equal(calculateOvertimeHours("2026-12-29T01:00:00Z", "2026-12-29T00:30:00Z"), null);
});

function mockAttendance(t, state, route = "check-in") {
  const originalLoad = Module._load;
  t.mock.method(Module, "_load", function (name, ...args) {
    if (name === "next/server") return { NextResponse: { json: (data, options) => ({ data, status: options?.status || 200 }) } };
    if (name === "@supabase/supabase-js") return { createClient: () => ({
      from: (table) => ({
        select() { return this; },
        eq() { return this; },
        is() { return this; },
        maybeSingle: async () => ({ data: state.existing, error: state.findError }),
        single: async () => ({ data: table === "overtime_requests" ? state.overtime : state.existing }),
        insert: (row) => { state.written = row; return { select: async () => ({ data: state.insertError ? null : [row], error: state.insertError }) }; },
        update: (row) => { state.written = row; return { eq() { return this; }, is() { return this; }, select: () => {
          if (state.checkout) return { single: async () => ({ data: row }) };
          return Promise.resolve({ data: state.emptyUpdate ? [] : [row], error: state.insertError });
        } }; },
      }),
    }) };
    if (name === "@/lib/apiAuth") return { getBearerToken: () => "token", getAuthedUser: async () => ({ id: "user" }) };
    if (name === "@/lib/holidayHelper") return { checkOffDay: async () => ({ isOffDay: !!state.offDay }) };
    if (name === "@/lib/wib") return require("../src/lib/wib.ts");
    if (name === "@/lib/overtime") return require("../src/lib/overtime.ts");
    if (name === "@/lib/officeLocations") return require("../src/lib/officeLocations.ts");
    return originalLoad.call(this, name, ...args);
  });
  const originalUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const originalKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  t.after(() => {
    if (originalUrl === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_URL; else process.env.NEXT_PUBLIC_SUPABASE_URL = originalUrl;
    if (originalKey === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY; else process.env.SUPABASE_SERVICE_ROLE_KEY = originalKey;
  });
  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://example.test";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "test";
  const path = `../src/app/api/attendance/${route}/route.ts`;
  delete require.cache[require.resolve(path)];
  return require(path).POST;
}

function attendanceRequest(extra = {}) {
  return { json: async () => ({ lat: -8.17275556, lng: 112.55078611, ...extra }) };
}

test("check-in preserves an existing check-in and checkout instead of overwriting it", async (t) => {
  const state = { existing: { id: "attendance", check_in_time: "earlier", check_out_time: "checkout" } };
  const post = mockAttendance(t, state);
  const response = await post(attendanceRequest());
  assert.equal(response.status, 409);
  assert.equal(state.written, undefined);
});

test("check-in can fill an existing row without a check-in, and handles simultaneous requests", async (t) => {
  const state = { existing: { id: "attendance", check_in_time: null } };
  const post = mockAttendance(t, state);
  let response = await post(attendanceRequest());
  assert.equal(response.status, 200);
  assert.equal(response.data.success, true);
  assert.equal(state.written.user_id, "user");

  state.emptyUpdate = true;
  response = await post(attendanceRequest());
  assert.equal(response.status, 409);

  state.existing = null;
  state.insertError = { code: "23505" };
  response = await post(attendanceRequest());
  assert.equal(response.status, 409);
});

test("off-day check-in requires an approved request belonging to the user and today", async (t) => {
  const state = { offDay: true };
  const post = mockAttendance(t, state);
  assert.equal((await post(attendanceRequest())).status, 403);
  state.overtime = { id: "ot", user_id: "someone-else", date: getWIBDate(), status: "approved" };
  assert.equal((await post(attendanceRequest({ overtimeRequestId: "ot" }))).status, 403);
  state.overtime = { id: "ot", user_id: "user", date: "2000-01-01", status: "approved" };
  assert.equal((await post(attendanceRequest({ overtimeRequestId: "ot" }))).status, 403);
  state.overtime = { id: "ot", user_id: "user", date: getWIBDate(), status: "pending" };
  assert.equal((await post(attendanceRequest({ overtimeRequestId: "ot" }))).status, 403);
  state.overtime.status = "approved";
  assert.equal((await post(attendanceRequest({ overtimeRequestId: "ot" }))).status, 200);
  assert.equal(state.written.is_overtime, true);
  assert.equal(state.written.overtime_request_id, "ot");
});

test("checkout stores overtime hours for an approved request", async (t) => {
  const state = { checkout: true, existing: { id: "attendance", check_in_time: new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString(), notes: "", is_overtime: false, overtime_request_id: "approved" } };
  const post = mockAttendance(t, state, "check-out");
  const response = await post(attendanceRequest());
  assert.equal(response.status, 200);
  assert.equal(state.written.is_overtime, true);
  assert.equal(state.written.overtime_hours, 4);
});

test("attendance CSV exports 24-hour WIB times with seconds and total whole minutes", async (t) => {
  const originalLoad = Module._load;
  class NextResponse extends Response {
    static json(data, options) { return new NextResponse(JSON.stringify(data), options); }
  }
  const records = [
    { date: "2026-12-29", check_in_time: "2026-12-28T17:02:03Z", check_out_time: "2026-12-29T02:05:09Z", status: "Hadir" },
    { date: "2026-12-29", check_in_time: "2026-12-29T12:30:45Z", check_out_time: "2026-12-29T12:31:44Z" },
    { date: "2026-12-29", check_in_time: "2026-12-29T00:00:00Z", check_out_time: "2026-12-29T00:00:00Z" },
    { date: "2026-12-29", check_in_time: "2026-12-29T00:00:00Z", check_out_time: null },
    { date: "2026-12-29", check_in_time: "invalid", check_out_time: "2026-12-29T00:00:00Z" },
  ];
  t.mock.method(Module, "_load", function (name, ...args) {
    if (name === "next/server") return { NextResponse };
    if (name === "@/lib/apiAuth") return { getBearerToken: () => "token", getAuthedAdmin: async () => ({ id: "admin" }) };
    if (name === "@supabase/supabase-js") return { createClient: () => ({
      from: () => {
        const query = {
          select() { return this; }, order() { return this; }, limit() { return this; },
          gte() { return this; }, lte() { return this; }, eq() { return this; },
          then(resolve, reject) { return Promise.resolve({ data: records, error: null }).then(resolve, reject); },
        };
        return query;
      },
    }) };
    return originalLoad.call(this, name, ...args);
  });
  const originalUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const originalKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  t.after(() => {
    if (originalUrl === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_URL; else process.env.NEXT_PUBLIC_SUPABASE_URL = originalUrl;
    if (originalKey === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY; else process.env.SUPABASE_SERVICE_ROLE_KEY = originalKey;
  });
  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://example.test";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "test";
  const path = "../src/app/api/attendance/export/route.ts";
  delete require.cache[require.resolve(path)];
  const { GET } = require(path);
  const response = await GET(new Request("https://example.test/api/attendance/export?startDate=2026-12-29&endDate=2026-12-29"));
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("content-type"), "text/csv; charset=utf-8");
  const csv = await response.text();
  const rows = csv.replace(/^\uFEFF/, "").split("\r\n").map(row => row.split(","));
  assert.deepEqual(rows[0], ["Nama", "NIK", "Jabatan", "Divisi", "Tanggal", "Jam Masuk", "Jam Pulang", "Durasi (Menit)", "Status", "Update Kerja"]);
  assert.deepEqual(rows[1].slice(5, 8), ["00:02:03", "09:05:09", "543"]);
  assert.deepEqual(rows[2].slice(5, 8), ["19:30:45", "19:31:44", "0"]);
  assert.deepEqual(rows[3].slice(5, 8), ["07:00:00", "07:00:00", "0"]);
  assert.deepEqual(rows[4].slice(5, 8), ["07:00:00", "", ""]);
  assert.deepEqual(rows[5].slice(5, 8), ["", "07:00:00", ""]);
});
