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
  if (!photoModal || !item.photoUrl) return;
  photoModalImg.src = item.photoUrl;
  photoModalTitle.textContent = `${item.productName} — Order #${item.orderNumber}`;
  photoModalCaption.textContent = `Store: ${item.storeName} | Reason: ${item.reason} | Claim ID: ${item.claimId}`;
  photoModal.classList.remove("hidden");
}

document.getElementById("btnClosePhotoModal")?.addEventListener("click", () => photoModal.classList.add("hidden"));
document.getElementById("photoModalBackdrop")?.addEventListener("click", () => photoModal.classList.add("hidden"));

function populateStoreDropdown() {
  if (!filterStore) return;
  const currentVal = filterStore.value || "ALL";
  const opts = [`<option value="ALL">All Stores</option>`].concat(
    allStores.map((s) => `<option value="${s.id}">${s.storeName}</option>`)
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
      (r) => `
      <tr class="${r.isRepeatClaim ? "repeat-highlight" : ""}">
        <td>
          ${
            r.photoUrl
              ? `<img src="${r.photoUrl}" alt="${r.productName}" class="return-thumb" style="width:46px;height:46px;" data-view-photo="${r.claimId}" />`
              : `<span class="helper-text">None</span>`
          }
        </td>
        <td>
          <strong>#${r.orderNumber}</strong><br />
          <code>${r.claimId}</code>
          ${r.isRepeatClaim ? `<br /><span class="pill pill-REPEAT">REPEAT</span>` : ""}
        </td>
        <td>${r.storeName}</td>
        <td>
          <strong>${r.productName}</strong><br />
          <code>${r.barcode}</code>
        </td>
        <td>${r.reason}</td>
        <td>${new Date(r.createdAt).toLocaleDateString()}</td>
        <td><span class="pill pill-${r.status || "NEW"}">${r.status || "NEW"}</span></td>
        <td>
          <button type="button" class="btn btn-secondary btn-sm" data-approve="${r.claimId}">Approve</button>
          <button type="button" class="btn btn-ghost btn-sm" data-reject="${r.claimId}">Reject</button>
        </td>
      </tr>
    `
    )
    .join("");

  returnsTableBody.querySelectorAll("[data-view-photo]").forEach((el) => {
    el.addEventListener("click", () => {
      const item = allReturns.find((x) => x.claimId === el.dataset.viewPhoto);
      if (item) openPhotoModal(item);
    });
  });

  returnsTableBody.querySelectorAll("[data-approve]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const user = getCurrentUser();
      await updateReturnStatus(btn.dataset.approve, "APPROVED", user.name);
    });
  });

  returnsTableBody.querySelectorAll("[data-reject]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const user = getCurrentUser();
      await updateReturnStatus(btn.dataset.reject, "REJECTED", user.name);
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