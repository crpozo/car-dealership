/* assets/core.js — The Internet Coaches Dashboard
 * Pure logic. No DOM, no dependencies. Exposes window.Core.
 *
 * Responsibilities
 *   - index the generated window.DASH_DATA snapshots
 *   - difference cumulative month-to-date snapshots into per-day deltas
 *   - resolve timeframe presets / custom ranges + their comparison ranges
 *   - aggregate ONLY counts, then re-derive every percentage from those counts
 *
 * Hard rules (see SPEC):
 *   - never sum a percentage
 *   - rate() returns null (never 0 / NaN / Infinity) when the denominator is 0
 *   - missing data is missing: hasData:false and null rates, never fabricated zeros
 */
(function (global) {
  'use strict';

  var VERSION = '2.0.0';

  /* ------------------------------------------------------------------ *
   * constants
   * ------------------------------------------------------------------ */

  var STORAGE_KEY = 'ticDashboard.settings.v1';

  var DEFAULT_SETTINGS = {
    salesGoals: {},          // { storeId: units|null }  — null by default, never invented
    repSalesGoalDefault: 12, // per-salesperson monthly units (Scott's floor); managers adjust
    repSalesGoals: {},       // { storeId: units|null } per-store override of the rep default
    repGoalsByRep: {},       // { storeId: { 'rep name': units } } one salesperson's own goal
    includeSaturday: true,   // dealerships work Saturdays
    engagementTarget: 0.80,  // Internet Actual Contact %
    apptTarget: 0.40,        // Appts set of contacted %
    closingTarget: null,     // Internet closing % — no default, colors only when set
    shownTarget: null,       // Appts shown % — no default
    warnRatio: 0.85,         // yellow band: at or above this share of a goal
    callsPerDayGoal: 20,     // Scott's standard outbound goals (from his Sales Activity
    msgsPerDayGoal: 40,      //   workbook); cleared → color against the store's own average
    managerPin: null,        // gates goal editing in this browser; NOT real security
    weekStartsOn: 0,         // 0 = Sunday (US retail week)
    anchorMode: 'data',      // 'data' = anchor presets to the newest snapshot; 'clock' = wall clock
    timeframe: { id: 'month', start: null, end: null }
  };

  // The three lead types that get displayed. Referral / PreviousCustomer are hidden
  // as rows but their Good Leads and Sold still land in the store TOTAL.
  var DISPLAY_LEAD_TYPES = ['Internet', 'Phone', 'Walk-in'];
  var HIDDEN_LEAD_TYPES = ['Referral', 'PreviousCustomer'];

  var KPI_COUNT_KEYS = ['goodLeads', 'sold', 'apptsShown', 'contacted', 'apptsSet'];
  var REP_COUNT_KEYS = ['goodLeads', 'sold', 'apptsScheduled', 'apptsShown', 'calls', 'emails', 'texts', 'videos'];

  var SEP = '\u0001';
  var P_TOTAL = 'T';
  var P_REPTOTAL = 'RT';

  var DAY_MS = 86400000;
  var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  var MONTH_NUM = {};
  (function () {
    for (var i = 0; i < MONTHS.length; i++) MONTH_NUM[MONTHS[i].toLowerCase()] = i;
    var full = ['january', 'february', 'march', 'april', 'may', 'june', 'july',
                'august', 'september', 'october', 'november', 'december'];
    for (var j = 0; j < full.length; j++) MONTH_NUM[full[j]] = j;
  }());

  /* ------------------------------------------------------------------ *
   * numbers
   * ------------------------------------------------------------------ */

  function numOrNull(v) {
    if (v === null || v === undefined || v === '') return null;
    if (typeof v === 'string') {
      var s = v.replace(/[,%\s$]/g, '');
      if (s === '') return null;
      var p = Number(s);
      return isFinite(p) ? p : null;
    }
    var n = Number(v);
    return isFinite(n) ? n : null;
  }

  function cnt(v) {
    var n = numOrNull(v);
    return n === null ? 0 : n;
  }

  /** null-safe ratio. Returns null when the denominator is 0/absent — never 0, NaN or Infinity. */
  function rate(numerator, denominator) {
    var n = numOrNull(numerator);
    var d = numOrNull(denominator);
    if (n === null || d === null) return null;
    if (d === 0) return null;
    var r = n / d;
    return isFinite(r) ? r : null;
  }

  function round(v) {
    return Math.round(v);
  }

  /* ------------------------------------------------------------------ *
   * dates — everything is an ISO "YYYY-MM-DD" string, arithmetic in UTC
   * ------------------------------------------------------------------ */

  function pad2(n) { return (n < 10 ? '0' : '') + n; }

  function mkDate(y, m, d) { return new Date(Date.UTC(y, m, d)); }

  /**
   * Accepts "YYYY-MM-DD", "YYYY-MM-DDTHH:mm:ss", "Jul  2 2026  8:10AM" (VinSolutions),
   * "7/2/2026" and Date objects. Returns a UTC-midnight Date, or null.
   */
  function parseDate(v) {
    if (v === null || v === undefined || v === '') return null;
    if (v instanceof Date) {
      if (isNaN(v.getTime())) return null;
      return mkDate(v.getUTCFullYear(), v.getUTCMonth(), v.getUTCDate());
    }
    if (typeof v === 'number' && isFinite(v)) {
      var dn = new Date(v);
      return isNaN(dn.getTime()) ? null : mkDate(dn.getUTCFullYear(), dn.getUTCMonth(), dn.getUTCDate());
    }
    var s = String(v).trim();
    var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
    if (m) return mkDate(+m[1], +m[2] - 1, +m[3]);
    // "Jul  2 2026  8:10AM" / "July 2, 2026"
    m = /^([A-Za-z]{3,9})\s+(\d{1,2}),?\s+(\d{4})/.exec(s);
    if (m) {
      var mi = MONTH_NUM[m[1].toLowerCase()];
      if (mi !== undefined) return mkDate(+m[3], mi, +m[2]);
    }
    // "2 Jul 2026"
    m = /^(\d{1,2})\s+([A-Za-z]{3,9})\s+(\d{4})/.exec(s);
    if (m) {
      var mi2 = MONTH_NUM[m[2].toLowerCase()];
      if (mi2 !== undefined) return mkDate(+m[3], mi2, +m[1]);
    }
    // "7/2/2026"
    m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(s);
    if (m) return mkDate(+m[3], +m[1] - 1, +m[2]);
    return null;
  }

  function iso(v) {
    var d = v instanceof Date ? v : parseDate(v);
    if (!d) return null;
    return d.getUTCFullYear() + '-' + pad2(d.getUTCMonth() + 1) + '-' + pad2(d.getUTCDate());
  }

  function dayNum(v) {
    var d = v instanceof Date ? v : parseDate(v);
    return d ? Math.round(d.getTime() / DAY_MS) : null;
  }

  function fromDayNum(n) { return new Date(n * DAY_MS); }

  function addDays(v, n) {
    var d = dayNum(v);
    return d === null ? null : iso(fromDayNum(d + n));
  }

  function daysInMonth(y, m) { return new Date(Date.UTC(y, m + 1, 0)).getUTCDate(); }

  function monthStart(v) {
    var d = parseDate(v);
    return d ? iso(mkDate(d.getUTCFullYear(), d.getUTCMonth(), 1)) : null;
  }

  function monthEnd(v) {
    var d = parseDate(v);
    if (!d) return null;
    return iso(mkDate(d.getUTCFullYear(), d.getUTCMonth(), daysInMonth(d.getUTCFullYear(), d.getUTCMonth())));
  }

  function monthKey(v) {
    var d = parseDate(v);
    return d ? d.getUTCFullYear() + '-' + pad2(d.getUTCMonth() + 1) : null;
  }

  /** Shift by whole months, clamping the day-of-month (Mar 31 → Feb 28/29). */
  function addMonths(v, n) {
    var d = parseDate(v);
    if (!d) return null;
    var y = d.getUTCFullYear();
    var m = d.getUTCMonth() + n;
    y += Math.floor(m / 12);
    m = ((m % 12) + 12) % 12;
    var day = Math.min(d.getUTCDate(), daysInMonth(y, m));
    return iso(mkDate(y, m, day));
  }

  function isLastDayOfMonth(v) {
    var d = parseDate(v);
    if (!d) return false;
    return d.getUTCDate() === daysInMonth(d.getUTCFullYear(), d.getUTCMonth());
  }

  function minIso(a, b) {
    if (!a) return b; if (!b) return a;
    return dayNum(a) <= dayNum(b) ? a : b;
  }

  function maxIso(a, b) {
    if (!a) return b; if (!b) return a;
    return dayNum(a) >= dayNum(b) ? a : b;
  }

  function inRange(d, start, end) {
    var n = dayNum(d);
    if (n === null) return false;
    return n >= dayNum(start) && n <= dayNum(end);
  }

  /** Excel NETWORKDAYS: whole working days between start and end, both inclusive.
   *  Mon–Fri by default; Mon–Sat when includeSaturday is true. No holiday calendar.
   *  Returns a negative count when end < start, like Excel. */
  function networkDays(start, end, includeSaturday) {
    var a = dayNum(start), b = dayNum(end);
    if (a === null || b === null) return null;
    var sign = 1;
    if (b < a) { var t = a; a = b; b = t; sign = -1; }
    var lastWorkDow = includeSaturday ? 6 : 5;   // 1=Mon … 6=Sat, 7=Sun
    var total = b - a + 1;
    var weeks = Math.floor(total / 7);
    var count = weeks * lastWorkDow;
    var rem = total - weeks * 7;
    // day-of-week of `a` in 1..7 (Mon=1). Epoch day 0 = 1970-01-01 = Thursday.
    var dow = ((a + 3) % 7 + 7) % 7 + 1;
    for (var i = 0; i < rem; i++) {
      var d = ((dow - 1 + i) % 7) + 1;
      if (d <= lastWorkDow) count++;
    }
    return sign * count;
  }

  function formatDate(v, opts) {
    var d = parseDate(v);
    if (!d) return '—';
    var withYear = !opts || opts.year !== false;
    return MONTHS[d.getUTCMonth()] + ' ' + d.getUTCDate() + (withYear ? ', ' + d.getUTCFullYear() : '');
  }

  function formatRange(start, end) {
    var a = parseDate(start), b = parseDate(end);
    if (!a || !b) return '—';
    if (dayNum(a) === dayNum(b)) return formatDate(a);
    if (a.getUTCFullYear() === b.getUTCFullYear()) {
      if (a.getUTCMonth() === b.getUTCMonth()) {
        return MONTHS[a.getUTCMonth()] + ' ' + a.getUTCDate() + '–' + b.getUTCDate() + ', ' + b.getUTCFullYear();
      }
      return formatDate(a, { year: false }) + ' – ' + formatDate(b);
    }
    return formatDate(a) + ' – ' + formatDate(b);
  }

  /* ------------------------------------------------------------------ *
   * settings (localStorage backed)
   * ------------------------------------------------------------------ */

  /* Derived from DEFAULT_SETTINGS so a newly added setting automatically gets
     its default for users whose saved settings predate it — a hand-kept field
     list here silently dropped every new key. */
  function cloneDefaults() {
    var out = {};
    for (var k in DEFAULT_SETTINGS) {
      if (!Object.prototype.hasOwnProperty.call(DEFAULT_SETTINGS, k)) continue;
      var v = DEFAULT_SETTINGS[k];
      out[k] = (v && typeof v === 'object') ? JSON.parse(JSON.stringify(v)) : v;
    }
    return out;
  }

  function storage() {
    try {
      var ls = global.localStorage;
      if (!ls) return null;
      return ls;
    } catch (e) { return null; }
  }

  function loadSettings() {
    var s = cloneDefaults();
    var ls = storage();
    if (!ls) return s;
    try {
      var raw = ls.getItem(STORAGE_KEY);
      if (!raw) return s;
      var saved = JSON.parse(raw);
      if (saved && typeof saved === 'object') {
        if (saved.salesGoals && typeof saved.salesGoals === 'object') {
          for (var k in saved.salesGoals) {
            if (!Object.prototype.hasOwnProperty.call(saved.salesGoals, k)) continue;
            var g = numOrNull(saved.salesGoals[k]);
            s.salesGoals[k] = (g === null || g <= 0) ? null : g;
          }
        }
        if ('repSalesGoalDefault' in saved) s.repSalesGoalDefault = numOrNull(saved.repSalesGoalDefault);
        if (saved.repSalesGoals && typeof saved.repSalesGoals === 'object') s.repSalesGoals = saved.repSalesGoals;
        if (saved.repGoalsByRep && typeof saved.repGoalsByRep === 'object') s.repGoalsByRep = saved.repGoalsByRep;
        if (typeof saved.includeSaturday === 'boolean') s.includeSaturday = saved.includeSaturday;
        if (numOrNull(saved.engagementTarget) !== null) s.engagementTarget = numOrNull(saved.engagementTarget);
        if (numOrNull(saved.apptTarget) !== null) s.apptTarget = numOrNull(saved.apptTarget);
        // nullable goals: null is a legitimate saved value, so restore verbatim
        if ('closingTarget' in saved) s.closingTarget = numOrNull(saved.closingTarget);
        if ('shownTarget' in saved) s.shownTarget = numOrNull(saved.shownTarget);
        if (numOrNull(saved.warnRatio) !== null) s.warnRatio = numOrNull(saved.warnRatio);
        // an empty saved goal means "use the default", not "no goal"
        var cg = numOrNull(saved.callsPerDayGoal), mg = numOrNull(saved.msgsPerDayGoal);
        if (cg !== null && cg > 0) s.callsPerDayGoal = cg;
        if (mg !== null && mg > 0) s.msgsPerDayGoal = mg;
        if (typeof saved.managerPin === 'string' && saved.managerPin) s.managerPin = saved.managerPin;
        if (saved.weekStartsOn === 0 || saved.weekStartsOn === 1) s.weekStartsOn = saved.weekStartsOn;
        if (saved.anchorMode === 'data' || saved.anchorMode === 'clock') s.anchorMode = saved.anchorMode;
        if (saved.timeframe && typeof saved.timeframe === 'object') {
          s.timeframe = {
            id: saved.timeframe.id || 'month',
            start: iso(saved.timeframe.start) || null,
            end: iso(saved.timeframe.end) || null
          };
        }
      }
    } catch (e) { /* corrupt storage → defaults */ }
    return s;
  }

  var settings = loadSettings();

  function saveSettings() {
    var ls = storage();
    if (!ls) return false;
    try { ls.setItem(STORAGE_KEY, JSON.stringify(settings)); return true; }
    catch (e) { return false; }
  }

  function setSetting(key, value) {
    settings[key] = value;
    saveSettings();
    return settings[key];
  }

  /** null / 0 / blank all mean "no goal set" — a null goal must never render red. */
  function setSalesGoal(storeId, goal) {
    var g = numOrNull(goal);
    settings.salesGoals[storeId] = (g === null || g <= 0) ? null : g;
    saveSettings();
    return settings.salesGoals[storeId];
  }

  /** Store goal from Settings; when none is set, the sum of loaded per-rep goals. */
  function getSalesGoal(storeId) {
    var g = numOrNull(settings.salesGoals ? settings.salesGoals[storeId] : null);
    if (g !== null && g > 0) return g;
    return repGoalTotal(storeId);
  }
  /** Per-salesperson monthly sales goal: the rep's own plan from the Sales Goals
   *  export when one exists, else the store's override, else the default. */
  function repGoalKey(name) { return String(name || '').toLowerCase().replace(/\s+/g, ' ').trim(); }
  function getRepSalesGoal(storeId, rep) {
    var mine = rep && rep.name && settings.repGoalsByRep && settings.repGoalsByRep[storeId]
      ? numOrNull(settings.repGoalsByRep[storeId][repGoalKey(rep.name)]) : null;
    if (mine !== null && mine > 0) return { goal: mine, source: 'rep' };
    var own = rep && rep.plan ? numOrNull(rep.plan.salesGoal) : null;
    if (own !== null && own > 0) return { goal: own, source: 'plan' };
    var st = numOrNull(settings.repSalesGoals ? settings.repSalesGoals[storeId] : null);
    if (st !== null && st > 0) return { goal: st, source: 'store' };
    var d = numOrNull(settings.repSalesGoalDefault);
    return d !== null && d > 0 ? { goal: d, source: 'default' } : { goal: null, source: null };
  }
  /** One salesperson's own monthly goal; empty clears it back to the store/default goal. */
  function setRepGoal(storeId, name, goal) {
    var g = numOrNull(goal), k = repGoalKey(name);
    if (!settings.repGoalsByRep) settings.repGoalsByRep = {};
    var forStore = settings.repGoalsByRep[storeId] || (settings.repGoalsByRep[storeId] = {});
    if (g === null || g <= 0) delete forStore[k]; else forStore[k] = g;
    saveSettings();
    return forStore[k] === undefined ? null : forStore[k];
  }
  function setRepSalesGoal(storeId, goal) {
    var g = numOrNull(goal);
    if (!settings.repSalesGoals) settings.repSalesGoals = {};
    settings.repSalesGoals[storeId] = (g === null || g <= 0) ? null : g;
    saveSettings();
    return settings.repSalesGoals[storeId];
  }
  function salesGoalSource(storeId) {
    var g = numOrNull(settings.salesGoals ? settings.salesGoals[storeId] : null);
    if (g !== null && g > 0) return 'settings';
    return repGoalTotal(storeId) !== null ? 'reps' : null;
  }

  function setTimeframe(tfId, start, end) {
    settings.timeframe = { id: tfId || 'month', start: iso(start) || null, end: iso(end) || null };
    saveSettings();
    return settings.timeframe;
  }

  function resetSettings() {
    // mutate in place — Core.settings holds a live reference to this object
    var fresh = cloneDefaults();
    for (var k in settings) {
      if (Object.prototype.hasOwnProperty.call(settings, k)) delete settings[k];
    }
    for (var f in fresh) {
      if (Object.prototype.hasOwnProperty.call(fresh, f)) settings[f] = fresh[f];
    }
    saveSettings();
    return settings;
  }

  /* ------------------------------------------------------------------ *
   * conditional colors
   * ------------------------------------------------------------------ */

  /** green at/above target, amber within 15% below, red further below.
   *  "none" whenever the comparison is not real (missing actual, missing/zero target). */
  /** Green at/above the goal; yellow while still at >= warnRatio of it (85% by
   * default, configurable in Settings); red below that; uncolored with no goal. */
  function colorFor(actual, target) {
    var a = numOrNull(actual);
    var t = numOrNull(target);
    if (a === null || t === null || t === 0) return 'none';
    var ratio = a / t;
    if (!isFinite(ratio)) return 'none';
    var warnAt = numOrNull(settings.warnRatio);
    if (warnAt === null) warnAt = 0.85;
    if (warnAt > 1) warnAt = warnAt / 100;
    if (ratio >= 1) return 'good';
    if (ratio >= warnAt) return 'warn';
    return 'bad';
  }

  /* ------------------------------------------------------------------ *
   * counts bags & path maps
   *
   * A snapshot is flattened into { path -> countsBag }. Differencing and
   * aggregation are then plain map arithmetic; the tree is rebuilt at query
   * time. Paths:
   *   'T'                                store total
   *   'L\x01internet'                    lead type
   *   'L\x01internet\x01I\x01new'        + inventory type
   *   'L\x01internet\x01I\x01new\x01M\x01honda'  + vehicle make
   *   'R\x01jane doe'                    sales rep
   *   'RT'                               sales rep TOTAL row
   * ------------------------------------------------------------------ */

  /* A null/undefined value means "not reported" and must stay absent, never
     become a 0: a CRM with no contact rate (Reynolds Focus) reports no
     `contacted` at all, and 0 contacted is a very different claim. */
  function addBags(a, b) {
    var out = {}, k;
    for (k in a) if (Object.prototype.hasOwnProperty.call(a, k) && a[k] !== null && a[k] !== undefined) out[k] = a[k];
    for (k in b) {
      if (!Object.prototype.hasOwnProperty.call(b, k)) continue;
      if (b[k] === null || b[k] === undefined) continue;
      out[k] = (out[k] || 0) + (b[k] || 0);
    }
    return out;
  }

  function addInto(target, path, bag) {
    target[path] = target[path] ? addBags(target[path], bag) : addBags({}, bag);
  }

  function mergePathMap(target, src) {
    for (var p in src) {
      if (!Object.prototype.hasOwnProperty.call(src, p)) continue;
      addInto(target, p, src[p]);
    }
    return target;
  }

  function normKey(s) {
    return String(s === null || s === undefined ? '' : s)
      .toLowerCase().replace(/[^a-z0-9]+/g, '');
  }

  function normLeadType(s) { return normKey(s); }

  function nameTokens(s) {
    return String(s || '').toLowerCase().replace(/[^a-z\s]+/g, ' ')
      .split(/\s+/).filter(function (t) { return t.length > 0; });
  }

  function isDisplayLeadType(leadType) {
    var n = normLeadType(leadType);
    for (var i = 0; i < DISPLAY_LEAD_TYPES.length; i++) {
      if (normLeadType(DISPLAY_LEAD_TYPES[i]) === n) return true;
    }
    return false;
  }

  /** Normalize a report `metrics` object into a pure counts bag.
   *  Derived counts per SPEC:
   *    contacted = round(contactPct * goodLeads)
   *    apptsSet  = round(apptSetPct * goodLeads) when present,
   *                else round(apptSetOfContactedPct * contacted)
   *  (the pipeline should already supply these; we re-derive only when absent). */
  function metricsToBag(m) {
    m = m || {};
    var goodLeads = cnt(m.goodLeads);
    var sold = cnt(m.sold);
    var apptsShown = cnt(m.apptsShown);
    var contactPct = numOrNull(m.contactPct);
    var apptSetPct = numOrNull(m.apptSetPct);
    var apptOfCont = numOrNull(m.apptSetOfContactedPct);

    // contacted stays null when the report carries neither a count nor a rate
    // (Reynolds Focus): the UI then shows "not reported" instead of 0%
    var contacted = numOrNull(m.contacted);
    if (contacted === null && contactPct !== null) contacted = round(contactPct * goodLeads);

    var apptsSet = numOrNull(m.apptsSet);
    if (apptsSet === null) {
      if (apptSetPct !== null) apptsSet = round(apptSetPct * goodLeads);
      else if (apptOfCont !== null) apptsSet = round(apptOfCont * contacted);
      else apptsSet = 0;
    }
    var bag = { goodLeads: goodLeads, sold: sold, apptsShown: apptsShown, apptsSet: apptsSet };
    // contactBase / contactAppts = the leads and the appts set of reports that DO carry a
    // contact figure. Added up across stores they are the denominator of the combined
    // Engagement % and the numerator of the combined Appts set of contacted %, so a store
    // whose CRM reports no contacts (blank Engaged) neither drags the overall engagement
    // down nor adds its appointments on top of other stores' contacts.
    if (contacted !== null) { bag.contacted = contacted; bag.contactBase = goodLeads; bag.contactAppts = apptsSet; }
    return bag;
  }

  var REP_FIELDS = ['goodLeads', 'sold', 'apptsScheduled', 'apptsShown', 'calls', 'emails', 'texts', 'videos'];

  /* A column the export never carried must stay ABSENT from the bag rather than
     becoming a zero — Sommer's per-user report has no "Texts Out" column at all,
     and "0 texts sent" is a very different claim from "texts were not reported".
     addBags only sums keys that are present, so finalizeRep can tell them apart. */
  function repToBag(r) {
    r = r || {};
    var bag = {};
    for (var i = 0; i < REP_FIELDS.length; i++) {
      var v = numOrNull(r[REP_FIELDS[i]]);
      if (v !== null) bag[REP_FIELDS[i]] = v;
    }
    return bag;
  }

  /* ------------------------------------------------------------------ *
   * public metric objects — counts in, percentages re-derived
   * ------------------------------------------------------------------ */

  function finalizeMetrics(bag, hasData) {
    bag = bag || {};
    var goodLeads = cnt(bag.goodLeads);
    var sold = cnt(bag.sold);
    var apptsShown = cnt(bag.apptsShown);
    var contacted = numOrNull(bag.contacted);          // null = contact rate not reported
    var apptsSet = cnt(bag.apptsSet);
    var contactBase = contacted === null ? null
      : (numOrNull(bag.contactBase) !== null ? bag.contactBase : goodLeads);
    var contactPct = contacted === null ? null : rate(contacted, contactBase);
    var contactAppts = contacted === null ? null
      : (numOrNull(bag.contactAppts) !== null ? bag.contactAppts : apptsSet);
    var apptSetOfContactedPct = contacted === null ? null : rate(contactAppts, contacted);
    var apptSetPct = rate(apptsSet, goodLeads);
    var apptShownPct = rate(apptsShown, apptsSet);
    var closingRate = rate(sold, goodLeads);
    return {
      hasData: !!hasData,
      goodLeads: goodLeads,
      sold: sold,
      apptsShown: apptsShown,
      contacted: contacted,
      contactBase: contactBase,           // leads behind `contacted` (excludes stores with no contact data)
      contactAppts: contactAppts,         // appts set behind `contacted` (same exclusion)
      apptsSet: apptsSet,
      contactPct: contactPct,
      engagementPct: contactPct,          // alias — "Engagement %" in the UI
      apptSetOfContactedPct: apptSetOfContactedPct,
      apptSetPct: apptSetPct,
      apptShownPct: apptShownPct,
      apptsShownPct: apptShownPct,        // alias
      closingRate: closingRate,
      closingPct: closingRate             // alias
    };
  }

  var EMPTY_METRICS = finalizeMetrics({}, false);

  function emptyMetrics() { return finalizeMetrics({}, false); }

  /** A count only when the field was actually reported; null when it never was. */
  function reported(bag, key) {
    return Object.prototype.hasOwnProperty.call(bag, key) ? cnt(bag[key]) : null;
  }

  function finalizeRep(name, bag, hasData) {
    bag = bag || {};
    var apptsScheduled = cnt(bag.apptsScheduled);
    var apptsShown = cnt(bag.apptsShown);
    return {
      name: name,
      hasData: !!hasData,
      goodLeads: cnt(bag.goodLeads),
      sold: cnt(bag.sold),
      apptsScheduled: apptsScheduled,
      apptsSet: apptsScheduled,          // alias: the sales report calls it "Appts Scheduled"
      apptsShown: apptsShown,
      shownPct: rate(apptsShown, apptsScheduled),
      // outbound activity varies by export — null (renders "—") when never reported
      calls: reported(bag, 'calls'),
      emails: reported(bag, 'emails'),
      texts: reported(bag, 'texts'),
      videos: reported(bag, 'videos'),
      // The VinSolutions per-user report has no internet-only split. Real value unknown → null.
      internetGoodLeads: null,
      internetSold: null,
      matador: null
    };
  }

  /* ------------------------------------------------------------------ *
   * state
   * ------------------------------------------------------------------ */

  var state = {
    data: null,
    stores: [],
    storeById: {},
    groups: {},        // "storeId|kind|YYYY-MM" -> group
    groupsByStore: {}, // storeId -> { kpi: [group], sales: [group] }
    labels: {},        // path -> { leadType, inventoryType, make, name }
    anchorOverride: null,
    latestAsOf: null,
    earliestAsOf: null,
    warnings: []
  };

  function flattenSnapshot(snap) {
    var map = {};
    var labels = state.labels;

    if (snap.total) addInto(map, P_TOTAL, metricsToBag(snap.total));

    var lts = snap.byLeadType || [];
    for (var i = 0; i < lts.length; i++) {
      var lt = lts[i] || {};
      var ltName = lt.leadType || lt.name;
      if (!ltName) continue;
      var ltPath = 'L' + SEP + normLeadType(ltName);
      labels[ltPath] = labels[ltPath] || { leadType: String(ltName).trim() };
      addInto(map, ltPath, metricsToBag(lt.metrics || lt));

      var invs = lt.byInventory || [];
      for (var j = 0; j < invs.length; j++) {
        var inv = invs[j] || {};
        var invName = inv.inventoryType || inv.name;
        if (!invName) continue;
        var invPath = ltPath + SEP + 'I' + SEP + normKey(invName);
        labels[invPath] = labels[invPath] || { inventoryType: String(invName).trim() };
        addInto(map, invPath, metricsToBag(inv.metrics || inv));

        var makes = inv.byMake || [];
        for (var k = 0; k < makes.length; k++) {
          var mk = makes[k] || {};
          var mkName = mk.make || mk.vehicleMake || mk.name;
          if (!mkName) continue;
          var mkPath = invPath + SEP + 'M' + SEP + normKey(mkName);
          labels[mkPath] = labels[mkPath] || { make: String(mkName).trim() };
          addInto(map, mkPath, metricsToBag(mk.metrics || mk));
        }
      }
    }

    var reps = snap.reps || [];
    for (var r = 0; r < reps.length; r++) {
      var rep = reps[r] || {};
      if (!rep.name) continue;
      var nm = String(rep.name).trim();
      if (nm.toUpperCase() === 'TOTAL') { addInto(map, P_REPTOTAL, repToBag(rep)); continue; }
      var rPath = 'R' + SEP + normKey(nm);
      labels[rPath] = labels[rPath] || { name: nm };
      if (rep.group && !labels[rPath].group) labels[rPath].group = String(rep.group).trim();
      addInto(map, rPath, repToBag(rep));
    }
    if (snap.repTotals) addInto(map, P_REPTOTAL, repToBag(snap.repTotals));

    return map;
  }

  /** cur − prev, clamping negative counts to 0 and reporting that it happened. */
  function diffPathMaps(cur, prev) {
    var out = {}, clampedPaths = [], p, k;
    var paths = {};
    for (p in cur) if (Object.prototype.hasOwnProperty.call(cur, p)) paths[p] = 1;
    for (p in prev) if (Object.prototype.hasOwnProperty.call(prev, p)) paths[p] = 1;
    for (p in paths) {
      var a = cur[p] || {}, b = prev[p] || {};
      var keys = {}, bag = {}, neg = false;
      for (k in a) if (Object.prototype.hasOwnProperty.call(a, k)) keys[k] = 1;
      for (k in b) if (Object.prototype.hasOwnProperty.call(b, k)) keys[k] = 1;
      for (k in keys) {
        var v = (a[k] || 0) - (b[k] || 0);
        if (v < 0) { neg = true; v = 0; }
        bag[k] = v;
      }
      if (neg) clampedPaths.push(p);
      out[p] = bag;
    }
    return { map: out, clamped: clampedPaths.length > 0, clampedPaths: clampedPaths };
  }

  /**
   * The as-of date of a cumulative snapshot inside the month it covers.
   * "Current Month" reports carry an end-of-month `end`, so the real as-of is the Run Date.
   * "Previous Month MTD" reports are run in the following month, so their as-of is `end`.
   */
  function snapshotAsOf(snap) {
    var begin = iso(snap.begin);
    var end = iso(snap.end);
    var run = iso(snap.runDate);
    var candidate = null;
    if (end && run) candidate = minIso(end, run);
    else candidate = end || run;
    if (!candidate) return null;
    // A report run just before its own period starts (a "Current Month" export
    // stamped the evening of the 30th, already covering the new month) holds
    // nothing yet: date it on the first day, never on the far end of the month,
    // where it would outrank every real daily report that follows.
    if (begin && dayNum(candidate) < dayNum(begin)) {
      candidate = (run && dayNum(begin) - dayNum(run) <= 3) ? begin : (end || begin);
    }
    return candidate;
  }

  function snapshotMonth(snap, asOf) {
    // A window (non-cumulative block such as a DriveCentric weekly users report)
    // belongs to the month it ends in, so a Sat–Fri week that straddles the 1st
    // is counted once, in the later month.
    if (snap.window) return monthKey(snap.end) || monthKey(asOf) || monthKey(snap.runDate);
    return monthKey(snap.begin) || monthKey(asOf) || monthKey(snap.end) || monthKey(snap.runDate);
  }

  function buildGroups(snapshots) {
    var groups = {};
    for (var i = 0; i < snapshots.length; i++) {
      var s = snapshots[i] || {};
      var storeId = s.storeId;
      var kind = s.kind === 'sales' ? 'sales' : (s.kind === 'kpi' ? 'kpi' : (s.reps ? 'sales' : 'kpi'));
      if (!storeId) { state.warnings.push('snapshot without storeId skipped (' + (s.source || 'unknown source') + ')'); continue; }
      var asOf = snapshotAsOf(s);
      if (!asOf) { state.warnings.push('snapshot without a usable date skipped (' + (s.source || 'unknown source') + ')'); continue; }
      var mk = snapshotMonth(s, asOf);
      var key = storeId + '|' + kind + '|' + mk;
      var g = groups[key];
      if (!g) {
        g = groups[key] = {
          key: key, storeId: storeId, kind: kind, month: mk,
          monthStart: monthStart(mk + '-01'), monthEnd: monthEnd(mk + '-01'),
          snapshots: [], deltas: []
        };
      }
      g.snapshots.push({
        raw: s,
        storeId: storeId,
        kind: kind,
        period: s.period || null,
        begin: iso(s.begin),
        end: iso(s.end),
        runDate: iso(s.runDate),
        asOf: asOf,
        source: s.source || null,
        window: !!s.window,
        map: flattenSnapshot(s)
      });
    }

    for (var key2 in groups) {
      var grp = groups[key2];
      grp.snapshots.sort(function (a, b) {
        var d = dayNum(a.asOf) - dayNum(b.asOf);
        if (d !== 0) return d;
        var ra = dayNum(a.runDate) || 0, rb = dayNum(b.runDate) || 0;
        return ra - rb;
      });
      // windows are already per-period blocks: keep the latest run of each
      // begin..end pair and turn it straight into a delta, never difference it
      var windows = {};
      var cumulative = [];
      for (var w = 0; w < grp.snapshots.length; w++) {
        var sw = grp.snapshots[w];
        if (!sw.window) { cumulative.push(sw); continue; }
        var wk = (sw.begin || '') + '..' + (sw.end || '');
        var prevW = windows[wk];
        if (!prevW || (dayNum(sw.runDate) || 0) >= (dayNum(prevW.runDate) || 0)) windows[wk] = sw;
      }
      grp.snapshots = cumulative;
      // a month that also has cumulative MTD snapshots (DriveCentric "Salesman
      // Activity Report MTD", since Nov 2026) is measured from those alone:
      // adding the weekly blocks on top would count the same activity twice
      if (cumulative.length && Object.keys(windows).length) {
        state.warnings.push('ignored ' + Object.keys(windows).length + ' weekly window(s) for ' + grp.storeId + ' ' + grp.kind + ' ' + grp.month + ' — month-to-date snapshots exist');
        windows = {};
      }
      for (var wkey in windows) {
        var win = windows[wkey];
        var clampedStart = win.begin && dayNum(win.begin) < dayNum(grp.monthStart);
        grp.deltas.push({
          date: win.asOf,
          spanStart: clampedStart ? grp.monthStart : (win.begin || win.asOf),
          spanEnd: win.end || win.asOf,
          map: win.map,
          clamped: false,
          clampedPaths: [],
          source: win.source,
          isFirst: false,
          window: true,
          note: clampedStart
            ? 'The week ' + formatRange(win.begin, win.end) + ' is counted in ' + grp.month + ' as one block.'
            : null
        });
        grp.windows = (grp.windows || []).concat([win]);
      }

      // de-duplicate same as-of date: the later run wins (a re-run supersedes)
      var deduped = [];
      for (var n = 0; n < grp.snapshots.length; n++) {
        var snapN = grp.snapshots[n];
        if (deduped.length && deduped[deduped.length - 1].asOf === snapN.asOf) {
          state.warnings.push('duplicate snapshot for ' + grp.storeId + ' ' + grp.kind + ' as of ' + snapN.asOf + ' — kept the later run');
          deduped[deduped.length - 1] = snapN;
        } else {
          deduped.push(snapN);
        }
      }
      grp.snapshots = deduped;

      // difference consecutive cumulative snapshots into per-day deltas
      for (var q = 0; q < grp.snapshots.length; q++) {
        var curS = grp.snapshots[q];
        var prevS = q > 0 ? grp.snapshots[q - 1] : null;
        var d;
        if (prevS) {
          d = diffPathMaps(curS.map, prevS.map);
        } else {
          // first snapshot of the month is its own daily value
          d = { map: curS.map, clamped: false, clampedPaths: [] };
        }
        grp.deltas.push({
          date: curS.asOf,
          spanStart: prevS ? addDays(prevS.asOf, 1) : grp.monthStart,
          spanEnd: curS.asOf,
          map: d.map,
          clamped: d.clamped,
          clampedPaths: d.clampedPaths,
          source: curS.source,
          isFirst: !prevS
        });
      }
      grp.deltas.sort(function (a, b) { return dayNum(a.spanStart) - dayNum(b.spanStart) || dayNum(a.date) - dayNum(b.date); });
    }
    return groups;
  }

  function indexStores(data) {
    state.stores = [];
    state.storeById = {};
    var list = (data && data.stores) || [];
    for (var i = 0; i < list.length; i++) {
      var s = list[i];
      if (!s || !s.id) continue;
      var store = {
        id: s.id,
        name: s.name || s.id,
        crm: s.crm || null,
        tools: s.tools || [],
        location: s.location || null,
        raw: s
      };
      state.stores.push(store);
      state.storeById[store.id] = store;
    }
  }

  function init(data, options) {
    options = options || {};
    state.data = data || (global.DASH_DATA || null) || {};
    state.labels = {};
    state.warnings = [];
    state.anchorOverride = options.anchor ? iso(options.anchor) : null;

    indexStores(state.data);
    state.groups = buildGroups((state.data && state.data.snapshots) || []);

    state.groupsByStore = {};
    var earliest = null, latest = null;
    for (var k in state.groups) {
      var g = state.groups[k];
      var byStore = state.groupsByStore[g.storeId] || (state.groupsByStore[g.storeId] = { kpi: [], sales: [] });
      (byStore[g.kind] || (byStore[g.kind] = [])).push(g);
      var allSnaps = g.snapshots.concat(g.windows || []);
      for (var i = 0; i < allSnaps.length; i++) {
        var a = allSnaps[i].asOf;
        earliest = earliest === null ? a : minIso(earliest, a);
        latest = latest === null ? a : maxIso(latest, a);
      }
      // stores present only in snapshots (not in stores[]) still deserve a record
      if (!state.storeById[g.storeId]) {
        var stub = { id: g.storeId, name: g.storeId, crm: null, tools: [], location: null, raw: null };
        state.storeById[g.storeId] = stub;
        state.stores.push(stub);
        state.warnings.push('snapshots reference unknown store "' + g.storeId + '"');
      }
    }
    for (var sid in state.groupsByStore) {
      var gs = state.groupsByStore[sid];
      for (var kind in gs) {
        gs[kind].sort(function (a, b) { return a.month < b.month ? -1 : a.month > b.month ? 1 : 0; });
      }
    }
    state.earliestAsOf = earliest;
    state.latestAsOf = latest;
    return Core;
  }

  /* ------------------------------------------------------------------ *
   * timeframes & ranges
   * ------------------------------------------------------------------ */

  var TIMEFRAMES = [
    { id: 'today', label: 'Today' },
    { id: 'yesterday', label: 'Yesterday' },
    { id: 'week', label: 'This week' },
    { id: 'last7', label: 'Last 7 days' },
    { id: 'lastweek', label: 'Last week' },
    { id: 'month', label: 'This month (MTD)' },
    { id: 'lastmonth', label: 'Last month' },
    { id: 'year', label: 'This year' },
    { id: 'custom', label: 'Custom range' }
  ];

  var TF_ALIASES = {
    today: 'today', day: 'today',
    yesterday: 'yesterday', prevday: 'yesterday',
    week: 'week', thisweek: 'week', wtd: 'week', weektodate: 'week',
    last7: 'last7', last7days: 'last7', sevendays: 'last7', rolling7: 'last7',
    lastweek: 'lastweek', previousweek: 'lastweek', prevweek: 'lastweek',
    month: 'month', thismonth: 'month', mtd: 'month', thismonthmtd: 'month', monthtodate: 'month', currentmonth: 'month',
    lastmonth: 'lastmonth', previousmonth: 'lastmonth', priormonth: 'lastmonth', prevmonth: 'lastmonth',
    year: 'year', thisyear: 'year', ytd: 'year', yeartodate: 'year',
    custom: 'custom', customrange: 'custom', range: 'custom'
  };

  function timeframes() {
    return TIMEFRAMES.map(function (t) { return { id: t.id, label: t.label }; });
  }

  function timeframeLabel(id) {
    for (var i = 0; i < TIMEFRAMES.length; i++) if (TIMEFRAMES[i].id === id) return TIMEFRAMES[i].label;
    return null;
  }

  function normalizeTfId(tfId) {
    if (!tfId) return 'month';
    var n = normKey(tfId);
    return TF_ALIASES[n] || 'month';
  }

  function clockToday() {
    var d = new Date();
    return iso(mkDate(d.getFullYear(), d.getMonth(), d.getDate()));
  }

  /**
   * The date presets are anchored to. With anchorMode 'data' (default) this is the
   * newest snapshot in the loaded dataset, so "Today"/"This week"/"MTD" describe the
   * data that actually exists rather than silently resolving to an empty future range.
   * Every resolved range carries `anchor` + `anchorMode` so the UI can state the as-of date.
   */
  function anchorDate() {
    if (state.anchorOverride) return state.anchorOverride;
    if (settings.anchorMode === 'clock') return clockToday();
    return state.latestAsOf || clockToday();
  }

  function setAnchor(v) {
    state.anchorOverride = v ? iso(v) : null;
    return anchorDate();
  }

  function startOfWeek(v) {
    var d = parseDate(v);
    if (!d) return null;
    var dow = d.getUTCDay();                       // 0=Sun
    var back = (dow - (settings.weekStartsOn || 0) + 7) % 7;
    return addDays(iso(d), -back);
  }

  function comparisonFor(start, end, tfId) {
    // Whole-month ranges and anything inside a month shift back one calendar month,
    // clamping the day-of-month (Mar 31 → Feb 28/29). "This year" shifts back a year.
    if (tfId === 'year') {
      return {
        start: addMonths(start, -12),
        end: addMonths(end, -12),
        label: 'Same period last year'
      };
    }
    // Week-shaped presets compare with the window just before them: the same
    // weekdays, so a Sunday is never measured against a Tuesday.
    if (tfId === 'week' || tfId === 'last7' || tfId === 'lastweek') {
      var span = dayNum(end) - dayNum(start) + 1;
      var shift = tfId === 'week' ? 7 : span;
      return {
        start: addDays(start, -shift),
        end: addDays(end, -shift),
        label: tfId === 'week' ? 'Same days last week' : 'Previous ' + span + ' days'
      };
    }
    var cs = addMonths(start, -1);
    var ce;
    if (isLastDayOfMonth(end) &&
        dayNum(start) === dayNum(monthStart(start)) &&
        monthKey(start) === monthKey(end)) {
      // exactly ONE full calendar month → the full previous calendar month.
      // The same-month check matters: without it a range like Jun 1 – Jul 31
      // would collapse its comparison window down to a single month (May).
      ce = monthEnd(cs);
    } else {
      ce = addMonths(end, -1);
    }
    var label;
    if (dayNum(start) === dayNum(end)) label = 'Same day last month';
    else if (tfId === 'lastmonth') label = 'Previous month';
    else label = 'Same period last month';
    return { start: cs, end: ce, label: label };
  }

  /**
   * resolveRange(tfId, customStart, customEnd)
   *   → { id, label, start, end, compareStart, compareEnd, compareLabel,
   *       anchor, anchorMode, days, dateLabel, compareDateLabel, custom }
   * Also accepts a single object argument: resolveRange({id, start, end}).
   */
  function resolveRange(tfId, customStart, customEnd) {
    if (tfId && typeof tfId === 'object' && !(tfId instanceof Date)) {
      var o = tfId;
      customStart = o.start !== undefined ? o.start : o.customStart;
      customEnd = o.end !== undefined ? o.end : o.customEnd;
      tfId = o.id || o.tfId;
    }
    var id = normalizeTfId(tfId);
    var anchor = anchorDate();
    var start, end;

    if (id === 'custom') {
      var cs = iso(customStart), ce = iso(customEnd);
      if (!cs && !ce) { id = 'month'; }
      else {
        if (!cs) cs = ce;
        if (!ce) ce = cs;
        if (dayNum(cs) > dayNum(ce)) { var t = cs; cs = ce; ce = t; }
        start = cs; end = ce;
      }
    }

    if (id !== 'custom') {
      switch (id) {
        case 'today':     start = anchor; end = anchor; break;
        case 'yesterday': start = addDays(anchor, -1); end = start; break;
        case 'week':      start = startOfWeek(anchor); end = anchor; break;
        case 'last7':     start = addDays(anchor, -6); end = anchor; break;
        case 'lastweek':  end = addDays(startOfWeek(anchor), -1); start = addDays(end, -6); break;
        case 'lastmonth': var lm = addMonths(monthStart(anchor), -1);
                          start = monthStart(lm); end = monthEnd(lm); break;
        case 'year':      start = iso(mkDate(parseDate(anchor).getUTCFullYear(), 0, 1)); end = anchor; break;
        case 'month':
        default:          id = 'month'; start = monthStart(anchor); end = anchor; break;
      }
    }

    // A range that runs past today (a whole month picked on the 4th) is only as long
    // as the days elapsed: compare it with the same days of the previous month, and
    // divide per-day figures by the days elapsed, never by the full month.
    var elapsedEnd = (dayNum(end) > dayNum(anchor) && dayNum(start) <= dayNum(anchor)) ? anchor : end;
    var cmp = comparisonFor(start, elapsedEnd, id);
    var label = id === 'custom' ? formatRange(start, end) : timeframeLabel(id);

    return {
      id: id,
      label: label,
      presetLabel: timeframeLabel(id) || 'Custom range',
      dateLabel: formatRange(start, end),
      start: start,
      end: end,
      days: dayNum(end) - dayNum(start) + 1,
      elapsedEnd: elapsedEnd,
      compareStart: cmp.start,
      compareEnd: cmp.end,
      compareLabel: cmp.label,
      compareDateLabel: formatRange(cmp.start, cmp.end),
      anchor: anchor,
      anchorMode: state.anchorOverride ? 'override' : settings.anchorMode,
      custom: id === 'custom'
    };
  }

  /** The comparison half of a resolved range, as a range object you can pass anywhere. */
  function compareRange(range) {
    if (!range) return null;
    return {
      id: range.id + ':compare',
      label: range.compareLabel,
      presetLabel: range.compareLabel,
      dateLabel: range.compareDateLabel || formatRange(range.compareStart, range.compareEnd),
      start: range.compareStart,
      end: range.compareEnd,
      days: dayNum(range.compareEnd) - dayNum(range.compareStart) + 1,
      compareStart: null, compareEnd: null, compareLabel: null,
      anchor: range.anchor,
      custom: false
    };
  }

  function asRange(range) {
    if (!range) return resolveRange(settings.timeframe && settings.timeframe.id,
                                    settings.timeframe && settings.timeframe.start,
                                    settings.timeframe && settings.timeframe.end);
    if (range.start && range.end) return range;
    return resolveRange(range);
  }

  /* ------------------------------------------------------------------ *
   * aggregation
   * ------------------------------------------------------------------ */

  function emptyCoverage(reason) {
    return {
      hasData: false,
      months: [],
      snapshotDates: [],
      sources: [],
      firstDate: null,
      lastDate: null,
      clamped: false,
      clampedDates: [],
      partial: false,
      notes: [],
      reason: reason || 'No snapshot covers this date range.'
    };
  }

  /**
   * Aggregate one (store, kind) across a date range.
   *
   * Per month:
   *   - if the range starts at/before the month start, use the newest cumulative
   *     snapshot at/before the range end (never re-sum days when a snapshot exists)
   *   - otherwise sum the per-day deltas whose as-of date falls in the range
   */
  function aggregate(storeId, kind, range) {
    range = asRange(range);
    var acc = {};
    var cov = emptyCoverage(null);
    cov.reason = null;
    var byStore = state.groupsByStore[storeId];
    var groups = byStore ? (byStore[kind] || []) : [];

    if (!groups.length) {
      var c0 = emptyCoverage('No ' + (kind === 'sales' ? 'salesperson activity' : 'KPI') + ' report loaded for this store.');
      return { map: acc, coverage: c0 };
    }

    var anyOverlap = false;

    for (var i = 0; i < groups.length; i++) {
      var g = groups[i];
      var effStart = maxIso(range.start, g.monthStart);
      var effEnd = minIso(range.end, g.monthEnd);
      if (dayNum(effStart) > dayNum(effEnd)) continue;   // month not in range
      anyOverlap = true;

      var monthInfo = {
        month: g.month, mode: null, asOf: null, snapshots: g.snapshots.length,
        partial: false, clamped: false, coveredStart: null, coveredEnd: null, note: null
      };

      var chosen = null;
      if (dayNum(effStart) <= dayNum(g.monthStart)) {
        for (var s = 0; s < g.snapshots.length; s++) {
          if (dayNum(g.snapshots[s].asOf) <= dayNum(effEnd)) chosen = g.snapshots[s];
        }
      }
      var windowsOnly = !g.snapshots.length && g.deltas.length > 0;   // e.g. weekly DriveCentric users reports
      if (dayNum(effStart) <= dayNum(g.monthStart) && !windowsOnly) {
        // whole-month-from-the-start → use the cumulative snapshot itself
        if (!chosen) {
          monthInfo.mode = 'none';
          monthInfo.note = 'No snapshot on or before ' + formatDate(effEnd) + ' for ' + g.month + '.';
          cov.months.push(monthInfo);
          continue;
        }
        mergePathMap(acc, chosen.map);
        monthInfo.mode = 'snapshot';
        monthInfo.asOf = chosen.asOf;
        monthInfo.coveredStart = g.monthStart;
        monthInfo.coveredEnd = chosen.asOf;
        cov.snapshotDates.push(chosen.asOf);
        if (chosen.source) cov.sources.push(chosen.source);
        if (dayNum(chosen.asOf) < dayNum(effEnd)) {
          monthInfo.partial = true;
          monthInfo.note = 'Data runs through ' + formatDate(chosen.asOf) + '; the selected range ends ' + formatDate(effEnd) + '.';
        }
        // a clamped delta anywhere at/before the chosen snapshot is worth surfacing
        for (var dz = 0; dz < g.deltas.length; dz++) {
          var dd = g.deltas[dz];
          if (dayNum(dd.date) <= dayNum(chosen.asOf) && dd.clamped) {
            monthInfo.clamped = true;
            cov.clampedDates.push(dd.date);
          }
        }
      } else {
        // mid-month range (or a windows-only month) → sum per-period deltas
        var used = 0;
        var straddled = null;
        var windowNotes = [];
        for (var d2 = 0; d2 < g.deltas.length; d2++) {
          var del = g.deltas[d2];
          if (!inRange(del.date, effStart, effEnd)) continue;
          // A delta covers spanStart..spanEnd, not just its end date. If the span
          // reaches back before the range it cannot be attributed to the range at
          // all: a store whose first report arrives mid-month carries the entire
          // month-to-date in one block, and counting that block as if it were the
          // single day it ends on would inflate the range enormously. The reports
          // give no way to split it, so it is excluded and explained rather than
          // silently added.
          if (dayNum(del.spanStart) < dayNum(effStart)) {
            straddled = del;
            continue;
          }
          mergePathMap(acc, del.map);
          used++;
          cov.snapshotDates.push(del.date);
          if (del.source) cov.sources.push(del.source);
          if (del.clamped) { monthInfo.clamped = true; cov.clampedDates.push(del.date); }
          if (del.note) windowNotes.push(del.note);
          monthInfo.coveredStart = monthInfo.coveredStart === null ? del.spanStart : minIso(monthInfo.coveredStart, del.spanStart);
          monthInfo.coveredEnd = monthInfo.coveredEnd === null ? del.spanEnd : maxIso(monthInfo.coveredEnd, del.spanEnd);
        }
        if (!used) {
          monthInfo.mode = 'none';
          monthInfo.note = straddled
            ? 'The earliest report here covers ' + formatRange(straddled.spanStart, straddled.spanEnd) +
              ' as a single block, so it cannot be broken down to ' + formatRange(effStart, effEnd) + '.'
            : 'No daily snapshot between ' + formatDate(effStart) + ' and ' + formatDate(effEnd) + '.';
          cov.months.push(monthInfo);
          continue;
        }
        monthInfo.mode = 'deltas';
        monthInfo.asOf = monthInfo.coveredEnd;
        if (windowNotes.length) monthInfo.windowNote = windowNotes.join(' ');
        if (straddled) {
          monthInfo.partial = true;
          monthInfo.note = 'Excludes ' + formatRange(straddled.spanStart, straddled.spanEnd) +
            ', which the reports only provide as one block.';
        } else if (dayNum(monthInfo.coveredStart) > dayNum(effStart)) {
          monthInfo.partial = true;
          monthInfo.note = 'Reports here begin ' + formatDate(monthInfo.coveredStart) +
            '; the selected range starts ' + formatDate(effStart) + '.';
        } else if (dayNum(monthInfo.coveredEnd) < dayNum(effEnd)) {
          monthInfo.partial = true;
          monthInfo.note = 'Data runs through ' + formatDate(monthInfo.coveredEnd) + '; the selected range ends ' + formatDate(effEnd) + '.';
        }
      }
      cov.months.push(monthInfo);
    }

    var real = cov.months.filter(function (m) { return m.mode === 'snapshot' || m.mode === 'deltas'; });
    cov.hasData = real.length > 0;
    cov.partial = real.some(function (m) { return m.partial; }) || (cov.months.length > real.length);
    cov.clamped = cov.clampedDates.length > 0;
    cov.snapshotDates.sort();
    cov.firstDate = cov.snapshotDates.length ? cov.snapshotDates[0] : null;
    cov.lastDate = cov.snapshotDates.length ? cov.snapshotDates[cov.snapshotDates.length - 1] : null;
    cov.notes = cov.months.map(function (m) { return m.note; }).filter(Boolean)
      .concat(cov.months.map(function (m) { return m.windowNote; }).filter(Boolean));
    if (!cov.hasData) {
      cov.reason = anyOverlap
        ? 'Reports for this store do not cover ' + formatRange(range.start, range.end) + '.'
        : 'No report loaded for ' + formatRange(range.start, range.end) + '.';
    }
    if (cov.clamped) {
      cov.notes.push('Some daily figures went negative between snapshots (leads re-typed or a sale unwound) and were clamped to zero on ' +
        cov.clampedDates.map(function (d) { return formatDate(d); }).join(', ') + '.');
    }
    return { map: acc, coverage: cov };
  }

  function labelFor(path, field, fallback) {
    var l = state.labels[path];
    return (l && l[field]) || fallback;
  }

  /** rebuild the lead-type tree from an aggregated path map */
  function treeFrom(map, hasData) {
    var byLeadType = [];
    var ltIndex = {};
    for (var path in map) {
      if (!Object.prototype.hasOwnProperty.call(map, path)) continue;
      if (path.charAt(0) !== 'L') continue;
      var parts = path.split(SEP);
      if (parts.length === 2) {
        var ltKey = parts[1];
        var node = ltIndex[ltKey];
        if (!node) {
          node = ltIndex[ltKey] = {
            key: ltKey,
            leadType: labelFor(path, 'leadType', ltKey),
            display: false,
            metrics: null,
            byInventory: [],
            _inv: {}
          };
          byLeadType.push(node);
        }
        node.metrics = finalizeMetrics(map[path], hasData);
        node.display = isDisplayLeadType(node.leadType);
      }
    }
    // inventory + make children
    for (var p2 in map) {
      if (!Object.prototype.hasOwnProperty.call(map, p2)) continue;
      if (p2.charAt(0) !== 'L') continue;
      var pr = p2.split(SEP);
      if (pr.length !== 4 && pr.length !== 6) continue;
      var parentLt = ltIndex[pr[1]];
      if (!parentLt) continue;
      var invKey = pr[3];
      var invPath = 'L' + SEP + pr[1] + SEP + 'I' + SEP + invKey;
      var invNode = parentLt._inv[invKey];
      if (!invNode) {
        invNode = parentLt._inv[invKey] = {
          key: invKey,
          inventoryType: labelFor(invPath, 'inventoryType', invKey),
          metrics: finalizeMetrics(map[invPath] || {}, hasData),
          byMake: [],
          _mk: {}
        };
        parentLt.byInventory.push(invNode);
      }
      if (pr.length === 6) {
        var mkKey = pr[5];
        if (!invNode._mk[mkKey]) {
          invNode._mk[mkKey] = true;
          invNode.byMake.push({
            key: mkKey,
            make: labelFor(p2, 'make', mkKey),
            metrics: finalizeMetrics(map[p2], hasData)
          });
        }
      }
    }
    // stable ordering: displayed lead types first, in spec order, then the rest A→Z
    var order = {};
    for (var oi = 0; oi < DISPLAY_LEAD_TYPES.length; oi++) order[normLeadType(DISPLAY_LEAD_TYPES[oi])] = oi;
    byLeadType.sort(function (a, b) {
      var ai = order[a.key] === undefined ? 100 : order[a.key];
      var bi = order[b.key] === undefined ? 100 : order[b.key];
      if (ai !== bi) return ai - bi;
      return a.leadType < b.leadType ? -1 : a.leadType > b.leadType ? 1 : 0;
    });
    for (var ci = 0; ci < byLeadType.length; ci++) {
      delete byLeadType[ci]._inv;
      byLeadType[ci].byInventory.sort(function (a, b) {
        return a.inventoryType < b.inventoryType ? -1 : a.inventoryType > b.inventoryType ? 1 : 0;
      });
      for (var cj = 0; cj < byLeadType[ci].byInventory.length; cj++) {
        delete byLeadType[ci].byInventory[cj]._mk;
        byLeadType[ci].byInventory[cj].byMake.sort(function (a, b) {
          return a.make < b.make ? -1 : a.make > b.make ? 1 : 0;
        });
      }
    }
    return byLeadType;
  }

  function leadTypeMetrics(byLeadType, name) {
    var n = normLeadType(name);
    for (var i = 0; i < byLeadType.length; i++) {
      if (byLeadType[i].key === n) return byLeadType[i].metrics;
    }
    return null;
  }

  /** storeMetrics(storeId, range) → {total, internet, byLeadType, coverage, ...} */
  function storeMetrics(storeId, range) {
    range = asRange(range);
    var agg = aggregate(storeId, 'kpi', range);
    var has = agg.coverage.hasData;
    var totalBag = agg.map[P_TOTAL];
    var byLeadType = treeFrom(agg.map, has);

    // If the report had no explicit TOTAL row, fall back to the sum of lead types
    // (that is still real reported data, not an invention).
    if (!totalBag && has) {
      totalBag = {};
      for (var i = 0; i < byLeadType.length; i++) {
        var m = byLeadType[i].metrics;
        totalBag = addBags(totalBag, {
          goodLeads: m.goodLeads, sold: m.sold, apptsShown: m.apptsShown,
          contacted: m.contacted, contactBase: m.contactBase, contactAppts: m.contactAppts, apptsSet: m.apptsSet
        });
      }
    }

    var store = state.storeById[storeId] || null;
    var internet = leadTypeMetrics(byLeadType, 'Internet');
    return {
      storeId: storeId,
      storeName: store ? store.name : storeId,
      hasData: has,
      range: range,
      total: finalizeMetrics(totalBag || {}, has),
      internet: internet || finalizeMetrics({}, false),
      byLeadType: byLeadType,
      displayLeadTypes: byLeadType.filter(function (n) { return n.display; }),
      hiddenLeadTypes: byLeadType.filter(function (n) { return !n.display; }),
      coverage: agg.coverage
    };
  }

  /** allStoresMetrics(range, storeIds?) → {total, internet, perStore:{id: metrics}}
   * storeIds limits the roll-up to a subset — the dealer-group dashboards. */
  function allStoresMetrics(range, storeIds) {
    range = asRange(range);
    var only = null;
    if (storeIds && storeIds.length) {
      only = {};
      for (var f = 0; f < storeIds.length; f++) only[storeIds[f]] = 1;
    }
    var perStore = {};
    var totalBag = {}, internetBag = {};
    var anyData = false;
    var storesOut = [];
    var coverages = [];

    for (var i = 0; i < state.stores.length; i++) {
      var st = state.stores[i];
      if (only && !only[st.id]) continue;
      var sm = storeMetrics(st.id, range);
      // perStore[id] is the store's TOTAL metrics, with the rest hung off it so
      // both `perStore[id].goodLeads` and `perStore[id].total.goodLeads` work.
      var entry = {};
      for (var k in sm.total) if (Object.prototype.hasOwnProperty.call(sm.total, k)) entry[k] = sm.total[k];
      entry.storeId = st.id;
      entry.storeName = st.name;
      entry.total = sm.total;
      entry.internet = sm.internet;
      entry.byLeadType = sm.byLeadType;
      entry.displayLeadTypes = sm.displayLeadTypes;
      entry.coverage = sm.coverage;
      entry.hasData = sm.hasData;
      perStore[st.id] = entry;
      storesOut.push(entry);
      coverages.push({ storeId: st.id, storeName: st.name, coverage: sm.coverage });
      if (sm.hasData) {
        anyData = true;
        totalBag = addBags(totalBag, {
          goodLeads: sm.total.goodLeads, sold: sm.total.sold, apptsShown: sm.total.apptsShown,
          contacted: sm.total.contacted, contactBase: sm.total.contactBase, contactAppts: sm.total.contactAppts, apptsSet: sm.total.apptsSet
        });
        if (sm.internet.hasData) {
          internetBag = addBags(internetBag, {
            goodLeads: sm.internet.goodLeads, sold: sm.internet.sold, apptsShown: sm.internet.apptsShown,
            contacted: sm.internet.contacted, contactBase: sm.internet.contactBase, contactAppts: sm.internet.contactAppts, apptsSet: sm.internet.apptsSet
          });
        }
      }
    }
    return {
      range: range,
      hasData: anyData,
      total: finalizeMetrics(totalBag, anyData),
      internet: finalizeMetrics(internetBag, anyData),
      perStore: perStore,
      stores: storesOut,
      storesWithData: storesOut.filter(function (s) { return s.hasData; }).length,
      coverage: coverages
    };
  }

  /* ------------------------------------------------------------------ *
   * reps
   * ------------------------------------------------------------------ */

  var MATADOR_SUMS = ['apptsCreated', 'videosSent', 'messagesSent', 'reviewInvites',
                      'clientsMessaged', 'assignedClients'];

  /** Matador rows for a store, one per person: a rep who works both the sales
   *  floor and the service drive has a row per location, and those are the same
   *  person's activity, so they are summed. Each result keeps `locations` so the
   *  UI can show where the activity came from rather than just a total. */
  function matadorFor(storeId) {
    var list = (state.data && state.data.matador) || [];
    var out = [], byName = {};
    for (var i = 0; i < list.length; i++) {
      var m = list[i];
      if (m.storeId && m.storeId !== storeId) continue;
      var key = normKey(m.name);
      var agg = byName[key];
      if (!agg) {
        agg = byName[key] = { name: m.name, role: m.role, lastActivity: m.lastActivity, locations: [] };
        for (var f = 0; f < MATADOR_SUMS.length; f++) agg[MATADOR_SUMS[f]] = 0;
        out.push(agg);
      }
      var here = { location: m.location || null };
      for (var g = 0; g < MATADOR_SUMS.length; g++) {
        var k = MATADOR_SUMS[g], v = numOrNull(m[k]);
        here[k] = v;
        if (v !== null) agg[k] += v;
      }
      agg.locations.push(here);
      if (m.lastActivity && (!agg.lastActivity || m.lastActivity > agg.lastActivity)) {
        agg.lastActivity = m.lastActivity;
      }
    }
    return out;
  }

  function repGoalsFor(storeId) {
    var list = (state.data && state.data.repGoals) || [];
    return list.filter(function (g) { return g.storeId === storeId; });
  }

  /** Sum of the per-rep monthly sales goals loaded for a store, or null. */
  function repGoalTotal(storeId) {
    var list = repGoalsFor(storeId), sum = null;
    for (var i = 0; i < list.length; i++) {
      var g = numOrNull(list[i].salesGoal);
      if (g !== null) sum = (sum === null ? 0 : sum) + g;
    }
    return sum;
  }

  function covideoFor(storeId) {
    var list = (state.data && state.data.covideo) || [];
    return list.filter(function (m) { return !m.storeId || m.storeId === storeId; });
  }

  /** Attach each record in `list` to the rep with the same normalized name,
   *  as rep[field]. Second pass is deliberately narrow: same surname and one
   *  given name a prefix of the other ("Zach" ↔ "Zachary"), and only when
   *  exactly one unused record qualifies. No fuzzy scoring, no invented links. */
  function joinByName(out, list, field) {
    var byName = {};
    for (var mi = 0; mi < list.length; mi++) byName[normKey(list[mi].name)] = list[mi];
    var used = {};
    for (var i = 0; i < out.length; i++) {
      var m = byName[normKey(out[i].name)];
      if (m) { out[i][field] = m; used[normKey(m.name)] = 1; }
    }
    for (var i2 = 0; i2 < out.length; i2++) {
      if (out[i2][field]) continue;
      var t = nameTokens(out[i2].name);
      if (t.length < 2) continue;
      var hit = null, hits = 0;
      for (var mj = 0; mj < list.length; mj++) {
        if (used[normKey(list[mj].name)]) continue;
        var u = nameTokens(list[mj].name);
        if (u.length < 2) continue;
        if (u[u.length - 1] !== t[t.length - 1]) continue;
        if (u[0].indexOf(t[0]) !== 0 && t[0].indexOf(u[0]) !== 0) continue;
        hits++; hit = list[mj];
      }
      if (hits === 1) { out[i2][field] = hit; used[normKey(hit.name)] = 1; }
    }
  }

  /** reps(storeId, range) → [rep] aggregated across the range (TOTAL row excluded) */
  function reps(storeId, range) {
    range = asRange(range);
    var agg = aggregate(storeId, 'sales', range);
    var has = agg.coverage.hasData;
    var out = [];
    for (var path in agg.map) {
      if (!Object.prototype.hasOwnProperty.call(agg.map, path)) continue;
      if (path.charAt(0) !== 'R' || path === P_REPTOTAL) continue;
      var parts = path.split(SEP);
      if (parts.length !== 2) continue;
      var repOut = finalizeRep(labelFor(path, 'name', parts[1]), agg.map[path], has);
      repOut.group = labelFor(path, 'group', null);
      out.push(repOut);
    }
    joinByName(out, matadorFor(storeId), 'matador');
    joinByName(out, covideoFor(storeId), 'covideo');
    joinByName(out, repGoalsFor(storeId), 'plan');
    // a hand-maintained team roster fills in where the CRM export has no User Group
    for (var gi = 0; gi < out.length; gi++) {
      if (!out[gi].group && out[gi].plan && out[gi].plan.team) out[gi].group = out[gi].plan.team;
    }
    out.sort(function (a, b) {
      if (b.sold !== a.sold) return b.sold - a.sold;
      if (b.goodLeads !== a.goodLeads) return b.goodLeads - a.goodLeads;
      return a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
    });
    out.coverage = agg.coverage;   // convenience; the array is still the return value
    return out;
  }

  function repTotals(storeId, range) {
    range = asRange(range);
    var agg = aggregate(storeId, 'sales', range);
    var bag = agg.map[P_REPTOTAL];
    if (!bag && agg.coverage.hasData) {
      bag = {};
      for (var path in agg.map) {
        if (!Object.prototype.hasOwnProperty.call(agg.map, path)) continue;
        if (path.charAt(0) !== 'R' || path === P_REPTOTAL) continue;
        if (path.split(SEP).length !== 2) continue;
        bag = addBags(bag, agg.map[path]);
      }
    }
    var t = finalizeRep('TOTAL', bag || {}, agg.coverage.hasData);
    t.coverage = agg.coverage;
    return t;
  }

  /** Matador users with no matching salesperson row in the loaded reports. */
  function matadorUnmatched(storeId, range) {
    var linked = {};
    var list = reps(storeId, range);
    for (var i = 0; i < list.length; i++) {
      if (list[i].matador) linked[normKey(list[i].matador.name)] = 1;
    }
    return matadorFor(storeId).filter(function (m) { return !linked[normKey(m.name)]; });
  }

  /* ------------------------------------------------------------------ *
   * comparison
   * ------------------------------------------------------------------ */

  var PCT_KEYS = {
    contactPct: 1, engagementPct: 1, apptSetOfContactedPct: 1, apptSetPct: 1,
    apptShownPct: 1, apptsShownPct: 1, closingRate: 1, closingPct: 1, shownPct: 1
  };

  /** compare(current, prior) → { metricKey: {delta, pct, direction, current, prior, isPct} } */
  function compare(current, prior) {
    var out = {};
    var keys = {}, k;
    current = current || {};
    prior = prior || {};
    for (k in current) if (typeof current[k] === 'number' || current[k] === null) keys[k] = 1;
    for (k in prior) if (typeof prior[k] === 'number' || prior[k] === null) keys[k] = 1;
    for (k in keys) {
      var a = numOrNull(current[k]);
      var b = numOrNull(prior[k]);
      if (a === null || b === null) {
        out[k] = { delta: null, pct: null, direction: 'none', current: a, prior: b, isPct: !!PCT_KEYS[k] };
        continue;
      }
      var delta = a - b;
      out[k] = {
        delta: delta,
        pct: rate(delta, Math.abs(b)),
        direction: delta > 0 ? 'up' : (delta < 0 ? 'down' : 'flat'),
        current: a,
        prior: b,
        isPct: !!PCT_KEYS[k]
      };
    }
    return out;
  }

  /* ------------------------------------------------------------------ *
   * pace
   * ------------------------------------------------------------------ */

  /**
   * pace({goal, storeId, asOf, monthStart, monthEnd, includeSaturday})
   *   → {goal, hasGoal, asOf, monthStart, monthEnd, elapsed, total, remaining, fraction, expected}
   * A null goal yields expected:null — the UI must show "no goal" (neutral), never red.
   */
  function pace(opts) {
    opts = opts || {};
    var asOf = iso(opts.asOf) || anchorDate();
    var ms = iso(opts.monthStart) || monthStart(asOf);
    var me = iso(opts.monthEnd) || monthEnd(ms);
    var inc = opts.includeSaturday === undefined ? !!settings.includeSaturday : !!opts.includeSaturday;

    var goal = opts.goal !== undefined ? numOrNull(opts.goal)
             : (opts.storeId ? getSalesGoal(opts.storeId) : null);
    if (goal !== null && goal <= 0) goal = null;

    var capped = minIso(asOf, me);
    var elapsed = dayNum(capped) < dayNum(ms) ? 0 : networkDays(ms, capped, inc);
    var total = networkDays(ms, me, inc);
    var fraction = rate(elapsed, total);
    var remaining = (total === null || elapsed === null) ? null : total - elapsed;
    var expected = (goal === null || fraction === null) ? null : goal * fraction;

    return {
      goal: goal,
      hasGoal: goal !== null,
      asOf: asOf,
      monthStart: ms,
      monthEnd: me,
      includeSaturday: inc,
      elapsed: elapsed,
      total: total,
      remaining: remaining,
      fraction: fraction,
      expected: expected,
      note: 'Working days are ' + (inc ? 'Mon–Sat' : 'Mon–Fri') + '. No holiday calendar is applied.'
    };
  }

  /** paceRatio(actual, paceObj|expected) → actual/expected, null when there is no goal. */
  function paceRatio(actual, paceOrExpected) {
    var expected = (paceOrExpected && typeof paceOrExpected === 'object')
      ? paceOrExpected.expected : paceOrExpected;
    return rate(actual, expected);
  }

  /** Pace for a store over a range, using the persisted (or supplied) sales goal.
   *
   * The goal is a MONTHLY number, but the selected range may be a single day, a
   * week, or several months. Comparing a day's sales against a whole month's
   * expectation would paint every store red, so the expectation is pro-rated to
   * the working days that actually fall inside the range: for each month the
   * range touches, goal x (workdays of that month inside the range / workdays in
   * that month). For the default month-to-date range this reduces exactly to the
   * spec's goal x elapsed/total.
   */
  function storePace(storeId, range, actualSold, goalOverride) {
    range = asRange(range);
    var capEnd = minIso(range.end, anchorDate());
    var p = pace({
      storeId: storeId,
      goal: goalOverride !== undefined ? goalOverride : getSalesGoal(storeId),
      asOf: capEnd,
      monthStart: monthStart(range.end),
      monthEnd: monthEnd(range.end)
    });

    var inc = p.includeSaturday;
    var rangeElapsed = 0, rangeFraction = 0, months = 0;
    if (range.start && capEnd && dayNum(capEnd) >= dayNum(range.start)) {
      var cursor = monthStart(range.start);
      var guard = 0;
      while (dayNum(cursor) <= dayNum(capEnd) && guard++ < 400) {
        var mStart = cursor;
        var mEnd = monthEnd(cursor);
        var from = dayNum(range.start) > dayNum(mStart) ? range.start : mStart;
        var to = dayNum(capEnd) < dayNum(mEnd) ? capEnd : mEnd;
        if (dayNum(to) >= dayNum(from)) {
          var inMonth = networkDays(from, to, inc);
          var monthTotal = networkDays(mStart, mEnd, inc);
          var f = rate(inMonth, monthTotal);
          if (f !== null) { rangeFraction += f; months++; }
          rangeElapsed += inMonth || 0;
        }
        cursor = monthStart(addMonths(cursor, 1));
      }
    }

    p.rangeStart = range.start || null;
    p.rangeEnd = capEnd;
    p.rangeElapsed = rangeElapsed;
    p.rangeFraction = months ? rangeFraction : null;
    p.rangeMonths = months;
    p.expected = (p.goal === null || p.rangeFraction === null) ? null : p.goal * p.rangeFraction;
    p.scopedToRange = months > 0;

    p.actual = numOrNull(actualSold);
    p.ratio = paceRatio(p.actual, p);
    p.color = p.hasGoal ? colorFor(p.actual, p.expected) : 'none';
    return p;
  }

  /* ------------------------------------------------------------------ *
   * misc accessors
   * ------------------------------------------------------------------ */

  function stores() {
    return state.stores.map(function (s) {
      return { id: s.id, name: s.name, crm: s.crm, tools: s.tools, location: s.location, group: s.group || null,
               parent: (s.raw && s.raw.parent) || null, segment: (s.raw && s.raw.segment) || null,
               segments: (s.raw && s.raw.segments) || null };
    });
  }

  /** Dealer groups as declared by the pipeline; only those with >=2 loaded stores. */
  function groups() {
    var raw = (state.data && state.data.groups) || [];
    var out = [];
    for (var i = 0; i < raw.length; i++) {
      var ids = (raw[i].storeIds || []).filter(function (id) { return !!state.storeById[id]; });
      if (ids.length >= 2) out.push({ id: raw[i].id, name: raw[i].name, storeIds: ids });
    }
    return out;
  }

  function groupById(id) {
    var list = groups();
    for (var i = 0; i < list.length; i++) if (list[i].id === id) return list[i];
    return null;
  }

  /** Sum a list of rep rows into one team-total row (counts only; percentages
   * re-derive; a field null on every member stays null rather than becoming 0). */
  function sumReps(list) {
    var bag = {}, any = false;
    for (var i = 0; i < (list || []).length; i++) {
      var r = list[i];
      if (!r) continue;
      any = true;
      for (var k = 0; k < REP_FIELDS.length; k++) {
        var f = REP_FIELDS[k];
        var v = numOrNull(r[f === 'apptsScheduled' ? 'apptsScheduled' : f]);
        if (v !== null) bag[f] = (bag[f] || 0) + v;
      }
    }
    return finalizeRep('TEAM TOTAL', bag, any);
  }

  function store(id) {
    var s = state.storeById[id];
    return s ? { id: s.id, name: s.name, crm: s.crm, tools: s.tools, location: s.location } : null;
  }

  function coverage(storeId) {
    var declared = (state.data && state.data.coverage && state.data.coverage[storeId]) || null;
    var byStore = state.groupsByStore[storeId];
    var kinds = {};
    var runDates = {}, months = {};
    if (byStore) {
      for (var kind in byStore) {
        var list = byStore[kind];
        var dates = [];
        for (var i = 0; i < list.length; i++) {
          months[list[i].month] = 1;
          for (var j = 0; j < list[i].snapshots.length; j++) {
            dates.push(list[i].snapshots[j].asOf);
            runDates[list[i].snapshots[j].asOf] = 1;
          }
        }
        dates.sort();
        kinds[kind] = {
          months: list.map(function (g) { return g.month; }),
          runDates: dates,
          firstRun: dates[0] || null,
          lastRun: dates[dates.length - 1] || null,
          snapshots: dates.length
        };
      }
    }
    var allDates = Object.keys(runDates).sort();
    var allMonths = Object.keys(months).sort();
    return {
      storeId: storeId,
      declared: declared,
      byKind: kinds,
      months: allMonths,
      runDates: allDates,
      firstRun: allDates[0] || null,
      lastRun: allDates[allDates.length - 1] || null,
      hasKpi: !!kinds.kpi,
      hasSales: !!kinds.sales
    };
  }

  /** Per-day deltas for a store/kind, for charts and the sources page. */
  function dailyDeltas(storeId, kind) {
    var byStore = state.groupsByStore[storeId];
    var groups = byStore ? (byStore[kind || 'kpi'] || []) : [];
    var out = [];
    for (var i = 0; i < groups.length; i++) {
      for (var j = 0; j < groups[i].deltas.length; j++) {
        var d = groups[i].deltas[j];
        out.push({
          date: d.date,
          month: groups[i].month,
          spanStart: d.spanStart,
          spanEnd: d.spanEnd,
          isFirst: d.isFirst,
          clamped: d.clamped,
          source: d.source,
          total: finalizeMetrics(d.map[P_TOTAL] || {}, true)
        });
      }
    }
    out.sort(function (a, b) { return dayNum(a.date) - dayNum(b.date); });
    return out;
  }

  /**
   * trendSeries(storeId, granularity 'day'|'week'|'month')
   *   → [{date, internetLeads, sold, internetSold, contacted, apptsSet, apptNum,
   *       engagementPct, apptSetPct, closingPct}]
   *
   * Built from the daily KPI deltas. A delta covering more than one day (a store's
   * first cumulative report after joining mid-month) is EXCLUDED — it cannot be
   * placed on a single day or week, and spiking one date with a month of numbers
   * would fabricate a trend. Ratios are re-derived from summed counts per bucket.
   */
  function trendSeries(storeId, granularity) {
    var weekly = granularity === 'week';
    var monthly = granularity === 'month';
    var byStore = state.groupsByStore[storeId];
    var groups = byStore ? (byStore.kpi || []) : [];
    var buckets = {};
    for (var i = 0; i < groups.length; i++) {
      if (monthly) {
        // A month is the newest cumulative snapshot the store sent for it (the
        // same figure the dashboard shows for that month), never a sum of daily
        // deltas, which would drop days without a report.
        var snaps = groups[i].snapshots;
        if (!snaps.length) continue;
        var newest = snaps[snaps.length - 1];
        var mb = buckets[groups[i].monthStart] || (buckets[groups[i].monthStart] = {});
        var mt = newest.map[P_TOTAL] || {};
        var mn = newest.map['L' + SEP + 'internet'] || {};
        mb.sold = (mb.sold || 0) + (mt.sold || 0);
        mb.internetLeads = (mb.internetLeads || 0) + (mn.goodLeads || 0);
        mb.internetSold = (mb.internetSold || 0) + (mn.sold || 0);
        if (numOrNull(mn.contacted) !== null) {
          mb.contacted = (mb.contacted || 0) + mn.contacted;
          mb.contactBase = (mb.contactBase || 0) + (numOrNull(mn.contactBase) !== null ? mn.contactBase : (mn.goodLeads || 0));
          mb.contactAppts = (mb.contactAppts || 0) + (numOrNull(mn.contactAppts) !== null ? mn.contactAppts : (mn.apptsSet || 0));
        }
        mb.apptsSet = (mb.apptsSet || 0) + (mn.apptsSet || 0);
        continue;
      }
      for (var j = 0; j < groups[i].deltas.length; j++) {
        var d = groups[i].deltas[j];
        if (dayNum(d.spanStart) !== dayNum(d.spanEnd)) continue; // unattributable block
        var key = d.date;
        if (weekly) {
          var wd = parseDate(d.date);
          var ws = numOrNull(settings.weekStartsOn) === null ? 0 : settings.weekStartsOn;
          var back = (wd.getUTCDay() - ws + 7) % 7;
          key = iso(addDays(d.date, -back));
        }
        var bag = buckets[key] || (buckets[key] = {});
        var tot = d.map[P_TOTAL] || {};
        var net = d.map['L' + SEP + 'internet'] || {};
        bag.sold = (bag.sold || 0) + (tot.sold || 0);
        bag.internetLeads = (bag.internetLeads || 0) + (net.goodLeads || 0);
        bag.internetSold = (bag.internetSold || 0) + (net.sold || 0);
        if (numOrNull(net.contacted) !== null) {
          bag.contacted = (bag.contacted || 0) + net.contacted;
          bag.contactBase = (bag.contactBase || 0) + (numOrNull(net.contactBase) !== null ? net.contactBase : (net.goodLeads || 0));
          bag.contactAppts = (bag.contactAppts || 0) + (numOrNull(net.contactAppts) !== null ? net.contactAppts : (net.apptsSet || 0));
        }
        bag.apptsSet = (bag.apptsSet || 0) + (net.apptsSet || 0);
      }
    }
    var out = [];
    for (var k in buckets) {
      if (!Object.prototype.hasOwnProperty.call(buckets, k)) continue;
      var b = buckets[k];
      // appts behind the rate: with contacts reported, only the appts of the stores that
      // report contacts; with none (Focus), every appt over internet leads
      var apptNum = numOrNull(b.contacted) !== null
        ? (numOrNull(b.contactAppts) !== null ? b.contactAppts : (b.apptsSet || 0))
        : (b.apptsSet || 0);
      out.push({
        date: k,
        internetLeads: b.internetLeads || 0,
        sold: b.sold || 0,
        internetSold: b.internetSold || 0,
        contacted: numOrNull(b.contacted) !== null ? b.contacted : null,
        contactBase: numOrNull(b.contacted) !== null ? (numOrNull(b.contactBase) !== null ? b.contactBase : (b.internetLeads || 0)) : null,
        apptsSet: b.apptsSet || 0,
        engagementPct: numOrNull(b.contacted) !== null ? rate(b.contacted, numOrNull(b.contactBase) !== null ? b.contactBase : b.internetLeads) : null,
        // no contacts reported (Focus): appts set of internet leads instead, per Scott
        apptNum: apptNum,
        apptSetPct: numOrNull(b.contacted) !== null ? rate(apptNum, b.contacted) : rate(apptNum, b.internetLeads),
        apptBase: numOrNull(b.contacted) !== null ? b.contacted : (b.internetLeads || 0),
        apptBaseLabel: numOrNull(b.contacted) !== null ? "appts of contacted" : "appts of internet leads",
        closingPct: rate(b.internetSold, b.internetLeads)
      });
    }
    out.sort(function (a, b2) { return dayNum(a.date) - dayNum(b2.date); });
    return out;
  }

  function integrations() {
    return ((state.data && state.data.integrations) || []).slice();
  }

  function matador(storeId) {
    return storeId ? matadorFor(storeId) : ((state.data && state.data.matador) || []).slice();
  }

  function covideo(storeId) {
    return storeId ? covideoFor(storeId) : ((state.data && state.data.covideo) || []).slice();
  }

  function generatedAt() { return (state.data && state.data.generatedAt) || null; }

  function dataAvailable() {
    return !!(state.stores.length && state.latestAsOf);
  }

  function warnings() { return state.warnings.slice(); }

  /* ------------------------------------------------------------------ *
   * export
   * ------------------------------------------------------------------ */

  var Core = {
    version: VERSION,

    // lifecycle
    init: init,
    get data() { return state.data; },

    // timeframe
    timeframes: timeframes,
    timeframeLabel: timeframeLabel,
    resolveRange: resolveRange,
    compareRange: compareRange,
    anchorDate: anchorDate,
    setAnchor: setAnchor,

    // metrics
    storeMetrics: storeMetrics,
    allStoresMetrics: allStoresMetrics,
    reps: reps,
    repTotals: repTotals,
    matadorUnmatched: matadorUnmatched,
    compare: compare,
    emptyMetrics: emptyMetrics,
    EMPTY_METRICS: EMPTY_METRICS,

    // pace & colors
    pace: pace,
    paceRatio: paceRatio,
    storePace: storePace,
    networkDays: networkDays,
    rate: rate,
    colorFor: colorFor,

    // settings
    settings: settings,
    saveSettings: saveSettings,
    setSetting: setSetting,
    setSalesGoal: setSalesGoal,
    getRepSalesGoal: getRepSalesGoal,
    setRepSalesGoal: setRepSalesGoal,
    setRepGoal: setRepGoal,
    getSalesGoal: getSalesGoal,
    setTimeframe: setTimeframe,
    resetSettings: resetSettings,
    STORAGE_KEY: STORAGE_KEY,
    DEFAULT_SETTINGS: DEFAULT_SETTINGS,

    // data accessors
    stores: stores,
    groups: groups,
    groupById: groupById,
    sumReps: sumReps,
    store: store,
    coverage: coverage,
    dailyDeltas: dailyDeltas,
    trendSeries: trendSeries,
    integrations: integrations,
    matador: matador,
    covideo: covideo,
    repGoals: repGoalsFor,
    repGoalTotal: repGoalTotal,
    salesGoalSource: salesGoalSource,
    generatedAt: generatedAt,
    dataAvailable: dataAvailable,
    warnings: warnings,

    // lead types
    DISPLAY_LEAD_TYPES: DISPLAY_LEAD_TYPES,
    HIDDEN_LEAD_TYPES: HIDDEN_LEAD_TYPES,
    isDisplayLeadType: isDisplayLeadType,
    normLeadType: normLeadType,

    // date utilities (shared with pages.js so formatting stays consistent)
    parseDate: parseDate,
    iso: iso,
    addDays: addDays,
    addMonths: addMonths,
    monthStart: monthStart,
    monthEnd: monthEnd,
    monthKey: monthKey,
    daysInMonth: daysInMonth,
    formatDate: formatDate,
    formatRange: formatRange,
    dayNum: dayNum,

    // numeric helpers
    numOrNull: numOrNull,
    _internal: { state: state, aggregate: aggregate, diffPathMaps: diffPathMaps, finalizeMetrics: finalizeMetrics }
  };

  global.Core = Core;

  // Auto-init when data.js was loaded first; harmless otherwise (app.js can re-init).
  if (global.DASH_DATA) {
    try { init(global.DASH_DATA); } catch (e) {
      state.warnings.push('auto-init failed: ' + (e && e.message));
    }
  }

}(typeof window !== 'undefined' ? window : this));
