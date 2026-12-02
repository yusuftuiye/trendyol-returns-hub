import { subscribeCollection, markAllAlertsReadDemo } from "./data-store.js";
import { IS_DEMO_MODE, db } from "./firebase-config.js";
import { doc, updateDoc } from "https://www.gstatic.com/firebasejs/11.0.2/firebase-firestore.js";

let allAlerts = [];
let auditLogs = [];

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (char) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  })[char]);
}

// Tab switching
document.querySelectorAll(".tab-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    document.querySelectorAll(".tab-btn").forEach((b) => b.classList.remove("active"));
    document.querySelectorAll(".tab-panel").forEach((p) => {
      p.classList.remove("active");
      p.classList.add("hidden");
    });

    btn.classList.add("active");
    const targetPanel = document.getElementById(btn.dataset.tab);
    if (targetPanel) {
      targetPanel.classList.remove("hidden");
      targetPanel.classList.add("active");
    }
  });
});

function renderAlerts() {
  const container = document.getElementById("alertsListContainer");
  const filterType = document.getElementById("filterAlertType")?.value || "ALL";
  if (!container) return;

  const filtered = allAlerts.filter((a) => filterType === "ALL" || a.type === filterType);
  if (!filtered.length) {
    container.innerHTML = `<div class="empty-state">No alerts recorded yet.</div>`;
    return;
  }

  container.innerHTML = filtered
    .map(
      (a) => `
      <div class="alert-card type-${escapeHtml(a.type)} ${a.isRead ? "" : "unread"}">
        <div>
          <div>
            <span class="pill pill-NEW">${escapeHtml(window.SiteI18n?.t(a.type) || a.type)}</span>
            <strong>${escapeHtml(a.storeName || "System")}</strong>
            ${a.isRead ? `<span class="helper-text">(Read)</span>` : `<span class="pill pill-REPEAT">UNREAD</span>`}
          </div>
          <div class="return-meta-line">${escapeHtml(a.message)}</div>
          <div class="helper-text">${window.SiteI18n?.formatDate(a.createdAt, { dateStyle: "short", timeStyle: "short" }) || new Date(a.createdAt).toLocaleString()}</div>
        </div>
        ${!a.isRead ? `<button type="button" class="btn btn-ghost btn-sm" data-read="${escapeHtml(a.id)}">Mark Read</button>` : ""}
      </div>
    `
    )
    .join("");

  container.querySelectorAll("[data-read]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      if (IS_DEMO_MODE) {
        const raw = localStorage.getItem("trendyol_hub_demo_db_v1");
        if (!raw) return;
        const parsed = JSON.parse(raw);
        const found = parsed.notifications.find((x) => x.id === btn.dataset.read);
        if (found) found.isRead = true;
        localStorage.setItem("trendyol_hub_demo_db_v1", JSON.stringify(parsed));
        window.dispatchEvent(new CustomEvent("hubDataUpdated"));
        return;
      }
      await updateDoc(doc(db, "notifications", btn.dataset.read), { isRead: true });
    });
  });
}

function renderAuditLogs() {
  const tbody = document.getElementById("auditLogsTableBody");
  if (!tbody) return;
  if (!auditLogs.length) {
    tbody.innerHTML = `<tr><td colspan="6" class="empty-state">No staff actions recorded yet.</td></tr>`;
    return;
  }
  tbody.innerHTML = auditLogs
    .map(
      (l) => `
      <tr>
        <td>${window.SiteI18n?.formatDate(l.createdAt, { dateStyle: "short", timeStyle: "short" }) || new Date(l.createdAt).toLocaleString()}</td>
        <td>${l.userName || "Operator"}</td>
        <td><span class="role-pill">${l.role || "STAFF"}</span></td>
        <td><code>${l.actionType}</code></td>
        <td>${l.targetEntity || "-"}</td>
        <td>${l.details || "-"}</td>
      </tr>
    `
    )
    .join("");
}

document.getElementById("filterAlertType")?.addEventListener("change", renderAlerts);
document.getElementById("btnMarkAllRead")?.addEventListener("click", () => {
  if (IS_DEMO_MODE) {
    markAllAlertsReadDemo();
  }
});

subscribeCollection("notifications", (alerts) => {
  allAlerts = alerts;
  renderAlerts();
});

subscribeCollection("auditLogs", (logs) => {
  auditLogs = logs;
  renderAuditLogs();
});

window.addEventListener("languageChanged", () => {
  renderAlerts();
  renderAuditLogs();
});