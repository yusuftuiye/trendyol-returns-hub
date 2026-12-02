import { db } from "./firebase-config.js";
import {
  collection,
  doc,
  setDoc,
  getDocs,
  updateDoc,
  deleteDoc,
  onSnapshot,
  query,
  where,
  increment,
  runTransaction
} from "https://www.gstatic.com/firebasejs/11.0.2/firebase-firestore.js";

export function generateRandomClaimId() {
  const num = Math.floor(100000 + Math.random() * 900000);
  return `CLM-${num}`;
}

export function subscribeCollection(name, callback) {
  const firestoreColName = name === "auditLogs" ? "audit_logs" : name;

  return onSnapshot(collection(db, firestoreColName), (snap) => {
    const items = snap.docs
      .map((d) => ({ id: d.id, ...d.data() }))
      .sort((a, b) => String(b.createdAt || "").localeCompare(String(a.createdAt || "")));
    callback(items);
  });
}

export async function saveStore(storeObj) {
  const id = storeObj.id || `store-${Date.now()}`;
  const clean = {
    id,
    storeName: storeObj.storeName,
    sellerId: String(storeObj.sellerId || "").trim(),
    mode: String(storeObj.mode || "LIVE").toUpperCase() === "MOCK" ? "MOCK" : "LIVE",
    active: storeObj.active !== false,
    apiKeyMasked: storeObj.apiKey ? `••••${storeObj.apiKey.slice(-4)}` : (storeObj.apiKeyMasked || "ENV-CONFIGURED")
  };

  if (storeObj.connectionStatus !== undefined) clean.connectionStatus = storeObj.connectionStatus;
  else if (!storeObj.id) clean.connectionStatus = "CONNECTED";
  if (storeObj.lastSyncAt !== undefined) clean.lastSyncAt = storeObj.lastSyncAt;
  else if (!storeObj.id) clean.lastSyncAt = new Date().toISOString();

  if (storeObj.apiKey) clean.apiKey = storeObj.apiKey;
  if (storeObj.apiSecret) clean.apiSecret = storeObj.apiSecret;

  await setDoc(doc(db, "stores", id), clean, { merge: true });
  return clean;
}

export async function removeStore(storeId) {
  await deleteDoc(doc(db, "stores", storeId));
}

// Increments stock once when a return is accepted; guarded by claimId + barcode
export async function restockAcceptedReturn(item, actorName = "Staff") {
  const barcode = String(item.barcode || "").trim();
  const claimId = String(item.claimId || item.id || "").trim();
  if (!barcode || barcode === "UNKNOWN" || !claimId) return false;

  const restockGuardId = `restock_${claimId}_${barcode}`.replace(/[^a-zA-Z0-9:_-]/g, "_");
  const guardRef = doc(db, "stock_restocks", restockGuardId);
  const nowIso = new Date().toISOString();
  const productRef = doc(db, "products", barcode);

  return runTransaction(db, async (transaction) => {
    const guardSnap = await transaction.get(guardRef);
    if (guardSnap.exists()) return false;

    await transaction.get(productRef);
    transaction.set(
      productRef,
      {
        barcode,
        title: item.productName || "Product",
        storeId: item.storeId || "",
        storeName: item.storeName || "",
        availableStock: increment(1),
        returnedCount: increment(1),
        lastReturnAt: nowIso,
        updatedAt: nowIso
      },
      { merge: true }
    );
    transaction.set(guardRef, {
      claimId,
      barcode,
      productName: item.productName || "Product",
      actorName,
      createdAt: nowIso
    });

    return true;
  });
}

export async function adjustProductStock(barcode, delta, actorName = "Staff", reason = "Manual adjustment") {
  const cleanBarcode = String(barcode || "").trim();
  const numericDelta = Number(delta);
  if (!cleanBarcode || !Number.isFinite(numericDelta) || numericDelta === 0) return;

  const nowIso = new Date().toISOString();
  await setDoc(
    doc(db, "products", cleanBarcode),
    {
      barcode: cleanBarcode,
      availableStock: increment(numericDelta),
      updatedAt: nowIso
    },
    { merge: true }
  );

  await setDoc(doc(db, "audit_logs", `stk-${Date.now()}`), {
    userName: actorName,
    role: "OPERATOR",
    actionType: "STOCK_ADJUSTMENT",
    targetEntity: cleanBarcode,
    details: `${numericDelta > 0 ? "+" : ""}${numericDelta} units (${reason})`,
    createdAt: nowIso
  });
}

export async function updateReturnStatus(returnDocId, newStatus, actorName = "Staff", decisionNote = "", claimId = returnDocId) {
  const nowIso = new Date().toISOString();

  const returnUpdate = {
    status: newStatus,
    updatedAt: nowIso
  };
  if (decisionNote) returnUpdate.decisionNote = decisionNote;

  const returnRef = doc(db, "returns", returnDocId);
  const snap = await getDocs(query(collection(db, "returns"), where("__name__", "==", returnDocId)));
  const currentData = snap.docs[0]?.data() || {};

  await updateDoc(returnRef, returnUpdate);

  if (newStatus === "APPROVED") {
    await restockAcceptedReturn({ ...currentData, id: returnDocId, claimId }, actorName);
  }

  await setDoc(
    doc(db, "notifications", `STATUS_${claimId}_${newStatus}`),
    {
      dedupKey: `STATUS:${claimId}:${newStatus}`,
      type: "STATUS_CHANGED",
      storeName: currentData.storeName || "Store",
      claimId,
      message: `Return ${claimId} status changed to ${newStatus} by ${actorName}.`,
      isRead: false,
      createdAt: nowIso
    },
    { merge: true }
  );
}

export async function setReturnArchived(returnDocId, archived, actorName = "Staff") {
  const docId = String(returnDocId || "").trim();
  if (!docId) throw new Error("A return ID is required.");

  const nowIso = new Date().toISOString();
  await updateDoc(doc(db, "returns", docId), archived
    ? {
        isArchived: true,
        archivedAt: nowIso,
        archivedBy: actorName,
        updatedAt: nowIso
      }
    : {
        isArchived: false,
        restoredAt: nowIso,
        restoredBy: actorName,
        updatedAt: nowIso
      });
}

export async function markAllAlertsReadDemo() {
  const snap = await getDocs(query(collection(db, "notifications"), where("isRead", "==", false)));
  await Promise.all(snap.docs.map((d) => updateDoc(d.ref, { isRead: true })));
}