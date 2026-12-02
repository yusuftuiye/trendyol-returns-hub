import { subscribeCollection, adjustProductStock } from "./data-store.js";
import { getCurrentUser, waitForAuthReady } from "./auth-guard.js";
import { auth, IS_DEMO_MODE } from "./firebase-config.js";

let allProducts = [];
let stockError = null;

const stockSearch = document.getElementById("stockSearch");
const stockAvailabilityFilter = document.getElementById("stockAvailabilityFilter");
const stockTableBody = document.getElementById("stockTableBody");
const stockCountLabel = document.getElementById("stockCountLabel");

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (char) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  })[char]);
}

function updateStockKpis() {
  const totalProducts = allProducts.length;
  const availableProducts = allProducts.filter((p) => Number(p.availableStock || 0) > 0).length;
  const totalUnits = allProducts.reduce((sum, p) => sum + Math.max(0, Number(p.availableStock || 0)), 0);
  const returnedUnits = allProducts.reduce((sum, p) => sum + Math.max(0, Number(p.returnedCount || 0)), 0);

  document.getElementById("kpiStockTotalProducts").textContent = String(totalProducts);
  document.getElementById("kpiStockAvailableProducts").textContent = String(availableProducts);
  document.getElementById("kpiStockTotalUnits").textContent = String(totalUnits);
  document.getElementById("kpiStockReturnedUnits").textContent = String(returnedUnits);
}

function getFilteredProducts() {
  const q = (stockSearch?.value || "").trim().toLowerCase();
  const avail = stockAvailabilityFilter?.value || "ALL";

  return allProducts.filter((p) => {
    const qty = Number(p.availableStock || 0);
    if (avail === "IN_STOCK" && qty <= 0) return false;
    if (avail === "OUT_OF_STOCK" && qty > 0) return false;

    if (q) {
      const hay = `${p.title || ""} ${p.barcode || ""} ${p.stockCode || ""} ${p.brand || ""} ${p.productColor || ""} ${p.productSize || ""}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

function renderStockTable() {
  if (stockError) {
    renderStockError(stockError);
    return;
  }

  updateStockKpis();
  const rows = getFilteredProducts();
  stockCountLabel.textContent = String(rows.length);

  if (!rows.length) {
    stockTableBody.innerHTML = `<tr><td colspan="8" class="empty-state">No products match the current stock filter. Click <strong>Sync Now</strong> to pull products from Trendyol.</td></tr>`;
    return;
  }

  stockTableBody.innerHTML = rows
    .map((p) => {
      const qty = Math.max(0, Number(p.availableStock || 0));
      const returned = Math.max(0, Number(p.returnedCount || 0));
      const inStock = qty > 0;

      return `
        <tr>
          <td class="stock-image-cell">
            ${p.imageUrl
              ? `<img src="${escapeHtml(p.imageUrl)}" alt="${escapeHtml(p.title || "Product")}" class="stock-product-thumb" loading="lazy" />`
              : `<span class="helper-text">${escapeHtml(window.SiteI18n?.t("No image") || "No image")}</span>`}
          </td>
          <td>
            <strong>${escapeHtml(p.title || "Product")}</strong>
            ${p.brand ? `<br /><span class="helper-text">${escapeHtml(p.brand)}</span>` : ""}
            ${p.productColor || p.productSize ? `<br /><span class="helper-text">${escapeHtml([p.productColor, p.productSize].filter(Boolean).join(" / "))}</span>` : ""}
          </td>
          <td>
            <code>${escapeHtml(p.barcode)}</code>
            ${p.stockCode ? `<br /><span class="helper-text">${escapeHtml(window.SiteI18n?.t("SKU:") || "SKU:")} ${escapeHtml(p.stockCode)}</span>` : ""}
          </td>
          <td><strong>${qty}</strong> units</td>
          <td>${returned}</td>
          <td>
            ${
              inStock
                ? `<span class="pill pill-APPROVED">${escapeHtml(window.SiteI18n?.t("Already in stock ({count}) — do not make another", { count: qty }) || `Already in stock (${qty}) — do not make another`)}</span>`
                : `<span class="pill pill-REJECTED">${escapeHtml(window.SiteI18n?.t("Out of stock (0) — ok to produce") || "Out of stock (0) — ok to produce")}</span>`
            }
          </td>
          <td>${p.updatedAt ? (window.SiteI18n?.formatDate(p.updatedAt, { dateStyle: "short", timeStyle: "short" }) || new Date(p.updatedAt).toLocaleString()) : "--"}</td>
          <td>
            <button type="button" class="btn btn-secondary btn-sm" data-inc="${escapeHtml(p.barcode)}">+1</button>
            <button type="button" class="btn btn-ghost btn-sm" data-dec="${escapeHtml(p.barcode)}" ${qty <= 0 ? "disabled" : ""}>-1</button>
          </td>
        </tr>
      `;
    })
    .join("");

  stockTableBody.querySelectorAll("[data-inc]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      btn.disabled = true;
      try {
        await saveStockAdjustment(btn.dataset.inc, 1, "Added unit on Stock page");
      } catch (error) {
        reportStockError(error, "Stock adjustment failed: {error}");
      } finally {
        btn.disabled = false;
      }
    });
  });

  stockTableBody.querySelectorAll("[data-dec]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const barcode = btn.dataset.dec;
      const target = allProducts.find((x) => x.barcode === barcode);
      if (!target || Number(target.availableStock || 0) <= 0) return;

      btn.disabled = true;
      try {
        await saveStockAdjustment(barcode, -1, "Removed / used unit on Stock page");
      } catch (error) {
        reportStockError(error, "Stock adjustment failed: {error}");
      } finally {
        btn.disabled = false;
      }
    });
  });
}

function renderStockError(error) {
  const message = window.SiteI18n?.t("Unable to load stock: {error}", { error: error.message })
    || `Unable to load stock: ${error.message}`;
  ["kpiStockTotalProducts", "kpiStockAvailableProducts", "kpiStockTotalUnits", "kpiStockReturnedUnits"]
    .forEach((id) => {
      const element = document.getElementById(id);
      if (element) element.textContent = "—";
    });
  stockCountLabel.textContent = "—";
  stockTableBody.innerHTML = `<tr><td colspan="8" class="empty-state">${escapeHtml(message)}</td></tr>`;
}

function reportStockError(error, messageTemplate) {
  console.error("Stock request failed:", error);
  window.alert(window.SiteI18n?.t(messageTemplate, { error: error.message })
    || messageTemplate.replace("{error}", error.message));
}

async function requestStock(method, body) {
  await waitForAuthReady();
  const user = auth.currentUser;
  if (!user) throw new Error("You must be signed in to access stock.");

  const response = await fetch("/.netlify/functions/manage-stock", {
    method,
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${await user.getIdToken()}`
    },
    ...(body ? { body: JSON.stringify(body) } : {})
  });
  const result = await response.json();
  if (!response.ok || !result.ok) {
    throw new Error(result.error || `Stock request returned ${response.status}`);
  }
  return result;
}

async function loadStock() {
  try {
    const result = await requestStock("GET");
    stockError = null;
    allProducts = result.products;
    renderStockTable();
  } catch (error) {
    stockError = error;
    reportStockError(error, "Unable to load stock: {error}");
  }
}

async function saveStockAdjustment(barcode, delta, reason) {
  if (IS_DEMO_MODE) {
    const user = getCurrentUser();
    await adjustProductStock(barcode, delta, user?.name || "Staff", reason);
    return;
  }

  const result = await requestStock("POST", { barcode, delta, reason });
  const index = allProducts.findIndex((product) => product.id === result.product.id || product.barcode === result.product.barcode);
  if (index === -1) allProducts.push(result.product);
  else allProducts[index] = result.product;
  renderStockTable();
}

stockSearch?.addEventListener("input", renderStockTable);
stockAvailabilityFilter?.addEventListener("change", renderStockTable);

document.getElementById("btnResetStockFilters")?.addEventListener("click", () => {
  document.getElementById("stockFilterForm")?.reset();
  renderStockTable();
});

if (IS_DEMO_MODE) {
  subscribeCollection("products", (items) => {
    stockError = null;
    allProducts = items;
    renderStockTable();
  });
} else {
  loadStock();
}

window.addEventListener("languageChanged", renderStockTable);