/* assets/pages.js — The Internet Coaches Dashboard
 *
 * RENDERING ONLY. Every number on screen comes from window.Core (or is a raw
 * count Core handed back). This file never averages, sums, divides or clamps a
 * metric on its own — where a number is not available it renders "—" with a
 * title explaining why.
 *
 * Exposes: window.Pages = { overview, stores, storeDetail, activity, internet, sources }
 * Each function returns an HTML string to be dropped into #view.
 */
(function (global) {
  "use strict";

  /* ---------------------------------------------------------------- utils */

  function C() {
    var c = global.Core;
    if (!c) throw new Error("Core is not loaded — assets/core.js must run before pages.js");
    return c;
  }
  function DATA() { return global.DASH_DATA || {}; }
  function STORES() { return DATA().stores || []; }
  function storeById(id) {
    var list = STORES();
    for (var i = 0; i < list.length; i++) if (String(list[i].id) === String(id)) return list[i];
    return null;
  }
  /* Activity and Internet render one section per store; pass a storeId to scope
     them to a single store for its detail page. */
  /* Owner scope: when the app is opened through a dealer-group link
     (#/group/<id>/…) every store link stays inside that group, so an owner
     shared that URL only ever navigates their own rooftops. */
  var SCOPE = null;
  function setScope(groupId) { SCOPE = groupId || null; }
  function scopeGroup() {
    if (!SCOPE) return null;
    try { return C().groupById ? C().groupById(SCOPE) : null; } catch (e) { return null; }
  }
  function storeHref(storeId, suffix) {
    return (SCOPE ? "#/group/" + encodeURIComponent(SCOPE) + "/store/" : "#/store/") +
      encodeURIComponent(storeId) + (suffix || "");
  }

  /* ---- store segments ------------------------------------------------------
     Some stores report one KPI file per department (Bay Ridge Auto Group:
     Mazda, VW, Used). Each file is a child store; the parent shows them as
     tabs and never as a total, because the slices are not known to add up. */
  function kidsOf(store) {
    if (!store) return [];
    var order = store.segments || [];
    return STORES().filter(function (s) { return s.parent === store.id; }).sort(function (a, b) {
      return order.indexOf(a.segment) - order.indexOf(b.segment);
    });
  }
  function parentIdOf(storeId) { var s = storeById(storeId); return s && s.parent ? s.parent : null; }
  function pickedKid(store, range) {
    var kids = kidsOf(store);
    if (!kids.length) return null;
    var want = null;
    try { want = global.localStorage.getItem("icdash.seg." + store.id); } catch (e) { want = null; }
    for (var i = 0; i < kids.length; i++) if (kids[i].id === want) return kids[i];
    for (var j = 0; j < kids.length; j++) { try { if (hasData(storeMetrics(kids[j].id, range))) return kids[j]; } catch (e2) { /* next */ } }
    return kids[0];
  }
  /* the store whose numbers stand for `store`: itself, or its selected tab */
  function dataStore(store, range) { return pickedKid(store, range) || store; }
  function familyHasData(store, range) {
    var kids = kidsOf(store);
    if (!kids.length) { try { return hasData(storeMetrics(store.id, range)); } catch (e) { return false; } }
    return kids.some(function (k) { try { return hasData(storeMetrics(k.id, range)); } catch (e) { return false; } });
  }
  function setRepGoal(el) {
    C().setRepGoal(el.getAttribute("data-store"), el.getAttribute("data-rep"), el.value === "" ? null : el.value);
    if (global.App && global.App.render) global.App.render();
  }

  function setSegment(parentId, kidId) {
    try { global.localStorage.setItem("icdash.seg." + parentId, kidId); } catch (e) { /* private mode */ }
    if (global.App && global.App.render) global.App.render();
  }
  /* mode "card": buttons that swap the card's numbers in place;
     mode "page": links between the departments' own pages */
  function segBar(parent, activeId, mode) {
    var kids = kidsOf(parent);
    var bySeg = {};
    kids.forEach(function (k) { bySeg[k.segment] = k; });
    var names = (parent.segments && parent.segments.length) ? parent.segments : kids.map(function (k) { return k.segment; });
    return '<div class="segbar" role="tablist" aria-label="' + esc(parent.name) + ' departments">' + names.map(function (n) {
      var k = bySeg[n];
      if (!k) return '<span class="seg-tab off" title="No ' + esc(n) + ' report has been received yet">' + esc(n) + "</span>";
      var on = k.id === activeId;
      var pick = "Pages.setSegment('" + esc(parent.id) + "','" + esc(k.id) + "')";
      if (mode === "page") {
        return '<a class="seg-tab' + (on ? " on" : "") + '" role="tab" aria-selected="' + on + '" href="' + esc(storeHref(k.id)) + '" onclick="' + pick + '">' + esc(n) + "</a>";
      }
      return '<button type="button" class="seg-tab' + (on ? " on" : "") + '" role="tab" aria-selected="' + on + '" onclick="' + pick + '">' + esc(n) + "</button>";
    }).join("") + "</div>";
  }

  function scopedStores(storeId) {
    if (!storeId) return STORES();
    var s = storeById(storeId);
    return s ? [s] : [];
  }

  function esc(s) {
    if (s === null || s === undefined) return "";
    return String(s)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }

  var DASH = "—";

  /* "—" plus the reason it is not a number. */
  function na(reason) {
    return '<span class="na" title="' + esc(reason || "No data available") + '">' + DASH + "</span>";
  }

  function isNum(v) { return typeof v === "number" && isFinite(v); }

  /* Appointment rate shown on cards, tables and status checks: appts set of contacted
     leads. Stores whose CRM reports no contacts at all (Reynolds Focus: contacted is
     null) use appts set of internet good leads instead, per Scott (2026-11-30). */
  function apptByLeads(m) { return !!m && !isNum(m.apptSetOfContactedPct) && m.contacted == null && isNum(m.apptSetPct); }
  function apptRate(m) {
    if (!m) return null;
    if (isNum(m.apptSetOfContactedPct)) return m.apptSetOfContactedPct;
    return apptByLeads(m) ? m.apptSetPct : null;
  }
  function apptRateLabel(m) { return apptByLeads(m) ? "Appts set of internet leads %" : "Appts set of contacted %"; }

  /* Everything displays as a whole number (client's call). Split deals make some
     counts fractional (7.5 units) — the display rounds, and the exact value is
     preserved in the hover title wherever it differs. */
  function fmtN(v) {
    if (!isNum(v)) return null;
    var rounded = Math.round(v);
    try { return rounded.toLocaleString(undefined, { maximumFractionDigits: 0 }); } catch (e) { return String(rounded); }
  }
  function exactNote(v) {
    return (isNum(v) && Math.round(v) !== v) ? "Exact: " + v : "";
  }

  /* Percentages arrive from Core as fractions (0.79 → 79%). Never clamped:
     Appts set of contacted legitimately exceeds 100%. */
  function fmtPct(v, digits) {
    if (!isNum(v)) return null;
    var d = (digits === undefined) ? 0 : digits;
    return (v * 100).toFixed(d) + "%";
  }

  function num(v, reason) {
    var s = fmtN(v);
    if (s === null) return na(reason);
    var ex = exactNote(v);
    return ex ? '<span title="' + esc(ex) + '">' + esc(s) + "</span>" : esc(s);
  }
  function pct(v, reason) { var s = fmtPct(v); return s === null ? na(reason) : esc(s); }

  /* Numeric <td>. cls is the conditional color class from Core.colorFor(). */
  function td(html, cls, title) {
    return '<td class="num' + (cls ? " " + esc(cls) : "") + '"' +
      (title ? ' title="' + esc(title) + '"' : "") + ">" + html + "</td>";
  }

  /* ---------------------------------------------- targets & color classes */

  /* Core.settings owns the targets. Accept either fraction (0.8) or percent
     (80) form so a settings mismatch can't flip every cell to red. */
  function targetOf(key, fallback) {
    var s = (global.Core && C().settings) || {};
    var v = s[key];
    if (!isNum(v)) v = fallback;
    return v > 1 ? v / 100 : v;
  }
  function engagementTarget() { return targetOf("engagementTarget", 0.8); }
  function apptTarget() { return targetOf("apptTarget", 0.4); }
  /* nullable goals: no default, color only when the manager sets one */
  function nullableTarget(key) {
    var v = ((global.Core && C().settings) || {})[key];
    if (!isNum(v) || v <= 0) return null;
    return v > 1 ? v / 100 : v;
  }
  function closingTarget() { return nullableTarget("closingTarget"); }
  function shownTarget() { return nullableTarget("shownTarget"); }

  /* Delegates to Core.colorFor — the banding lives there, not here. */
  function colorFor(actual, target) {
    if (!isNum(actual) || !isNum(target) || target === 0) return "none";
    var c = C();
    if (typeof c.colorFor !== "function") return "none";
    return c.colorFor(actual, target) || "none";
  }

  /* --------------------------------------------------------- range helpers */

  function rangeLabel(range) {
    return (range && (range.label || (range.start && range.end && range.start + " → " + range.end))) || "selected range";
  }

  /* What to call the selected period and its comparison. "MTD / Prev MTD" is
     only true for the month preset; any other range says its dates, so a
     custom June never reads as "month to date". */
  function periodLabels(range) {
    if (!range || range.id === "month") return { cur: "MTD", prev: "Prev MTD" };
    return {
      cur: range.dateLabel || rangeLabel(range),
      prev: range.compareDateLabel || range.compareLabel || "prior period"
    };
  }

  function compareRange(range) {
    if (!range || !range.compareStart || !range.compareEnd) return null;
    return {
      start: range.compareStart,
      end: range.compareEnd,
      label: range.compareLabel || "prior period"
    };
  }

  function storeMetrics(storeId, range) {
    try { return C().storeMetrics(storeId, range) || null; } catch (e) { return null; }
  }

  function hasData(sm) {
    if (!sm || !sm.total) return false;
    var cov = sm.coverage;
    if (cov) {
      if (cov.hasData === false) return false;
      if (Array.isArray(cov.runDates) && cov.runDates.length === 0) return false;
      if (Array.isArray(cov.snapshots) && cov.snapshots.length === 0) return false;
      if (isNum(cov.count) && cov.count === 0) return false;
    }
    return true;
  }

  function noCoverageReason(range) {
    return "No report snapshot covers " + rangeLabel(range) + " for this store.";
  }

  var MONTH_NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

  function prettyMonth(key) {
    var m = /^(\d{4})-(\d{2})$/.exec(String(key || ""));
    if (!m) return String(key || "");
    return MONTH_NAMES[Number(m[2]) - 1] + " " + m[1];
  }

  /* An empty store card is useless if it only says "no data". Say which months the
     store DOES have, so the reader knows to change the timeframe rather than
     assuming the store is dead or that we simply failed to load it. */
  /* Split a store list into the ones with data in this range and the ones without.
     Stores without data are dropped from the UI, but they are still counted and
     named so a client that quietly stopped reporting cannot vanish unnoticed. */
  function withData(list, range) {
    var kept = [], missing = [];
    for (var i = 0; i < list.length; i++) {
      if (familyHasData(list[i], range)) kept.push(list[i]);
      else missing.push(list[i]);
    }
    return { list: kept, missing: missing };
  }

  /* Stores with no data are simply absent — no count, no note. Which stores are
     missing which scheduled reports is tracked in the README instead. */

  function whereDataIs(storeId, range, sm) {
    // Core already works out WHY there is nothing (no KPI report at all vs. reports
    // that miss this range); repeating a months-only hint over the top of it
    // produced nonsense like "only has Jul 2026" while viewing Jul 2026.
    var reason = (sm && sm.coverage && sm.coverage.reason) || null;
    var months = [];
    try {
      var cov = C().coverage(storeId);
      // these cards show KPI figures, so it is the KPI months that matter
      months = (cov && cov.byKind && cov.byKind.kpi && cov.byKind.kpi.months) ||
               (cov && cov.months) || [];
    } catch (e) { months = []; }

    var hint = "";
    if (months.length) {
      var pretty = months.map(prettyMonth);
      var list = pretty.length === 1
        ? pretty[0]
        : pretty.slice(0, -1).join(", ") + " and " + pretty[pretty.length - 1];
      hint = " KPI reports so far cover " + list + ".";
    }
    if (reason) return reason + hint;
    if (!months.length) return "No reports loaded for this store at all.";
    return "No reports in this range." + hint;
  }

  /* Two-letter monogram for a store's identity tile. First letter of the first
     word + first letter of the last word (parentheticals stripped), so sister
     rooftops stay distinct: Vern Eide Acura → VA, Vern Eide Honda → VH,
     Vern Eide Mitsubishi → VM — where first-two-words would make them all "VE". */
  function monogramFor(name) {
    var words = String(name || "").replace(/\([^)]*\)/g, " ").split(/\s+/).filter(Boolean);
    if (!words.length) return "?";
    if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
    return (words[0].charAt(0) + words[words.length - 1].charAt(0)).toUpperCase();
  }

  function monogram(name, large) {
    return '<span class="store-mono' + (large ? " lg" : "") + '" aria-hidden="true">' +
      esc(monogramFor(name)) + "</span>";
  }

  function coverageAsOf(sm) {
    var cov = sm && sm.coverage;
    if (!cov) return "";
    // range coverage carries lastDate; the declared per-store coverage lastRun
    var last = cov.lastDate || cov.lastRun ||
      (Array.isArray(cov.runDates) && cov.runDates.length ? cov.runDates[cov.runDates.length - 1] : null);
    return last ? "as of " + last : "";
  }

  /* ------------------------------------------------------------ lead types */

  /* Internet / Phone / Walk-in are the only lead types shown as rows.
     Referral & PreviousCustomer stay inside the TOTAL row (footnoted). */
  var DISPLAY_LEAD_TYPES = ["Internet", "Phone", "Walk-in"];

  function ltKey(s) { return String(s || "").toLowerCase().replace(/[^a-z]/g, ""); }

  function findLeadType(list, name) {
    var want = ltKey(name);
    var arr = list || [];
    for (var i = 0; i < arr.length; i++) {
      if (ltKey(arr[i].leadType) === want) return arr[i];
    }
    return null;
  }

  function metricsOf(entry) { return entry ? (entry.metrics || entry) : null; }

  /* ------------------------------------------------------------------ pace */

  /* Calendar bounds for the month the range ends in. This is date arithmetic,
     not metric arithmetic — Core.pace does the NETWORKDAYS work. */
  function monthBounds(dateStr) {
    var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(dateStr || ""));
    if (!m) return null;
    var lastDay = new Date(Date.UTC(Number(m[1]), Number(m[2]), 0)).getUTCDate();
    return {
      start: m[1] + "-" + m[2] + "-01",
      end: m[1] + "-" + m[2] + "-" + (lastDay < 10 ? "0" + lastDay : String(lastDay))
    };
  }

  function goalFor(storeId) {
    var s = (C().settings) || {};
    var goals = s.salesGoals || {};
    var g = goals[storeId];
    if (g === null || g === undefined || g === "" || !isFinite(Number(g))) return null;
    return Number(g);
  }

  function paceFor(storeId, range) {
    var goal = goalFor(storeId);
    if (goal === null) return { goal: null, pace: null, reason: "No sales goal set for this store — goals are not in the reports." };
    var c = C();
    // Prefer Core.storePace: it pro-rates the MONTHLY goal down to the workdays that
    // actually fall inside the selected range. Judging a single day against a whole
    // month's target would paint every store red.
    if (typeof c.storePace === "function") {
      try {
        var sp = c.storePace(storeId, range, null, goal);
        if (sp) return { goal: goal, pace: sp, reason: "" };
      } catch (e) { /* fall through to the month-scoped calculation */ }
    }
    var b = monthBounds(range && range.end);
    if (!b) return { goal: goal, pace: null, reason: "Pace needs a month end date; the selected range has none." };
    var settings = c.settings || {};
    try {
      var p = c.pace({
        goal: goal,
        asOf: range.end,
        monthStart: b.start,
        monthEnd: b.end,
        includeSaturday: settings.includeSaturday !== false
      });
      return { goal: goal, pace: p || null, reason: p ? "" : "Pace could not be computed for this range." };
    } catch (e) {
      return { goal: goal, pace: null, reason: "Pace could not be computed for this range." };
    }
  }

  function goalInput(storeId, storeName, goal) {
    return '<input class="goal-input" type="number" min="0" step="1" inputmode="numeric"' +
      ' data-goal-store="' + esc(storeId) + '"' +
      ' value="' + (goal === null ? "" : esc(String(goal))) + '"' +
      ' placeholder="' + DASH + '"' +
      ' aria-label="Monthly sales goal for ' + esc(storeName) + '">';
  }

  /* Column 8 of the stores table: the editable goal plus the pace read-out. */
  function paceCell(store, range, actualSold) {
    var pf = paceFor(store.id, range);
    var input = goalInput(store.id, store.name, pf.goal);
    if (pf.goal === null) {
      return '<td class="goal none">' + input +
        '<span class="pace none" title="' + esc(pf.reason) + '">no goal</span></td>';
    }
    if (!pf.pace) {
      return '<td class="goal none">' + input + na(pf.reason) + "</td>";
    }
    var p = pf.pace;
    var cls = colorFor(actualSold, p.expected);
    var expected = fmtN(p.expected);
    var bits = [];
    if (expected !== null) bits.push("expected " + expected);
    if (isNum(p.elapsed) && isNum(p.total)) bits.push(p.elapsed + " of " + p.total + " workdays");
    if (isNum(p.remaining)) bits.push(p.remaining + " left");
    var title = "Goal " + pf.goal + " units. " + bits.join(" · ") +
      ". Workdays counted Mon–" + ((C().settings || {}).includeSaturday !== false ? "Sat" : "Fri") +
      "; no holiday calendar.";
    return '<td class="goal ' + esc(cls) + '" title="' + esc(title) + '">' + input +
      '<span class="pace ' + esc(cls) + '">' +
      (expected === null ? na("Expected pace unavailable") : "vs " + esc(expected)) +
      "</span>" +
      '<span class="pace-sub">' + esc(bits.slice(1).join(" · ")) + "</span></td>";
  }

  function paceFootnote() {
    var sat = (C().settings || {}).includeSaturday !== false;
    return "Pace uses Excel NETWORKDAYS semantics over Mon–" + (sat ? "Sat (dealerships work Saturdays)" : "Fri") +
      ". There is no holiday calendar, so holidays count as working days.";
  }

  /* ---------------------------------------------------- rep-level activity */

  /* The rep-level (Summary Level 1 = User) report has no lead-type split, so
     "internet leads" / "internet sold" per rep only exist if Core supplies them. */
  function repInternet(rep, key) {
    if (!rep) return null;
    var v = rep[key];
    return isNum(v) ? v : null;
  }

  /* Team totals, if Core exposes them. Never summed here. */
  function repTotalsFor(storeId, range, reps) {
    var c = C();
    if (typeof c.repTotals === "function") {
      // repTotals always returns a filled bag (zeros for missing counts), so an
      // explicit hasData:false must fall through to "—" rather than print 0s.
      try {
        var t = c.repTotals(storeId, range);
        if (t && t.hasData !== false) return t;
      } catch (e) { /* fall through */ }
    }
    if (reps && reps.totals) return reps.totals;
    var arr = reps || [];
    for (var i = 0; i < arr.length; i++) {
      if (String(arr[i].name || "").trim().toUpperCase() === "TOTAL") return arr[i];
    }
    return null;
  }

  function isTotalRow(rep) { return String(rep && rep.name || "").trim().toUpperCase() === "TOTAL"; }

  /* Benchmark for the calls/emails/texts coloring: the store's own per-rep
     average, derived from Core's team totals via Core.rate(). If Core exposes
     no totals we color nothing rather than invent a target. */
  function activityBenchmarks(storeId, range, reps, people) {
    var c = C();
    if (typeof c.activityBenchmark === "function") {
      try { var b = c.activityBenchmark(storeId, range); if (b) return b; } catch (e) { /* fall through */ }
    }
    var totals = repTotalsFor(storeId, range, reps);
    if (!totals || !people.length) return null;
    var out = {};
    ["calls", "emails", "texts"].forEach(function (k) {
      out[k] = isNum(totals[k]) ? c.rate(totals[k], people.length) : null;
    });
    return out;
  }

  var NO_BENCHMARK = "No outbound-activity target is available — Core exposes no team totals for this range, so this cell is uncoloured.";

  function activityCell(value, bench, key) {
    var b = bench ? bench[key] : null;
    var cls = isNum(b) ? colorFor(value, b) : "none";
    var title = isNum(b)
      ? "Team average for this range: " + fmtN(b) + " per rep"
      : NO_BENCHMARK;
    return td(num(value, "Not reported"), cls, title);
  }

  /* ------------------------------------------------------------ fragments */

  function pageHead(title, sub, suffix) {
    return '<header class="page-head">' +
      "<h1>" + esc(title) + (suffix ? ' <span class="ttl-suffix">' + esc(suffix) + "</span>" : "") + "</h1>" +
      (sub ? '<p class="page-sub">' + esc(sub) + "</p>" : "") +
      "</header>";
  }

  /* Breadcrumb trail. Last entry is the current page: rendered as plain text with
     aria-current, not a link back to where the reader already is. */
  function breadcrumbs(trail) {
    var items = (trail || []).filter(Boolean).map(function (c, i, arr) {
      var last = i === arr.length - 1;
      var label = esc(c.label);
      return "<li>" + (last || !c.href
        ? '<span aria-current="page">' + label + "</span>"
        : '<a href="' + esc(c.href) + '">' + label + "</a>") + "</li>";
    });
    if (!items.length) return "";
    return '<nav class="crumbs" aria-label="Breadcrumb"><ol>' + items.join("") + "</ol></nav>";
  }

  function emptyState(title, msg) {
    return '<div class="empty"><strong>' + esc(title) + "</strong>" +
      (msg ? "<p>" + esc(msg) + "</p>" : "") + "</div>";
  }

  /* A range can be wider than the reports that cover it — "Last month" resolves to
   * Jun 1–30 while the exports stop at Jun 22. Presenting a partial period under a
   * full-period heading understates every count, so say it out loud rather than
   * leaving the reader to assume the month is complete. */
  function coverageBanner(range, storeIds) {
    // data alerts are for The Internet Coaches team (staff and admins), not for store clients
    var viewer = global.DASH_USER;
    if (viewer && !viewer.staff) return "";
    var c = C();
    var ids = storeIds && storeIds.length
      ? storeIds
      : (c.stores() || []).map(function (s) { return s.id; });
    var seen = {}, lines = [];
    for (var i = 0; i < ids.length; i++) {
      var sm;
      try { sm = c.storeMetrics(ids[i], range); } catch (e) { continue; }
      var cov = sm && sm.coverage;
      if (!cov || !cov.hasData || !cov.partial) continue;
      var name = (sm.storeName || ids[i]);
      var note = null;
      for (var m = 0; m < (cov.months || []).length; m++) {
        if (cov.months[m].partial && cov.months[m].note) { note = cov.months[m].note; break; }
      }
      if (!note) note = "Reports do not cover the whole of " + rangeLabel(range) + ".";
      var line = name + " — " + note;
      if (!seen[line]) { seen[line] = 1; lines.push(line); }
    }
    if (!lines.length) return "";
    /* A range that runs past today is simply a month still being reported; a
       range fully in the past with holes is missing data. Say which one it is. */
    var today = new Date(), pad = function (n) { return (n < 10 ? "0" : "") + n; };
    var todayIso = today.getFullYear() + "-" + pad(today.getMonth() + 1) + "-" + pad(today.getDate());
    var open = !!(range && range.end && String(range.end) > todayIso);
    var title = open ? "Alert: data in progress for " + rangeLabel(range)
                     : "Alert: incomplete data for " + rangeLabel(range);
    var why = open ? "This period has not ended yet. Totals cover the days reported so far."
                   : "Totals below cover only the days that were actually reported, so they understate the full period.";
    return '<details class="banner warn-banner alert-acc" role="status">' +
      '<summary><span class="alert-title">' + esc(title) + '</span>' +
      '<span class="alert-count">' + lines.length + (lines.length === 1 ? " store" : " stores") + "</span></summary>" +
      "<p>" + esc(why) + "</p>" +
      "<ul>" + lines.map(function (l) { return "<li>" + esc(l) + "</li>"; }).join("") + "</ul>" +
      "</details>";
  }

  /* Footnotes are switched off platform-wide at the client's request: the blocks of
     explanatory prose under every table were noise for people who already know the
     domain. The caveats they carried (Referral/PreviousCustomer folded into TOTAL,
     internet-scoped Contact/Appts, appts-set over 100%, DMS Sold == Total sold,
     browser-local goals, NETWORKDAYS pace) still live on the column-header title
     tooltips and in the README. Return the list again here to bring them back. */
  function footnotes(/* list */) {
    return "";
  }

  function tableWrap(inner, cls) {
    return '<div class="tblwrap"><table' + (cls ? ' class="' + esc(cls) + '"' : "") + ">" + inner + "</table></div>";
  }

  function errorPanel(e) {
    return '<section class="page"><div class="empty"><strong>This page could not be rendered.</strong><p>' +
      esc(e && e.message ? e.message : String(e)) + "</p></div></section>";
  }

  function guard(fn) {
    try { return fn(); } catch (e) { return errorPanel(e); }
  }

  /* ---------------------------------------------------- headline five tiles */

  /* The five headline metrics, in the order the client asked for:
     Good internet leads · Engagement % · Appts set of contacted % ·
     Solds · Internet closing rate. */
  /* cmp compares the all-lead-type TOTAL; netCmp compares the Internet slice.
   * They must not be interchanged — a tile's delta has to be drawn from the same
   * population as the number printed above it. */
  function headlineTiles(m, range, cmp, netCmp) {
    var c = C();
    // Core always hands back a filled metrics bag (counts coerced to 0), so the
    // container's hasData is the only honest "is there anything here" signal.
    var has = !!(m && m.hasData);
    var total = (has && m.total) || null;
    var net = (has && m.internet) || null;
    var noNet = "No internet lead rows in the reports for " + rangeLabel(range) + ".";
    var noTotal = "No store total row in the reports for " + rangeLabel(range) + ".";

    var engagement = net ? net.contactPct : null;
    var apptSet = apptRate(net);
    var closing = net ? c.rate(net.sold, net.goodLeads) : null;

    // Order per the client: closing rate before Solds. Subs are uppercase via
    // CSS; the goal is a badge so it stands out from descriptive text.
    var tiles = [
      {
        label: "Good Internet Leads",
        html: net ? num(net.goodLeads, noNet) : na(noNet),
        cls: "none",
        delta: netCmp ? deltaChip(netCmp, "goodLeads") : ""
      },
      {
        label: "Engagement %",
        html: net ? pct(engagement, "Internet Actual Contact % not reported for " + rangeLabel(range)) : na(noNet),
        cls: colorFor(engagement, engagementTarget()),
        subHtml: '<span class="goal-badge">Goal ' + esc(fmtPct(engagementTarget(), 0)) + "</span>"
      },
      {
        label: "Appts Set Of Contacted %",
        html: net ? pct(apptSet, "Appts Set of Contacted % not reported for " + rangeLabel(range)) : na(noNet),
        cls: colorFor(apptSet, apptTarget()),
        subHtml: '<span class="goal-badge">Goal ' + esc(fmtPct(apptTarget(), 0)) + "</span>"
      },
      {
        label: "Internet Closing Rate",
        html: net ? pct(closing, "Needs internet good leads and internet sold") : na(noNet),
        cls: colorFor(closing, closingTarget()),
        subHtml: closingTarget() ? '<span class="goal-badge">Goal ' + esc(fmtPct(closingTarget(), 0)) + "</span>" : esc("Internet Sold \u00f7 Internet Good Leads")
      },
      {
        label: "Total Solds",
        html: total ? num(total.sold, noTotal) : na(noTotal),
        cls: "none",
        sub: "All Lead Types",
        delta: cmp ? deltaChip(cmp, "sold") : ""
      }
    ];

    return '<div class="tiles">' + tiles.map(function (t) {
      var sub = t.subHtml || (t.sub ? esc(t.sub) : "");
      return '<div class="tile tone-' + esc(t.cls) + '">' +
        '<div class="tile-label">' + esc(t.label) + "</div>" +
        '<div class="tile-value ' + esc(t.cls) + '">' + t.html + "</div>" +
        (t.delta ? '<div class="tile-delta">' + t.delta + "</div>" : "") +
        (sub ? '<div class="tile-sub">' + sub + "</div>" : "") +
        "</div>";
    }).join("") + "</div>";
  }

  /* Percentage-POINT change chip, e.g. 62% now vs 66% Prev MTD → "-4 pts". */
  function ppChip(cur, pri, label) {
    if (!isNum(cur) || !isNum(pri)) return "";
    var d = Math.round((cur - pri) * 100);
    if (d === 0) return "";
    return ' <span class="delta ' + (d > 0 ? "up" : "down") + '" title="' +
      esc("Percentage points vs " + (label || "the comparison period") + " (was " + (fmtPct(pri) || "?") + ")") +
      '">' + esc((d > 0 ? "+" : "") + d + " pts") + "</span>";
  }

  /* Core.compare() supplies the delta; the sign/direction come from Core too. */
  function deltaChip(cmp, key, compareLabel) {
    if (!cmp || !cmp[key]) return "";
    var d = cmp[key];
    if (!isNum(d.delta) || d.delta === 0) return "";
    var dir = d.direction || (d.delta > 0 ? "up" : (d.delta < 0 ? "down" : "flat"));
    var s = fmtN(d.delta);
    var sign = d.delta > 0 ? "+" : "";
    return '<span class="delta ' + esc(dir) + '" title="Change vs ' + esc(compareLabel || "the comparison period") + '">' +
      esc(sign + s) + "</span>";
  }

  function comparison(storeId, range) {
    var cr = compareRange(range);
    if (!cr) return { prior: null, cmp: null, label: null };
    var pm = storeMetrics(storeId, cr);
    if (!hasData(pm)) return { prior: null, cmp: null, label: cr.label };
    var cur = storeMetrics(storeId, range);
    var cmp = null;
    try {
      if (hasData(cur) && typeof C().compare === "function") cmp = C().compare(cur.total, pm.total);
    } catch (e) { cmp = null; }
    return { prior: pm, cmp: cmp, label: cr.label };
  }

  /* ============================================================ 1. OVERVIEW */

  function overview(range) {
    return guard(function () {
      var c = C();
      var all = null;
      try { all = c.allStoresMetrics(range); } catch (e) { all = null; }
      var list = STORES().filter(function (s) { return !s.parent; });   // departments ride on their parent's card

      var head = pageHead("Overview", "All stores · " + rangeLabel(range));

      if (!list.length) {
        return '<section class="page" id="page-overview">' + head +
          emptyState("No stores loaded", "assets/data.js contains no stores.") + "</section>";
      }
      if (!withData(list, range).list.length) {
        return '<section class="page" id="page-overview">' + head +
          emptyState("No store has data for " + rangeLabel(range),
            "All " + list.length + " stores are missing reports for this range. Pick another timeframe.") +
          "</section>";
      }
      if (!all || !all.hasData) {
        return '<section class="page" id="page-overview">' + head +
          emptyState("No data for this range",
            "No report snapshot covers " + rangeLabel(range) + ". Pick another timeframe — nothing is shown as zero here.") +
          "</section>";
      }

      // A store with nothing to show in this range is left out entirely rather
      // than rendered as an empty card. withData() is shared with the table view
      // so the cards and the rows can never disagree about who is on the roster.
      var shown = withData(list, range);
      var cr = compareRange(range);
      var allPrior = null;
      if (cr) { try { allPrior = c.allStoresMetrics(cr); } catch (e) { allPrior = null; } }
      var cards = shown.list.map(function (s) { return storeCard(s, range, cr); }).join("");
      var isCards = storeView() === "cards";

      // The topbar breadcrumb carries the page identity, and the timeframe
      // control already spells out the dates — the stats band leads directly,
      // like the reference layout.
      var counts = { bad: 0, warn: 0, good: 0 };
      shown.list.forEach(function (s2) { var b = storeStatusFor(s2.id, range).band; if (counts[b] !== undefined) counts[b]++; });
      function chip(key, label, n) {
        return '<button type="button" class="st-chip' + (key === "all" ? " on" : "") + (key !== "all" ? " " + key : "") + '" data-status="' + key + '"' +
          ' onclick="Pages.filterStatus(this)">' + esc(label) + (n !== undefined ? ' <span class="st-n">' + n + "</span>" : "") + "</button>";
      }
      return '<section class="page dash" id="page-overview">' +
        '<div class="page-head dash-head"><div><p class="page-sub">Internet lead performance across all stores \u00b7 ' + esc(rangeLabel(range)) + "</p></div>" +
        '<div class="dash-actions"><button type="button" class="btn" onclick="window.print()">Export report</button></div></div>' +
        coverageBanner(range) +
        statsBand(all, range, allPrior) +
        '<div class="cards-toolbar stores-bar">' +
          '<h2 class="stores-title">Stores <span class="stores-count" id="stores-count">' + shown.list.length + " of " + list.length + "</span></h2>" +
          '<span class="st-chips" role="group" aria-label="Filter by status">' + chip("all", "All") + chip("bad", "Needs attention", counts.bad) + chip("warn", "Watch", counts.warn) + chip("good", "On track", counts.good) + "</span>" +
          '<span class="view-toggle" role="group" aria-label="View">' +
            '<button type="button" class="vt-btn' + (isCards ? " on" : "") + '" title="Card view"' +
              ' aria-pressed="' + (isCards ? "true" : "false") + '" onclick="Pages.setStoreView(\'cards\')">&#9638;</button>' +
            '<button type="button" class="vt-btn' + (!isCards ? " on" : "") + '" title="Table view"' +
              ' aria-pressed="' + (!isCards ? "true" : "false") + '" onclick="Pages.setStoreView(\'table\')">&#9776;</button>' +
          "</span>" +
        "</div>" +
        (isCards
          ? '<div class="store-cards">' + cards + "</div>"
          : storesTableBlock(range)) +
        (shown.missing.length ? '<p class="roster-note">' + shown.missing.length + " store" + (shown.missing.length === 1 ? " has" : "s have") + " no reports for " + esc(rangeLabel(range)) + " and " + (shown.missing.length === 1 ? "is" : "are") + " not listed.</p>" : "") +
        "</section>";
    });
  }

  /* status of one store for the current range (sidebar dots, filter chips) */
  function storeStatusFor(storeId, range) {
    try {
      var own = storeById(storeId);
      if (own) storeId = dataStore(own, range).id;
      var sm = storeMetrics(storeId, range);
      var cr = compareRange(range);
      var prior = cr ? storeMetrics(storeId, cr) : null;
      if (prior && !hasData(prior)) prior = null;
      return storeStatus(sm, prior, range);
    } catch (e) { return { band: "none", word: "", detail: "", checks: [], misses: 0 }; }
  }

  /* Reference-style store card: identity row (tile, name, CRM subline) with a
     performance pill, label/value body, and explicit actions. The pill is the
     engagement color band, spelled out — Good / Average / Needs attention —
     never an invented rating. */
  function storeCard(s, range, priorRange) {
    var c = C();
    var ds = dataStore(s, range);            // the selected department, for a store reported in slices
    var sm = storeMetrics(ds.id, range);
    var prior = priorRange ? storeMetrics(ds.id, priorRange) : null;
    if (prior && !hasData(prior)) prior = null;
    var href = storeHref(ds.id);
    var segs = ds !== s ? segBar(s, ds.id, "card") : "";
    var net = sm.internet || null;
    var eng = net ? net.contactPct : null;
    var ap = apptRate(net);
    var closing = net ? c.rate(net.sold, net.goodLeads) : null;
    var noNet = "No internet lead rows for " + rangeLabel(range);

    var st = storeStatus(sm, prior, range);
    /* The status is a button: the checks behind it open inside the card on a
       click or tap, so nobody has to find a browser tooltip. */
    var asOf = coverageAsOf(sm);
    var pill = st.band === "none" ? "" :
      '<button type="button" class="status-row ' + st.band + ' status-btn" aria-expanded="false" onclick="Pages.toggleStatus(this)"' +
      ' title="Show the checks behind this status"><span class="pill ' + st.band + '"><span class="dot" aria-hidden="true"></span>' + esc(st.word) + "</span>" +
      '<span class="status-meta" title="Data through ' + esc(asOf ? asOf.replace(/^as of /, "") : "") + '">' + (asOf ? esc(asOf.replace(/^as of /, "")) : "") + "</span></button>";
    var statusDetail = st.band === "none" ? "" :
      '<div class="status-detail" hidden><p class="status-why">' + esc(st.misses) + " of " + esc(st.checks.length) +
      " checks missed \u00b7 performance against goals and the same days last month, not a data problem</p><ul>" +
      st.checks.map(function (x) {
        return '<li class="' + (x.ok ? "ok" : "miss") + '"><span aria-hidden="true">' + (x.ok ? "\u2713" : "\u2717") + "</span> " + esc(x.label) + "</li>";
      }).join("") + "</ul></div>";

    var soldDelta = "";
    if (prior && sm.total && prior.total) {
      var scmp = null;
      try { scmp = c.compare(sm.total, prior.total); } catch (e) { scmp = null; }
      soldDelta = scmp ? deltaChip(scmp, "sold", periodLabels(range).prev) : "";
    }
    var netSoldDelta = "";
    if (prior && net && net.hasData !== false && prior.internet && prior.internet.hasData !== false) {
      var ncmp = null;
      try { ncmp = c.compare(net, prior.internet); } catch (e) { ncmp = null; }
      netSoldDelta = ncmp ? deltaChip(ncmp, "sold", periodLabels(range).prev) : "";
    }

    var sub = [s.crm].concat(s.tools || []).filter(Boolean).join(" · ");
    var rows = [
      { l: "Leads", v: net ? num(net.goodLeads, noNet) : na(noNet), cls: "none", t: "Good internet leads" },
      { l: "Engaged", v: net ? pct(eng, noNet) : na(noNet), cls: colorFor(eng, engagementTarget()), t: "Engagement %" },
      { l: "Appts", v: net ? pct(ap, noNet) : na(noNet), cls: colorFor(ap, apptTarget()), t: apptRateLabel(net) },
      { l: "Closing", v: net ? pct(closing, noNet) : na(noNet), cls: colorFor(closing, closingTarget()), t: "Internet closing %" },
      { l: "Inet Sold", v: net ? num(net.sold, noNet) + netSoldDelta : na(noNet), cls: "none", t: "Sold from internet leads" },
      { l: "Total Sold", v: num(sm.total ? sm.total.sold : null, "No store total row for " + rangeLabel(range)) + soldDelta, cls: "none", t: "Total sold, all lead sources" }
    ];

    // Momentum's Executive Snapshot splits every count into New and Used
    if (s.crm === "Momentum" && sm.byLeadType) {
      var nu = { "new": null, used: null };
      sm.byLeadType.forEach(function (lt) {
        (lt.byInventory || []).forEach(function (iv) {
          var k = String(iv.inventoryType || "").toLowerCase();
          if ((k === "new" || k === "used") && iv.metrics && isNum(iv.metrics.sold)) nu[k] = (nu[k] || 0) + iv.metrics.sold;
        });
      });
      if (nu["new"] !== null || nu.used !== null) {
        rows.push({ l: "New Sold", v: num(nu["new"], "Not reported"), cls: "none", t: "New vehicles sold, all lead sources" });
        rows.push({ l: "Used Sold", v: num(nu.used, "Not reported"), cls: "none", t: "Used vehicles sold, all lead sources" });
      }
    }

    return '<article class="store-card" data-store-name="' + esc(s.name.toLowerCase()) + '" data-status="' + esc(st.band) + '">' +
      '<div class="store-card-head">' + monogram(s.name) +
      '<span class="store-card-title"><span class="store-card-name">' + esc(s.name) + "</span>" +
      (sub ? '<span class="store-card-kicker">' + esc(sub) + "</span>" : "") +
      "</span></div>" + segs + pill + statusDetail +
      '<div class="store-card-stats">' + rows.map(function (st) {
        return '<div class="scs" title="' + esc(st.t || "") + '"><span class="scs-l">' + esc(st.l) + "</span>" +
          '<span class="scs-v ' + esc(st.cls) + '">' + st.v + "</span></div>";
      }).join("") + "</div>" +
      '<div class="store-card-actions">' +
        '<a class="btn" href="' + esc(href) + '">View store</a>' +
        '<a class="btn btn-accent" href="' + esc(storeHref(s.id)) + '/activity">Salesperson activity</a>' +
      "</div>" +
      "</article>";
  }

  /* Store health from FOUR checks, not one: Engagement vs its goal, Appts set
     vs its goal, Sold vs the same days last month, Internet closing vs the same
     days last month. 0 misses = On track, 1 = Watch, 2+ = Needs attention.
     Checks that cannot be evaluated (no prior report) are skipped, never
     counted as failures, and the pill tooltip itemises every check. */
  function storeStatus(sm, prior, range) {
    var PL = periodLabels(range);
    var c = C();
    var net = sm && sm.internet;
    var checks = [];
    var eng = net ? net.contactPct : null;
    if (isNum(eng)) checks.push({ ok: eng >= engagementTarget(),
      label: "Engagement " + fmtPct(eng) + " vs goal " + fmtPct(engagementTarget(), 0) });
    var ap = apptRate(net);
    if (isNum(ap)) checks.push({ ok: ap >= apptTarget(),
      label: "Appts set " + fmtPct(ap) + " vs goal " + fmtPct(apptTarget(), 0) });
    if (prior && prior.total && sm.total && isNum(sm.total.sold) && isNum(prior.total.sold)) {
      checks.push({ ok: sm.total.sold >= prior.total.sold,
        label: "Sold " + fmtN(sm.total.sold) + " vs " + fmtN(prior.total.sold) + " " + PL.prev });
    }
    var closing = net ? c.rate(net.sold, net.goodLeads) : null;
    var priorNet = prior && prior.internet;
    var priorClosing = priorNet ? c.rate(priorNet.sold, priorNet.goodLeads) : null;
    if (isNum(closing) && isNum(priorClosing)) {
      checks.push({ ok: closing >= priorClosing,
        label: "Internet closing " + fmtPct(closing) + " vs " + fmtPct(priorClosing) + " " + PL.prev });
    }
    if (!checks.length) return { band: "none", word: "", detail: "", checks: [], misses: 0 };
    var misses = checks.filter(function (x) { return !x.ok; }).length;
    var band = misses >= 2 ? "bad" : (misses === 1 ? "warn" : "good");
    var word = misses >= 2 ? "Needs attention" : (misses === 1 ? "Watch" : "On track");
    var detail = checks.map(function (x) { return (x.ok ? "\u2713 " : "\u2717 ") + x.label; }).join("  \u00b7  ") +
      "  \u2014  " + misses + " of " + checks.length + " checks missed";
    return { band: band, word: word, detail: detail, checks: checks, misses: misses };
  }

  function toggleStatus(btn) {
    var card = btn.closest ? btn.closest(".store-card") : null;
    var box = card ? card.querySelector(".status-detail") : null;
    if (!box) return;
    var open = btn.getAttribute("aria-expanded") === "true";
    btn.setAttribute("aria-expanded", open ? "false" : "true");
    box.hidden = open;
  }

  /* Dealer-group dashboard: the overview, scoped to one group's stores. */
  function groupPage(groupId, range) {
    return guard(function () {
      var c = C();
      var g = c.groupById(groupId);
      if (!g) {
        return '<section class="page">' + pageHead("Group not found") +
          emptyState("Unknown group", 'No dealer group "' + groupId + '" is loaded.') + "</section>";
      }
      var members = STORES().filter(function (s) { return g.storeIds.indexOf(s.id) !== -1 && !s.parent; });
      var shown = withData(members, range);
      var head = '<a class="backlink back-pill" href="#/overview">&larr; Back to dashboard</a>' +
        pageHead(g.name, shown.list.length + " of " + members.length + " stores reporting \u00b7 " + rangeLabel(range));
      if (!shown.list.length) {
        return '<section class="page" id="page-group">' + head +
          emptyState("No data for this range", "No " + g.name + " store has reports covering " + rangeLabel(range) + ".") +
          "</section>";
      }
      var all = null, allPrior = null;
      try { all = c.allStoresMetrics(range, g.storeIds); } catch (e) { all = null; }
      var cr = compareRange(range);
      if (cr) { try { allPrior = c.allStoresMetrics(cr, g.storeIds); } catch (e) { allPrior = null; } }
      var cards = shown.list.map(function (s) { return storeCard(s, range, cr); }).join("");
      return '<section class="page" id="page-group">' + head + coverageBanner(range, g.storeIds) +
        (all && all.hasData ? statsBand(all, range, allPrior) : "") +
        '<div class="store-cards">' + cards + "</div>" +
        "</section>";
    });
  }

  /* One stat card with divided columns, like the reference's summary band.
     prior (same roll-up over the comparison range) adds a red/green delta light
     on Internet Solds and Total Solds — sold up vs the same days last month reads
     green, down reads red. */
  function statsBand(all, range, prior) {
    var c = C();
    var net = all.internet || null;
    var total = all.total || null;
    var noNet = "No internet lead rows in the reports for " + rangeLabel(range) + ".";
    var eng = net ? net.contactPct : null;
    var ap = apptRate(net);
    var closing = net ? c.rate(net.sold, net.goodLeads) : null;
    var soldDelta = "";
    if (prior && prior.hasData && total && prior.total) {
      var cmp = null;
      try { cmp = c.compare(total, prior.total); } catch (e) { cmp = null; }
      soldDelta = cmp ? deltaChip(cmp, "sold", periodLabels(range).prev) : "";
    }
    var pNet = prior && prior.hasData ? prior.internet : null;
    var netSoldDelta = "";
    if (net && net.hasData !== false && pNet && pNet.hasData !== false) {
      var ncmp = null;
      try { ncmp = c.compare(net, pNet); } catch (e) { ncmp = null; }
      netSoldDelta = ncmp ? deltaChip(ncmp, "sold", periodLabels(range).prev) : "";
    }
    function goalWord(cls) {
      return cls === "good" ? "At goal \u2191" : cls === "warn" ? "Near goal \u2192" : cls === "bad" ? "Below goal \u2193" : "";
    }
    function vsPrev(cur, prev, isPct) {
      if (!isNum(cur) || !isNum(prev)) return "";
      var d = isPct ? Math.round((cur - prev) * 100) : Math.round(cur - prev);
      if (d === 0) return '<span class="sb-sub">Flat vs previous period</span>';
      return '<span class="sb-chip ' + (d > 0 ? "up" : "down") + '">' + (d > 0 ? "+" : "") + d + (isPct ? " pts" : "") + "</span>" +
        '<span class="sb-sub">vs previous period</span>';
    }
    var leadsDelta = vsPrev(net ? net.goodLeads : null, pNet ? pNet.goodLeads : null, false);
    var closeDelta = vsPrev(closing, pNet ? c.rate(pNet.sold, pNet.goodLeads) : null, true);
    var cells = [
      { v: net ? num(net.goodLeads, noNet) : na(noNet), l: "Good Internet Leads", cls: "none", hero: true, sub: leadsDelta },
      { v: net ? pct(eng, noNet) : na(noNet), l: "Engagement", goal: engagementTarget(), cls: colorFor(eng, engagementTarget()) },
      { v: net ? pct(ap, noNet) : na(noNet), l: "Appts Set of Contacted", goal: apptTarget(), cls: colorFor(ap, apptTarget()) },
      { v: net ? pct(closing, noNet) : na(noNet), l: "Internet Closing Rate", goal: closingTarget(), cls: colorFor(closing, closingTarget()), sub: closeDelta },
      { v: net ? num(net.sold, noNet) : na(noNet), l: "Internet Solds", cls: "none",
        sub: (netSoldDelta ? netSoldDelta + " " : "") + '<span class="sb-sub">Internet leads only</span>' },
      { v: (total ? num(total.sold, "No totals") : na("No totals")), l: "Total Solds", cls: "none",
        sub: (soldDelta ? soldDelta + " " : "") + '<span class="sb-sub">All lead types</span>' }
    ];
    return '<div class="statsband">' + cells.map(function (x) {
      var sub = x.sub || "";
      if (!sub && x.goal) sub = '<span class="goal-badge">Goal ' + esc(fmtPct(x.goal, 0)) + "</span>" + (goalWord(x.cls) ? '<span class="sb-sub">' + goalWord(x.cls) + "</span>" : "");
      else if (x.goal) sub = '<span class="goal-badge">Goal ' + esc(fmtPct(x.goal, 0)) + "</span>" + sub;
      return '<div class="sb-cell' + (x.hero ? " sb-hero" : "") + '">' +
        '<div class="sb-top"><span class="sb-l">' + esc(x.l) + '</span><span class="sb-arrow" aria-hidden="true">\u2197</span></div>' +
        '<span class="sb-v ' + esc(x.cls) + '">' + x.v + "</span>" +
        '<div class="sb-foot">' + sub + "</div></div>";
    }).join("") + "</div>";
  }

  /* cards ⇄ table view for the store roster, persisted per browser */
  var VIEW_KEY = "icdash.storeView";
  function storeView() {
    try { return global.localStorage.getItem(VIEW_KEY) === "table" ? "table" : "cards"; }
    catch (e) { return "cards"; }
  }
  function setStoreView(v) {
    try { global.localStorage.setItem(VIEW_KEY, v === "table" ? "table" : "cards"); } catch (e) { /* private mode */ }
    if (global.App && global.App.render) global.App.render();
  }

  /* Client-side name filter over whichever roster view is on screen. */
  var STATUS_FILTER = "all";
  function filterStores(q) {
    q = String(q || "").trim().toLowerCase();
    if (q && !document.querySelector(".store-card[data-store-name], .stores-tbl") && global.location) {
      global.location.hash = "#/overview";
      setTimeout(function () { filterStores(q); var b = document.getElementById("store-search"); if (b) { b.value = q; b.focus(); } }, 60);
      return;
    }
    var cards = document.querySelectorAll(".store-card[data-store-name]");
    var shown = 0;
    for (var i = 0; i < cards.length; i++) {
      var hideName = q !== "" && cards[i].getAttribute("data-store-name").indexOf(q) === -1;
      var hideStatus = STATUS_FILTER !== "all" && cards[i].getAttribute("data-status") !== STATUS_FILTER;
      cards[i].hidden = hideName || hideStatus;
      if (!cards[i].hidden) shown++;
    }
    var rows = document.querySelectorAll(".stores-tbl tbody tr");
    for (var j = 0; j < rows.length; j++) {
      var cell = rows[j].querySelector("td.name");
      rows[j].hidden = q !== "" && cell && cell.textContent.toLowerCase().indexOf(q) === -1;
    }
    var count = document.getElementById("stores-count");
    if (count && cards.length) count.textContent = shown + " of " + count.textContent.split(" of ").pop();
  }
  function filterStatus(btn) {
    STATUS_FILTER = btn.getAttribute("data-status") || "all";
    var chips = document.querySelectorAll(".st-chip");
    for (var i = 0; i < chips.length; i++) chips[i].classList.toggle("on", chips[i] === btn);
    var q = document.getElementById("store-search");
    filterStores(q ? q.value : "");
  }

  /* ============================================================== 2. STORES */

  /* Column order is dictated by the client and must not change:
     1 Total opportunities · 2 Good leads (internet) · 3 Engagement % ·
     4 Appts set of contacted % · 5 Internet sold closing % · 6 Total sold ·
     7 DMS Sold · 8 Sales goal + pace */
  /* The store table lives on the Overview (the main dashboard) — extracted so the
     standalone #/stores route and the Overview render exactly the same thing. */
  function storesTableBlock(range) {
      var c = C();
      var all = STORES();
      if (!all.length) return emptyState("No stores loaded", "assets/data.js contains no stores.");
      var split = withData(all, range);
      var list = split.list;
      if (!list.length) {
        return emptyState("No store has data for " + rangeLabel(range),
          "All " + all.length + " stores are missing reports for this range. Pick another timeframe.");
      }

      var header =
        "<thead><tr>" +
        "<th>Store</th>" +
        '<th class="num" title="Good Leads, all lead types (store TOTAL row)">Total opportunities</th>' +
        '<th class="num" title="Good Leads where Lead Type = Internet">Good leads — internet</th>' +
        '<th class="num" title="Internet Actual Contact % · target ' + esc(fmtPct(engagementTarget(), 0)) + '">Engagement %</th>' +
        '<th class="num" title="Appts set ÷ contacted (internet) · target ' + esc(fmtPct(apptTarget(), 0)) + ' ">Appts set of contacted %</th>' +
        '<th class="num" title="Internet Sold in Time Frame ÷ internet Good Leads">Internet sold closing %</th>' +
        '<th class="num" title="Sold in Time Frame for the selected timeframe, all lead types — includes Referral &amp; PreviousCustomer. This is the DMS sold figure; no separate DMS feed exists, so it is not shown twice.">Total sold (DMS)</th>' +
        '<th class="num" title="Monthly unit goal (user-set, stored locally) and pace against it">Sales goal + pace</th>' +
        "</tr></thead>";

      var rows = list.map(function (s) {
        var href = storeHref(s.id);
        var linkAttrs = ' class="rowlink" tabindex="0" role="link" data-href="' + esc(href) + '"' +
          " onclick=\"location.hash=this.getAttribute('data-href')\"" +
          " onkeydown=\"if(event.key==='Enter'){location.hash=this.getAttribute('data-href')}\"";
        var nameCell = '<td class="name"><a href="' + esc(href) + '">' + esc(s.name) + "</a>" +
          (s.crm ? '<span class="chip crm">' + esc(s.crm) + "</span>" : "") + "</td>";

        var sm = storeMetrics(s.id, range);
        var t = sm.total || {};
        var net = sm.internet || null;
        var noNet = "No internet lead rows for " + rangeLabel(range);
        var eng = net ? net.contactPct : null;
        var ap = apptRate(net);
        var closing = net ? c.rate(net.sold, net.goodLeads) : null;

        return "<tr" + linkAttrs + ">" + nameCell +
          td(num(t.goodLeads, "No TOTAL row for " + rangeLabel(range))) +
          td(net ? num(net.goodLeads, noNet) : na(noNet)) +
          td(net ? pct(eng, noNet) : na(noNet), colorFor(eng, engagementTarget()),
            "Target " + fmtPct(engagementTarget(), 0)) +
          td(net ? pct(ap, noNet) : na(noNet), colorFor(ap, apptTarget()),
            "Target " + fmtPct(apptTarget(), 0)) +
          td(net ? pct(closing, noNet) : na(noNet)) +
          td(num(t.sold, "No TOTAL row for " + rangeLabel(range)), "",
            "Sold in Time Frame for " + rangeLabel(range) + ", all lead types.") +
          paceCell(s, range, isNum(t.sold) ? t.sold : null) +
          "</tr>";
      }).join("");

      // The caveats these used to spell out (DMS Sold == Total sold, goals are
      // browser-local, NETWORKDAYS/no-holiday pace) live on the column headers'
      // title tooltips and in the README, so nothing was lost by removing them.
      return tableWrap(header + "<tbody>" + rows + "</tbody>", "stores-tbl");
  }

  function storesPage(range) {
    return guard(function () {
      return '<section class="page" id="page-stores">' +
        pageHead("Stores", rangeLabel(range)) + coverageBanner(range) +
        storesTableBlock(range) + "</section>";
    });
  }

  /* ======================================================== 3. STORE DETAIL */

  /* Tabs belong to a store, not to the whole app: at the top level the reader has
     one dashboard, and only once they've picked a store does "activity" or
     "internet performance" mean anything specific. */
  var STORE_TABS = [
    { id: "performance", label: "Performance", suffix: "" },
    { id: "activity", label: "Salesperson Activity", suffix: "/activity" },
    { id: "internet", label: "Internet Performance", suffix: "/internet" }
  ];

  function storeTabs(storeId, active) {
    var base = storeHref(storeId);
    // salesperson reports are filed under the parent, not under one department
    var actBase = parentIdOf(storeId) ? storeHref(parentIdOf(storeId)) : base;
    return '<nav class="subnav" aria-label="Store sections">' + STORE_TABS.map(function (t) {
      var on = t.id === active;
      return '<a href="' + esc((t.id === "activity" ? actBase : base) + t.suffix) + '"' + (on ? ' class="on" aria-current="page"' : "") +
        ">" + esc(t.label) + "</a>";
    }).join("") + "</nav>";
  }

  /* "Which document is this number coming from?" One row per feed of the store:
     when the newest file arrived, what range it covers, and a button that opens
     the original through the API (admins and staff). A feed whose newest file is
     older than 3 days, or whose range is not the current month, is flagged. */
  function sourcesPanel(storeId) {
    var rows = (DATA().sources || []).filter(function (r) { return r.storeId === storeId; });
    if (!rows.length) return "";
    var today = (DATA().generatedAt || new Date().toISOString().slice(0, 10)).slice(0, 10);
    var thisMonth = today.slice(0, 7);
    var canOpen = !!(global.Auth && global.Auth.api);
    var order = { kpi: 0, sales: 1, matador: 2, covideo: 3 };
    rows.sort(function (a, b) {
      return (order[a.kind] - order[b.kind]) || String(a.period || "").localeCompare(String(b.period || ""));
    });
    var body = rows.map(function (r) {
      var recDay = String(r.received || "").slice(0, 10);
      var ageDays = recDay ? Math.round((Date.parse(today) - Date.parse(recDay)) / 864e5) : null;
      var range = r.begin && r.end ? r.begin + " \u2192 " + r.end : (r.dateRange || "\u2014");
      var flag = "", why = "";
      if (ageDays !== null && ageDays >= 3) { flag = "stale"; why = "Newest file is " + ageDays + " days old"; }
      else if (r.period === "current" && r.begin && r.begin.slice(0, 7) !== thisMonth) {
        flag = "wrong range"; why = "A Current Month report should start on " + thisMonth + "-01; this one is a fixed custom range";
      } else if (r.period === "prior" && r.begin && r.begin.slice(0, 7) === thisMonth) {
        flag = "wrong range"; why = "A Previous Month report is covering the current month";
      }
      var open = r.key
        ? '<button type="button" class="btn btn-sm" ' + (canOpen ? 'onclick="Pages.openSource(this)" data-key="' + esc(r.key) + '"' : 'disabled title="Sign in to open the original file"') + ">Open file</button>"
        : '<span class="muted">not published</span>';
      return "<tr>" +
        '<td class="name"><b>' + esc(r.system) + "</b><br><span class=\"muted\">" + esc(r.label) + "</span></td>" +
        '<td class="num" title="When the newest file reached the reports inbox">' + esc(r.received || "\u2014") + "</td>" +
        '<td class="num" title="Date range inside the report">' + esc(range) + "</td>" +
        '<td class="num">' + esc(r.runDate || "\u2014") + "</td>" +
        "<td>" + (flag ? '<span class="delta down" title="' + esc(why) + '">' + esc(flag) + "</span>" : '<span class="delta up">ok</span>') + "</td>" +
        '<td class="src-file"><span class="mono" title="' + esc(r.file || "") + '">' + esc((r.file || "").replace(/^[0-9a-f]{15,16}-/, "")) + "</span></td>" +
        '<td class="num">' + open + "</td></tr>";
    }).join("");
    var header = "<thead><tr><th>Source</th><th class=\"num\">Received</th><th class=\"num\">Report range</th>" +
      '<th class="num">Run date</th><th>Status</th><th>File</th><th></th></tr></thead>';
    return '<details class="panel sources-panel" open><summary><b>Data sources</b> <span class="muted">' +
      esc(rows.length) + " feeds \u00b7 newest file per feed, with the original document</span></summary>" +
      tableWrap(header + "<tbody>" + body + "</tbody>", "sources-tbl") +
      "</details>";
  }

  function openSource(btn) {
    var key = btn.getAttribute("data-key");
    if (!key || !global.Auth) return;
    btn.disabled = true;
    var old = btn.textContent;
    btn.textContent = "Opening\u2026";
    // open the tab synchronously (popup blockers), then point it at the link
    var w = global.open("", "_blank");
    global.Auth.api("/file?key=" + encodeURIComponent(key)).then(function (res) {
      if (w) w.location = res.url; else global.location = res.url;
    }).catch(function (err) {
      if (w) w.close();
      global.alert(err.message || "Could not open the file.");
    }).then(function () { btn.disabled = false; btn.textContent = old; });
  }

  /* Shared chrome for every store page: breadcrumbs, title, meta, tabs. */
  function storeShell(storeId, range, active, body) {
    var store = storeById(storeId);
    if (!store) {
      return '<section class="page">' + pageHead("Store not found") +
        emptyState("Unknown store", 'No store with id "' + storeId + '" is loaded.') + "</section>";
    }
    var sm = storeMetrics(store.id, range);
    var fam = store.parent ? storeById(store.parent) : (kidsOf(store).length ? store : null);
    var famBar = fam ? segBar(fam, store.id, "page") : "";
    var meta = '<div class="store-meta">' +
      (store.crm ? '<span class="chip crm">' + esc(store.crm) + "</span>" : "") +
      (store.tools || []).map(function (t) { return '<span class="chip tool">' + esc(t) + "</span>"; }).join("") +
      (coverageAsOf(sm) ? '<span class="asof">' + esc(coverageAsOf(sm)) + "</span>" : "") +
      "</div>";
    // the topbar breadcrumb (Dashboard / <store>) owns wayfinding now
    var sg0 = scopeGroup();
    return '<section class="page" id="page-store">' +
      '<a class="backlink back-pill" href="' + (sg0 ? "#/group/" + encodeURIComponent(sg0.id) : "#/overview") + '">&larr; ' + (sg0 ? "Back to " + esc(sg0.name) : "Back to dashboard") + "</a>" +
      // same identity tile as the overview card, so following a card into its
      // detail page visibly lands on the same store
      '<div class="store-ident">' + monogram(store.name, true) +
      pageHead(store.name, rangeLabel(range) + (store.location ? " · " + store.location : "")) +
      "</div>" +
      meta + famBar +
      storeTabs(store.id, active) +
      coverageBanner(range, [store.id]) +
      (active === "performance" ? sourcesPanel(store.id) : "") +
      body(store, sm) +
      "</section>";
  }

  function storeActivity(storeId, range) {
    return guard(function () {
      return storeShell(storeId, range, "activity", function () {
        return activity(range, storeId);
      });
    });
  }

  function storeInternet(storeId, range) {
    return guard(function () {
      var fam0 = storeById(storeId);
      if (fam0 && kidsOf(fam0).length) storeId = dataStore(fam0, range).id;
      return storeShell(storeId, range, "internet", function () {
        return internet(range, storeId);
      });
    });
  }

  function storeDetail(storeId, range) {
    return guard(function () {
      var c = C();
      var store = storeById(storeId);
      if (!store) {
        return '<section class="page">' + pageHead("Store not found") +
          emptyState("Unknown store", 'No store with id "' + storeId + '" is loaded.') + "</section>";
      }
      if (kidsOf(store).length) return storeDetail(dataStore(store, range).id, range);

      var sm = storeMetrics(store.id, range);
      var head = pageHead(store.name, rangeLabel(range) + (store.location ? " · " + store.location : ""),
        "— MTD vs same period last month");

      if (!hasData(sm)) {
        // no numbers to show is exactly when the reader wants to see which
        // files arrived, so the sources panel stays
        return '<section class="page" id="page-store">' + head +
          emptyState("No data for this range", noCoverageReason(range)) + sourcesPanel(store.id) + "</section>";
      }

      var cmpInfo = comparison(store.id, range);
      var prior = cmpInfo.prior;
      var compareLabel = cmpInfo.label;
      var PL = periodLabels(range);

      /* --- Table 1: lead-type breakdown ---------------------------------- */
      var showCompare = !!prior;
      // Column names are the client's: Good Leads (they ARE Good Leads),
      // Engagement (a PERCENTAGE — Phone and Walk-in are always contacted, so
      // those rows leave it blank), Appts Set, Appts Shown, Sold.
      var groups = [
        { key: "goodLeads", label: "Good Leads", title: "Good Leads" },
        { key: "engagement", label: "Engagement", title: "Internet Actual Contact % \u2014 an internet-lead measure. Phone and Walk-in customers are contacted by definition, so those rows are blank." },
        { key: "apptsSet", label: "Appts Set", title: "Appointments set" },
        { key: "apptsShown", label: "Appts Shown", title: "Appts Shown" },
        { key: "sold", label: "Sold", title: "Sold in Time Frame" }
      ];

      var groupRow = '<tr class="groups"><th rowspan="2">Lead type</th>' + groups.map(function (g) {
        return '<th colspan="' + (showCompare ? 2 : 1) + '" class="num" title="' + esc(g.title) + '">' + esc(g.label) + "</th>";
      }).join("") + "</tr>";
      var subRow = "<tr>" + groups.map(function () {
        return '<th class="num">' + esc(PL.cur) + '</th>' + (showCompare ? '<th class="num prior" title="' + esc(compareLabel) + '">' + esc(PL.prev) + '</th>' : "");
      }).join("") + "</tr>";

      function metricCells(m, pm, cmp, engMode) {
        return groups.map(function (g) {
          var reason = m ? "Not reported in this report" : "No rows for this lead type in " + rangeLabel(range);
          // Engagement AND Appts Set are internet-scoped derivations (contact %
          // x internet leads); on Phone/Walk-in rows a zero there would be an
          // invention, so both stay blank outside internet.
          if ((g.key === "engagement" || g.key === "apptsSet") && engMode !== "pct") {
            return td("") + (showCompare ? '<td class="num prior"></td>' : "");
          }
          if (g.key === "engagement") {
            var cell0 = td(m ? pct(m.contactPct, reason) : na(reason), "",
              m && isNum(m.contacted) ? fmtN(m.contacted) + " contacted" : "");
            if (!showCompare) return cell0;
            return cell0 + '<td class="num prior">' + (pm ? pct(pm.contactPct, "No " + PL.prev + " data") : na("No " + PL.prev + " data")) + "</td>";
          }
          var v = m ? m[g.key] : null;
          var extra = "";
          if (g.key === "apptsSet" && m && isNum(m.apptSetOfContactedPct)) extra = "Appts set of contacted " + fmtPct(m.apptSetOfContactedPct);
          var cell = td(num(v, reason) + (cmp ? " " + deltaChip(cmp, g.key, PL.prev) : ""), "", extra);
          if (!showCompare) return cell;
          var pv = pm ? pm[g.key] : null;
          return cell + '<td class="num prior">' + num(pv, "No " + PL.prev + " data") + "</td>";
        }).join("");
      }

      function findByKey(arr, key) {
        for (var i = 0; i < (arr || []).length; i++) if (arr[i].key === key) return arr[i];
        return null;
      }

      function cmpOf(cur, pri) {
        if (!cur || !pri) return null;
        try { return c.compare(cur, pri); } catch (e) { return null; }
      }

      /* Name cell for an expandable row: a real <button> so the drill-down works
         by keyboard too. Pages.toggleRows shows/hides the child rows. */
      function nameCell(label, cls, depth, expandable, kids) {
        var inner = expandable
          ? '<button type="button" class="expander" aria-expanded="false" onclick="Pages.toggleRows(this)"' +
            ' title="' + esc("Break down by " + kids + " (" + label + ")") + '">' +
            '<span class="chev" aria-hidden="true"></span>' + esc(label) + "</button>"
          : esc(label);
        return '<td class="name depth-' + depth + " " + cls + '">' + inner + "</td>";
      }

      /* Lead type → inventory type → vehicle make. Children render collapsed and
         come straight from Core's aggregated tree, so they respect the selected
         timeframe exactly like the parent rows do. */
      var UNKNOWN = /^unknown/i;
      var ltRows = DISPLAY_LEAD_TYPES.map(function (name) {
        var node = findLeadType(sm.byLeadType, name);
        var priNode = prior ? findLeadType(prior.byLeadType, name) : null;
        var cur = metricsOf(node);
        var pri = priNode ? metricsOf(priNode) : null;
        // Engagement is internet-only; Phone and Walk-in rows leave it blank
        var engMode = ltKey(name) === "internet" ? "pct" : "blank";
        // "Unknown" inventory rows are hidden at the client's request; their
        // numbers still count in the lead-type row above (it is the parent's
        // own subtotal, not a sum of the visible children).
        var invs = ((node && node.byInventory) || []).filter(function (inv) {
          return !UNKNOWN.test(inv.inventoryType || "");
        });
        var ltPath = "lt:" + (node ? node.key : name);

        var rows = '<tr class="lt-row" data-path="' + esc(ltPath) + '">' +
          nameCell(name, "", 0, invs.length > 0, "inventory type") +
          metricCells(cur, pri, cmpOf(cur, pri), engMode) + "</tr>";

        rows += invs.map(function (inv) {
          if (/^certified/i.test(inv.inventoryType || "")) return "";   // Certified dropped (Oct 2026)
          var priInv = priNode ? findByKey(priNode.byInventory, inv.key) : null;
          var invPath = ltPath + "/inv:" + inv.key;
          var makes = (inv.byMake || []).filter(function (mk) {
            return !UNKNOWN.test(mk.make || "");
          }).sort(function (a, b) {
            var d = (b.metrics.goodLeads || 0) - (a.metrics.goodLeads || 0);
            return d !== 0 ? d : (a.make < b.make ? -1 : 1);
          });
          var out = '<tr class="inv-row" data-path="' + esc(invPath) + '" data-parent="' + esc(ltPath) + '" hidden>' +
            nameCell(inv.inventoryType, "", 1, makes.length > 0, "vehicle make") +
            metricCells(inv.metrics, priInv && priInv.metrics, cmpOf(inv.metrics, priInv && priInv.metrics), engMode) + "</tr>";
          out += makes.map(function (mk) {
            var priMk = priInv ? findByKey(priInv.byMake, mk.key) : null;
            return '<tr class="mk-row" data-path="' + esc(invPath + "/mk:" + mk.key) + '" data-parent="' + esc(invPath) + '" hidden>' +
              nameCell(mk.make, "", 2, false, "") +
              metricCells(mk.metrics, priMk && priMk.metrics, cmpOf(mk.metrics, priMk && priMk.metrics), engMode) + "</tr>";
          }).join("");
          return out;
        }).join("");
        return rows;
      }).join("");

      var totalCmp = null, netCmp = null;
      if (prior) {
        try { totalCmp = c.compare(sm.total, prior.total); } catch (e) { totalCmp = null; }
        try { netCmp = c.compare(sm.internet, prior.internet); } catch (e) { netCmp = null; }
      }
      var totalRow = '<tr class="total-row"><td class="name">All lead types (TOTAL)</td>' +
        metricCells(sm.total, prior ? prior.total : null, totalCmp, "pct") + "</tr>";

      var table = tableWrap(
        "<thead>" + groupRow + subRow + "</thead>" +
        "<tbody>" + ltRows + "</tbody>" +
        "<tfoot>" + totalRow + "</tfoot>",
        "leadtype-tbl"
      );

      // Footnotes removed at the client's request. The same caveats (Referral /
      // PreviousCustomer folded into TOTAL, internet-scoped Contact/Appts, appts
      // set of contacted exceeding 100%) remain on the column tooltips and in the
      // README; the sub-header still names the comparison column when one exists.

      var storeMeta = '<div class="store-meta">' +
        (store.crm ? '<span class="chip crm">' + esc(store.crm) + "</span>" : "") +
        (store.tools || []).map(function (t) { return '<span class="chip tool">' + esc(t) + "</span>"; }).join("") +
        (coverageAsOf(sm) ? '<span class="asof">' + esc(coverageAsOf(sm)) + "</span>" : "") +
        "</div>";

      return storeShell(storeId, range, "performance", function () {
        return headlineTiles(sm, range, totalCmp, netCmp) +
          '<h2 class="section-title">Lead types <span class="section-sub" title="' +
          esc(prior ? PL.prev + " = " + compareLabel : "") + '">' +
          esc(prior ? PL.cur + " vs " + PL.prev : PL.cur) + "</span></h2>" +
          table +
          storeTrendSection(storeId, store.name);
      });
    });
  }

  /* ==================================================== 4. SALESPERSON ACTIVITY */

  /* Column order dictated by the client:
     1 Total opportunities · 2 Internet leads · 3 Calls · 4 Emails · 5 Texts ·
     6 Appts set · 7 Shown % · 8 Internet sold · 9 Total sold (last) */
  /* Per-day activity, the way the coaches' Excel works: total outbound ÷
     NETWORKDAYS in the selected range. Colors compare each rep's per-day rate
     to the store's own per-rep average for the same range (same denominator, so
     no invented quota), team grouping follows the export's User Group column,
     and the table can be downloaded as CSV or printed. */
  /* Per-day activity the way the coaches' Excel works. Calls and Texts+Emails
     are per working day (NETWORKDAYS); colors compare each rep to the
     CONFIGURED per-day goal when the manager has set one, otherwise to the
     store's own per-rep average for the range. Videos come from the Matador
     per-rep join. Everything rounds to whole numbers; hover shows the exact
     figures and the full formula. */
  function activity(range, storeId) {
    return guard(function () {
      var c = C();
      var list = scopedStores(storeId);
      var scoped = !!storeId;
      var head = scoped ? "" : pageHead("Salesperson Activity", rangeLabel(range));
      var st = c.settings || {};
      var sat = st.includeSaturday !== false;
      var days = null;
      try { days = c.networkDays(range.start, range.elapsedEnd || range.end, sat); } catch (e) { days = null; }
      var daysNote = "Working days in " + rangeLabel(range) + ": " + (days === null ? "?" : days) +
        " (NETWORKDAYS, Mon\u2013" + (sat ? "Sat" : "Fri") + ", no holiday calendar)";
      var priorRange = compareRange(range);
      var groupMode = activityGroupMode();
      var callsGoal = isNum(st.callsPerDayGoal) && st.callsPerDayGoal > 0 ? st.callsPerDayGoal : null;
      var msgsGoal = isNum(st.msgsPerDayGoal) && st.msgsPerDayGoal > 0 ? st.msgsPerDayGoal : null;
      var matadorNote = "From the Matador Users export (a snapshot) \u2014 NOT filtered by the selected dates.";
      var covideoNote = "From the daily Covideo MTD usage report (this month's running total) \u2014 NOT filtered by the selected dates.";

      function dayCell(total, exact, bench, goal, what) {
        var avg = c.rate(total, days);
        var target = goal !== null ? goal : (bench !== null ? c.rate(bench, days) : null);
        var cls = colorFor(avg, target);
        var basis = goal !== null
          ? "goal " + fmtN(goal) + "/day (Settings)"
          : (isNum(target) ? "store average " + fmtN(target) + "/day (no goal set)" : "no goal or average available");
        var title = what + ": " + (isNum(total) ? fmtN(total) + " total" : "not reported") +
          (exact ? " \u00b7 " + exact : "") +
          " \u00b7 " + daysNote + " \u00b7 colored vs " + basis;
        return td(avg === null ? na(isNum(total) ? daysNote : "Not reported in this export") : esc(fmtN(avg)), cls, title);
      }

      // per-rep monthly goal, pro-rated to the working days in the range (same
      // NETWORKDAYS pace rule as the store goal)
      var monthDays = null;
      try {
        var ms = range.start.slice(0, 7) + "-01";
        var me = new Date(Date.UTC(+range.end.slice(0, 4), +range.end.slice(5, 7), 0)).toISOString().slice(0, 10);
        monthDays = c.networkDays(ms, me, sat);
      } catch (e) { monthDays = null; }
      var curStoreId = null;   // set per store inside the sections loop below
      function repGoal(r) { return c.getRepSalesGoal(curStoreId, r); }
      function pacedGoal(r) {
        var g = repGoal(r).goal;
        if (g === null || !isNum(days) || !isNum(monthDays) || monthDays <= 0) return null;
        return g * days / monthDays;
      }
      var GOAL_SRC = { rep: "set for this salesperson", plan: "from the Sales Goals export", store: "store setting", "default": "default (Settings)" };
      function goalCell(r) {
        var g = repGoal(r);
        // editable per person: typing a number sets this salesperson's own goal,
        // clearing it falls back to the store goal (shown as the placeholder)
        var base = c.getRepSalesGoal(curStoreId, { plan: r.plan });
        return '<td class="num goal-td" title="Monthly sales goal \u00b7 ' + esc(g.goal === null ? "not set" : GOAL_SRC[g.source]) +
          ' \u00b7 type a number to set this salesperson\u2019s own goal"><input type="number" min="0" step="1" class="repgoal-cell' +
          (g.source === "rep" ? " own" : "") + '" aria-label="Monthly sales goal for ' + esc(r.name) + '"' +
          ' data-store="' + esc(curStoreId) + '" data-rep="' + esc(r.name) + '"' +
          ' placeholder="' + (base.goal === null ? "\u2014" : esc(fmtN(base.goal))) + '"' +
          ' value="' + (g.source === "rep" ? esc(g.goal) : "") + '" onchange="Pages.setRepGoal(this)"></td>';
      }
      /* Pace = sold so far vs the goal pro-rated to the working days elapsed.
         100% means exactly on pace; colors follow the usual goal bands. */
      function paceCell(r) {
        var paced = pacedGoal(r);
        if (paced === null || !isNum(r.sold)) return td(na(paced === null ? "No goal or working-day count" : "Sold not reported"));
        var ratio = paced > 0 ? r.sold / paced : null;
        var cls = colorFor(r.sold, paced);
        var title = "Sold " + fmtN(r.sold) + " vs " + fmtN(Math.round(paced * 10) / 10) + " expected by now (goal " +
          fmtN(repGoal(r).goal) + "/month \u00d7 " + days + " of " + monthDays + " working days)";
        return td(ratio === null ? na("Goal is zero") : esc(fmtPct(ratio, 0)), cls, title);
      }
      function sumGoal(list) {
        var t = 0, n = 0;
        list.forEach(function (r) { var g = repGoal(r).goal; if (g !== null) { t += g; n++; } });
        return n ? t : null;
      }
      function sumPace(list) {
        var sold = 0, paced = 0, n = 0;
        list.forEach(function (r) { var p2 = pacedGoal(r); if (p2 !== null && isNum(r.sold)) { sold += r.sold; paced += p2; n++; } });
        if (!n || paced <= 0) return td(na("No goals"));
        return td(esc(fmtPct(sold / paced, 0)), colorFor(sold, paced), "Sold " + fmtN(sold) + " vs " + fmtN(Math.round(paced * 10) / 10) + " expected by now");
      }
      function soldCell(r, priorBy) {
        var chip = "";
        if (priorBy) {
          var pv = priorBy[normName(r.name)];
          if (isNum(pv) && isNum(r.sold)) {
            var d = Math.round(r.sold - pv);
            if (d !== 0) {
              chip = ' <span class="delta ' + (d > 0 ? "up" : "down") + '" title="vs ' + esc(periodLabels(range).prev) + ': ' +
                esc(fmtN(pv)) + '">' + esc((d > 0 ? "+" : "") + d) + "</span>";
            }
          }
        }
        return td(num(r.sold, "Not reported") + chip);
      }

      function msgsOf(r) {
        if (!isNum(r.texts) && !isNum(r.emails)) return { v: null, note: "Neither Texts Out nor Emails Out reported" };
        var v = (isNum(r.texts) ? r.texts : 0) + (isNum(r.emails) ? r.emails : 0);
        var bits = [];
        bits.push(isNum(r.texts) ? "Texts " + fmtN(r.texts) : "Texts not reported");
        bits.push(isNum(r.emails) ? "Emails " + fmtN(r.emails) : "Emails not reported");
        return { v: v, note: bits.join(" \u00b7 ") };
      }

      /* "Sales 12 · Service 3" when a rep worked more than one location. */
      function locBreakdown(m, field) {
        var locs = (m && m.locations) || [];
        if (locs.length < 2) return "";
        var bits = [];
        for (var i = 0; i < locs.length; i++) {
          if (!isNum(locs[i][field])) continue;
          bits.push((locs[i].location || "?") + " " + fmtN(locs[i][field]));
        }
        return bits.length > 1 ? " \u00b7 " + bits.join(" \u00b7 ") : "";
      }

      function videosCell(r) {
        var m = source === "crm" ? null : r.matador;
        if (m && isNum(m.videosSent)) {
          return td(num(m.videosSent, ""), "", matadorNote + locBreakdown(m, "videosSent"));
        }
        var cv = source === "crm" ? null : r.covideo;
        if (cv && isNum(cv.videosSent)) return td(num(cv.videosSent, ""), "", covideoNote);
        if (isNum(r.videos)) return td(num(r.videos, ""), "", "Videos column of the sales export (entered by hand from Covideo) \u2014 summed over the selected dates.");
        return td(na(source === "crm" ? "The CRM export has no videos column for this store" : "No Matador or Covideo record joins this rep"));
      }

      function normName(n) { return String(n || "").toLowerCase().replace(/\s+/g, " ").trim(); }

      var source = scoped ? activitySource() : "total";
      function sourceToggle(s) {
        var hasMat = (s.tools || []).indexOf("Matador") >= 0;
        if (!scoped || !hasMat) return "";
        function b(v, label, title) {
          return '<button type="button" class="vt-btn' + (source === v ? " on" : "") + '" onclick="Pages.setActivitySource(\'' + v + '\')" title="' + esc(title) + '">' + esc(label) + "</button>";
        }
        return '<span class="view-toggle act-source" role="group" aria-label="Data source">' +
          b("total", "Total", "CRM salesperson rows, with videos from Matador/Covideo") +
          b("crm", esc(s.crm || "CRM"), "The CRM export only") +
          b("matador", "Matador", "Matador's own per-user export (texts, videos, appointments)") + "</span>";
      }

      var sections = list.map(function (s) {
        curStoreId = s.id;
        if (source === "matador" && scoped) {
          var mrows = [];
          try { mrows = c.matador(s.id) || []; } catch (e) { mrows = []; }
          return '<section class="panel act-panel"><h2 class="section-title">' + esc(s.name) +
            '<span class="section-sub">' + esc(mrows.length + (mrows.length === 1 ? " user" : " users") + " \u00b7 Matador month-to-date snapshot") + "</span>" +
            sourceToggle(s) + "</h2>" +
            '<p class="roster-note">Matador\u2019s Users export is a month-to-date snapshot of every user in the organization \u2014 it is not filtered by the selected dates.</p>' +
            (mrows.length ? matadorTable(s, mrows) : emptyState("No Matador rows", "The bot has not downloaded this organization yet.")) +
            "</section>";
        }
        var reps = null;
        try { reps = c.reps(s.id, range); } catch (e) { reps = null; }
        var people = (reps || []).filter(function (r) { return !isTotalRow(r); });

        if (!people.length) {
          return '<section class="panel"><h2 class="section-title">' + esc(s.name) + "</h2>" +
            emptyState("No salesperson activity for this range",
              "No rep-level (Summary Level 1 = User) export covers " + rangeLabel(range) + " for this store.") +
            "</section>";
        }

        var totals = repTotalsFor(s.id, range, reps);
        var bench = activityBenchmarks(s.id, range, reps, people);
        var priorBy = null;
        if (priorRange) {
          try {
            var priorReps = c.reps(s.id, priorRange) || [];
            priorBy = {};
            for (var pi = 0; pi < priorReps.length; pi++) {
              if (!isTotalRow(priorReps[pi])) priorBy[normName(priorReps[pi].name)] = priorReps[pi].sold;
            }
            if (!priorReps.length) priorBy = null;
          } catch (e) { priorBy = null; }
        }
        var benchMsgs = bench ? ((isNum(bench.texts) ? bench.texts : 0) + (isNum(bench.emails) ? bench.emails : 0)) : null;
        var hasGroups = people.some(function (r) { return !!r.group; });

        var salesGoal = c.getSalesGoal(s.id);
        var repGoalInfo = c.getRepSalesGoal(s.id, null);
        var repGoalDefault = repGoalInfo.goal, repGoalSrc = repGoalInfo.source;
        var goalsLine = '<div class="goals-line">' +
          '<span class="gl-t">Goals</span>' +
          '<span class="gl-chip">Calls: ' + (callsGoal !== null ? esc(fmtN(callsGoal)) + "/day" : "store avg") + "</span>" +
          '<span class="gl-chip">Texts+Emails: ' + (msgsGoal !== null ? esc(fmtN(msgsGoal)) + "/day" : "store avg") + "</span>" +
          '<span class="gl-chip">Sales: ' + (salesGoal !== null ? esc(fmtN(salesGoal)) + "/month" +
            (c.salesGoalSource && c.salesGoalSource(s.id) === "reps" ? " (sum of rep goals)" : "") : "not set") + "</span>" +
          '<span class="gl-chip">Sales per rep: ' + (repGoalDefault !== null ? esc(fmtN(repGoalDefault)) + "/month" +
            (repGoalSrc === "store" ? " (store setting)" : "") : "not set") + "</span>" +
          '<span class="gl-legend"><span class="pill good"><span class="dot"></span>At goal</span>' +
          '<span class="pill warn"><span class="dot"></span>\u2265 ' + esc(warnPctLabel()) + " of goal</span>" +
          '<span class="pill bad"><span class="dot"></span>Below</span></span>' +
          '<span class="gl-edit" title="Goals are edited in Settings (saved in this browser).">Edit in Settings</span>' +
          "</div>";

        var header = "<thead><tr>" +
          "<th>Salesperson</th>" +
          '<th class="num" title="Good Leads">Good Leads</th>' +
          '<th class="num" title="Calls Out \u00f7 working days \u00b7 ' + esc(daysNote) + '">Calls/Day</th>' +
          '<th class="num" title="(Texts Out + Emails Out) \u00f7 working days">Texts+Emails/Day</th>' +
          '<th class="num" title="' + esc(matadorNote) + '">Videos Sent</th>' +
          '<th class="num" title="Appts Scheduled">Appts Set</th>' +
          '<th class="num" title="Appts Shown \u00f7 Appts Scheduled">Appts Shown %</th>' +
          '<th class="num" title="Sold in Time Frame \u00b7 \u00b1 vs ' + esc(periodLabels(range).prev) + ' where a prior report exists">Sold</th>' +
          '<th class="num" title="Monthly sales goal per salesperson \u00b7 Sales Goals export, else the store setting, else the default in Settings">Sales Goal</th>' +
          '<th class="num" title="Sold \u00f7 goal pro-rated to the working days elapsed \u00b7 100% = on pace">Pace</th>' +
          "</tr></thead>";

        function repRow(r) {
          var shown = isNum(r.shownPct) ? r.shownPct : c.rate(r.apptsShown, r.apptsScheduled);
          var m = msgsOf(r);
          return '<tr><td class="name">' + esc(r.name) + "</td>" +
            td(num(r.goodLeads, "Not reported")) +
            dayCell(r.calls, exactNote(r.calls), bench && isNum(bench.calls) ? bench.calls : null, callsGoal, "Calls") +
            dayCell(m.v, m.note, benchMsgs, msgsGoal, "Texts+Emails") +
            videosCell(r) +
            td(num(r.apptsScheduled, "Not reported")) +
            td(pct(shown, "No appointments scheduled in this range"), colorFor(shown, shownTarget()),
              shownTarget() !== null ? "Goal " + fmtPct(shownTarget(), 0) : "No shown-% goal set") +
            soldCell(r, priorBy) +
            goalCell(r) +
            paceCell(r) +
            "</tr>";
        }

        var body;
        if (hasGroups && groupMode) {
          var byTeam = {};
          people.forEach(function (r) { (byTeam[r.group || "Ungrouped"] = byTeam[r.group || "Ungrouped"] || []).push(r); });
          var teams = Object.keys(byTeam).sort(function (a, b) {
            return (c.sumReps(byTeam[b]).sold || 0) - (c.sumReps(byTeam[a]).sold || 0);
          });
          body = teams.map(function (g) {
            var members = byTeam[g];
            var sub = c.sumReps(members);
            var subShown = c.rate(sub.apptsShown, sub.apptsScheduled);
            var subMsgs = msgsOf(sub);
            return '<tr class="group-row"><td colspan="10">' + esc(g) +
              ' <span class="section-sub">' + members.length + (members.length === 1 ? " rep" : " reps") + "</span></td></tr>" +
              members.map(repRow).join("") +
              '<tr class="team-sub"><td class="name">' + esc(g) + " total</td>" +
              td(num(sub.goodLeads, "Not reported")) +
              dayCell(sub.calls, exactNote(sub.calls), null, null, "Calls") +
              dayCell(subMsgs.v, subMsgs.note, null, null, "Texts+Emails") +
              td("") +
              td(num(sub.apptsScheduled, "Not reported")) +
              td(pct(subShown, "No appointments")) +
              td(num(sub.sold, "Not reported")) +
              td(sumGoal(members) === null ? na("No goals") : esc(fmtN(sumGoal(members)))) +
              sumPace(members) +
              "</tr>";
          }).join("");
        } else {
          body = people.map(repRow).join("");
        }

        var foot = "";
        if (totals) {
          var tShown = isNum(totals.shownPct) ? totals.shownPct : c.rate(totals.apptsShown, totals.apptsScheduled);
          var tMsgs = msgsOf(totals);
          foot = '<tfoot><tr class="total-row"><td class="name">STORE TOTAL</td>' +
            td(num(totals.goodLeads, "Not reported")) +
            dayCell(totals.calls, exactNote(totals.calls), null, null, "Calls") +
            dayCell(tMsgs.v, tMsgs.note, null, null, "Texts+Emails") +
            td("") +
            td(num(totals.apptsScheduled, "Not reported")) +
            td(pct(tShown, "No appointments scheduled in this range")) +
            td(num(totals.sold, "Not reported")) +
            td(sumGoal(people) === null ? na("No goals") : esc(fmtN(sumGoal(people))), "", "Sum of the salesperson goals") +
            sumPace(people) +
            "</tr></tfoot>";
        }

        var groupBtn = hasGroups
          ? '<button type="button" class="ghost-btn act-group-btn' + (groupMode ? " on" : "") + '"' +
            ' aria-pressed="' + (groupMode ? "true" : "false") + '" onclick="Pages.toggleActivityGroups()">Group by team</button>'
          : "";

        return '<section class="panel act-panel"><h2 class="section-title">' + esc(s.name) +
          '<span class="section-sub">' + esc(String(people.length) + (people.length === 1 ? " rep" : " reps") +
          " \u00b7 " + (days === null ? "?" : days) + " working days") + "</span>" + groupBtn + sourceToggle(s) + "</h2>" +
          goalsLine +
          tableWrap(header + "<tbody>" + body + "</tbody>" + foot, "activity-tbl") +
          "</section>";
      }).join("");

      if (!list.length) {
        sections = emptyState("No stores loaded", "assets/data.js contains no stores.");
      }

      var tools = '<div class="act-tools">' +
        '<button type="button" class="ghost-btn" onclick="Pages.exportActivity(' +
        (scoped ? "'" + esc(storeId) + "'" : "null") + ')">Download CSV</button>' +
        '<button type="button" class="ghost-btn" title="Use your browser\u2019s Save as PDF \u2014 the metric colours are kept" onclick="window.print()">Print / Save PDF</button>' +
        "</div>";

      return '<section class="page" id="page-activity">' + head + (scoped ? "" : coverageBanner(range)) +
        tools + sections + "</section>";
    });
  }

  function warnPctLabel() {
    var w = (C().settings || {}).warnRatio;
    if (!isNum(w)) w = 0.85;
    if (w > 1) w = w / 100;
    return Math.round(w * 100) + "%";
  }

  /* Which source the activity table reads: "total" = CRM rows enriched with
     Matador/Covideo videos (the default), "crm" = the CRM export alone,
     "matador" = Matador's own per-user export. */
  var ACT_SRC_KEY = "icdash.activitySource";
  function activitySource() {
    try { var v = global.localStorage.getItem(ACT_SRC_KEY); return v === "crm" || v === "matador" ? v : "total"; } catch (e) { return "total"; }
  }
  function setActivitySource(v) {
    try { global.localStorage.setItem(ACT_SRC_KEY, v); } catch (e) { /* private mode */ }
    if (global.App && global.App.render) global.App.render();
  }
  function matadorTable(s, rows) {
    var list = rows.slice().sort(function (a, b) { return (b.messagesSent || 0) - (a.messagesSent || 0); });
    var sums = { assignedClients: 0, clientsMessaged: 0, messagesSent: 0, videosSent: 0, apptsCreated: 0, reviewInvites: 0 };
    list.forEach(function (m) { for (var k in sums) if (isNum(m[k])) sums[k] += m[k]; });
    var header = "<thead><tr><th>User</th><th>Role</th>" +
      '<th class="num" title="Clients assigned to this user in Matador">Assigned Clients</th>' +
      '<th class="num" title="Distinct clients this user messaged">Clients Messaged</th>' +
      '<th class="num" title="Messages sent (texts)">Messages Sent</th>' +
      '<th class="num" title="Videos sent through Matador">Videos Sent</th>' +
      '<th class="num" title="Appointments created in Matador">Appts Created</th>' +
      '<th class="num" title="Review invites sent">Review Invites</th>' +
      '<th title="Last activity recorded by Matador">Last Activity</th></tr></thead>';
    function cells(m) {
      return td(num(m.assignedClients, "")) + td(num(m.clientsMessaged, "")) + td(num(m.messagesSent, "")) +
        td(num(m.videosSent, "")) + td(num(m.apptsCreated, "")) + td(num(m.reviewInvites, ""));
    }
    var body = list.map(function (m) {
      return '<tr><td class="name">' + esc(m.name) + "</td><td>" + esc(m.role || "") + "</td>" + cells(m) +
        "<td>" + esc(m.lastActivity || "\u2014") + "</td></tr>";
    }).join("");
    var foot = '<tfoot><tr class="total-row"><td class="name">MATADOR TOTAL</td><td></td>' + cells(sums) + "<td></td></tr></tfoot>";
    return tableWrap(header + "<tbody>" + body + "</tbody>" + foot, "activity-tbl matador-tbl");
  }

  var ACT_GROUP_KEY = "icdash.activityGroups";
  function activityGroupMode() {
    try { return global.localStorage.getItem(ACT_GROUP_KEY) === "1"; } catch (e) { return false; }
  }
  function toggleActivityGroups() {
    try {
      global.localStorage.setItem(ACT_GROUP_KEY, activityGroupMode() ? "0" : "1");
    } catch (e) { /* private mode */ }
    if (global.App && global.App.render) global.App.render();
  }

  /* CSV of the activity table for the current timeframe — totals AND per-day
     averages, so the spreadsheet matches what the page shows. */
  function exportActivity(storeId) {
    var c = C();
    var tf = (c.settings && c.settings.timeframe) || { id: "month" };
    var range = c.resolveRange(tf.id, tf.start, tf.end);
    var sat = (c.settings || {}).includeSaturday !== false;
    var days = null;
    try { days = c.networkDays(range.start, range.elapsedEnd || range.end, sat); } catch (e) { days = null; }
    var stores = storeId ? scopedStores(storeId) : STORES();
    var rows = [["Store", "Salesperson", "Team", "Good Leads",
      "Calls", "Calls/Day", "Emails", "Emails/Day", "Texts", "Texts/Day",
      "Appts Set", "Appts Shown %", "Sold", "Sales Goal"]];
    stores.forEach(function (s) {
      var reps = [];
      try { reps = c.reps(s.id, range) || []; } catch (e) { reps = []; }
      reps.filter(function (r) { return !isTotalRow(r); }).forEach(function (r) {
        var shown = isNum(r.shownPct) ? r.shownPct : c.rate(r.apptsShown, r.apptsScheduled);
        rows.push([s.name, r.name, r.group || "",
          isNum(r.goodLeads) ? r.goodLeads : "",
          isNum(r.calls) ? r.calls : "", fmtN(c.rate(r.calls, days)) || "",
          isNum(r.emails) ? r.emails : "", fmtN(c.rate(r.emails, days)) || "",
          isNum(r.texts) ? r.texts : "", fmtN(c.rate(r.texts, days)) || "",
          isNum(r.apptsScheduled) ? r.apptsScheduled : "",
          fmtPct(shown) || "", isNum(r.sold) ? r.sold : "",
          (c.getRepSalesGoal(s.id, r).goal === null ? "" : c.getRepSalesGoal(s.id, r).goal)]);
      });
    });
    var csv = rows.map(function (r) {
      return r.map(function (v) {
        v = String(v == null ? "" : v);
        return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v;
      }).join(",");
    }).join("\n");
    var blob = new Blob(["\ufeff" + csv], { type: "text/csv;charset=utf-8" });
    var a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "salesperson-activity-" + (range.start || "") + "-to-" + (range.end || "") + ".csv";
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 5000);
  }

  /* ================================================= 5. INTERNET PERFORMANCE */

  /* Column order dictated by the client:
     Good leads · Engagement % · Appts set % · Appts shown % · Calls · Texts ·
     Emails · Internet sold · Internet closing % */
  /* Store-level internet funnel. Each store row expands into its New/Used
     (inventory) breakdown, internet-scoped, via the same expander machinery as
     the store performance table. Emails were dropped at the client's request;
     Texts stays, Videos come from the Matador join. */
  function internet(range, storeId) {
    return guard(function () {
      var c = C();
      var list = scopedStores(storeId);
      var scoped = !!storeId;
      var head = scoped ? "" : pageHead("Internet Performance", rangeLabel(range));

      if (!list.length) {
        return '<section class="page" id="page-internet">' + head + (scoped ? "" : coverageBanner(range)) +
          emptyState("No stores loaded", "assets/data.js contains no stores.") + "</section>";
      }

      var outboundNote = "Outbound counts come from the rep-level report and cover all lead types, not internet only.";
      var matadorNote = "Sum of Matador/Covideo per-user snapshots \u2014 NOT filtered by the selected dates.";
      var UNKNOWN = /^unknown/i;

      var header = "<thead><tr>" +
        "<th>Store</th>" +
        '<th class="num" title="Good Leads where Lead Type = Internet">Good Leads</th>' +
        '<th class="num" title="Internet Actual Contact % \u00b7 Goal ' + esc(fmtPct(engagementTarget(), 0)) + '">Engagement %</th>' +
        '<th class="num" title="Appts set \u00b7 Goal ' + esc(fmtPct(apptTarget(), 0)) + '">Appts Set %</th>' +
        '<th class="num" title="Appts Shown \u00f7 appts set">Appts Shown %</th>' +
        '<th class="num" title="Calls Out \u00b7 ' + esc(outboundNote) + '">Calls</th>' +
        '<th class="num" title="Texts Out \u00b7 ' + esc(outboundNote) + '">Texts</th>' +
        '<th class="num" title="' + esc(matadorNote) + '">Videos Sent</th>' +
        '<th class="num" title="Internet Sold in Time Frame">Internet Sold</th>' +
        '<th class="num" title="Internet sold \u00f7 internet good leads">Internet Closing %</th>' +
        "</tr></thead>";

      var cr = compareRange(range);
      var rows = list.map(function (s) {
        var href = storeHref(s.id);
        var nameLink = '<a href="' + esc(href) + '">' + esc(s.name) + "</a>";

        var sm = storeMetrics(s.id, range);
        var net = sm.internet;
        var noNet = "No internet lead rows for " + rangeLabel(range);
        if (!net || !hasData(sm)) {
          return "";
        }
        var priorSm = cr ? storeMetrics(s.id, cr) : null;
        var pNet = priorSm && hasData(priorSm) ? priorSm.internet : null;
        var netCmp = null;
        if (pNet) { try { netCmp = c.compare(net, pNet); } catch (e) { netCmp = null; } }

        var apSet = isNum(net.apptSetPct) ? net.apptSetPct : net.apptSetOfContactedPct;
        var apSetTitle = isNum(net.apptSetPct)
          ? "Appts Set % as reported"
          : "Appts Set of Contacted % (this store's report has no Appts Set % column)";
        var shownPct = c.rate(net.apptsShown, net.apptsSet);
        var closing = c.rate(net.sold, net.goodLeads);

        var reps = null;
        try { reps = c.reps(s.id, range); } catch (e) { reps = null; }
        var totals = repTotalsFor(s.id, range, reps);
        var outReason = "No rep-level (User) export covers " + rangeLabel(range) + " for this store, so outbound activity is unavailable.";
        var videos = storeVideos(s.id);

        var pApSet = pNet ? (isNum(pNet.apptSetPct) ? pNet.apptSetPct : pNet.apptSetOfContactedPct) : null;
        var pShown = pNet ? c.rate(pNet.apptsShown, pNet.apptsSet) : null;
        var pClosing = pNet ? c.rate(pNet.sold, pNet.goodLeads) : null;

        // inventory children (New / Used), Unknown hidden as elsewhere
        var invs = [];
        var ltList = sm.byLeadType || [];
        for (var li = 0; li < ltList.length; li++) {
          if (ltList[li].key === "internet") {
            // Certified dropped at the client's request (Oct 2026): New / Used only
            invs = (ltList[li].byInventory || []).filter(function (inv) {
              return !UNKNOWN.test(inv.inventoryType || "") && !/^certified/i.test(inv.inventoryType || "");
            });
          }
        }
        var path = "st:" + s.id;
        var nameCell = '<td class="name">' +
          (invs.length
            ? '<button type="button" class="expander" aria-expanded="false" onclick="Pages.toggleRows(this)"' +
              ' title="Break down by inventory type (New / Used)"><span class="chev" aria-hidden="true"></span></button> '
            : "") + nameLink + "</td>";

        var out = '<tr data-path="' + esc(path) + '">' + nameCell +
          td(num(net.goodLeads, noNet) + (netCmp ? " " + deltaChip(netCmp, "goodLeads", periodLabels(range).prev) : "")) +
          td(pct(net.contactPct, "Internet Actual Contact % not reported") + ppChip(net.contactPct, pNet && pNet.contactPct),
            colorFor(net.contactPct, engagementTarget()), "Goal " + fmtPct(engagementTarget(), 0)) +
          td(pct(apSet, "Appts set % not reported") + ppChip(apSet, pApSet),
            colorFor(apSet, apptTarget()), apSetTitle + " \u00b7 Goal " + fmtPct(apptTarget(), 0)) +
          td(pct(shownPct, "Needs appts set and appts shown") + ppChip(shownPct, pShown),
            colorFor(shownPct, shownTarget()), shownTarget() !== null ? "Goal " + fmtPct(shownTarget(), 0) : "No shown-% goal set") +
          td(totals ? num(totals.calls, outReason) : na(outReason), "", outboundNote) +
          td(totals && isNum(totals.texts) ? num(totals.texts, "") : na("Texts Out not in this store's export"), "", outboundNote) +
          td(videos === null ? na("No Matador or Covideo data for this store") : num(videos, ""), "", matadorNote) +
          td(num(net.sold, noNet) + (netCmp ? " " + deltaChip(netCmp, "sold", periodLabels(range).prev) : "")) +
          td(pct(closing, "Needs internet good leads and internet sold") + ppChip(closing, pClosing),
            colorFor(closing, closingTarget()), closingTarget() !== null ? "Goal " + fmtPct(closingTarget(), 0) : "No closing goal set") +
          "</tr>";

        out += invs.map(function (inv) {
          var m = inv.metrics;
          var iShown = c.rate(m.apptsShown, m.apptsSet);
          var iClosing = c.rate(m.sold, m.goodLeads);
          return '<tr class="inv-row" data-path="' + esc(path + "/inv:" + inv.key) + '" data-parent="' + esc(path) + '" hidden>' +
            '<td class="name depth-1">' + esc(inv.inventoryType) + "</td>" +
            td(num(m.goodLeads, "Not reported")) +
            td(pct(m.contactPct, "Not reported")) +
            td(pct(apptRate(m), "Not reported"), "", apptRateLabel(m)) +
            td(pct(iShown, "Needs appts set and shown")) +
            td(na("Outbound activity is reported per salesperson, not per inventory type")) +
            td(na("Outbound activity is reported per salesperson, not per inventory type")) +
            td(na("Videos are reported per salesperson, not per inventory type")) +
            td(num(m.sold, "Not reported")) +
            td(pct(iClosing, "Needs leads and sold")) +
            "</tr>";
        }).join("");
        return out;
      }).join("");

      return '<section class="page" id="page-internet">' + head + (scoped ? "" : coverageBanner(range)) +
        tableWrap(header + "<tbody>" + rows + "</tbody>", "internet-tbl") +
        "</section>";
    });
  }

  /* Store-level videos: sum of the per-user Matador + Covideo snapshot rows
     (the two tools cover disjoint stores today, so nothing double-counts). */
  function storeVideos(storeId) {
    var rows = [];
    try { rows = (C().matador() || []).concat(C().covideo ? C().covideo() : []); } catch (e) { rows = []; }
    var sum = null;
    for (var i = 0; i < rows.length; i++) {
      if (rows[i].storeId === storeId && isNum(rows[i].videosSent)) {
        sum = (sum === null ? 0 : sum) + rows[i].videosSent;
      }
    }
    return sum;
  }

  /* ========================================================= 6. DATA SOURCES */

  function sources(range) {
    return guard(function () {
      var data = DATA();
      var list = STORES();
      var head = pageHead("Data sources", "Ingestion status · " + rangeLabel(range));

      /* --- integrations ------------------------------------------------- */
      var integrations = data.integrations || [];
      var intBlock = integrations.length
        ? tableWrap(
          "<thead><tr><th>Source</th><th>Type</th><th>Coverage</th><th>API</th><th>Scheduled email</th><th>Notes</th></tr></thead>" +
          "<tbody>" + integrations.map(function (i) {
            return "<tr>" +
              '<td class="name">' + esc(i.name) + "</td>" +
              "<td>" + (i.type ? esc(i.type) : na("Not recorded")) + "</td>" +
              "<td>" + (i.coverage ? esc(i.coverage) : na("Not recorded")) + "</td>" +
              "<td>" + (i.api ? '<span class="chip ' + esc(String(i.api).toLowerCase()) + '">' + esc(i.api) + "</span>" : na("Not recorded")) + "</td>" +
              "<td>" + (i.scheduledEmail === true ? "Yes" : i.scheduledEmail === false ? "No" : na("Unknown")) + "</td>" +
              '<td class="note-cell">' + (i.note ? esc(i.note) : na("No note")) + "</td>" +
              "</tr>";
          }).join("") + "</tbody>",
          "sources-tbl")
        : emptyState("No integrations recorded", "assets/data.js contains no integrations list.");

      /* --- what is actually loaded per store ---------------------------- */
      var coverage = data.coverage || {};
      var matador = data.matador || [];

      var loadedRows = list.map(function (s) {
        var cov = coverage[s.id] || null;
        var sm = storeMetrics(s.id, range);
        var runDates = (cov && Array.isArray(cov.runDates)) ? cov.runDates : [];
        var months = (cov && Array.isArray(cov.months)) ? cov.months : [];
        var matCount = matador.filter(function (m) { return String(m.storeId) === String(s.id); }).length;
        var inRange = hasData(sm)
          ? '<span class="chip ok">covered</span>'
          : '<span class="chip no" title="' + esc(noCoverageReason(range)) + '">no data</span>';
        return "<tr>" +
          '<td class="name"><a href="' + esc(storeHref(s.id)) + '">' + esc(s.name) + "</a></td>" +
          "<td>" + (s.crm ? esc(s.crm) : na("CRM not recorded")) + "</td>" +
          "<td>" + ((s.tools && s.tools.length) ? s.tools.map(function (t) { return '<span class="chip tool">' + esc(t) + "</span>"; }).join("") : na("No extra tools recorded")) + "</td>" +
          "<td>" + (cov && cov.firstRun ? esc(cov.firstRun) : na("No snapshot loaded for this store")) + "</td>" +
          "<td>" + (cov && cov.lastRun ? esc(cov.lastRun) : na("No snapshot loaded for this store")) + "</td>" +
          td(runDates.length ? esc(String(runDates.length)) : na("No run dates recorded"), "", runDates.join(", ")) +
          "<td>" + (months.length ? months.map(function (m) { return '<span class="chip">' + esc(m) + "</span>"; }).join("") : na("No months recorded")) + "</td>" +
          "<td>" + inRange + "</td>" +
          td(matCount ? esc(String(matCount)) : na("No Matador export loaded for this store")) +
          "</tr>";
      }).join("");

      var loadedBlock = list.length
        ? tableWrap(
          "<thead><tr><th>Store</th><th>CRM</th><th>Tools</th>" +
          '<th title="Run Date of the earliest snapshot loaded">First run</th>' +
          '<th title="Run Date of the latest snapshot loaded">Last run</th>' +
          '<th class="num" title="Number of distinct Run Dates loaded — hover for the list">Snapshots</th>' +
          "<th>Months</th>" +
          '<th title="Does a snapshot cover the selected timeframe?">Selected range</th>' +
          '<th class="num">Matador users</th>' +
          "</tr></thead><tbody>" + loadedRows + "</tbody>",
          "coverage-tbl")
        : emptyState("No stores loaded", "assets/data.js contains no stores.");

      /* --- gaps ---------------------------------------------------------- */
      var gapNotes = [];
      list.forEach(function (s) {
        var cov = coverage[s.id];
        if (!cov || !cov.runDates || !cov.runDates.length) {
          gapNotes.push(s.name + ": no snapshots loaded at all.");
          return;
        }
        if (cov.runDates.length === 1) {
          gapNotes.push(s.name + ": only one snapshot (" + cov.runDates[0] + ") — day, week and custom-range filters cannot be differenced until a second export lands.");
        }
        var sm = storeMetrics(s.id, range);
        if (!hasData(sm)) {
          gapNotes.push(s.name + ": nothing covering " + rangeLabel(range) + " (loaded " + cov.firstRun + " → " + cov.lastRun + ").");
        }
      });

      var gapsBlock = gapNotes.length
        ? '<ul class="gaps">' + gapNotes.map(function (g) { return "<li>" + esc(g) + "</li>"; }).join("") + "</ul>"
        : '<p class="note">Every loaded store has a snapshot covering ' + esc(rangeLabel(range)) + ".</p>";

      var generated = data.generatedAt ? "Data built " + data.generatedAt + "." : "";

      return '<section class="page" id="page-sources">' + head +
        '<h2 class="section-title">CRMs &amp; tools</h2>' + intBlock +
        '<h2 class="section-title">What is loaded</h2>' + loadedBlock +
        '<h2 class="section-title">Gaps</h2>' + gapsBlock +
        footnotes([
          "Store, date range and run date all come from the Filters sheet of each export — never from the file name or email subject.",
          "Weekend and holiday days legitimately have no run date; a missing weekday export is a real gap.",
          generated
        ].filter(Boolean)) +
        "</section>";
    });
  }

  /* ---------------------------------------------------- performance over time */

  var TREND_KEY = "icdash.trend";
  /* One render asks for the same store's series several times (ranking, the
     store list, the chart). The memo lives for the current tick only, so new
     data or a settings change is never served stale. */
  var TS_MEMO = null;
  function tSeries(id, gran) {
    if (!TS_MEMO) { TS_MEMO = {}; global.setTimeout(function () { TS_MEMO = null; }, 0); }
    var k = id + "|" + gran;
    if (!TS_MEMO[k]) {
      try { TS_MEMO[k] = C().trendSeries(id, gran); } catch (e) { TS_MEMO[k] = []; }
    }
    return TS_MEMO[k];
  }
  function trendState() {
    try {
      var raw = global.localStorage.getItem(TREND_KEY);
      var st = raw ? JSON.parse(raw) : {};
      var gran = st.gran === "day" || st.gran === "month" ? st.gran : "week";
      var out = { metric: st.metric || "sold", gran: gran, hidden: st.hidden || {}, picked: !!st.picked, view: st.view === "grid" ? "grid" : "combined",
        set: st.set || (st.picked ? "custom" : "top") };
      if (!out.picked) out.hidden = trendDefaultHidden();
      return out;
    } catch (e) { return { metric: "sold", gran: "week", hidden: {}, picked: false, view: "combined", set: "top" }; }
  }
  /* Until the reader picks stores, the chart opens on the largest few: thirty
     lines on one chart say nothing. "Largest" = units sold over the last four weeks. */
  var TREND_TOP = 8;
  function trendTopIds() {
    var c = C();
    var ranked = trendStores().map(function (s2) {
      var rows = tSeries(s2.id, "week");
      var sum = 0;
      rows.slice(-4).forEach(function (r) { if (isNum(r.sold)) sum += r.sold; });
      return { id: s2.id, v: sum };
    });
    ranked.sort(function (a, b) { return b.v - a.v || (a.id < b.id ? -1 : 1); });
    return ranked.slice(0, TREND_TOP).map(function (r) { return r.id; });
  }
  function trendDefaultHidden() {
    var hidden = {};
    try {
      var top = trendTopIds();
      trendStores().forEach(function (s2) { if (top.indexOf(s2.id) < 0) hidden[s2.id] = 1; });
    } catch (e) { hidden = {}; }
    return hidden;
  }
  function trendShowTop() { trendPickSet("top"); }
  /* Store sets: the tabs above the chart. "top" = the largest few, "all" =
     every store, "g:<id>" = one dealer group. Any manual pick becomes "custom". */
  function trendPickSet(key) {
    var st = trendState();
    var hidden = {};
    if (key === "top") hidden = trendDefaultHidden();
    else if (key.indexOf("g:") === 0) {
      var grp = null;
      try { grp = C().groupById(key.slice(2)); } catch (e) { grp = null; }
      var ids = grp ? grp.storeIds || [] : [];
      trendStores().forEach(function (s2) { if (ids.indexOf(s2.id) < 0) hidden[s2.id] = 1; });
    }
    st.hidden = hidden; st.picked = true; st.set = key;
    saveTrendState(st);
  }
  function saveTrendState(st) {
    try { global.localStorage.setItem(TREND_KEY, JSON.stringify(st)); } catch (e) { /* private mode */ }
    if (global.App && global.App.render) global.App.render();
  }
  function setTrendMetric(v) { var st = trendState(); st.metric = v; saveTrendState(st); }
  function setTrendGran(v) { var st = trendState(); st.gran = v; saveTrendState(st); }
  function setTrendView(v) { var st = trendState(); st.view = v; saveTrendState(st); }
  function toggleTrendStore(id) {
    var st = trendState();
    if (st.hidden[id]) delete st.hidden[id]; else st.hidden[id] = 1;
    st.picked = true; st.set = "custom";
    saveTrendState(st);
  }
  /* "Clear all" empties the chart so the reader can pick two or three stores
     without un-clicking a dozen; "Select all" is the way back. */
  function trendShowAll(show) {
    var st = trendState();
    st.hidden = {};
    if (!show) trendStores().forEach(function (s2) { st.hidden[s2.id] = 1; });
    st.picked = true; st.set = show ? "all" : "custom";
    saveTrendState(st);
  }

  var MONTHS_SHORT = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
  function monthLabel(iso) { var m = /^(\d{4})-(\d{2})/.exec(iso || ""); return m ? MONTHS_SHORT[+m[2] - 1] + " " + m[1] : iso; }

  var TREND_METRICS = [
    { key: "sold", label: "Total Sold", pct: false },
    { key: "internetSold", label: "Internet Sold", pct: false },
    { key: "internetLeads", label: "Good Internet Leads", pct: false },
    { key: "engagementPct", label: "Engagement %", pct: true, goal: engagementTarget, num: "contacted", den: "contactBase", subLabel: "contacted" },
    { key: "apptSetPct", label: "Appts Set %", pct: true, goal: apptTarget, num: "apptNum", den: "apptBase", subLabel: "appts of contacted", subLabelKey: "apptBaseLabel" },
    { key: "closingPct", label: "Internet Closing %", pct: true, goal: closingTarget, num: "internetSold", den: "internetLeads", subLabel: "sold of leads" }
  ];
  /* trendSeries row -> chart point; % metrics carry their counts for the tooltip */
  function trendPoint(row, metric) {
    var sub = "";
    if (metric.num && isNum(row[metric.num]) && isNum(row[metric.den])) {
      sub = fmtN(row[metric.num]) + " / " + fmtN(row[metric.den]) + " " +
        ((metric.subLabelKey && row[metric.subLabelKey]) || metric.subLabel);
    }
    return { d: row.date, v: row[metric.key], sub: sub };
  }
  function trendGoal(metric) {
    if (!metric.goal) return null;
    try { var g = metric.goal(); return isNum(g) ? g : null; } catch (e) { return null; }
  }
  function trendMetric(key) {
    for (var i = 0; i < TREND_METRICS.length; i++) if (TREND_METRICS[i].key === key) return TREND_METRICS[i];
    return TREND_METRICS[0];
  }

  /* Validated categorical palette (dataviz reference instance): 8 slots, both
     themes, fixed order — assigned to stores alphabetically so a filter never
     repaints the survivors. Stores past slot 8 draw in gray (solid, then dashed). */
  var TREND_SLOTS = 8;
  function trendStores() {
    var c = C();
    var out = [];
    var all = STORES().slice().sort(function (a, b) { return a.id < b.id ? -1 : 1; });
    var g = scopeGroup();
    if (g) all = all.filter(function (s2) { return g.storeIds.indexOf(s2.id) >= 0; });
    for (var i = 0; i < all.length; i++) {
      if (tSeries(all[i].id, "week").length) out.push(all[i]);
    }
    return out;
  }
  function trendColor(idx) {
    if (idx < TREND_SLOTS) return { css: "var(--viz" + (idx + 1) + ")", dash: "" };
    return { css: "var(--faint)", dash: (idx - TREND_SLOTS) % 2 === 0 ? "" : "6 4" };
  }

  /* ---- line chart: SVG marks + HTML hover layer -----------------------------
     Follows the dataviz specs: 2px round lines, ring-outlined markers, hairline
     solid grid on clean tick values, an area wash for a single series, a goal as
     a dashed hairline, and selective direct labels (end value / series name).
     The crosshair snaps to the nearest date and ONE tooltip lists every visible
     series there — value first, name second, keyed by a short stroke in the
     series color — so the reader aims at a date, never at a 2px line.
     Keyboard: focus the chart; ← → Home End move the cursor, Esc hides it.
     Tooltip DOM is built with textContent (store names are data, not markup). */

  var LC_UID = 0;

  function niceStep(maxV, pct) {
    // ~4 gridlines on clean values: 1 / 2 / 2.5 / 5 × 10^n (for % that means
    // 10 / 20 / 25 / 50 point steps)
    var raw = maxV / 4;
    if (!(raw > 0)) return pct ? 0.25 : 1;
    var pow = Math.pow(10, Math.floor(Math.log(raw) / Math.LN10));
    var f = raw / pow, s;
    if (f <= 1) s = 1; else if (f <= 2) s = 2; else if (f <= 2.5) s = 2.5; else if (f <= 5) s = 5; else s = 10;
    return s * pow;
  }

  function exactValue(v, pct) {
    if (!isNum(v)) return DASH;
    if (pct) return (Math.round(v * 1000) / 10).toString() + "%";
    return Math.round(v) === v ? fmtN(v) : String(Math.round(v * 100) / 100);
  }

  function lineChart(seriesArr, opts) {
    opts = opts || {};
    var W = 960, H = opts.compact ? 230 : (opts.tall ? 420 : 340), L = 56, R = opts.direct ? 136 : 28, T = 18, B = 36;
    var dates = {};
    seriesArr.forEach(function (sr) { sr.points.forEach(function (pt) { dates[pt.d] = 1; }); });
    var xs = Object.keys(dates).sort();
    if (!xs.length) return emptyState("No trend data", "No single-day report deltas exist for this selection yet.");
    var xi = {}; xs.forEach(function (d, i) { xi[d] = i; });

    var maxV = 0;
    seriesArr.forEach(function (sr) { sr.points.forEach(function (pt) { if (isNum(pt.v) && pt.v > maxV) maxV = pt.v; }); });
    var goal = isNum(opts.goal) && opts.goal > 0 ? opts.goal : null;
    if (goal !== null && goal > maxV) maxV = goal;
    if (isNum(opts.ceiling) && opts.ceiling > maxV) maxV = opts.ceiling;   // shared scale across small multiples
    var step = niceStep(maxV, opts.pct);
    var top = Math.max(step, Math.ceil(maxV / step - 1e-9) * step);
    // a value sitting exactly on the top gridline gets headroom — except 100%
    if (top === maxV && !(opts.pct && maxV === 1)) top += step;

    var IW = W - L - R, IH = H - T - B;
    function X(d) { return L + (xs.length === 1 ? IW / 2 : xi[d] * (IW / (xs.length - 1))); }
    function Y(v) { return T + IH - (v / top) * IH; }
    function fmtV(v) { return opts.pct ? fmtPct(v, 0) : fmtN(v); }
    function fmtD(d) { return opts.gran === "month" ? monthLabel(d) : C().formatDate(d).replace(/, \d{4}$/, ""); }
    var base = (T + IH).toFixed(1);

    /* grid + axes */
    var grid = "";
    for (var gv = 0; gv <= top + step / 1000; gv += step) {
      var gy = Y(gv).toFixed(1);
      grid += '<line x1="' + L + '" y1="' + gy + '" x2="' + (W - R) + '" y2="' + gy +
        '" stroke="' + (gv === 0 ? "var(--line)" : "var(--line-soft)") + '" stroke-width="1"/>' +
        '<text x="' + (L - 10) + '" y="' + (Y(gv) + 4).toFixed(1) + '" text-anchor="end" class="lc-tick">' +
        esc(fmtV(gv) || "0") + "</text>";
    }
    var tickEvery = Math.max(1, Math.ceil(xs.length / 8));
    var ticks = "";
    for (var t2 = 0; t2 < xs.length; t2 += tickEvery) {
      if (xs.length - t2 <= tickEvery / 2 && t2 !== xs.length - 1) continue; // leave room for the last tick
      ticks += '<text x="' + X(xs[t2]).toFixed(1) + '" y="' + (H - 12) + '" text-anchor="middle" class="lc-tick">' + esc(fmtD(xs[t2])) + "</text>";
    }
    if (xs.length > 1 && (xs.length - 1) % tickEvery !== 0) {
      ticks += '<text x="' + X(xs[xs.length - 1]).toFixed(1) + '" y="' + (H - 12) + '" text-anchor="middle" class="lc-tick">' + esc(fmtD(xs[xs.length - 1])) + "</text>";
    }

    /* goal */
    var goalSvg = "";
    if (goal !== null) {
      var gyv = Y(goal).toFixed(1);
      goalSvg = '<line x1="' + L + '" y1="' + gyv + '" x2="' + (W - R) + '" y2="' + gyv +
        '" stroke="var(--muted)" stroke-width="1" stroke-dasharray="4 4" opacity=".8"/>' +
        '<text x="' + (W - R - 4) + '" y="' + (Y(goal) - 5).toFixed(1) + '" text-anchor="end" class="lc-goal">Goal ' + esc(fmtV(goal)) + "</text>";
    }

    /* marks */
    var uid = "lc" + (++LC_UID);
    var single = seriesArr.length === 1;
    var showDots = single ? xs.length <= 70 : xs.length <= 16;
    var defs = "", areas = "", marks = "", labels = "", hoverDots = "";
    /* Monotone cubic through every point: reads as one line instead of a
       zigzag, and never overshoots a value. Returns one command per segment. */
    function curveCmds(seg) {
      var n = seg.length, cmds = [], m = [], dl = [], i2;
      if (n < 3) { for (i2 = 1; i2 < n; i2++) cmds.push("L" + seg[i2][0].toFixed(1) + " " + seg[i2][1].toFixed(1)); return cmds; }
      for (i2 = 0; i2 < n - 1; i2++) dl.push((seg[i2 + 1][1] - seg[i2][1]) / (seg[i2 + 1][0] - seg[i2][0]));
      m[0] = dl[0]; m[n - 1] = dl[n - 2];
      for (i2 = 1; i2 < n - 1; i2++) {
        if (dl[i2 - 1] * dl[i2] <= 0) m[i2] = 0;
        else {
          var h0 = seg[i2][0] - seg[i2 - 1][0], h1 = seg[i2 + 1][0] - seg[i2][0];
          m[i2] = 3 * (h0 + h1) / ((2 * h1 + h0) / dl[i2 - 1] + (h1 + 2 * h0) / dl[i2]);
        }
      }
      for (i2 = 0; i2 < n - 1; i2++) {
        var h = seg[i2 + 1][0] - seg[i2][0];
        cmds.push("C" + (seg[i2][0] + h / 3).toFixed(1) + " " + (seg[i2][1] + m[i2] * h / 3).toFixed(1) + " " +
          (seg[i2 + 1][0] - h / 3).toFixed(1) + " " + (seg[i2 + 1][1] - m[i2 + 1] * h / 3).toFixed(1) + " " +
          seg[i2 + 1][0].toFixed(1) + " " + seg[i2 + 1][1].toFixed(1));
      }
      return cmds;
    }
    var lastX = X(xs[xs.length - 1]);
    var model = { W: W, H: H, pct: !!opts.pct, gran: opts.gran || "", xs: xs, xpx: xs.map(function (d) { return Math.round(X(d) * 10) / 10; }), series: [] };

    seriesArr.forEach(function (sr, si) {
      var byDate = {};
      sr.points.forEach(function (pt) { byDate[pt.d] = pt; });
      var vals = [], ys = [], subs = [], segs = [], cur = [], last = null;
      xs.forEach(function (d) {
        var pt = byDate[d];
        var ok = pt && isNum(pt.v);
        vals.push(ok ? pt.v : null);
        ys.push(ok ? Math.round(Y(pt.v) * 10) / 10 : null);
        subs.push(ok && pt.sub ? pt.sub : "");
        if (ok) { cur.push([X(d), Y(pt.v)]); last = { d: d, v: pt.v }; }
        else if (cur.length) { segs.push(cur); cur = []; }
      });
      if (cur.length) segs.push(cur);
      model.series.push({ name: sr.name, color: sr.color, dash: sr.dash || "", v: vals, y: ys, sub: subs });
      if (!segs.length) return;

      var lines = "", dots = "";
      segs.forEach(function (seg) {
        var cmds = curveCmds(seg);
        var mv = function (p) { return "M" + p[0].toFixed(1) + " " + p[1].toFixed(1); };
        var d = mv(seg[0]) + " " + cmds.join(" ");
        /* the period still in progress is drawn dashed: it is not a drop */
        var tail = opts.partialLast && seg.length > 1 && Math.abs(seg[seg.length - 1][0] - lastX) < 0.5;
        var solid = tail ? mv(seg[0]) + " " + cmds.slice(0, -1).join(" ") : d;
        var attrs = ' fill="none" stroke="' + sr.color + '" stroke-width="2.25" stroke-linejoin="round" stroke-linecap="round"';
        if (!tail || seg.length > 2) lines += '<path d="' + solid + '"' + attrs + (sr.dash ? ' stroke-dasharray="' + sr.dash + '"' : "") + "/>";
        if (tail) lines += '<path d="' + mv(seg[seg.length - 2]) + " " + cmds[cmds.length - 1] + '"' + attrs + ' stroke-dasharray="2 5" opacity=".75"/>';
        if (single && seg.length > 1) {
          areas += '<path d="' + d + " L" + seg[seg.length - 1][0].toFixed(1) + " " + base + " L" + seg[0][0].toFixed(1) + " " + base +
            ' Z" fill="url(#' + uid + 'g)" stroke="none"/>';
        }
      });
      if (single) {
        defs = '<defs><linearGradient id="' + uid + 'g" x1="0" y1="0" x2="0" y2="1">' +
          '<stop offset="0" style="stop-color:' + sr.color + ';stop-opacity:.2"/>' +
          '<stop offset="1" style="stop-color:' + sr.color + ';stop-opacity:0"/></linearGradient></defs>';
      }
      if (showDots) {
        segs.forEach(function (seg) {
          seg.forEach(function (p) {
            dots += '<circle cx="' + p[0].toFixed(1) + '" cy="' + p[1].toFixed(1) + '" r="' + (single ? 4 : 3.5) +
              '" fill="' + sr.color + '" stroke="var(--card)" stroke-width="2"/>';
          });
        });
      } else if (last) {
        /* too dense for a marker on every point: anchor the latest one */
        dots += '<circle cx="' + X(last.d).toFixed(1) + '" cy="' + Y(last.v).toFixed(1) + '" r="4" fill="' + sr.color + '" stroke="var(--card)" stroke-width="2"/>';
      }
      marks += '<g class="lc-ser" data-si="' + si + '">' + lines + dots + "</g>";
      hoverDots += '<circle class="lc-hd" data-si="' + si + '" r="5.5" fill="' + sr.color + '" stroke="var(--card)" stroke-width="2.5" style="display:none"/>';
      if (last) {
        if (single) {
          labels += '<text x="' + (X(last.d) + 10).toFixed(1) + '" y="' + (Y(last.v) + 4).toFixed(1) + '" class="lc-end">' + esc(exactValue(last.v, opts.pct)) + "</text>";
        } else if (opts.direct && seriesArr.length <= 4) {
          labels += '<text x="' + (X(last.d) + 10).toFixed(1) + '" y="' + (Y(last.v) + 4).toFixed(1) + '" class="lc-end">' + esc(sr.name) + "</text>";
        }
      }
    });

    var hover = '<g class="lc-hover" style="display:none">' +
      '<line class="lc-x" x1="0" y1="' + T + '" x2="0" y2="' + (T + IH) + '" stroke="var(--muted)" stroke-width="1" stroke-dasharray="3 3"/>' +
      hoverDots + "</g>";

    return '<div class="lc" tabindex="0" role="group" aria-label="' + esc((opts.label || "Trend chart") + ". Use the arrow keys to read values.") +
      '" data-chart="' + esc(JSON.stringify(model)) +
      '" onpointermove="Pages.chartMove(event,this)" onpointerleave="Pages.chartLeave(this)" onblur="Pages.chartLeave(this)" onkeydown="Pages.chartKey(event,this)">' +
      '<svg viewBox="0 0 ' + W + " " + H + '" aria-hidden="true">' + defs + grid + goalSvg + areas + marks + labels + ticks + hover + "</svg>" +
      '<div class="lc-tip" hidden></div></div>';
  }

  /* Summary strip for a single series: latest (with change vs the previous
     point), average, high and low — the numbers the chart alone makes you
     hunt for. */
  function granWord(gran) { return gran === "week" ? "week" : gran === "month" ? "month" : "day"; }
  function trendStats(points, pct, gran) {
    var pts = points.filter(function (p) { return isNum(p.v); });
    if (pts.length < 2) return "";
    var last = pts[pts.length - 1], prev = pts[pts.length - 2];
    var sum = 0, hi = pts[0], lo = pts[0];
    pts.forEach(function (p) { sum += p.v; if (p.v > hi.v) hi = p; if (p.v < lo.v) lo = p; });
    var avg = sum / pts.length;
    var d = last.v - prev.v;
    var dTxt = d === 0 ? "no change" : (pct ? (d > 0 ? "+" : "") + Math.round(d * 100) + " pts" : (d > 0 ? "+" : "") + exactValue(d, false)) +
      " vs prior " + granWord(gran);
    var when = function (p) { return gran === "month" ? monthLabel(p.d) : C().formatDate(p.d).replace(/, \d{4}$/, ""); };
    function tile(label, value, sub, cls, title) {
      return '<div class="lc-stat"' + (title ? ' title="' + esc(title) + '"' : "") + '><div class="ls-l">' + esc(label) + '</div><div class="ls-v">' + esc(value) +
        '</div><div class="ls-s' + (cls ? " " + cls : "") + '">' + esc(sub) + "</div></div>";
    }
    var avgShown = pct ? fmtPct(avg, 0) : fmtN(avg);
    return '<div class="lc-stats">' +
      tile("Latest", exactValue(last.v, pct), dTxt, d > 0 ? "up" : d < 0 ? "down" : "") +
      tile("Average", avgShown, "across " + pts.length + " " + granWord(gran) + "s", "", "Exact: " + exactValue(avg, pct)) +
      tile("High", exactValue(hi.v, pct), when(hi)) +
      tile("Low", exactValue(lo.v, pct), when(lo)) +
      "</div>";
  }

  /* hover layer ---------------------------------------------------------- */

  function chartModel(el) {
    if (el._lc === undefined) {
      try { el._lc = JSON.parse(el.getAttribute("data-chart")); } catch (e) { el._lc = null; }
    }
    return el._lc;
  }

  function chartMove(evt, el) {
    var m = chartModel(el);
    if (!m) return;
    var svg = el.querySelector("svg");
    var rect = svg.getBoundingClientRect();
    if (!rect.width) return;
    var px = (evt.clientX - rect.left) * (m.W / rect.width);
    var best = 0, bd = Infinity;
    for (var i = 0; i < m.xpx.length; i++) {
      var dd = Math.abs(m.xpx[i] - px);
      if (dd < bd) { bd = dd; best = i; }
    }
    chartShow(el, best);
  }

  function chartLeave(el) {
    var g = el.querySelector(".lc-hover"), tip = el.querySelector(".lc-tip");
    if (g) g.style.display = "none";
    if (tip) tip.hidden = true;
    el.removeAttribute("data-idx");
  }

  function chartKey(evt, el) {
    var m = chartModel(el);
    if (!m) return;
    var n = m.xs.length;
    var cur = el.hasAttribute("data-idx") ? parseInt(el.getAttribute("data-idx"), 10) : n - 1;
    var next = null;
    if (evt.key === "ArrowLeft") next = Math.max(0, cur - 1);
    else if (evt.key === "ArrowRight") next = Math.min(n - 1, cur + 1);
    else if (evt.key === "Home") next = 0;
    else if (evt.key === "End") next = n - 1;
    else if (evt.key === "Escape") { chartLeave(el); return; }
    if (next === null) return;
    evt.preventDefault();
    chartShow(el, next);
  }

  function chartShow(el, idx) {
    var m = chartModel(el);
    if (!m) return;
    el.setAttribute("data-idx", String(idx));
    var svg = el.querySelector("svg");
    var g = el.querySelector(".lc-hover");
    var tip = el.querySelector(".lc-tip");
    var x = m.xpx[idx];
    g.style.display = "";
    var xl = g.querySelector(".lc-x");
    xl.setAttribute("x1", x); xl.setAttribute("x2", x);

    var rows = [];
    var hds = g.querySelectorAll(".lc-hd");
    for (var si = 0; si < m.series.length; si++) {
      var sr = m.series[si], v = sr.v[idx];
      var hd = hds[si];
      if (v === null || v === undefined) { if (hd) hd.style.display = "none"; continue; }
      if (hd) { hd.style.display = ""; hd.setAttribute("cx", x); hd.setAttribute("cy", sr.y[idx]); }
      rows.push({ sr: sr, v: v, y: sr.y[idx], sub: sr.sub[idx] });
    }
    rows.sort(function (a, b) { return b.v - a.v; });

    /* tooltip content — DOM + textContent, never markup */
    while (tip.firstChild) tip.removeChild(tip.firstChild);
    var head = document.createElement("div");
    head.className = "lc-d";
    head.textContent = m.gran === "month" ? monthLabel(m.xs[idx]) : (m.gran === "week" ? "Week of " : "") + C().formatDate(m.xs[idx]);
    tip.appendChild(head);
    if (!rows.length) {
      var none = document.createElement("div");
      none.className = "lc-none";
      none.textContent = "No report for this date";
      tip.appendChild(none);
    }
    rows.forEach(function (r) {
      var row = document.createElement("div");
      row.className = "lc-row";
      var key = document.createElement("span");
      key.className = "lc-key" + (r.sr.dash ? " dash" : "");
      key.style.borderColor = r.sr.color;
      var val = document.createElement("b");
      val.className = "lc-v";
      val.textContent = exactValue(r.v, m.pct);
      var name = document.createElement("span");
      name.className = "lc-n";
      name.textContent = r.sr.name;
      row.appendChild(key); row.appendChild(val); row.appendChild(name);
      if (r.sub) {
        var sub = document.createElement("span");
        sub.className = "lc-s";
        sub.textContent = r.sub;
        row.appendChild(sub);
      }
      tip.appendChild(row);
    });

    /* place it beside the crosshair, flipping left near the right edge */
    tip.hidden = false;
    var rect = svg.getBoundingClientRect();
    var scale = rect.width / m.W;
    var cx = x * scale;
    var tw = tip.offsetWidth, th = tip.offsetHeight;
    var left = cx + 14;
    if (left + tw > rect.width - 4) left = cx - 14 - tw;
    if (left < 0) left = 4;
    var cy = rows.length ? rows.reduce(function (s, r) { return s + r.y; }, 0) / rows.length * scale : rect.height / 2;
    var topPx = Math.max(4, Math.min(rect.height - th - 4, cy - th / 2));
    tip.style.left = Math.round(left) + "px";
    tip.style.top = Math.round(topPx) + "px";
  }

  /* Is the newest bucket still filling up? A week or month that has not ended
     (as of the newest daily report on file) is drawn dashed. */
  function trendPartial(gran, ids) {
    if (gran === "day") return false;
    var lastDay = "", lastBucket = "";
    ids.forEach(function (id) {
      var d = tSeries(id, "day"), b = tSeries(id, gran);
      if (d.length && d[d.length - 1].date > lastDay) lastDay = d[d.length - 1].date;
      if (b.length && b[b.length - 1].date > lastBucket) lastBucket = b[b.length - 1].date;
    });
    if (!lastDay || !lastBucket) return false;
    var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(lastBucket);
    if (!m) return false;
    var end = gran === "month" ? new Date(Date.UTC(+m[1], +m[2], 0)) : new Date(Date.UTC(+m[1], +m[2] - 1, +m[3] + 6));
    return lastDay < end.toISOString().slice(0, 10);
  }

  function trendControls(st, opts) {
    var tabs = '<div class="trend-tabs" role="tablist" aria-label="Metric">' +
      TREND_METRICS.map(function (m) {
        var on = st.metric === m.key;
        return '<button type="button" role="tab" class="trend-tab' + (on ? " on" : "") + '" aria-selected="' + on +
          '" onclick="Pages.setTrendMetric(\'' + m.key + '\')">' + esc(m.label) + "</button>";
      }).join("") + "</div>";
    var gran = '<span class="view-toggle" role="group" aria-label="Granularity">' +
      '<button type="button" class="vt-btn' + (st.gran === "day" ? " on" : "") + '" onclick="Pages.setTrendGran(\'day\')">Daily</button>' +
      '<button type="button" class="vt-btn' + (st.gran === "week" ? " on" : "") + '" onclick="Pages.setTrendGran(\'week\')">Weekly</button>' +
      '<button type="button" class="vt-btn' + (st.gran === "month" ? " on" : "") + '" onclick="Pages.setTrendGran(\'month\')">Monthly</button>' +
      "</span>";
    if (!opts || !opts.stores) return tabs + '<div class="cards-toolbar trend-tools">' + gran + "</div>";

    var view = '<span class="view-toggle" role="group" aria-label="Layout">' +
      '<button type="button" class="vt-btn' + (st.view !== "grid" ? " on" : "") + '" onclick="Pages.setTrendView(\'combined\')" title="Every store on one chart">One chart</button>' +
      '<button type="button" class="vt-btn' + (st.view === "grid" ? " on" : "") + '" onclick="Pages.setTrendView(\'grid\')" title="One small chart per store, same scale">Grid</button>' +
      "</span>";
    var shown = opts.stores.filter(function (entry) { return !st.hidden[entry.store.id]; }).length;
    function pill(key, label, title) {
      var on = st.set === key;
      return '<button type="button" class="ts-pill' + (on ? " on" : "") + '" aria-pressed="' + on + '"' +
        (title ? ' title="' + esc(title) + '"' : "") + ' onclick="Pages.trendPickSet(\'' + esc(key) + '\')">' + esc(label) + "</button>";
    }
    var sets = pill("top", "Top " + TREND_TOP, "The " + TREND_TOP + " stores with the most units sold in the last four weeks");
    if (!scopeGroup()) {
      var have = {};
      opts.stores.forEach(function (entry) { have[entry.store.id] = 1; });
      var groups = [];
      try { groups = C().groups() || []; } catch (e) { groups = []; }
      groups.forEach(function (g) {
        var n = (g.storeIds || []).filter(function (id) { return have[id]; }).length;
        if (n) sets += pill("g:" + g.id, g.name, n + (n === 1 ? " store" : " stores"));
      });
    }
    sets += pill("all", "All stores");
    if (st.set === "custom") sets += '<span class="ts-pill on custom">Custom <span class="ts-n">' + shown + "</span></span>";

    var picker = '<details class="trend-pick"' + (st.set === "custom" ? " open" : "") + '>' +
      '<summary>Choose stores <span class="tp-count">' + shown + " of " + opts.stores.length + " shown</span></summary>" +
      '<div class="trend-legend">' +
      opts.stores.map(function (entry) {
        var off = !!st.hidden[entry.store.id];
        return '<button type="button" class="tl-chip' + (off ? " off" : "") + '" aria-pressed="' + (!off) +
          '" onclick="Pages.toggleTrendStore(\'' + esc(entry.store.id) + '\')">' +
          '<span class="tl-dot" style="background:' + entry.color.css + '"></span>' + esc(entry.store.name) + "</button>";
      }).join("") +
      '<button type="button" class="tl-act" onclick="Pages.trendShowAll(false)"' + (shown ? "" : " disabled") + ">Clear all</button>" +
      "</div></details>";
    var hint = shown > TREND_SLOTS && st.view !== "grid"
      ? '<p class="trend-hint">One chart colors the first ' + TREND_SLOTS + ' stores and draws the rest in gray. Pick a group, or switch to <button type="button" class="link-btn" onclick="Pages.setTrendView(\'grid\')">Grid</button> for one chart per store.</p>'
      : "";
    return tabs + '<div class="cards-toolbar trend-tools"><span class="ts-pills" role="group" aria-label="Stores">' + sets + "</span>" + gran + view + "</div>" + picker + hint;
  }

  /* Ranked key beside the chart: latest value and change for every line, so
     nobody has to trace eight colors back to a legend. Hovering a row lifts
     its line. */
  function trendRank(seriesArr, metric, gran, partial) {
    var rows = [];
    seriesArr.forEach(function (sr, si) {
      var pts = sr.points.filter(function (p) { return isNum(p.v); });
      if (!pts.length) return;
      var last = pts[pts.length - 1], prev = pts.length > 1 ? pts[pts.length - 2] : null;
      rows.push({ sr: sr, si: si, v: last.v, d: prev ? last.v - prev.v : null });
    });
    if (!rows.length) return "";
    rows.sort(function (a, b) { return b.v - a.v || (a.sr.name < b.sr.name ? -1 : 1); });
    return '<aside class="trend-rank' + (partial ? " partial" : "") + '" aria-label="Latest values">' +
      '<div class="tr-head">Latest ' + esc(granWord(gran)) + (partial ? " so far" : "") + "</div>" +
      rows.map(function (r) {
        var dTxt = "", cls = "";
        if (r.d !== null && !partial) {
          dTxt = r.d === 0 ? "0" : (r.d > 0 ? "+" : "−") + (metric.pct ? Math.abs(Math.round(r.d * 100)) + " pts" : exactValue(Math.abs(r.d), false));
          cls = r.d > 0 ? " up" : r.d < 0 ? " down" : "";
        }
        return '<a class="tr-row" href="' + esc(storeHref(r.sr.id)) + '/trends" onmouseenter="Pages.trendHi(this,' + r.si + ')" onmouseleave="Pages.trendHi(this,-1)" onfocus="Pages.trendHi(this,' + r.si + ')" onblur="Pages.trendHi(this,-1)">' +
          '<span class="tr-key' + (r.sr.dash ? " dash" : "") + '" style="border-color:' + r.sr.color + '"></span>' +
          '<span class="tr-name">' + esc(r.sr.name) + "</span>" +
          '<span class="tr-v">' + esc(exactValue(r.v, metric.pct)) + "</span>" +
          '<span class="tr-d' + cls + '">' + esc(dTxt) + "</span></a>";
      }).join("") +
      (partial ? "" : '<div class="tr-foot">Change vs the ' + esc(granWord(gran)) + " before</div>") +
      "</aside>";
  }
  function trendHi(el, si) {
    var wrap = el.closest ? el.closest(".trend-main") : null;
    var lc = wrap ? wrap.querySelector(".lc") : null;
    if (!lc) return;
    var gs = lc.querySelectorAll(".lc-ser");
    for (var i = 0; i < gs.length; i++) gs[i].classList.toggle("on", gs[i].getAttribute("data-si") === String(si));
    lc.classList.toggle("hl", si >= 0);
  }

  /* Global trends: every store's history on one chart. */
  function trendsPage(range) {
    return guard(function () {
      var st = trendState();
      var metric = trendMetric(st.metric);
      var stores = trendStores();
      /* colors go to the stores on the chart, in order, so any pick of up to
         eight stores is fully colored; hidden stores keep a gray swatch */
      var vi = 0;
      var entries = stores.map(function (s2) {
        return { store: s2, color: st.hidden[s2.id] ? { css: "var(--faint)", dash: "" } : trendColor(vi++) };
      });
      var seriesArr = [];
      entries.forEach(function (entry) {
        if (st.hidden[entry.store.id]) return;
        var pts = tSeries(entry.store.id, st.gran).map(function (row) { return trendPoint(row, metric); });
        seriesArr.push({ id: entry.store.id, name: entry.store.name, color: entry.color.css, dash: entry.color.dash, points: pts });
      });
      var partial = trendPartial(st.gran, seriesArr.map(function (sr) { return sr.id; }));
      var sg = scopeGroup();
      var head = pageHead("Trends", (sg ? sg.name + " · " : "") + "Performance over time, independent of the timeframe picker");
      var chartHtml;
      if (!seriesArr.length) {
        chartHtml = '<div class="fig-card panel">' + emptyState("No stores selected", "Pick a set above, or open Choose stores.") + "</div>";
      } else if (st.view === "grid") {
        /* small multiples: one chart per store on ONE shared scale, so a tall
           line means a big number, not a different axis */
        var ceiling = 0;
        seriesArr.forEach(function (sr) { sr.points.forEach(function (pt) { if (isNum(pt.v) && pt.v > ceiling) ceiling = pt.v; }); });
        chartHtml = '<div class="trend-grid">' + seriesArr.map(function (sr) {
              var lastPt = null;
              for (var q = sr.points.length - 1; q >= 0; q--) if (isNum(sr.points[q].v)) { lastPt = sr.points[q]; break; }
              return '<div class="trend-cell panel">' +
                '<div class="tc-head"><span class="tl-dot" style="background:' + sr.color + '"></span>' +
                '<a class="tc-name" href="' + esc(storeHref(sr.id)) + '/trends">' + esc(sr.name) + "</a>" +
                (lastPt ? '<span class="tc-last" title="Latest ' + esc(granWord(st.gran)) + '">' + esc(exactValue(lastPt.v, metric.pct)) + "</span>" : "") +
                "</div>" +
                lineChart([sr], { pct: metric.pct, direct: false, compact: true, gran: st.gran, goal: trendGoal(metric), ceiling: ceiling, partialLast: partial, label: metric.label + " over time for " + sr.name }) +
                "</div>";
            }).join("") + "</div>";
      } else {
        chartHtml = '<div class="trend-main panel">' +
          '<div class="tm-chart"><div class="tm-title">' + esc(metric.label) + ' <span class="tm-sub">' +
          (st.gran === "day" ? "by day" : st.gran === "month" ? "by month" : "by week") + "</span></div>" +
          lineChart(seriesArr, { pct: metric.pct, direct: false, tall: true, gran: st.gran, goal: trendGoal(metric), partialLast: partial, label: metric.label + " over time by store" }) +
          "</div>" + trendRank(seriesArr, metric, st.gran, partial) + "</div>";
      }
      return '<section class="page" id="page-trends">' + head +
        trendControls(st, { stores: entries }) +
        chartHtml +
        '<p class="roster-note">' + (partial ? "The dotted end of each line is the " + granWord(st.gran) + " still in progress. " : "") +
        "A store’s line starts on its first daily report. The one-block catch-up report a store sends when it joins mid-month is excluded — it cannot be placed on a single " +
        granWord(st.gran) + "." + (st.gran === "month" ? " Year-over-year appears on this view once a second year of history is loaded." : "") + "</p>" +
        "</section>";
    });
  }

  /* Single-store trend section for the store performance page. */
  function storeTrendSection(storeId, storeName) {
    var c = C();
    var st = trendState();
    var metric = trendMetric(st.metric);
    var pts = tSeries(storeId, st.gran).map(function (row) { return trendPoint(row, metric); });
    if (!pts.length) return "";
    return '<h2 class="section-title">Performance Over Time</h2>' +
      trendControls(st, null) +
      '<div class="fig-card panel">' +
      trendStats(pts, metric.pct, st.gran) +
      lineChart([{ id: storeId, name: storeName, color: "var(--viz1)", dash: "", points: pts }],
        { pct: metric.pct, direct: false, gran: st.gran, goal: trendGoal(metric), partialLast: trendPartial(st.gran, [storeId]), label: metric.label + " over time for " + storeName }) +
      "</div>";
  }

  /* Expand/collapse for the drill-down rows in the lead-type table. Expanding
     reveals direct children only; collapsing hides every descendant and resets
     their expanders, so re-opening a lead type never dumps the whole make list. */
  function toggleRows(btn) {
    var tr = btn.closest ? btn.closest("tr") : null;
    if (!tr) return;
    var table = tr.closest("table");
    var path = tr.getAttribute("data-path");
    if (!table || !path) return;
    var expanded = btn.getAttribute("aria-expanded") === "true";
    var rows = table.querySelectorAll("tr[data-parent]");
    for (var i = 0; i < rows.length; i++) {
      var row = rows[i];
      if (expanded) {
        // collapse: hide the whole subtree beneath this row
        var p = row.getAttribute("data-path") || "";
        if (p.indexOf(path + "/") === 0) {
          row.hidden = true;
          var b = row.querySelector(".expander");
          if (b) b.setAttribute("aria-expanded", "false");
        }
      } else if (row.getAttribute("data-parent") === path) {
        row.hidden = false;
      }
    }
    btn.setAttribute("aria-expanded", expanded ? "false" : "true");
  }

  /* ----------------------------------------------------------------- export */

  /* ============================================================== 6b. USERS
     Admin-only user management against the dashboard API (Cognito behind it).
     Admins see everything; a member sees the groups and stores ticked here. */

  var ADMIN = { users: null, loading: false, error: null, editing: null, creating: false, busy: false };

  function adminLoad() {
    if (!global.Auth) return;
    ADMIN.loading = true; ADMIN.error = null;
    global.Auth.api("/users").then(function (res) {
      ADMIN.users = res.users || [];
    }).catch(function (err) {
      ADMIN.error = err.message || "Could not load users";
    }).then(function () {
      ADMIN.loading = false;
      if (global.App) global.App.render();
    });
  }

  /* Admins get the list fetched in the background right after the dashboard
     opens, so the Users page has it by the time they click. */
  function adminPrefetch() {
    var me = global.DASH_USER;
    if (me && me.admin && ADMIN.users === null && !ADMIN.loading) adminLoad();
  }

  /* The invite / edit form. `u` is null for a new invite. */
  function adminForm(u) {
    var c = C();
    var isNew = !u;
    var me = global.DASH_USER || {};
    var isMe = !isNew && (u.username === me.email || u.email === me.email);
    var sel = {};
    ((u && u.stores) || []).forEach(function (x) { sel[x] = 1; });
    var groups = (c.groups ? c.groups() : []).slice();
    var stores = STORES().filter(function (s) { return !s.parent; }).sort(function (a, b) { return a.name < b.name ? -1 : 1; });
    var role = u ? (u.role || (u.admin ? "admin" : "client")) : "client";
    var admin = role === "admin";
    var submit = isNew ? "Pages.adminCreate(this)" : "Pages.adminSave(this, '" + esc(u.username) + "')";
    function roleCard(value, title, sub) {
      return '<label class="uf-role' + (role === value ? " on" : "") + '"><input type="radio" name="role" value="' + value + '"' + (role === value ? " checked" : "") + (isMe ? " disabled" : "") + ' onchange="Pages.adminFormChange(this.form)">' +
        '<span class="uf-radio"></span><span><b>' + title + "</b><small>" + sub + "</small></span></label>";
    }

    var groupRows = groups.map(function (g) {
      return '<label class="uf-check uf-group' + (sel[g.id] ? " on" : "") + '"><input type="checkbox" name="access" value="' + esc(g.id) + '"' + (sel[g.id] ? " checked" : "") +
        ' onchange="Pages.adminFormChange(this.form)"><span class="uf-name">' + esc(g.name) + '</span><span class="uf-n">' + g.storeIds.length + " stores</span></label>";
    }).join("") || '<p class="muted">No owner groups yet.</p>';
    var storeRows = stores.map(function (st) {
      return '<label class="uf-check uf-store' + (sel[st.id] ? " on" : "") + '" data-name="' + esc(st.name.toLowerCase()) + '"><input type="checkbox" name="access" value="' + esc(st.id) + '"' + (sel[st.id] ? " checked" : "") +
        ' onchange="Pages.adminFormChange(this.form)"><span class="uf-name">' + esc(st.name) + "</span></label>";
    }).join("");

    return '<form class="user-form" onsubmit="return ' + submit + '" data-mode="' + (isNew ? "new" : "edit") + '">' +
      '<div class="uf-row uf-two">' +
        '<label class="uf-field"><span class="uf-label">Email</span><input type="email" name="email" required placeholder="name@dealership.com" value="' + esc(u ? (u.email || "") : "") + '"' + (isNew ? "" : " readonly") + "></label>" +
        '<label class="uf-field"><span class="uf-label">Name <em>(optional)</em></span><input type="text" name="name" placeholder="Jane Doe" value="' + esc(u ? (u.name || "") : "") + '"></label>' +
      "</div>" +
      '<div class="uf-label">Role</div>' +
      '<div class="uf-roles uf-roles-3">' +
        roleCard("client", "Client", "Dealer staff: sees only the stores you pick below") +
        roleCard("staff", "Staff", "Coach: the stores you pick below, plus goals and settings") +
        roleCard("admin", "Admin", "Sees every store, manages users and the intake log") +
      "</div>" +
      '<div class="uf-access' + (admin ? " is-admin" : "") + '">' +
        '<div class="uf-access-head"><span class="uf-label">Access</span><span class="uf-count" data-count>' + adminCountText(u ? u.stores : [], groups) + "</span></div>" +
        '<div class="uf-access-grid">' +
          '<div class="uf-box"><div class="uf-box-head"><b>Owner groups</b> <span class="muted">\u00b7 every store in the group</span></div>' + groupRows + "</div>" +
          '<div class="uf-box"><div class="uf-box-head uf-stores-head"><b>Stores</b>' +
            '<span class="uf-filter"><span class="search-ico" aria-hidden="true">\u2315</span><input type="search" placeholder="Filter stores" aria-label="Filter stores" oninput="Pages.adminFilterStores(this)"></span>' +
            '<button type="button" class="uf-clear" onclick="Pages.adminClear(this.form)">Clear</button></div>' +
            '<div class="uf-store-grid">' + storeRows + "</div></div>" +
        "</div>" +
      "</div>" +
      '<div class="uf-foot">' +
        '<button type="submit" class="btn btn-accent uf-submit">' + (isNew ? "Send invite" : "Save changes") + "</button>" +
        '<button type="button" class="btn" onclick="Pages.adminCancel()">Cancel</button>' +
        (isNew ? '<span class="muted">They\u2019ll get an email with a temporary password and set their own on first sign-in.</span>' : "") +
        '<span class="lg-msg uf-msg" role="alert"></span>' +
      "</div></form>";
  }

  function adminCountText(ids, groups) {
    var gset = {}; (groups || []).forEach(function (g) { gset[g.id] = 1; });
    var ng = 0, ns = 0;
    (ids || []).forEach(function (id) { if (gset[id]) ng++; else ns++; });
    return ng + (ng === 1 ? " group" : " groups") + " \u00b7 " + ns + (ns === 1 ? " store" : " stores") + " selected";
  }

  function adminFormChange(form) {
    var isAdmin = form.elements.role && form.elements.role.value === "admin";
    var access = form.querySelector(".uf-access");
    if (access) access.classList.toggle("is-admin", !!isAdmin);
    var roles = form.querySelectorAll(".uf-role");
    for (var i = 0; i < roles.length; i++) roles[i].classList.toggle("on", roles[i].querySelector("input").checked);
    var checks = form.querySelectorAll(".uf-check");
    var picked = [];
    for (var j = 0; j < checks.length; j++) {
      var input = checks[j].querySelector("input");
      checks[j].classList.toggle("on", input.checked);
      if (input.checked) picked.push(input.value);
    }
    var count = form.querySelector("[data-count]");
    if (count) count.textContent = adminCountText(picked, C().groups ? C().groups() : []);
  }
  function adminFilterStores(input) {
    var q = String(input.value || "").trim().toLowerCase();
    var rows = input.form.querySelectorAll(".uf-store");
    for (var i = 0; i < rows.length; i++) rows[i].hidden = q !== "" && rows[i].getAttribute("data-name").indexOf(q) === -1;
  }
  function adminClear(form) {
    var boxes = form.querySelectorAll('input[name="access"]');
    for (var i = 0; i < boxes.length; i++) boxes[i].checked = false;
    adminFormChange(form);
  }
  function adminPickedValues(form) {
    var out = [];
    var boxes = form.querySelectorAll('input[name="access"]:checked');
    for (var i = 0; i < boxes.length; i++) out.push(boxes[i].value);
    return out;
  }
  function adminLabel(ids) {
    var c = C();
    var names = (ids || []).map(function (id) {
      var g = c.groupById ? c.groupById(id) : null;
      if (g) return g.name + " (group)";
      var st = c.storeById ? c.storeById(id) : null;
      return st ? st.name : id;
    });
    return names.length ? names.join(", ") : "\u2014";
  }
  /* The "Sees" cell: a few chips and a "+N more" that carries the full list. */
  function adminAccessChips(ids) {
    var c = C();
    var items = (ids || []).map(function (id) {
      var g = c.groupById ? c.groupById(id) : null;
      if (g) return { name: g.name, group: true };
      var st = c.storeById ? c.storeById(id) : null;
      return { name: st ? st.name : id, group: false };
    });
    if (!items.length) return '<span class="muted">No stores yet</span>';
    var MAX = 3;
    var html = items.slice(0, MAX).map(function (x) {
      return '<span class="acc-chip' + (x.group ? " grp" : "") + '" title="' + (x.group ? "Group" : "Store") + '">' + esc(x.name) + "</span>";
    }).join("");
    if (items.length > MAX) {
      html += '<span class="acc-chip more" title="' + esc(items.slice(MAX).map(function (x) { return x.name; }).join(", ")) + '">+' + (items.length - MAX) + " more</span>";
    }
    return '<span class="acc-chips">' + html + "</span>";
  }
  function initialsOf(u) {
    var src = (u.name || u.email || "?").trim();
    var parts = src.split(/[\s@._-]+/).filter(Boolean);
    return ((parts[0] || "?")[0] + (parts[1] ? parts[1][0] : "")).toUpperCase();
  }

  function adminPage() {
    return guard(function () {
      if (ADMIN.users === null && !ADMIN.loading && !ADMIN.error) adminLoad();
      var me = global.DASH_USER || {};
      var head = '<div class="page-head dash-head"><div><h1>Users</h1><p class="page-sub">Who can sign in, and which stores each person sees.</p></div>' +
        '<div class="dash-actions"><button type="button" class="btn btn-accent" onclick="Pages.adminNew()"' + (ADMIN.creating ? " disabled" : "") + '><span aria-hidden="true">+</span> Invite someone</button></div></div>';
      var create = ADMIN.creating ? '<section class="panel user-panel">' + adminForm(null) + "</section>" : "";

      var list;
      if (ADMIN.loading && ADMIN.users === null) list = '<section class="panel"><p class="muted">Loading users\u2026</p></section>';
      else if (ADMIN.error) list = '<section class="panel"><p class="delta down">' + esc(ADMIN.error) + '</p><button type="button" class="ghost-btn" onclick="Pages.adminReload()">Try again</button></section>';
      else {
        var rows = (ADMIN.users || []).map(function (u) {
          var isMe = u.username === me.email || u.email === me.email;
          var status = u.status === "FORCE_CHANGE_PASSWORD" ? '<span class="pill warn"><span class="dot"></span>Invited</span>'
            : (!u.enabled ? '<span class="pill bad"><span class="dot"></span>Disabled</span>' : '<span class="pill good"><span class="dot"></span>Active</span>');
          var editing = ADMIN.editing === u.username;
          var main = "<tr" + (editing ? ' class="editing"' : "") + ">" +
            '<td class="name"><span class="person"><span class="avatar">' + esc(initialsOf(u)) + "</span><span class=\"person-text\"><b>" + esc(u.name || (u.email || "").split("@")[0]) + (isMe ? ' <span class="muted">(you)</span>' : "") + "</b><small>" + esc(u.email || u.username) + "</small></span></span></td>" +
            "<td>" + (u.role === "admin" || u.admin ? '<span class="pill good role-pill"><span class="dot"></span>Admin</span>'
              : (u.role === "staff" ? '<span class="pill warn role-pill"><span class="dot"></span>Staff</span>' : '<span class="pill none role-pill">Client</span>')) + "</td>" +
            '<td class="admin-access">' + (u.admin ? '<span class="acc-chips"><span class="acc-chip grp">All stores</span></span>' : adminAccessChips(u.stores)) + "</td>" +
            "<td>" + status + "</td>" +
            '<td class="admin-actions">' +
              '<button type="button" class="btn btn-sm" onclick="Pages.adminEdit(\'' + esc(u.username) + '\')">' + (editing ? "Close" : "Edit") + "</button>" +
              (u.status === "FORCE_CHANGE_PASSWORD" ? '<button type="button" class="ghost-btn" onclick="Pages.adminResend(\'' + esc(u.username) + '\')">Resend invite</button>' : "") +
              (!isMe ? '<button type="button" class="ghost-btn" onclick="Pages.adminToggle(\'' + esc(u.username) + '\',' + (u.enabled ? "false" : "true") + ')">' + (u.enabled ? "Disable" : "Enable") + "</button>" : "") +
              (!isMe ? '<button type="button" class="ghost-btn danger" onclick="Pages.adminDelete(\'' + esc(u.username) + '\')">Delete</button>' : "") +
            "</td></tr>";
          return main;
        }).join("");
        var editingUser = ADMIN.editing ? (ADMIN.users || []).filter(function (u) { return u.username === ADMIN.editing; })[0] : null;
        var editPanel = editingUser
          ? '<section class="panel user-panel" id="user-edit"><h2 class="section-title">Editing ' + esc(editingUser.name || editingUser.email || "") +
            ' <span class="section-sub">' + esc(editingUser.email || "") + "</span></h2>" + adminForm(editingUser) + "</section>"
          : "";
        list = editPanel + '<h2 class="stores-title people-title">People with access <span class="stores-count">' + (ADMIN.users || []).length + "</span></h2>" +
          tableWrap("<thead><tr><th>Person</th><th>Role</th><th>Sees</th><th>Status</th><th></th></tr></thead><tbody>" + rows + "</tbody>", "admin-tbl");
      }
      return '<section class="page" id="page-admin">' + head + create + list + "</section>";
    });
  }

  function adminMsg(form, text, kind) {
    var m = form.querySelector(".uf-msg");
    if (m) { m.textContent = text || ""; m.className = "lg-msg uf-msg" + (kind ? " " + kind : ""); }
  }
  function adminNew() { ADMIN.creating = true; ADMIN.editing = null; if (global.App) global.App.render(); setTimeout(function () { var f = document.querySelector('.user-form[data-mode="new"] input[name=email]'); if (f) f.focus(); }, 50); }
  function adminCancel() { ADMIN.creating = false; ADMIN.editing = null; if (global.App) global.App.render(); }
  function adminCreate(form) {
    var role = form.elements.role.value;
    var admin = role === "admin";
    var body = { email: form.elements.email.value.trim(), name: form.elements.name.value.trim(), role: role, admin: admin, stores: admin ? [] : adminPickedValues(form) };
    if (!admin && !body.stores.length) { adminMsg(form, "Pick at least one group or store, or make them an admin.", "bad"); return false; }
    adminMsg(form, "Sending invite\u2026", "good");
    global.Auth.api("/users", { method: "POST", body: body }).then(function () {
      ADMIN.creating = false; adminLoad();
    }).catch(function (err) { adminMsg(form, err.message, "bad"); });
    return false;
  }
  function adminSave(form, username) {
    var body = { name: form.elements.name.value.trim(), stores: adminPickedValues(form) };
    if (!form.elements.role.disabled) body.role = form.elements.role.value;
    adminMsg(form, "Saving\u2026", "good");
    global.Auth.api("/users/" + encodeURIComponent(username), { method: "PATCH", body: body }).then(function () {
      ADMIN.editing = null; adminLoad();
    }).catch(function (err) { adminMsg(form, err.message, "bad"); });
    return false;
  }
  function adminEdit(username) {
    ADMIN.editing = ADMIN.editing === username ? null : username; ADMIN.creating = false;
    if (global.App) global.App.render();
    if (ADMIN.editing) setTimeout(function () { var p = document.getElementById("user-edit"); if (p && p.scrollIntoView) p.scrollIntoView({ behavior: "smooth", block: "start" }); }, 40);
  }
  function adminReload() { ADMIN.users = null; ADMIN.error = null; adminLoad(); }
  function adminToggle(username, enabled) {
    global.Auth.api("/users/" + encodeURIComponent(username), { method: "PATCH", body: { enabled: enabled } }).then(adminLoad).catch(function (err) { global.alert(err.message); });
  }
  function adminResend(username) {
    global.Auth.api("/users/" + encodeURIComponent(username) + "/resend", { method: "POST", body: {} }).then(function () { global.alert("Invite re-sent to " + username); adminLoad(); }).catch(function (err) { global.alert(err.message); });
  }
  function adminDelete(username) {
    if (!global.confirm("Delete the login for " + username + "? They will no longer be able to sign in.")) return;
    global.Auth.api("/users/" + encodeURIComponent(username), { method: "DELETE" }).then(adminLoad).catch(function (err) { global.alert(err.message); });
  }

  /* ============================================================== 7. LOGS
     What entered the dashboard on each refresh. The numbers come from the
     pipeline itself (pipeline/runs.jsonl), so this answers "did today's data
     actually land?" without anyone opening a terminal. */

  function logsPage() {
    return guard(function () {
      var runs = DATA().runs || [];
      var head = pageHead("Logs", "What each refresh brought in \u00b7 newest first");
      if (!runs.length) {
        return '<section class="page" id="page-logs">' + head +
          emptyState("No runs recorded yet",
                     "The log starts filling on the next refresh.") + "</section>";
      }

      function dayOf(at) { return String(at || "").slice(0, 10); }

      /* runs logged before Nov 2026 carry no "benign" flag: apply the same rule */
      function isBenign(sk) {
        if (typeof sk.benign === "boolean") return sk.benign;
        var r = String(sk.reason || "");
        return r.indexOf("had no usable rows") >= 0 || r.indexOf("no usable user rows") >= 0;
      }

      /* Health of the newest run, up front: a store that stopped updating or
         files the parser keeps rejecting are the two things that hid the
         October DriveCentric outage for 18 days. Empty exports don't count. */
      function healthBanner(run) {
        var h = run.health || {};
        var stale = h.stale || [];
        var rejected = (run.skipped || []).filter(function (sk) { return !isBenign(sk); });
        if (!stale.length && !rejected.length) {
          return '<div class="banner ok-banner" role="status"><strong>All sources healthy.</strong>' +
            " Every store sent a Current Month KPI report within the last 3 days and every file parsed on the newest run (" +
            esc(run.at || "?") + ").</div>";
        }
        var html = '<div class="banner warn-banner" role="status"><strong>Needs attention</strong>' +
          " \u2014 newest run " + esc(run.at || "?");
        if (stale.length) {
          html += "<p>Stores with no Current Month KPI report in the last 3 days:</p><ul>" + stale.map(function (st) {
            return "<li>" + esc(st.name || st.id) + " \u2014 newest Current Month report " + esc(st.through || "?") +
              " (" + esc(fmtN(st.days)) + " days old)</li>";
          }).join("") + "</ul><p>If the store's other reports still arrive, its scheduled Current Month report was probably re-saved with a fixed custom date range. Set the Date Range back to Month to Date in VinSolutions.</p>";
        }
        if (rejected.length) {
          var byReason = {};
          rejected.forEach(function (sk) { byReason[sk.reason] = (byReason[sk.reason] || 0) + 1; });
          html += "<p>Files the parser rejected (" + esc(fmtN(rejected.length)) + "):</p><ul>" +
            Object.keys(byReason).sort(function (a, b) { return byReason[b] - byReason[a]; }).map(function (r) {
              return "<li>" + esc(fmtN(byReason[r])) + " \u00d7 " + esc(r) + "</li>";
            }).join("") + "</ul>";
        }
        html += "<p>Most likely a report changed format or a scheduled email stopped. Expand the run below for the files and stores involved.</p></div>";
        return html;
      }

      /* stores whose newest report is the day the run happened */
      function freshCount(run) {
        var d = dayOf(run.at), n = 0;
        (run.stores || []).forEach(function (st) { if (st.through === d) n++; });
        return n;
      }

      var rows = runs.map(function (run, i) {
        var g = run.gmail || null;
        var f = run.files || {};
        var sn = run.snapshots || {};
        var fresh = freshCount(run);
        var total = (run.stores || []).length;
        var skipped = run.skipped || [];
        var problems = skipped.filter(function (sk) { return !isBenign(sk); }).length;
        var empties = skipped.length - problems;
        var path = "run:" + i;
        var kids = (run.stores || []).slice().sort(function (a, b) {
          return (a.through || "") < (b.through || "") ? 1 : -1;
        });

        var main = '<tr class="lt-row" data-path="' + esc(path) + '">' +
          '<td class="name depth-0"><button type="button" class="expander" aria-expanded="false"' +
          ' onclick="Pages.toggleRows(this)" title="Show every store and any files that were skipped">' +
          '<span class="chev" aria-hidden="true"></span>' + esc(run.at || "?") + "</button></td>" +
          td(g ? num(g["new"], "") : na("This run pre-dates the Gmail log"),
             "", g ? g.messages + " messages in the label \u00b7 " + g.attachments + " attachments saved" : "") +
          td(num((f.workbooks || 0) + (f.pdfs || 0) + (f.matadorCsv || 0) + (f.otherCsv || 0), ""), "",
             "Excel " + (f.workbooks || 0) + " \u00b7 PDF " + (f.pdfs || 0) +
             " \u00b7 Matador CSV " + (f.matadorCsv || 0) + " \u00b7 other CSV " + (f.otherCsv || 0)) +
          td(sn["new"] ? '<b>+' + esc(fmtN(sn["new"])) + "</b>" : num(0, ""), "",
             "Total kept after de-duplication: " + fmtN(sn.total || 0) +
             " \u00b7 parsed " + fmtN(sn.parsed || 0) +
             " \u00b7 duplicate sends dropped " + fmtN(sn.duplicatesDropped || 0)) +
          td(num(run.matadorRows, ""), "", "Rows in the Matador user exports") +
          td(num(run.covideoRows, ""), "", "Rows in the Covideo usage exports") +
          td(esc(fmtN(fresh)) + '<span class="muted"> / ' + esc(fmtN(total)) + "</span>",
             fresh === total ? "good" : fresh ? "warn" : "bad",
             "Stores whose Current Month KPI report is dated the day this run happened") +
          td((problems ? '<span class="delta down">' + esc(fmtN(problems)) + "</span>" : num(0, "")) +
             (empties ? '<span class="muted"> +' + esc(fmtN(empties)) + " empty</span>" : ""),
             "", (problems ? problems + " file(s) rejected by the parser" : "Every file parsed") +
             (empties ? " \u00b7 " + empties + " empty export(s), expected on days with no data" : "")) +
          "</tr>";

        var detail = kids.map(function (st) {
          var stale = st.through !== dayOf(run.at);
          return '<tr class="inv-row" data-path="' + esc(path + "/s:" + st.id) + '" data-parent="' +
            esc(path) + '" hidden>' +
            '<td class="name depth-1">' + esc(st.name || st.id) + "</td>" +
            '<td class="num" colspan="6">' + esc(st.through || "\u2014") +
            (st.lastAny && st.lastAny !== st.through ? '<span class="muted"> (other reports through ' + esc(st.lastAny) + ")</span>" : "") + "</td>" +
            td(stale ? '<span class="delta down">stale</span>' : '<span class="delta up">ok</span>', "",
               stale ? "No Current Month KPI report dated the day of this run" : "Current Month report dated the day of this run") +
            "</tr>";
        }).join("");

        detail += (run.skipped || []).map(function (sk) {
          return '<tr class="inv-row" data-path="' + esc(path + "/x") + '" data-parent="' + esc(path) + '" hidden>' +
            '<td class="name depth-1">' + esc(sk.file) + "</td>" +
            '<td colspan="7" class="note-cell">' +
            (isBenign(sk) ? '<span class="muted">empty export</span> \u00b7 ' : '<span class="delta down">rejected</span> \u00b7 ') +
            esc(sk.reason) + "</td></tr>";
        }).join("");

        return main + detail;
      }).join("");

      var header = "<thead><tr><th>Run</th>" +
        '<th class="num" title="New messages found in the SCOTT REPORTS label">New emails</th>' +
        '<th class="num" title="Every report file the pipeline read this run">Files read</th>' +
        '<th class="num" title="Report snapshots this run added">New snapshots</th>' +
        '<th class="num">Matador rows</th>' +
        '<th class="num">Covideo rows</th>' +
        '<th class="num" title="Stores whose Current Month KPI report is dated the day of the run">Stores up to date</th>' +
        '<th class="num">Problems</th></tr></thead>';

      return '<section class="page" id="page-logs">' + head + healthBanner(runs[0]) +
        tableWrap(header + "<tbody>" + rows + "</tbody>", "logs-tbl") +
        '<p class="roster-note">Each row expands to every store with the date of its newest Current Month KPI report, plus any file the pipeline could not use.</p>' +
        "</section>";
    });
  }

  global.Pages = {
    logs: logsPage,
    openSource: openSource,
    toggleRows: toggleRows,
    toggleStatus: toggleStatus,
    admin: adminPage,
    adminCreate: adminCreate, adminSave: adminSave, adminEdit: adminEdit, adminReload: adminReload,
    adminToggle: adminToggle, adminResend: adminResend, adminDelete: adminDelete,
    adminNew: adminNew, adminCancel: adminCancel, adminFormChange: adminFormChange, adminFilterStores: adminFilterStores, adminClear: adminClear,
    setActivitySource: setActivitySource,
    trends: trendsPage,
    setTrendMetric: setTrendMetric,
    setTrendGran: setTrendGran,
    toggleTrendStore: toggleTrendStore,
    trendShowAll: trendShowAll,
    adminPrefetch: adminPrefetch,
    trendShowTop: trendShowTop,
    trendPickSet: trendPickSet,
    trendHi: trendHi,
    setTrendView: setTrendView,
    setScope: setScope,
    chartMove: chartMove,
    chartLeave: chartLeave,
    chartKey: chartKey,
    toggleActivityGroups: toggleActivityGroups,
    exportActivity: exportActivity,
    group: groupPage,
    monogramFor: monogramFor,
    setStoreView: setStoreView,
    filterStores: filterStores,
    filterStatus: filterStatus,
    storeStatusFor: storeStatusFor,
    familyHasData: familyHasData, parentIdOf: parentIdOf, setSegment: setSegment, setRepGoal: setRepGoal,
    overview: overview,
    stores: storesPage,
    storeDetail: storeDetail,
    storeActivity: storeActivity,
    storeInternet: storeInternet,
    activity: activity,
    internet: internet,
    sources: sources
  };
})(window);
