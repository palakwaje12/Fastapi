/* ==========================================================================
   Student Management Dashboard: client-side logic
   Sections: config, helpers, API layer, UI helpers, pages, theme, boot
   ========================================================================== */
"use strict";

(function () {
  // ---------------------------------------------------------------- config
  const API_BASE = (document.body.dataset.apiBase || "http://127.0.0.1:8000").replace(/\/+$/, "");
  const REQUEST_TIMEOUT_MS = 6000;
  const HEALTH_INTERVAL_MS = 15000;

  const GRADE_ORDER = ["A+", "A", "B", "C", "F"];
  const GRADE_COLORS = { "A+": "#22C55E", A: "#14B8A6", B: "#3B82F6", C: "#F59E0B", F: "#EF4444" };
  const GRADE_CLASS = { "A+": "ap", A: "a", B: "b", C: "c", F: "f" };

  const PAGES = {
    dashboard: { title: "Dashboard", subtitle: "Live overview of marks, grades and courses.", load: loadDashboard },
    view: { title: "Students", subtitle: "Search, review and export every student record.", load: loadView },
    add: { title: "Add student", subtitle: "Create a new record. Inputs are validated before they're sent.", load: loadAdd },
    update: { title: "Update student", subtitle: "Fetch a record, change what you need and save.", load: renderUpdate },
    delete: { title: "Delete student", subtitle: "Review a record and remove it after confirming.", load: renderDelete },
    pagination: { title: "Pagination", subtitle: "Browse students one page at a time.", load: loadPagination },
    sort: { title: "Sort students", subtitle: "Order students by age or grade.", load: loadSort },
  };

  const state = {
    page: "dashboard",
    students: [],        // cache for the "View students" page
    viewRows: [],        // rows currently shown (after filtering), used by CSV export
    viewError: null,
    dashboardData: null, // cache so charts can be redrawn when the theme changes
    update: null,        // student currently loaded on the Update page
    remove: null,        // student currently loaded on the Delete page
  };

  // --------------------------------------------------------------- helpers
  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));
  const clone = (templateId) => document.getElementById(templateId).content.firstElementChild.cloneNode(true);
  const cssVar = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  const field = (form, name) => form.elements.namedItem(name);

  function gradeFor(marks) {
    const m = Number(marks);
    if (!Number.isFinite(m)) return "F";
    if (m >= 90) return "A+";
    if (m >= 80) return "A";
    if (m >= 70) return "B";
    if (m >= 60) return "C";
    return "F";
  }

  function normalize(record) {
    return {
      id: String(record.id ?? ""),
      name: record.name ?? "",
      age: record.age,
      course: record.course ?? "",
      marks: record.marks,
      grade: gradeFor(record.marks),
    };
  }

  // ------------------------------------------------------------- API layer
  let pendingRequests = 0;
  function trackBusy(delta) {
    pendingRequests = Math.max(0, pendingRequests + delta);
    $("#loadbar").classList.toggle("is-active", pendingRequests > 0);
  }

  function formatError(data, status) {
    if (data && typeof data === "object" && "detail" in data) {
      const detail = data.detail;
      if (Array.isArray(detail)) {
        // 422 validation errors from pydantic
        return detail
          .map((item) => {
            const loc = (item.loc || []).filter((part) => part !== "body").join(".");
            return loc ? `${loc}: ${item.msg}` : item.msg;
          })
          .join("; ");
      }
      return String(detail);
    }
    return status >= 500 ? `The server hit an internal error (HTTP ${status}).` : `Request failed (HTTP ${status}).`;
  }

  /** Resolves to {ok, status, data} or {ok:false, status, error}. Never throws. */
  async function api(method, path, { params, body, silent = false } = {}) {
    const url = new URL(API_BASE + path);
    if (params) Object.entries(params).forEach(([key, value]) => url.searchParams.set(key, value));

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    if (!silent) trackBusy(1);

    try {
      const response = await fetch(url, {
        method,
        headers: body ? { "Content-Type": "application/json" } : undefined,
        body: body ? JSON.stringify(body) : undefined,
        signal: controller.signal,
      });
      const text = await response.text();
      let data = text;
      try { data = JSON.parse(text); } catch (_) { /* keep raw text */ }
      if (response.ok) return { ok: true, status: response.status, data };
      return { ok: false, status: response.status, error: formatError(data, response.status) };
    } catch (err) {
      const timedOut = err && err.name === "AbortError";
      return {
        ok: false,
        status: 0,
        error: timedOut
          ? "The API took too long to respond. Try again."
          : `Can't reach the API at ${API_BASE}. Is uvicorn running, and is CORS enabled?`,
      };
    } finally {
      clearTimeout(timer);
      if (!silent) trackBusy(-1);
    }
  }

  /** GET /student returns {id: {...}}; flatten into an array of records. */
  async function fetchStudents() {
    const res = await api("GET", "/student");
    if (!res.ok) return res;
    if (!res.data || typeof res.data !== "object" || Array.isArray(res.data)) {
      return { ok: false, status: res.status, error: "Unexpected response from /student." };
    }
    return { ok: true, data: Object.entries(res.data).map(([id, info]) => normalize({ id, ...info })) };
  }

  /** GET /student/{id}. The backend raises a KeyError (HTTP 500) for unknown IDs, so treat that as "not found". */
  async function fetchOne(id) {
    const res = await api("GET", `/student/${encodeURIComponent(id)}`);
    if (res.ok && res.data && typeof res.data === "object") return { ok: true, data: normalize({ id, ...res.data }) };
    if (res.status === 404 || res.status === 500) return { ok: false, error: `No student found with ID '${id}'.` };
    return res;
  }

  async function checkHealth() {
    const res = await api("GET", "/", { silent: true });
    setStatus(res.ok);
  }

  function setStatus(online) {
    document.body.dataset.online = String(online);
    $$("[data-status-dot]").forEach((dot) => {
      dot.classList.toggle("dot--on", online);
      dot.classList.toggle("dot--off", !online);
    });
    $("#hero-status-text").textContent = online ? "API online" : "API offline";
    $("#status-text").textContent = online ? "API connected" : "API unreachable";
    $("#offline-banner").hidden = online;
  }

  // ------------------------------------------------------------ UI helpers
  function toast(message, type = "info") {
    const icons = { success: "✅", error: "❌", warn: "⚠️", info: "ℹ️" };
    const node = clone("tpl-toast");
    node.classList.add(`toast--${type}`);
    $(".toast-icon", node).textContent = icons[type] || icons.info;
    $(".toast-msg", node).textContent = message;
    $("#toasts").appendChild(node);
    setTimeout(() => {
      node.classList.add("is-leaving");
      setTimeout(() => node.remove(), 350);
    }, 4000);
  }

  function inlineAlert(container, type, message) {
    const node = clone("tpl-alert");
    node.classList.add(`alert--${type}`);
    node.textContent = message;
    container.replaceChildren(node);
  }

  function emptyState(icon, title, text) {
    const node = clone("tpl-empty");
    $(".empty-icon", node).textContent = icon;
    $(".empty-title", node).textContent = title;
    $(".empty-text", node).textContent = text;
    return node;
  }

  function gradeBadge(grade, element = document.createElement("span")) {
    element.className = `badge badge--${GRADE_CLASS[grade] || "f"}`;
    element.textContent = grade;
    return element;
  }

  function buildTable(rows) {
    const wrap = clone("tpl-table");
    const body = $("tbody", wrap);
    rows.forEach((student) => {
      const tr = document.createElement("tr");
      [student.id, student.name, student.age, student.course, student.marks].forEach((value) => {
        const td = document.createElement("td");
        td.textContent = value ?? "";
        tr.appendChild(td);
      });
      const gradeCell = document.createElement("td");
      gradeCell.appendChild(gradeBadge(student.grade));
      tr.appendChild(gradeCell);
      body.appendChild(tr);
    });
    return wrap;
  }

  function studentCard(student) {
    const card = clone("tpl-student-card");
    ["id", "name", "age", "course", "marks"].forEach((key) => {
      $(`[data-field="${key}"]`, card).textContent = student[key] ?? "";
    });
    gradeBadge(student.grade, $('[data-field="grade"]', card));
    return card;
  }

  function countUp(element, target, decimals) {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      element.textContent = target.toFixed(decimals);
      return;
    }
    const start = performance.now();
    const duration = 1000;
    function tick(now) {
      const progress = Math.min((now - start) / duration, 1);
      const eased = 1 - Math.pow(1 - progress, 3);
      element.textContent = (target * eased).toFixed(decimals);
      if (progress < 1) requestAnimationFrame(tick);
    }
    requestAnimationFrame(tick);
  }

  // ------------------------------------------------- form validation helpers
  /** Mirror of the backend rules. Only checks the keys that are present. */
  function validate(values) {
    const errors = {};
    if ("id" in values && (values.id.length < 2 || values.id.length > 100)) {
      errors.id = "Student ID must be 2 to 100 characters.";
    }
    if ("name" in values) {
      if (values.name.length < 2 || values.name.length > 50) errors.name = "Name must be 2 to 50 characters.";
      else if (!/^[\p{L} ]+$/u.test(values.name)) errors.name = "Name can only contain letters and spaces.";
    }
    if ("age" in values && !(Number.isInteger(values.age) && values.age >= 1 && values.age <= 100)) {
      errors.age = "Age must be a whole number between 1 and 100.";
    }
    if ("course" in values && (values.course.length < 2 || values.course.length > 100)) {
      errors.course = "Course must be 2 to 100 characters.";
    }
    if ("marks" in values && !(Number.isInteger(values.marks) && values.marks >= 0 && values.marks <= 100)) {
      errors.marks = "Marks must be a whole number between 0 and 100.";
    }
    return errors;
  }

  function readForm(form, names) {
    const out = {};
    names.forEach((name) => {
      const el = field(form, name);
      const raw = el.value.trim();
      out[name] = el.type === "number" ? (raw === "" ? NaN : Number(raw)) : raw;
    });
    return out;
  }

  function showErrors(form, errors) {
    $$("[data-error-for]", form).forEach((node) => { node.textContent = ""; });
    $$("[aria-invalid]", form).forEach((el) => el.removeAttribute("aria-invalid"));
    let first = null;
    Object.entries(errors).forEach(([name, message]) => {
      const node = $(`[data-error-for="${name}"]`, form);
      if (node) node.textContent = message;
      const el = field(form, name);
      if (el) {
        el.setAttribute("aria-invalid", "true");
        first = first || el;
      }
    });
    if (first) first.focus();
  }

  // ------------------------------------------------------------ navigation
  function showPage(name) {
    state.page = name;
    $$(".nav-item").forEach((button) => {
      const active = button.dataset.page === name;
      button.classList.toggle("is-active", active);
      button.setAttribute("aria-current", active ? "page" : "false");
    });
    $$(".page").forEach((section) => { section.hidden = section.dataset.pageId !== name; });
    $("#page-title").textContent = PAGES[name].title;
    $("#page-subtitle").textContent = PAGES[name].subtitle;
    $(".main").scrollTo({ top: 0 });
    PAGES[name].load();
  }

  // ------------------------------------------------------------- dashboard
  const CHART_CONFIG = { displayModeBar: false, responsive: true };

  function chartLayout(title, extra = {}) {
    const text = cssVar("--text");
    const grid = cssVar("--grid");
    return Object.assign({
      title: { text: title, font: { size: 16, color: text } },
      paper_bgcolor: "rgba(0,0,0,0)",
      plot_bgcolor: "rgba(0,0,0,0)",
      font: { color: text, family: "Inter, sans-serif" },
      margin: { l: 48, r: 16, t: 52, b: 44 },
      height: 330,
      xaxis: { gridcolor: grid, zeroline: false },
      yaxis: { gridcolor: grid, zeroline: false },
      legend: { font: { color: text } },
    }, extra);
  }

  function drawCharts(students) {
    if (typeof Plotly === "undefined") {
      ["chart-grades", "chart-courses", "chart-marks", "chart-scatter"].forEach((id) => {
        document.getElementById(id).replaceChildren(
          emptyState("📉", "Charts unavailable", "Plotly couldn't load. Check your internet connection.")
        );
      });
      return;
    }

    const gradeCounts = GRADE_ORDER.map((g) => students.filter((s) => s.grade === g).length);
    Plotly.react("chart-grades", [{
      type: "pie", labels: GRADE_ORDER, values: gradeCounts, hole: 0.55, sort: false,
      marker: { colors: GRADE_ORDER.map((g) => GRADE_COLORS[g]) }, textinfo: "label+percent",
    }], chartLayout("Grade distribution", { showlegend: false }), CHART_CONFIG);

    const byCourse = {};
    students.forEach((s) => { byCourse[s.course] = (byCourse[s.course] || 0) + 1; });
    Plotly.react("chart-courses", [{
      type: "bar", x: Object.keys(byCourse), y: Object.values(byCourse), marker: { color: cssVar("--primary") },
    }], chartLayout("Students per course"), CHART_CONFIG);

    Plotly.react("chart-marks", [{
      type: "histogram", x: students.map((s) => s.marks), nbinsx: 10, marker: { color: cssVar("--secondary") },
    }], chartLayout("Marks distribution"), CHART_CONFIG);

    const scatterTraces = GRADE_ORDER.map((g) => {
      const rows = students.filter((s) => s.grade === g);
      return {
        type: "scatter", mode: "markers", name: g,
        x: rows.map((s) => s.age), y: rows.map((s) => s.marks), text: rows.map((s) => s.name),
        hovertemplate: `%{text}<br>Age %{x}, marks %{y}<extra>${g}</extra>`,
        marker: { size: 11, color: GRADE_COLORS[g], line: { width: 1, color: "#fff" } },
      };
    }).filter((trace) => trace.x.length);
    Plotly.react("chart-scatter", scatterTraces, chartLayout("Age vs marks", {
      xaxis: { title: "Age", gridcolor: cssVar("--grid"), zeroline: false },
      yaxis: { title: "Marks", gridcolor: cssVar("--grid"), zeroline: false },
    }), CHART_CONFIG);
  }

  async function loadDashboard() {
    const res = await fetchStudents();
    const metrics = $("#metrics");
    const charts = $("#charts");
    const slot = $("#dash-empty");

    if (!res.ok) {
      toast(res.error, "error");
      metrics.hidden = charts.hidden = true;
      slot.replaceChildren(emptyState("📡", "Can't load the dashboard", "Check that the API is running, then refresh."));
      return;
    }
    if (!res.data.length) {
      metrics.hidden = charts.hidden = true;
      slot.replaceChildren(emptyState("🎓", "No students yet", "Add your first student to see statistics here."));
      return;
    }

    slot.replaceChildren();
    metrics.hidden = charts.hidden = false;
    state.dashboardData = res.data;

    const marks = res.data.map((s) => Number(s.marks));
    const average = marks.reduce((sum, m) => sum + m, 0) / marks.length;
    countUp($("#m-total"), res.data.length, 0);
    countUp($("#m-avg"), average, 1);
    countUp($("#m-max"), Math.max(...marks), 0);
    countUp($("#m-min"), Math.min(...marks), 0);
    drawCharts(res.data);
  }

  // ----------------------------------------------------------- view students
  async function loadView() {
    const res = await fetchStudents();
    state.students = res.ok ? res.data : [];
    state.viewError = res.ok ? null : res.error;
    if (!res.ok) toast(res.error, "error");
    renderView();
  }

  function renderView() {
    const target = $("#v-table");
    const count = $("#v-count");
    const idQuery = $("#v-id").value.trim().toLowerCase();
    const nameQuery = $("#v-name").value.trim().toLowerCase();
    state.viewRows = [];
    count.textContent = "";

    if (state.viewError) {
      target.replaceChildren(emptyState("📡", "Can't load students", "Check that the API is running, then refresh."));
      return;
    }
    if (!state.students.length) {
      target.replaceChildren(emptyState("🎓", "No students yet", "Use Add Student to create the first record."));
      return;
    }
    const rows = state.students.filter(
      (s) => s.id.toLowerCase().includes(idQuery) && String(s.name).toLowerCase().includes(nameQuery)
    );
    if (!rows.length) {
      target.replaceChildren(emptyState("🔍", "No matches", "Try a different ID or name."));
      return;
    }
    state.viewRows = rows;
    count.textContent = `Showing ${rows.length} student${rows.length === 1 ? "" : "s"}`;
    target.replaceChildren(buildTable(rows));
  }

  function exportCsv() {
    if (!state.viewRows.length) {
      toast("There's nothing to export yet.", "warn");
      return;
    }
    const columns = ["id", "name", "age", "course", "marks", "grade"];
    const escapeCell = (value) => {
      const text = String(value ?? "");
      return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
    };
    const csv = [columns.join(",")]
      .concat(state.viewRows.map((row) => columns.map((c) => escapeCell(row[c])).join(",")))
      .join("\n");
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
    link.download = "students.csv";
    link.click();
    URL.revokeObjectURL(link.href);
    toast("CSV downloaded", "success");
  }

  // ------------------------------------------------------------ add student
  function loadAdd() {
    updateAddGrade();
  }

  function updateAddGrade() {
    const marks = Number(field($("#add-form"), "marks").value);
    gradeBadge(gradeFor(marks), $("#add-grade"));
  }

  async function onAddSubmit(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const result = $("#add-result");
    const values = readForm(form, ["id", "name", "age", "course", "marks"]);
    const errors = validate(values);
    showErrors(form, errors);
    if (Object.keys(errors).length) {
      toast("Fix the highlighted fields and try again.", "warn");
      return;
    }

    const button = $('button[type="submit"]', form);
    button.disabled = true;
    const res = await api("POST", "/create", { body: values });
    button.disabled = false;

    if (res.ok) {
      const created = (res.data && res.data.student) || values;
      const message = `Added ${created.name} (${created.id}) with grade ${gradeFor(created.marks)}.`;
      toast(message, "success");
      inlineAlert(result, "success", message);
      form.reset();
      updateAddGrade();
    } else {
      toast(res.error, "error");
      inlineAlert(result, "error", res.error);
    }
  }

  // --------------------------------------------------------- update student
  function renderUpdate() {
    const form = $("#update-form");
    const student = state.update;
    if (!student) {
      form.hidden = true;
      $("#u-card").replaceChildren();
      $("#u-empty").replaceChildren(
        emptyState("✏️", "Pick a student to edit", "Enter an ID and fetch the record to pre-fill the form.")
      );
      return;
    }
    $("#u-empty").replaceChildren();
    $("#u-card").replaceChildren(studentCard(student));
    ["name", "age", "course", "marks"].forEach((key) => { field(form, key).value = student[key] ?? ""; });
    showErrors(form, {});
    form.hidden = false;
  }

  async function onUpdateFetch() {
    const id = $("#u-id").value.trim();
    if (!id) {
      toast("Enter a student ID first.", "warn");
      return;
    }
    const res = await fetchOne(id);
    $("#u-result").replaceChildren();
    if (!res.ok) {
      state.update = null;
      renderUpdate();
      $("#u-empty").replaceChildren(emptyState("🔍", "Student not found", res.error));
      toast(res.error, "error");
      return;
    }
    state.update = res.data;
    renderUpdate();
  }

  async function onUpdateSubmit(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const current = state.update;
    if (!current) return;

    // Send only what changed, which matches the backend's exclude_unset behaviour.
    const edited = readForm(form, ["name", "age", "course", "marks"]);
    const changes = {};
    Object.keys(edited).forEach((key) => { if (edited[key] !== current[key]) changes[key] = edited[key]; });

    if (!Object.keys(changes).length) {
      toast("Nothing to save. No fields were changed.", "info");
      return;
    }
    const errors = validate(changes);
    showErrors(form, errors);
    if (Object.keys(errors).length) return;

    const button = $('button[type="submit"]', form);
    button.disabled = true;
    const res = await api("PUT", `/update/${encodeURIComponent(current.id)}`, { body: changes });
    button.disabled = false;

    if (res.ok) {
      const returned = res.data && res.data.student ? res.data.student : {};
      state.update = normalize({ ...current, ...changes, ...returned, id: current.id });
      renderUpdate();
      const message = `Saved changes to ${current.id}: ${Object.keys(changes).join(", ")}.`;
      toast("Student updated", "success");
      inlineAlert($("#u-result"), "success", message);
    } else {
      toast(res.error, "error");
      inlineAlert($("#u-result"), "error", res.error);
    }
  }

  // --------------------------------------------------------- delete student
  function renderDelete() {
    const student = state.remove;
    const confirmBox = $("#d-confirm");
    $("#d-check").checked = false;
    $("#d-delete").disabled = true;
    if (!student) {
      confirmBox.hidden = true;
      $("#d-card").replaceChildren();
      $("#d-empty").replaceChildren(
        emptyState("🗑️", "Choose a student to delete", "Look up an ID to review the record before deleting it.")
      );
      return;
    }
    $("#d-empty").replaceChildren();
    $("#d-card").replaceChildren(studentCard(student));
    confirmBox.hidden = false;
  }

  async function onDeleteLookup() {
    const id = $("#d-id").value.trim();
    if (!id) {
      toast("Enter a student ID first.", "warn");
      return;
    }
    const res = await fetchOne(id);
    $("#d-result").replaceChildren();
    if (!res.ok) {
      state.remove = null;
      renderDelete();
      $("#d-empty").replaceChildren(emptyState("🔍", "Student not found", res.error));
      toast(res.error, "error");
      return;
    }
    state.remove = res.data;
    renderDelete();
  }

  async function onDeleteConfirm() {
    const student = state.remove;
    if (!student) return;
    $("#d-delete").disabled = true;
    const res = await api("DELETE", `/delete/${encodeURIComponent(student.id)}`);
    if (res.ok) {
      const message = (res.data && res.data.message) || `Deleted student ${student.id}.`;
      state.remove = null;
      $("#d-id").value = "";
      renderDelete();
      toast(message, "success");
      inlineAlert($("#d-result"), "success", message);
    } else {
      $("#d-delete").disabled = !$("#d-check").checked;
      toast(res.error, "error");
      inlineAlert($("#d-result"), "error", res.error);
    }
  }

  // ------------------------------------------------------------- pagination
  async function loadPagination() {
    const pageInput = $("#p-page");
    const limitInput = $("#p-limit");
    const page = Math.max(1, parseInt(pageInput.value, 10) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(limitInput.value, 10) || 5));
    pageInput.value = page;
    limitInput.value = limit;

    // /paginate returns no total, so ask /student for the count to size the pager.
    const [pageRes, allRes] = await Promise.all([
      api("GET", "/paginate", { params: { page, limit } }),
      fetchStudents(),
    ]);

    const target = $("#p-table");
    if (!pageRes.ok) {
      toast(pageRes.error, "error");
      target.replaceChildren(emptyState("📡", "Can't load this page", pageRes.error));
      return;
    }

    const rows = Array.isArray(pageRes.data) ? pageRes.data.map(normalize) : [];
    const total = allRes.ok ? allRes.data.length : null;
    const totalPages = total === null ? null : Math.max(1, Math.ceil(total / limit));

    target.replaceChildren(
      rows.length
        ? buildTable(rows)
        : emptyState("📭", "Nothing on this page", "Go back to an earlier page or lower the page number.")
    );
    $("#p-prev").disabled = page <= 1;
    $("#p-next").disabled = totalPages === null ? rows.length < limit : page >= totalPages;
    $("#p-label").textContent = totalPages === null
      ? `Page ${page}`
      : `Page ${page} of ${totalPages} · ${total} student${total === 1 ? "" : "s"}`;
  }

  function stepPage(delta) {
    const input = $("#p-page");
    input.value = Math.max(1, (parseInt(input.value, 10) || 1) + delta);
    loadPagination();
  }

  // ------------------------------------------------------------------- sort
  async function loadSort() {
    const sortBy = $("#s-by").value;
    const order = $("#s-order").value;
    const target = $("#s-table");
    const note = $("#s-note");
    note.replaceChildren();

    const res = await api("GET", "/sort", { params: { sort_by: sortBy, order } });
    if (res.ok && Array.isArray(res.data)) {
      target.replaceChildren(
        res.data.length
          ? buildTable(res.data.map(normalize))
          : emptyState("🎓", "No students yet", "Add students to sort them.")
      );
      return;
    }

    // The backend sorts on a "grades" key that student records don't have, so fall back to marks.
    if (res.status === 500 && sortBy === "grades") {
      const all = await fetchStudents();
      if (all.ok) {
        inlineAlert(note, "warn", "The server couldn't sort by grades, so this list is sorted by marks in the browser instead.");
        const direction = order === "asc" ? 1 : -1;
        const sorted = all.data.slice().sort((a, b) => (Number(a.marks) - Number(b.marks)) * direction);
        target.replaceChildren(sorted.length ? buildTable(sorted) : emptyState("🎓", "No students yet", "Add students to sort them."));
        return;
      }
    }
    toast(res.error, "error");
    target.replaceChildren(emptyState("📡", "Can't sort students", res.error));
  }

  // ------------------------------------------------------------------ theme
  function applyTheme(theme) {
    document.documentElement.dataset.theme = theme;
    const dark = theme === "dark";
    $("#theme-icon").textContent = dark ? "☀️" : "🌙";
    $("#theme-label").textContent = dark ? "Light mode" : "Dark mode";
    $("#theme-toggle").setAttribute("aria-pressed", String(dark));
    try { localStorage.setItem("sm-theme", theme); } catch (_) { /* storage can be unavailable */ }
    if (state.page === "dashboard" && state.dashboardData) drawCharts(state.dashboardData);
  }

  function initialTheme() {
    try { return localStorage.getItem("sm-theme") === "dark" ? "dark" : "light"; } catch (_) { return "light"; }
  }

  // ------------------------------------------------------------------- boot
  function bindEvents() {
    $$(".nav-item").forEach((button) => button.addEventListener("click", () => showPage(button.dataset.page)));
    $("#theme-toggle").addEventListener("click", () => {
      applyTheme(document.documentElement.dataset.theme === "dark" ? "light" : "dark");
    });

    $("#v-id").addEventListener("input", renderView);
    $("#v-name").addEventListener("input", renderView);
    $("#v-refresh").addEventListener("click", async () => { await loadView(); toast("Student list refreshed", "info"); });
    $("#v-export").addEventListener("click", exportCsv);

    $("#add-form").addEventListener("submit", onAddSubmit);
    $("#add-form").addEventListener("input", updateAddGrade);
    $("#add-form").addEventListener("reset", () => setTimeout(() => { showErrors($("#add-form"), {}); updateAddGrade(); }));

    $("#u-fetch").addEventListener("click", onUpdateFetch);
    $("#u-id").addEventListener("keydown", (e) => { if (e.key === "Enter") onUpdateFetch(); });
    $("#update-form").addEventListener("submit", onUpdateSubmit);

    $("#d-lookup").addEventListener("click", onDeleteLookup);
    $("#d-id").addEventListener("keydown", (e) => { if (e.key === "Enter") onDeleteLookup(); });
    $("#d-check").addEventListener("change", (e) => { $("#d-delete").disabled = !e.target.checked; });
    $("#d-delete").addEventListener("click", onDeleteConfirm);

    $("#p-page").addEventListener("change", loadPagination);
    $("#p-limit").addEventListener("change", loadPagination);
    $("#p-prev").addEventListener("click", () => stepPage(-1));
    $("#p-next").addEventListener("click", () => stepPage(1));

    $("#s-by").addEventListener("change", loadSort);
    $("#s-order").addEventListener("change", loadSort);
  }

  function init() {
    $("#status-url").textContent = API_BASE;
    applyTheme(initialTheme());
    bindEvents();
    showPage("dashboard");
    checkHealth();
    setInterval(checkHealth, HEALTH_INTERVAL_MS);
  }

  init();
})();
