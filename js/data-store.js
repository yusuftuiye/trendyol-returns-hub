import { db, IS_DEMO_MODE } from "./firebase-config.js";
import {
  collection,
  doc,
  setDoc,
  getDocs,
  updateDoc,
  deleteDoc,
  onSnapshot,
  query,
  where
} from "https://www.gstatic.com/firebasejs/11.0.2/firebase-firestore.js";

const STORAGE_KEY = "trendyol_hub_demo_db_v1";

function loadDemoDB() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) return JSON.parse(raw);
  } catch (e) {
    console.error(e);
  }
  const initial = {
    stores: [
      {
        id: "store-1",
        storeName: "Active Online — Istanbul Main",
        sellerId: "1001",
        mode: "MOCK",
        active: true,
        apiKeyMasked: "••••8812",
        connectionStatus: "CONNECTED",
        lastSyncAt: new Date().toISOString()
      }
    ],
    returns: [],
    notifications: [],
    syncLogs: [],
    auditLogs: [],
    users: [
      { id: "u-1", fullName: "System Admin", email: "admin@test.com", role: "ADMIN", active: true },
      { id: "u-2", fullName: "Return Staff", email: "staff@test.com", role: "STAFF", active: true }
    ],
    settings: { intervalMinutes: 15 }
  };
  saveDemoDB(initial);
  return initial;
}

function saveDemoDB(data) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
  window.dispatchEvent(new CustomEvent("hubDataUpdated"));
}

export function generateRandomClaimId() {
  const num = Math.floor(100000 + Math.random() * 900000);
  return `CLM-${num}`;
}

export function subscribeCollection(name, callback) {
  const firestoreColName = name === "auditLogs" ? "audit_logs" : name;

  if (IS_DEMO_MODE) {
    callback(loadDemoDB()[name] || []);
    const handler = () => callback(loadDemoDB()[name] || []);
    window.addEventListener("hubDataUpdated", handler);
    return () => window.removeEventListener("hubDataUpdated", handler);
  }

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
    sellerId: storeObj.sellerId,
    mode: storeObj.mode || "MOCK",
    active: storeObj.active !== false,
    apiKeyMasked: storeObj.apiKey ? `••••${storeObj.apiKey.slice(-4)}` : (storeObj.apiKeyMasked || "MOCK-MODE"),
    connectionStatus: "CONNECTED",
    lastSyncAt: new Date().toISOString()
  };

  if (storeObj.apiKey) clean.apiKey = storeObj.apiKey;
  if (storeObj.apiSecret) clean.apiSecret = storeObj.apiSecret;

  if (IS_DEMO_MODE) {
    const data = loadDemoDB();
    const idx = data.stores.findIndex((s) => s.id === id);
    if (idx >= 0) data.stores[idx] = { ...data.stores[idx], ...clean };
    else data.stores.push(clean);
    saveDemoDB(data);
    return clean;
  }

  await setDoc(doc(db, "stores", id), clean, { merge: true });
  return clean;
}

export async function removeStore(storeId) {
  if (IS_DEMO_MODE) {
    const data = loadDemoDB();
    data.stores = data.stores.filter((s) => s.id !== storeId);
    saveDemoDB(data);
    return;
  }
  await deleteDoc(doc(db, "stores", storeId));
}

export async function createOrSyncReturn(claimInput) {
  const claimId = (claimInput.claimId || "").trim() || generateRandomClaimId();
  const orderNumber = String(claimInput.orderNumber || "").trim();
  const barcode = String(claimInput.barcode || "").trim();
  const nowIso = new Date().toISOString();

  if (IS_DEMO_MODE) {
    const data = loadDemoDB();
    const existing = data.returns.find((r) => r.claimId === claimId);
    if (existing) {
      if (claimInput.status && existing.status !== claimInput.status) {
        const oldStatus = existing.status;
        existing.status = claimInput.status;
        existing.updatedAt = nowIso;
        pushDemoAlert(data, {
          dedupKey: `STATUS:${claimId}:${claimInput.status}`,
          type: "STATUS_CHANGED",
          storeName: existing.storeName,
          message: `Order #${orderNumber} (${claimId}) changed from ${oldStatus} to ${claimInput.status}.`
        });
        saveDemoDB(data);
      }
      return existing;
    }

    const priorSameItem = data.returns.find(
      (r) =>
        r.orderNumber === orderNumber &&
        r.barcode === barcode &&
        r.claimId !== claimId &&
        (r.status === "REJECTED" || r.status === "APPROVED")
    );

    const isRepeatClaim = Boolean(priorSameItem);
    const newClaim = {
      id: claimId,
      claimId,
      orderNumber,
      storeId: claimInput.storeId || "store-1",
      storeName: claimInput.storeName || "Active Online — Istanbul Main",
      productName: claimInput.productName || "Returned Product",
      barcode,
      reason: claimInput.reason || "Damaged / Defective Item",
      status: claimInput.status || "NEW",
      photoUrl: claimInput.photoUrl || "",
      deadlineAt: claimInput.deadlineAt || new Date(Date.now() + 48 * 3600 * 1000).toISOString(),
      createdAt: nowIso,
      isRepeatClaim,
      previousClaimId: priorSameItem ? priorSameItem.claimId : null
    };

    data.returns.unshift(newClaim);

    if (isRepeatClaim) {
      pushDemoAlert(data, {
        dedupKey: `REPEAT:${claimId}`,
        type: "REPEAT_RETURN",
        storeName: newClaim.storeName,
        message: `REPEAT RETURN ALERT: Order #${orderNumber} (${newClaim.productName}, Barcode ${barcode}) was submitted again after claim ${priorSameItem.claimId} was ${priorSameItem.status}!`
      });
    } else {
      pushDemoAlert(data, {
        dedupKey: `NEW:${claimId}`,
        type: "NEW_RETURN",
        storeName: newClaim.storeName,
        message: `New return (${claimId}) on Order #${orderNumber} — ${newClaim.productName} (${newClaim.reason}).`
      });
    }

    saveDemoDB(data);
    return newClaim;
  }

  const priorSnap = await getDocs(
    query(
      collection(db, "returns"),
      where("orderNumber", "==", orderNumber),
      where("barcode", "==", barcode)
    )
  );
  const priorClosed = priorSnap.docs
    .map((d) => d.data())
    .find((r) => r.claimId !== claimId && (r.status === "REJECTED" || r.status === "APPROVED"));

  const isRepeatClaim = Boolean(priorClosed);
  const docPayload = {
    claimId,
    orderNumber,
    storeId: claimInput.storeId || "store-1",
    storeName: claimInput.storeName || "Active Online Store",
    productName: claimInput.productName || "Returned Product",
    barcode,
    reason: claimInput.reason || "Damaged / Defective Item",
    status: claimInput.status || "NEW",
    photoUrl: claimInput.photoUrl || "",
    isRepeatClaim,
    previousClaimId: priorClosed ? priorClosed.claimId : null,
    createdAt: nowIso,
    updatedAt: nowIso
  };

  await setDoc(doc(db, "mock_trendyol_feed", claimId), docPayload, { merge: true });
  await setDoc(doc(db, "returns", claimId), docPayload, { merge: true });

  const alertKey = isRepeatClaim ? `REPEAT_${claimId}` : `NEW_${claimId}`;
  await setDoc(
    doc(db, "notifications", alertKey),
    {
      dedupKey: alertKey,
      type: isRepeatClaim ? "REPEAT_RETURN" : "NEW_RETURN",
      storeId: docPayload.storeId,
      storeName: docPayload.storeName,
      claimId,
      message: isRepeatClaim
        ? `REPEAT RETURN ALERT: Order #${orderNumber} (${docPayload.productName}, Barcode ${barcode}) submitted again after ${priorClosed.claimId} was ${priorClosed.status}!`
        : `New return (${claimId}) on Order #${orderNumber} — ${docPayload.productName} (${docPayload.reason}).`,
      isRead: false,
      createdAt: nowIso
    },
    { merge: true }
  );

  return docPayload;
}

export async function updateReturnStatus(returnDocId, newStatus, actorName = "Staff", decisionNote = "", claimId = returnDocId) {
  const nowIso = new Date().toISOString();

  if (IS_DEMO_MODE) {
    const data = loadDemoDB();
    const item = data.returns.find((r) => r.id === returnDocId || r.claimId === returnDocId);
    if (!item || item.status === newStatus) return;

    const oldStatus = item.status;
    item.status = newStatus;
    item.updatedAt = nowIso;
    if (decisionNote) item.decisionNote = decisionNote;

    pushDemoAlert(data, {
      dedupKey: `STATUS:${claimId}:${newStatus}`,
      type: "STATUS_CHANGED",
      storeName: item.storeName,
      message: `Return ${claimId} (Order #${item.orderNumber}) status updated: ${oldStatus} → ${newStatus}.`
    });

    data.auditLogs.unshift({
      id: `aud-${Date.now()}`,
      userName: actorName,
      role: "OPERATOR",
      actionType: "STATUS_UPDATE",
      targetEntity: claimId,
      details: `Changed Order #${item.orderNumber} status to ${newStatus}`,
      createdAt: nowIso
    });

    saveDemoDB(data);
    return;
  }

  const returnUpdate = {
    status: newStatus,
    updatedAt: nowIso
  };
  if (decisionNote) returnUpdate.decisionNote = decisionNote;
  await updateDoc(doc(db, "returns", returnDocId), returnUpdate);

  await setDoc(
    doc(db, "notifications", `STATUS_${claimId}_${newStatus}`),
    {
      dedupKey: `STATUS:${claimId}:${newStatus}`,
      type: "STATUS_CHANGED",
      storeName: "Store",
      claimId,
      message: `Return ${claimId} status changed to ${newStatus} by ${actorName}.`,
      isRead: false,
      createdAt: nowIso
    },
    { merge: true }
  );
}

function pushDemoAlert(data, alertObj) {
  if (data.notifications.some((n) => n.dedupKey === alertObj.dedupKey)) return;
  data.notifications.unshift({
    id: `al-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
    ...alertObj,
    isRead: false,
    createdAt: new Date().toISOString()
  });
}

export async function markAllAlertsReadDemo() {
  if (IS_DEMO_MODE) {
    const data = loadDemoDB();
    data.notifications.forEach((n) => (n.isRead = true));
    saveDemoDB(data);
    return;
  }
  const snap = await getDocs(query(collection(db, "notifications"), where("isRead", "==", false)));
  await Promise.all(snap.docs.map((d) => updateDoc(d.ref, { isRead: true })));
}