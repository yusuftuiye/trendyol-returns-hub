import { subscribeCollection, saveStore, removeStore } from "./data-store.js";
import { logAuditAction } from "./auth-guard.js";

const storeFormSection = document.getElementById("storeFormSection");
const storeForm = document.getElementById("storeForm");
const storesTableBody = document.getElementById("storesTableBody");
const storesCountLabel = document.getElementById("storesCountLabel");
const storeSearchInput = document.getElementById("storeSearchInput");

let allStores = [];

document.getElementById("btnOpenAddStore")?.addEventListener("click", () => {
  storeForm.reset();
  document.getElementById("storeDocId").value = "";
  document.getElementById("storeFormTitle").textContent = "Add Trendyol Store";
  storeFormSection.classList.remove("hidden");
});

document.getElementById("btnCancelStoreForm")?.addEventListener("click", () => {
  storeFormSection.classList.add("hidden");
});

document.getElementById("btnSeedDemoStores")?.addEventListener("click", async () => {
  await saveStore({ storeName: "Active Online — Ankara Kids", sellerId: "1002", mode: "MOCK", active: true });
  await saveStore({ storeName: "Active Online — Izmir Outlet", sellerId: "1003", mode: "MOCK", active: true });
  await logAuditAction("SEED_STORES", "stores", "Added sample Trendyol stores");
});

storeForm?.addEventListener("submit", async (e) => {
  e.preventDefault();
  const id = document.getElementById("storeDocId").value || undefined;
  const storeName = document.getElementById("storeName").value.trim();
  const sellerId = document.getElementById("sellerId").value.trim();
  const mode = document.getElementById("connectionMode").value;
  const active = document.getElementById("storeActive").value === "true";
  const apiKey = document.getElementById("apiKeyInput").value.trim();

  const existingStore = allStores.find((store) => store.id === id);
  const storeUpdate = { id, storeName, sellerId, mode, active, apiKey };
  if (existingStore) {
    storeUpdate.apiKeyMasked = existingStore.apiKeyMasked;
    if (existingStore.connectionStatus !== undefined) storeUpdate.connectionStatus = existingStore.connectionStatus;
    if (existingStore.lastSyncAt !== undefined) storeUpdate.lastSyncAt = existingStore.lastSyncAt;
  }
  await saveStore(storeUpdate);
  await logAuditAction("SAVE_STORE", sellerId, `Saved store ${storeName}`);
  storeFormSection.classList.add("hidden");
  storeForm.reset();
});

function renderStores() {
  const term = (storeSearchInput?.value || "").toLowerCase();
  const filtered = allStores.filter(
    (s) => s.storeName.toLowerCase().includes(term) || String(s.sellerId).includes(term)
  );

  storesCountLabel.textContent = String(allStores.length);

  if (!filtered.length) {
    storesTableBody.innerHTML = `<tr><td colspan="7" class="empty-state">No Trendyol stores found. Click "+ Add Trendyol Store" above.</td></tr>`;
    return;
  }

  storesTableBody.innerHTML = filtered
    .map(
      (s) => `
      <tr>
        <td><strong>${s.storeName}</strong></td>
        <td><code>${s.sellerId}</code></td>
        <td><span class="pill pill-NEW">${s.mode}</span></td>
        <td><code>${s.apiKeyMasked || "MOCK"}</code></td>
        <td><span class="pill pill-${s.connectionStatus || "CONNECTED"}">${s.connectionStatus || "CONNECTED"}</span></td>
        <td>${s.lastSyncAt ? (window.SiteI18n?.formatDate(s.lastSyncAt, { timeStyle: "short" }) || new Date(s.lastSyncAt).toLocaleTimeString()) : "--"}</td>
        <td>
          <button type="button" class="btn btn-ghost btn-sm" data-edit="${s.id}">Edit</button>
          <button type="button" class="btn btn-ghost btn-sm" data-del="${s.id}">Delete</button>
        </td>
      </tr>
    `
    )
    .join("");

  storesTableBody.querySelectorAll("[data-edit]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const target = allStores.find((x) => x.id === btn.dataset.edit);
      if (!target) return;
      document.getElementById("storeDocId").value = target.id;
      document.getElementById("storeName").value = target.storeName;
      document.getElementById("sellerId").value = target.sellerId;
      document.getElementById("connectionMode").value = target.mode;
      document.getElementById("storeActive").value = String(target.active);
      document.getElementById("storeFormTitle").textContent = "Edit Trendyol Store";
      storeFormSection.classList.remove("hidden");
    });
  });

  storesTableBody.querySelectorAll("[data-del]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      await removeStore(btn.dataset.del);
    });
  });
}

storeSearchInput?.addEventListener("input", renderStores);
subscribeCollection("stores", (stores) => {
  allStores = stores;
  renderStores();
});

window.addEventListener("languageChanged", renderStores);