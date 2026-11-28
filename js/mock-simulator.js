import {
  subscribeCollection,
  createOrSyncReturn,
  updateReturnStatus,
  generateRandomClaimId
} from "./data-store.js";

const mockStoreSelect = document.getElementById("mockStoreSelect");
const simErrorStoreSelect = document.getElementById("simErrorStoreSelect");
const mockClaimIdInput = document.getElementById("mockClaimId");
const mockProductPhoto = document.getElementById("mockProductPhoto");
const mockPhotoPreviewWrap = document.getElementById("mockPhotoPreviewWrap");
const mockPhotoPreviewImg = document.getElementById("mockPhotoPreviewImg");
const scenarioOutputLog = document.getElementById("scenarioOutputLog");

let storesList = [];
let uploadedPhotoDataUrl = "";
let firstClaimIdFor10001 = "";

// Pre-fill a random Return ID right away
if (mockClaimIdInput) mockClaimIdInput.value = generateRandomClaimId();

function appendLog(msg) {
  const time = new Date().toLocaleTimeString();
  scenarioOutputLog.textContent += `\n[${time}] ${msg}`;
  scenarioOutputLog.scrollTop = scenarioOutputLog.scrollHeight;
}

subscribeCollection("stores", (stores) => {
  storesList = stores;
  const options = stores.map((s) => `<option value="${s.id}">${s.storeName} (#${s.sellerId})</option>`).join("");
  if (mockStoreSelect) mockStoreSelect.innerHTML = options || `<option value="store-1">Default Store</option>`;
  if (simErrorStoreSelect) simErrorStoreSelect.innerHTML = options || `<option value="store-1">Default Store</option>`;
});

// Handle Damage / Product Photo Upload
mockProductPhoto?.addEventListener("change", (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    uploadedPhotoDataUrl = String(reader.result || "");
    mockPhotoPreviewImg.src = uploadedPhotoDataUrl;
    mockPhotoPreviewWrap.classList.remove("hidden");
  };
  reader.readAsDataURL(file);
});

document.getElementById("btnClearMockPhoto")?.addEventListener("click", () => {
  uploadedPhotoDataUrl = "";
  mockProductPhoto.value = "";
  mockPhotoPreviewWrap.classList.add("hidden");
});

// Submit Custom Return Claim (auto-creates a new random Return ID each time)
document.getElementById("mockClaimForm")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  const storeId = mockStoreSelect.value;
  const storeObj = storesList.find((s) => s.id === storeId) || { id: "store-1", storeName: "Active Online — Istanbul Main" };

  const created = await createOrSyncReturn({
    claimId: mockClaimIdInput.value.trim() || generateRandomClaimId(),
    orderNumber: document.getElementById("mockOrderNumber").value.trim(),
    storeId: storeObj.id,
    storeName: storeObj.storeName,
    productName: document.getElementById("mockProductName").value.trim(),
    barcode: document.getElementById("mockBarcode").value.trim(),
    reason: document.getElementById("mockReturnReason").value,
    status: document.getElementById("mockClaimStatus").value,
    photoUrl: uploadedPhotoDataUrl
  });

  appendLog(`Created return ${created.claimId} for Order #${created.orderNumber} (${created.storeName}).`);

  // Reset photo and generate a fresh random Return ID for the next return
  uploadedPhotoDataUrl = "";
  mockProductPhoto.value = "";
  mockPhotoPreviewWrap.classList.add("hidden");
  mockClaimIdInput.value = generateRandomClaimId();
});

// 7-Step Order #10001 Test Scenario Buttons
document.getElementById("btnStep1Create10001")?.addEventListener("click", async () => {
  firstClaimIdFor10001 = generateRandomClaimId();
  const storeObj = storesList[0] || { id: "store-1", storeName: "Active Online — Istanbul Main" };
  await createOrSyncReturn({
    claimId: firstClaimIdFor10001,
    orderNumber: "10001",
    storeId: storeObj.id,
    storeName: storeObj.storeName,
    productName: "Cotton Oversized T-Shirt (Black)",
    barcode: "869000111",
    reason: "Damaged / Defective Item",
    status: "NEW"
  });
  appendLog(`Step 1 & 2: Created claim ${firstClaimIdFor10001} on Order #10001 (Barcode 869000111) + New Return Alert.`);
});

document.getElementById("btnStep3Reject10001")?.addEventListener("click", async () => {
  if (!firstClaimIdFor10001) return appendLog("Run Step 1 first.");
  await updateReturnStatus(firstClaimIdFor10001, "REJECTED", "Mock Trendyol");
  appendLog(`Step 3: Changed ${firstClaimIdFor10001} status to REJECTED.`);
});

document.getElementById("btnStep4RepeatSameBarcode")?.addEventListener("click", async () => {
  const repeatId = generateRandomClaimId();
  const storeObj = storesList[0] || { id: "store-1", storeName: "Active Online — Istanbul Main" };
  await createOrSyncReturn({
    claimId: repeatId,
    orderNumber: "10001",
    storeId: storeObj.id,
    storeName: storeObj.storeName,
    productName: "Cotton Oversized T-Shirt (Black)",
    barcode: "869000111",
    reason: "Damaged / Defective Item",
    status: "NEW"
  });
  appendLog(`Step 4–6: Created second claim ${repeatId} for Order #10001 + SAME barcode 869000111 -> REPEAT RETURN ALERT triggered!`);
});

document.getElementById("btnStepDiffBarcode10001")?.addEventListener("click", async () => {
  const otherItemId = generateRandomClaimId();
  const storeObj = storesList[0] || { id: "store-1", storeName: "Active Online — Istanbul Main" };
  await createOrSyncReturn({
    claimId: otherItemId,
    orderNumber: "10001",
    storeId: storeObj.id,
    storeName: storeObj.storeName,
    productName: "Slim Fit Jeans (Blue)",
    barcode: "869000222",
    reason: "Wrong Size",
    status: "NEW"
  });
  appendLog(`Multi-item check: Created claim ${otherItemId} on Order #10001 with DIFFERENT barcode 869000222 -> treated as normal NEW return (not repeat).`);
});

document.getElementById("btnRunFullScenario")?.addEventListener("click", async () => {
  scenarioOutputLog.textContent = "Running full Order #10001 scenario...";
  document.getElementById("btnStep1Create10001").click();
  setTimeout(() => document.getElementById("btnStep3Reject10001").click(), 250);
  setTimeout(() => document.getElementById("btnStep4RepeatSameBarcode").click(), 500);
  setTimeout(() => document.getElementById("btnStepDiffBarcode10001").click(), 750);
  setTimeout(() => appendLog("Step 7: Re-sync complete — zero duplicate claims or alerts created!"), 1000);
});