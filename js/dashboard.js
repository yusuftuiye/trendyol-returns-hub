import { subscribeCollection } from "./data-store.js";

let returnsData = [];
let storesData = [];
let alertsData = [];

function formatDate(value, options) {
  return window.SiteI18n?.formatDate(value, options) || new Date(value).toLocaleString();
}

const photoModal = document.getElementById("photoModal");
const photoModalImg = document.getElementById("photoModalImg");
const photoModalTitle = document.getElementById("photoModalTitle");
const photoModalCaption = document.getElementById("photoModalCaption");

function openPhotoModal(item) {
  const photoUrl = item.photoUrl || item.returnPhotoDataUrl;
  if (!photoModal || !photoUrl) return;
  photoModalImg.src = photoUrl;
  photoModalTitle.textContent = `${item.productName} — Order #${item.orderNumber}`;
  photoModalCaption.textContent = `Store: ${item.storeName} | Reason: ${item.reason} | Claim ID: ${item.claimId}`;
  photoModal.classList.remove("hidden");
}

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (char) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  })[char]);
}

document.getElementById("btnClosePhotoModal")?.addEventListener("click", () => photoModal.classList.add("hidden"));
document.getElementById("photoModalBackdrop")?.addEventListener("click", () => photoModal.classList.add("hidden"));

function renderDashboard() {
  const now = new Date();
  const startOfDay = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();

  const total = returnsData.length;
  const newToday = returnsData.filter((r) => new Date(r.createdAt || 0).getTime() >= startOfDay).length;
  const inProgress = returnsData.filter((r) => r.status === "NEW" || r.status === "IN_PROGRESS").length;
  const approved = returnsData.filter((r) => r.status === "APPROVED").length;
  const rejected = returnsData.filter((r) => r.status === "REJECTED").length;
  const repeats = returnsData.filter((r) => r.isRepeatClaim).length;

  const activeStores = storesData.filter((s) => s.active !== false && s.connectionStatus !== "ERROR").length;
  const issueStores = storesData.filter((s) => s.connectionStatus === "ERROR").length;

  document.getElementById("kpiTotalReturns").textContent = String(total);
  document.getElementById("kpiNewToday").textContent = String(newToday);
  document.getElementById("kpiInProgress").textContent = String(inProgress);
  document.getElementById("kpiApprovedRejected").textContent = `${approved} / ${rejected}`;
  document.getElementById("kpiRepeatClaims").textContent = String(repeats);
  document.getElementById("kpiStoresHealth").textContent = `${activeStores} / ${issueStores}`;

  const latestStoreSync = storesData
    .map((s) => s.lastSyncAt)
    .filter(Boolean)
    .sort()
    .pop();
  const lastSyncEl = document.getElementById("lastSyncTime");
  if (lastSyncEl) {
    lastSyncEl.textContent = latestStoreSync ? formatDate(latestStoreSync, { timeStyle: "short" }) : "Just now";
  }

  // Top returned products
  const productCounts = {};
  const reasonCounts = {};
  returnsData.forEach((r) => {
    const pKey = `${r.productName || "Item"} (${r.barcode || "N/A"})`;
    productCounts[pKey] = (productCounts[pKey] || 0) + 1;
    const reasonKey = r.reason || "Unspecified";
    reasonCounts[reasonKey] = (reasonCounts[reasonKey] || 0) + 1;
  });

  renderRankList("topProductsList", productCounts, "No return data loaded yet.");
  renderRankList("topReasonsList", reasonCounts, "No return reasons recorded yet.");

  // Recent returns feed (with store, reason, repeat badge & photo)
  const recentEl = document.getElementById("recentReturnsList");
  if (recentEl) {
    if (!returnsData.length) {
      recentEl.innerHTML = `<div class="empty-state">No returns yet. Add a store or run the Order #10001 test in <strong>Mock Trendyol</strong>.</div>`;
    } else {
      recentEl.innerHTML = returnsData
        .slice(0, 6)
        .map(
          (r, idx) => `
          <div class="return-item-card ${r.isRepeatClaim ? "repeat-highlight" : ""}">
            ${
              r.photoUrl || r.returnPhotoDataUrl
                ? `<img src="${escapeHtml(r.photoUrl || r.returnPhotoDataUrl)}" alt="${escapeHtml(r.productName)}" class="return-thumb" data-photo-idx="${idx}" title="Click to enlarge" />`
                : `<div class="return-thumb" style="display:flex;align-items:center;justify-content:center;font-size:0.7rem;color:#64748b;">No Photo</div>`
            }
            <div class="return-item-body">
              <div class="return-item-top">
                <div>
                  <strong>Order #${escapeHtml(r.orderNumber)}</strong> · <code>${escapeHtml(r.claimId)}</code>
                  ${r.isRepeatClaim ? `<span class="pill pill-REPEAT">REPEAT RETURN</span>` : ""}
                </div>
                <span class="pill pill-${r.status || "NEW"}">${r.status || "NEW"}</span>
              </div>
              <div class="return-meta-line">
                <strong>Store:</strong> ${escapeHtml(r.storeName)} · <strong>Product:</strong> ${escapeHtml(r.productName)} (<code>${escapeHtml(r.barcode)}</code>)
              </div>
              <div class="return-meta-line">
                <strong>Reason:</strong> ${escapeHtml(r.reason)} · <span>${formatDate(r.createdAt, { dateStyle: "short", timeStyle: "short" })}</span>
              </div>
            </div>
          </div>
        `
        )
        .join("");

      recentEl.querySelectorAll("[data-photo-idx]").forEach((img) => {
        img.addEventListener("click", () => {
          const item = returnsData[Number(img.dataset.photoIdx)];
          if (item) openPhotoModal(item);
        });
      });
    }
  }

  // Recent smart alerts preview
  const alertsEl = document.getElementById("recentAlertsList");
  if (alertsEl) {
    if (!alertsData.length) {
      alertsEl.innerHTML = `<div class="empty-state">No smart alerts triggered yet.</div>`;
    } else {
      alertsEl.innerHTML = alertsData
        .slice(0, 6)
        .map(
          (a) => `
          <div class="alert-card type-${escapeHtml(a.type)} ${a.isRead ? "" : "unread"}">
            <div>
            <div><span class="pill pill-NEW">${escapeHtml(window.SiteI18n?.t(a.type) || a.type)}</span> <strong>${escapeHtml(a.storeName || "")}</strong></div>
            <div class="return-meta-line">${escapeHtml(a.message)}</div>
            </div>
            <span class="helper-text">${formatDate(a.createdAt, { timeStyle: "short" })}</span>
          </div>
        `
        )
        .join("");
    }
  }
}

function renderRankList(elementId, countsMap, emptyText) {
  const ul = document.getElementById(elementId);
  if (!ul) return;
  const entries = Object.entries(countsMap).sort((a, b) => b[1] - a[1]).slice(0, 5);
  if (!entries.length) {
    ul.innerHTML = `<li class="empty-state">${emptyText}</li>`;
    return;
  }
  ul.innerHTML = entries
    .map(
      ([label, count]) => `
      <li class="rank-item">
        <span>${escapeHtml(label)}</span>
        <span class="rank-count">${count}</span>
      </li>
    `
    )
    .join("");
}

subscribeCollection("returns", (items) => {
  returnsData = items;
  renderDashboard();
});

subscribeCollection("stores", (items) => {
  storesData = items;
  renderDashboard();
});

window.addEventListener("languageChanged", renderDashboard);

subscribeCollection("notifications", (items) => {
  alertsData = items;
  renderDashboard();
});