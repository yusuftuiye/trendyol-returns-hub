import { initializeApp, getApps } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import { getAuth, signInAnonymously } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import {
  getFirestore,
  collection,
  doc,
  updateDoc,
  onSnapshot
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

const mockshopConfig = {
  apiKey: "AIzaSyBMH1ew0DkLuJvfDgANmOURmMsB473g6uE",
  authDomain: "mockshop-62dae.firebaseapp.com",
  projectId: "mockshop-62dae",
  storageBucket: "mockshop-62dae.firebasestorage.app",
  messagingSenderId: "1072742787571",
  appId: "1:1072742787571:web:98e337ca78f3359ace8a86",
  measurementId: "G-TV3R2T3SRH"
};

// Named secondary app so it never conflicts with Trendyol Returns Hub's main Firebase app
const bridgeApp =
  getApps().find((a) => a.name === "mockshopBridge") ||
  initializeApp(mockshopConfig, "mockshopBridge");

const bridgeAuth = getAuth(bridgeApp);
const mockshopDb = getFirestore(bridgeApp);

/**
 * Starts real-time sync between ClothHub (mockshop-62dae) and your main Trendyol Returns Hub Firestore.
 * @param {object} mainDb - The Firestore instance from your Trendyol Returns Hub app
 * @param {object} fns - Firestore helpers from your main app
 */
export async function startClothHubBridge(mainDb, fns) {
  await signInAnonymously(bridgeAuth);

  const storeRef = fns.doc(mainDb, "stores", "clothhub-store");
  const storeSnap = await fns.getDoc(storeRef);
  if (!storeSnap.exists()) {
    await fns.setDoc(storeRef, {
      storeName: "ClothHub Store",
      sellerId: "CLOTHHUB",
      mode: "API",
      active: true,
      connectionStatus: "CONNECTED"
    });
  }

  // 1. Pull incoming ClothHub returns -> Main Hub "returns" & "notifications" (Alerts)
  onSnapshot(collection(mockshopDb, "returns"), async (snap) => {
    try {
      for (const change of snap.docChanges()) {
        const data = change.doc.data();
        const mockDocId = change.doc.id;
        const hubDocId = `clothhub_${mockDocId}`;
        const returnId = data.returnId || mockDocId;

        const mappedReturn = {
          source: "CLOTHUB_API",
          mockshopDocId: mockDocId,
          returnId,
          claimId: returnId,
          orderNumber: data.orderId || "",
          orderId: data.orderId || "",
          storeId: "clothhub-store",
          storeName: "ClothHub Store",
          productId: data.productId || "",
          productName: data.productName || "Clothing Item",
          barcode: data.barcode || "",
          sku: data.barcode || "",
          reason: data.returnReason || "Customer Return",
          returnReason: data.returnReason || "Customer Return",
          customerNote: data.returnNote || "",
          returnNote: data.returnNote || "",
          photoUrl: data.returnPhotoDataUrl || "",
          returnPhotoDataUrl: data.returnPhotoDataUrl || "",
          status: mapToHubStatus(data.returnStatus),
          returnStatus: data.returnStatus || "PENDING_REVIEW",
          decisionNote: data.decisionNote || "",
          createdAt: normalizeCreatedAt(data.createdAt) || new Date().toISOString(),
          updatedAt: fns.serverTimestamp()
        };

        await fns.setDoc(fns.doc(mainDb, "returns", hubDocId), mappedReturn, { merge: true });

        if (change.type === "added") {
          const alertRef = fns.doc(mainDb, "notifications", `alert_${hubDocId}`);
          const alertSnap = await fns.getDoc(alertRef);
          if (!alertSnap.exists() && (data.returnStatus || "PENDING_REVIEW") === "PENDING_REVIEW") {
            await fns.setDoc(alertRef, {
              dedupKey: `CLOTHHUB:${mockDocId}`,
              type: "NEW_RETURN",
              severity: "warning",
              title: `New Return Request (${returnId})`,
              message: `${mappedReturn.productName} [${mappedReturn.barcode}] — ${mappedReturn.reason}`,
              storeId: "clothhub-store",
              storeName: "ClothHub Store",
              claimId: returnId,
              orderNumber: mappedReturn.orderNumber,
              isRead: false,
              createdAt: new Date().toISOString()
            });
          } else if (alertSnap.exists() && typeof alertSnap.data().isRead !== "boolean") {
            await fns.updateDoc(alertRef, { isRead: alertSnap.data().read === true });
          }
        }
      }
    } catch (error) {
      console.error("ClothHub incoming return sync failed:", error);
    }
  }, (error) => console.error("ClothHub returns listener failed:", error));

  // 2. Push Approve / Reject decisions from Main Hub "returns" back to ClothHub (mockshop-62dae)
  fns.onSnapshot(fns.collection(mainDb, "returns"), async (snap) => {
    try {
      for (const change of snap.docChanges()) {
        if (change.type !== "modified") continue;
        const hubData = change.doc.data();
        if (hubData.source !== "CLOTHUB_API" || !hubData.mockshopDocId) continue;

        const normalizedDecision = mapToClothHubStatus(hubData.status);
        if (!normalizedDecision || hubData.returnStatus === normalizedDecision) continue;

        const update = { returnStatus: normalizedDecision };
        if (hubData.decisionNote) update.decisionNote = hubData.decisionNote;
        await updateDoc(doc(mockshopDb, "returns", hubData.mockshopDocId), update);
      }
    } catch (error) {
      console.error("ClothHub decision sync failed:", error);
    }
  }, (error) => console.error("Returns Hub decision listener failed:", error));
}

function mapToHubStatus(clothHubStatus) {
  if (clothHubStatus === "APPROVED") return "APPROVED";
  if (clothHubStatus === "REJECTED") return "REJECTED";
  return "IN_PROGRESS";
}

function mapToClothHubStatus(hubStatus) {
  const s = String(hubStatus || "").toUpperCase();
  if (s === "APPROVED") return "APPROVED";
  if (s === "REJECTED") return "REJECTED";
  return null;
}

function normalizeCreatedAt(value) {
  const date = value && typeof value.toDate === "function"
    ? value.toDate()
    : value instanceof Date
      ? value
      : value
        ? new Date(value)
        : null;
  return date && !Number.isNaN(date.getTime()) ? date.toISOString() : null;
}