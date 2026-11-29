import { subscribeCollection, updateReturnStatus } from "./data-store.js";
import { getCurrentUser } from "./auth-guard.js";

let allReturns = [];
let allStores = [];

const filterSearch = document.getElementById("filterSearch");
const filterStore = document.getElementById("filterStore");
const filterStatus = document.getElementById("filterStatus");
const filterFromDate = document.getElementById("filterFromDate");
const filterToDate = document.getElementById("filterToDate");
const filterRepeatOnly = document.getElementById("filterRepeatOnly");
const returnsTableBody = document.getElementById("returnsTableBody");
const returnsCountLabel = document.getElementById("returnsCountLabel");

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

async function decideReturn(item, status) {
  const user = getCurrentUser();
  let decisionNote = "";
  if (item.source === "CLOTHUB_API") {
    const enteredNote = window.prompt(`Optional note for ${status.toLowerCase()}:`, "");
    if (enteredNote === null) return;
    decisionNote = enteredNote.trim();
  }
  try {
    await updateReturnStatus(item.id || item.claimId, status, user.name, decisionNote, item.claimId);
  } catch (error) {
    console.error("Return decision failed:", error);
    window.alert("The return decision could not be saved. Please try again.");
  }
}

document.getElementById("btnClosePhotoModal")?.addEventListener("click", () => photoModal.classList.add("hidden"));
document.getElementById("photoModalBackdrop")?.addEventListener("click", () => photoModal.classList.add("hidden"));

function populateStoreDropdown() {
  if (!filterStore) return;
  const currentVal = filterStore.value || "ALL";
  const opts = [`<option value="ALL">All Stores</option>`].concat(
    allStores.map((s) => `<option value="${escapeHtml(s.id)}">${escapeHtml(s.storeName)}</option>`)
  );
  filterStore.innerHTML = opts.join("");
  filterStore.value = currentVal;
}

function getFilteredReturns() {
  const q = (filterSearch?.value || "").trim().toLowerCase();
  const storeVal = filterStore?.value || "ALL";
  const statusVal = filterStatus?.value || "ALL";
  const fromTs = filterFromDate?.value ? new Date(`${filterFromDate.value}T00:00:00`).getTime() : null;
  const toTs = filterToDate?.value ? new Date(`${filterToDate.value}T23:59:59`).getTime() : null;
  const repeatOnly = Boolean(filterRepeatOnly?.checked);

  return allReturns.filter((r) => {
    if (storeVal !== "ALL" && r.storeId !== storeVal) return false;
    if (statusVal !== "ALL" && r.status !== statusVal) return false;
    if (repeatOnly && !r.isRepeatClaim) return false;

    const itemTs = new Date(r.createdAt || 0).getTime();
    if (fromTs && itemTs < fromTs) return false;
    if (toTs && itemTs > toTs) return false;

    if (q) {
      const hay = `${r.orderNumber || ""} ${r.claimId || ""} ${r.productName || ""} ${r.barcode || ""} ${r.reason || ""}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }

    return true;
  });
}

function renderReturnsTable() {
  const rows = getFilteredReturns();
  returnsCountLabel.textContent = String(rows.length);

  if (!rows.length) {
    returnsTableBody.innerHTML = `<tr><td colspan="8" class="empty-state">No return claims match the current filters.</td></tr>`;
    return;
  }

  returnsTableBody.innerHTML = rows
    .map(
      (r, index) => `
      <tr class="${r.isRepeatClaim ? "repeat-highlight" : ""}">
        <td>
          ${
            r.photoUrl || r.returnPhotoDataUrl
              ? `<img src="${escapeHtml(r.photoUrl || r.returnPhotoDataUrl)}" alt="${escapeHtml(r.productName)}" class="return-thumb" style="width:46px;height:46px;" data-view-photo="${index}" />`
              : `<span class="helper-text">None</span>`
          }
        </td>
        <td>
          <strong>#${escapeHtml(r.orderNumber)}</strong><br />
          <code>${escapeHtml(r.claimId)}</code>
          ${r.isRepeatClaim ? `<br /><span class="pill pill-REPEAT">REPEAT</span>` : ""}
        </td>
        <td>${escapeHtml(r.storeName)}</td>
        <td>
          <strong>${escapeHtml(r.productName)}</strong><br />
          <code>${escapeHtml(r.barcode)}</code>
        </td>
        <td>${escapeHtml(r.reason)}</td>
        <td>${new Date(r.createdAt).toLocaleDateString()}</td>
        <td><span class="pill pill-${r.status || "NEW"}">${r.status || "NEW"}</span></td>
        <td>
          <button type="button" class="btn btn-secondary btn-sm" data-approve="${index}">Approve</button>
          <button type="button" class="btn btn-ghost btn-sm" data-reject="${index}">Reject</button>
        </td>
      </tr>
    `
    )
    .join("");

  returnsTableBody.querySelectorAll("[data-view-photo]").forEach((el) => {
    el.addEventListener("click", () => {
      const item = rows[Number(el.dataset.viewPhoto)];
      if (item) openPhotoModal(item);
    });
  });

  returnsTableBody.querySelectorAll("[data-approve]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      await decideReturn(rows[Number(btn.dataset.approve)], "APPROVED");
    });
  });

  returnsTableBody.querySelectorAll("[data-reject]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      await decideReturn(rows[Number(btn.dataset.reject)], "REJECTED");
    });
  });
}

[filterSearch, filterStore, filterStatus, filterFromDate, filterToDate, filterRepeatOnly].forEach((input) => {
  input?.addEventListener("input", renderReturnsTable);
  input?.addEventListener("change", renderReturnsTable);
});

document.getElementById("btnResetFilters")?.addEventListener("click", () => {
  document.getElementById("returnsFilterForm")?.reset();
  renderReturnsTable();
});

subscribeCollection("stores", (stores) => {
  allStores = stores;
  populateStoreDropdown();
  renderReturnsTable();
});

subscribeCollection("returns", (items) => {
  allReturns = items;
  renderReturnsTable();
});