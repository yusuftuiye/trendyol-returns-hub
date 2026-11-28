const admin = require("firebase-admin");
const nodemailer = require("nodemailer");

if (!admin.apps.length) {
  admin.initializeApp({
    credential: admin.credential.cert({
      projectId: process.env.FIREBASE_PROJECT_ID,
      clientEmail: process.env.FIREBASE_CLIENT_EMAIL,
      privateKey: (process.env.FIREBASE_PRIVATE_KEY || "").replace(/\\n/g, "\n")
    })
  });
}

const db = admin.firestore();

// Optional Gmail mailer (runs only if GMAIL_USER and GMAIL_APP_PASSWORD are set in Netlify)
async function sendAlertEmailIfConfigured(subject, text) {
  if (!process.env.GMAIL_USER || !process.env.GMAIL_APP_PASSWORD) return false;
  try {
    const transporter = nodemailer.createTransport({
      service: "gmail",
      auth: {
        user: process.env.GMAIL_USER,
        pass: process.env.GMAIL_APP_PASSWORD
      }
    });
    await transporter.sendMail({
      from: `"Trendyol Returns Hub" <${process.env.GMAIL_USER}>`,
      to: process.env.ALERT_RECIPIENT_EMAIL || process.env.GMAIL_USER,
      subject,
      text
    });
    return true;
  } catch (err) {
    console.error("Gmail notification failed:", err.message);
    return false;
  }
}

async function createDeduplicatedAlert({ dedupKey, type, storeId, storeName, claimId = null, message }) {
  const alertRef = db.collection("notifications").doc(dedupKey.replace(/[^a-zA-Z0-9:_-]/g, "_"));
  const snap = await alertRef.get();
  if (snap.exists) return false; // Prevent duplicate alert for the same event

  await alertRef.set({
    dedupKey,
    type,
    storeId,
    storeName,
    claimId,
    message,
    isRead: false,
    createdAt: new Date().toISOString()
  });

  if (type === "REPEAT_RETURN" || type === "CONNECTION_FAILED") {
    await sendAlertEmailIfConfigured(`[${type}] ${storeName}`, message);
  }
  return true;
}

// Fetch claims from either Mock feed in Firestore or Live Trendyol Seller API
async function fetchClaimsForStore(store) {
  if (store.simulateFailure) {
    throw new Error("Simulated API connection timeout / 401 unauthorized");
  }

  if (store.mode === "LIVE") {
    const sellerId = store.sellerId;
    const apiKey = store.apiKey;
    const apiSecret = store.apiSecret;
    if (!sellerId || !apiKey || !apiSecret) {
      throw new Error("Missing live Trendyol API credentials");
    }

    const authHeader = "Basic " + Buffer.from(`${apiKey}:${apiSecret}`).toString("base64");
    const url = `https://apigw.trendyol.com/integration/order/sellers/${encodeURIComponent(sellerId)}/claims?size=50`;

    const res = await fetch(url, {
      headers: {
        Authorization: authHeader,
        "User-Agent": `${sellerId} - SelfIntegration`,
        Accept: "application/json"
      }
    });

    if (!res.ok) {
      throw new Error(`Trendyol API HTTP ${res.status}`);
    }

    const payload = await res.json();
    const items = [];
    for (const claim of payload.content || []) {
      for (const line of claim.items || []) {
        items.push({
          claimId: String(claim.id),
          orderNumber: String(claim.orderNumber),
          productName: line.orderLine?.productName || "Trendyol Product",
          barcode: String(line.orderLine?.barcode || "UNKNOWN"),
          reason: line.claimReason?.name || "Unspecified",
          status: mapTrendyolStatus(line.claimItemStatus?.name),
          deadlineAt: claim.lastModifiedDate ? new Date(claim.lastModifiedDate + 72 * 3600 * 1000).toISOString() : null,
          photoUrl: ""
        });
      }
    }
    return items;
  }

  // MOCK mode: read simulated claims staged for this store
  const mockSnap = await db.collection("mock_trendyol_feed").where("storeId", "==", store.id).get();
  return mockSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
}

function mapTrendyolStatus(raw) {
  const s = String(raw || "").toUpperCase();
  if (s.includes("ACCEPT") || s.includes("APPROV")) return "APPROVED";
  if (s.includes("REJECT")) return "REJECTED";
  if (s.includes("WAIT") || s.includes("IN_PROGRESS")) return "IN_PROGRESS";
  return "NEW";
}

async function syncSingleStore(store) {
  const nowIso = new Date().toISOString();
  let fetchedCount = 0;
  let newCount = 0;
  let updatedCount = 0;

  try {
    const incomingClaims = await fetchClaimsForStore(store);
    fetchedCount = incomingClaims.length;

    for (const item of incomingClaims) {
      const claimId = String(item.claimId);
      const orderNumber = String(item.orderNumber);
      const barcode = String(item.barcode);
      const claimRef = db.collection("returns").doc(claimId);
      const existingSnap = await claimRef.get();

      if (existingSnap.exists) {
        const existing = existingSnap.data();
        if (item.status && existing.status !== item.status) {
          await claimRef.update({ status: item.status, updatedAt: nowIso });
          updatedCount += 1;
          await createDeduplicatedAlert({
            dedupKey: `STATUS:${claimId}:${item.status}`,
            type: "STATUS_CHANGED",
            storeId: store.id,
            storeName: store.storeName,
            claimId,
            message: `Order #${orderNumber} (${claimId}) changed from ${existing.status} to ${item.status}.`
          });
        }
        continue;
      }

      // Check for Repeat Claim: same store + same orderNumber + same barcode previously REJECTED or APPROVED
      const priorSnap = await db
        .collection("returns")
        .where("storeId", "==", store.id)
        .where("orderNumber", "==", orderNumber)
        .where("barcode", "==", barcode)
        .get();

      const priorClosed = priorSnap.docs
        .map((d) => d.data())
        .find((r) => r.claimId !== claimId && (r.status === "REJECTED" || r.status === "APPROVED"));

      const isRepeatClaim = Boolean(priorClosed);

      await claimRef.set({
        claimId,
        orderNumber,
        storeId: store.id,
        storeName: store.storeName,
        productName: item.productName || "Returned Product",
        barcode,
        reason: item.reason || "Unspecified",
        status: item.status || "NEW",
        photoUrl: item.photoUrl || "",
        deadlineAt: item.deadlineAt || null,
        isRepeatClaim,
        previousClaimId: priorClosed ? priorClosed.claimId : null,
        createdAt: item.createdAt || nowIso,
        updatedAt: nowIso
      });

      newCount += 1;

      if (isRepeatClaim) {
        await createDeduplicatedAlert({
          dedupKey: `REPEAT:${claimId}`,
          type: "REPEAT_RETURN",
          storeId: store.id,
          storeName: store.storeName,
          claimId,
          message: `REPEAT RETURN ALERT: Order #${orderNumber} (${item.productName}, Barcode ${barcode}) submitted again after ${priorClosed.claimId} was ${priorClosed.status}.`
        });
      } else {
        await createDeduplicatedAlert({
          dedupKey: `NEW:${claimId}`,
          type: "NEW_RETURN",
          storeId: store.id,
          storeName: store.storeName,
          claimId,
          message: `New return (${claimId}) on Order #${orderNumber} — ${item.productName} (${item.reason}).`
        });
      }

      // Deadline approaching alert (< 24h remaining)
      if (item.deadlineAt) {
        const hoursLeft = (new Date(item.deadlineAt).getTime() - Date.now()) / 3600000;
        if (hoursLeft > 0 && hoursLeft <= 24) {
          await createDeduplicatedAlert({
            dedupKey: `DEADLINE:${claimId}`,
            type: "DEADLINE_APPROACHING",
            storeId: store.id,
            storeName: store.storeName,
            claimId,
            message: `Deadline approaching (<24h) for Order #${orderNumber} (${claimId}).`
          });
        }
      }
    }

    await db.collection("stores").doc(store.id).update({
      connectionStatus: "CONNECTED",
      lastErrorMessage: "",
      lastSyncAt: nowIso
    });

    await db.collection("syncLogs").add({
      storeId: store.id,
      storeName: store.storeName,
      status: "SUCCESS",
      fetchedCount,
      newCount,
      updatedCount,
      details: "Completed normally",
      createdAt: nowIso
    });
  } catch (err) {
    await db.collection("stores").doc(store.id).update({
      connectionStatus: "ERROR",
      lastErrorMessage: err.message,
      lastSyncAt: nowIso
    });

    await db.collection("syncLogs").add({
      storeId: store.id,
      storeName: store.storeName,
      status: "FAILED",
      fetchedCount: 0,
      newCount: 0,
      updatedCount: 0,
      details: err.message,
      createdAt: nowIso
    });

    await createDeduplicatedAlert({
      dedupKey: `CONN_ERR:${store.id}:${nowIso.slice(0, 13)}`,
      type: "CONNECTION_FAILED",
      storeId: store.id,
      storeName: store.storeName,
      message: `Sync failed for ${store.storeName}: ${err.message}`
    });
  }
}

async function runFullSync() {
  const storesSnap = await db.collection("stores").where("active", "==", true).limit(50).get();
  const stores = storesSnap.docs.map((d) => ({ id: d.id, ...d.data() }));

  // Process in batches of 10 with fault isolation so one failing store never blocks others
  const batchSize = 10;
  for (let i = 0; i < stores.length; i += batchSize) {
    const batch = stores.slice(i, i + batchSize);
    await Promise.allSettled(batch.map((store) => syncSingleStore(store)));
  }

  return { syncedStores: stores.length, timestamp: new Date().toISOString() };
}

exports.runFullSync = runFullSync;

exports.handler = async () => {
  try {
    const summary = await runFullSync();
    return {
      statusCode: 200,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ok: true, ...summary })
    };
  } catch (err) {
    return {
      statusCode: 500,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ok: false, error: err.message })
    };
  }
};