import { subscribeCollection, updateReturnStatus, setReturnArchived } from "./data-store.js";
import { getCurrentUser } from "./auth-guard.js";

const RETURN_PAGE_SIZE = 25;
let allReturns = [];
let allStores = [];
let currentPage = 1;

const filterSearch = document.getElementById("filterSearch");
const filterStore = document.getElementById("filterStore");
const filterStatus = document.getElementById("filterStatus");
const filterFromDate = document.getElementById("filterFromDate");
const filterToDate = document.getElementById("filterToDate");
const filterRepeatOnly = document.getElementById("filterRepeatOnly");
const filterShowArchived = document.getElementById("filterShowArchived");
const returnsTableBody = document.getElementById("returnsTableBody");
const returnsCountLabel = document.getElementById("returnsCountLabel");
const returnsPagination = document.getElementById("returnsPagination");
const returnsPageInfo = document.getElementById("returnsPageInfo");
const btnReturnsPrevious = document.getElementById("btnReturnsPrevious");
const btnReturnsNext = document.getElementById("btnReturnsNext");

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
    const enteredNote = window.prompt(
      window.SiteI18n?.t("Optional note for {status}:", { status: window.SiteI18n?.t(status) || status })
        || `Optional note for ${status.toLowerCase()}:`,
      ""
    );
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
  const showArchived = Boolean(filterShowArchived?.checked);

  return allReturns.filter((r) => {
    if (r.isArchived && !showArchived) return false;
    if (storeVal !== "ALL" && r.storeId !== storeVal) return false;
    if (statusVal !== "ALL" && r.status !== statusVal) return false;
    if (repeatOnly && !r.isRepeatClaim) return false;

    const itemTs = new Date(r.createdAt || 0).getTime();
    if (fromTs && itemTs < fromTs) return false;
    if (toTs && itemTs > toTs) return false;

    if (q) {
      const hay = `${r.orderNumber || ""} ${r.claimId || ""} ${r.productName || ""} ${r.barcode || ""} ${r.stockCode || ""} ${r.productColor || ""} ${r.productSize || ""} ${r.reason || ""}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }

    return true;
  });
}

function renderReturnsTable() {
  const rows = getFilteredReturns();
  returnsCountLabel.textContent = String(rows.length);

  if (!rows.length) {
    currentPage = 1;
    returnsPagination?.classList.add("hidden");
    returnsTableBody.innerHTML = `<tr><td colspan="8" class="empty-state">No return claims match the current filters.</td></tr>`;
    return;
  }

  const pageCount = Math.ceil(rows.length / RETURN_PAGE_SIZE);
  currentPage = Math.min(currentPage, pageCount);
  const pageStart = (currentPage - 1) * RETURN_PAGE_SIZE;
  const pageRows = rows.slice(pageStart, pageStart + RETURN_PAGE_SIZE);

  if (returnsPagination && returnsPageInfo && btnReturnsPrevious && btnReturnsNext) {
    returnsPagination.classList.toggle("hidden", pageCount <= 1);
    returnsPageInfo.textContent = window.SiteI18n?.t("Page {current} of {total}", {
      current: currentPage,
      total: pageCount
    }) || `Page ${currentPage} of ${pageCount}`;
    btnReturnsPrevious.disabled = currentPage === 1;
    btnReturnsNext.disabled = currentPage === pageCount;
  }

  returnsTableBody.innerHTML = pageRows
    .map(
      (r, index) => {
        const isTrendyol = r.source === "TRENDYOL_API";
        const isArchived = r.isArchived === true;
        const label = (key) => window.SiteI18n?.t(key) || key;
        const variantDetails = [
          r.productColor && `${label("Color")}: ${r.productColor}`,
          r.productSize && `${label("Size")}: ${r.productSize}`,
          r.stockCode && `${label("SKU")}: ${r.stockCode}`
        ].filter(Boolean).join(" · ");

        return `
      <tr class="${[r.isRepeatClaim && "repeat-highlight", isArchived && "archived-return-row"].filter(Boolean).join(" ")}">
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
          ${variantDetails ? `<span class="helper-text">${escapeHtml(variantDetails)}</span><br />` : ""}
          <code>${escapeHtml(r.barcode)}</code>
        </td>
        <td>${escapeHtml(r.reason)}</td>
        <td>${window.SiteI18n?.formatDate(r.createdAt, { dateStyle: "short" }) || new Date(r.createdAt).toLocaleDateString()}</td>
        <td>
          <span class="pill pill-${r.status || "NEW"}">${r.status || "NEW"}</span>
          ${r.physicallyReceived ? `<br /><span class="pill pill-APPROVED">${escapeHtml(label("Package received"))}</span>` : ""}
        </td>
        <td>
          ${
            isTrendyol
              ? `<span class="helper-text">${escapeHtml(label("Status from Trendyol"))}</span>`
              : `<button type="button" class="btn btn-secondary btn-sm" data-approve="${index}">Approve</button>
                 <button type="button" class="btn btn-ghost btn-sm" data-reject="${index}">Reject</button>`
          }
          ${
            isArchived
              ? `<button type="button" class="btn btn-ghost btn-sm" data-restore="${index}">${escapeHtml(label("Restore"))}</button>`
              : `<button type="button" class="btn btn-ghost btn-sm" data-archive="${index}">${escapeHtml(label("Archive"))}</button>`
          }
        </td>
      </tr>
    `;
      }
    )
    .join("");

  returnsTableBody.querySelectorAll("[data-view-photo]").forEach((el) => {
    el.addEventListener("click", () => {
      const item = pageRows[Number(el.dataset.viewPhoto)];
      if (item) openPhotoModal(item);
    });
  });

  returnsTableBody.querySelectorAll("[data-approve]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      await decideReturn(pageRows[Number(btn.dataset.approve)], "APPROVED");
    });
  });

  returnsTableBody.querySelectorAll("[data-reject]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      await decideReturn(pageRows[Number(btn.dataset.reject)], "REJECTED");
    });
  });

  returnsTableBody.querySelectorAll("[data-archive], [data-restore]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const item = pageRows[Number(btn.dataset.archive ?? btn.dataset.restore)];
      const archived = btn.hasAttribute("data-archive");
      if (!item) return;
      if (archived && !window.confirm(
        window.SiteI18n?.t("Archive this return? It will stay saved and can be shown again.")
          || "Archive this return? It will stay saved and can be shown again."
      )) return;

      btn.disabled = true;
      try {
        const user = getCurrentUser();
        await setReturnArchived(item.id || item.claimId, archived, user?.name || "Staff");
      } catch (error) {
        console.error("Return archive update failed:", error);
        window.alert(window.SiteI18n?.t("The return could not be updated. Please try again.")
          || "The return could not be updated. Please try again.");
      } finally {
        btn.disabled = false;
      }
    });
  });
}

function resetPageAndRender() {
  currentPage = 1;
  renderReturnsTable();
}

[filterSearch, filterStore, filterStatus, filterFromDate, filterToDate, filterRepeatOnly, filterShowArchived].forEach((input) => {
  input?.addEventListener("input", resetPageAndRender);
  input?.addEventListener("change", resetPageAndRender);
});

document.getElementById("btnResetFilters")?.addEventListener("click", () => {
  document.getElementById("returnsFilterForm")?.reset();
  resetPageAndRender();
});

btnReturnsPrevious?.addEventListener("click", () => {
  if (currentPage > 1) {
    currentPage -= 1;
    renderReturnsTable();
  }
});

btnReturnsNext?.addEventListener("click", () => {
  const pageCount = Math.ceil(getFilteredReturns().length / RETURN_PAGE_SIZE);
  if (currentPage < pageCount) {
    currentPage += 1;
    renderReturnsTable();
  }
});

subscribeCollection("stores", (stores) => {
  allStores = stores;
  populateStoreDropdown();
  renderReturnsTable();
});

subscribeCollection("returns", (items) => {
  allReturns = items;
  resetPageAndRender();
});

window.addEventListener("languageChanged", renderReturnsTable);