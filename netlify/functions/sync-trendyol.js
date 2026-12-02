const admin = require("firebase-admin");
const nodemailer = require("nodemailer");
const {
  mapApprovedProductPages,
  mapClaimsResponse,
  getClaimPageNumbers,
  sortClaimPackages,
  shouldAlertForNewClaim,
  CLAIM_PAGE_SIZE
} = require("./lib/trendyol-mapper");

function getServiceAccount() {
  if (process.env.FIREBASE_SERVICE_ACCOUNT_JSON) {
    const serviceAccount = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT_JSON);
    const privateKey = serviceAccount.privateKey || serviceAccount.private_key;

    return {
      ...serviceAccount,
      privateKey: typeof privateKey === "string"
        ? privateKey.replace(/\\n/g, "\n").trim()
        : privateKey
    };
  }

  const rawKey = (process.env.FIREBASE_PRIVATE_KEY || "")
    .trim()
    .replace(/^["']+|["']+$/g, "")
    .replace(/\\n/g, "\n");

  return {
    projectId: process.env.FIREBASE_PROJECT_ID,
    clientEmail: process.env.FIREBASE_CLIENT_EMAIL,
    privateKey: rawKey
  };
}

if (!admin.apps.length) {
  admin.initializeApp({
    credential: admin.credential.cert(getServiceAccount())
  });
}

const db = admin.firestore();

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

async function createDeduplicatedAlert({
  dedupKey,
  type,
  storeId,
  storeName,
  claimId = null,
  claimLineId = null,
  barcode = null,
  productName = null,
  message
}) {
  const alertRef = db.collection("notifications").doc(dedupKey.replace(/[^a-zA-Z0-9:_-]/g, "_"));
  const snap = await alertRef.get();
  if (snap.exists) return false;

  await alertRef.set({
    dedupKey,
    type,
    storeId,
    storeName,
    claimId,
    claimLineId,
    barcode,
    productName,
    message,
    isRead: false,
    createdAt: new Date().toISOString()
  });

  if (type === "REPEAT_RETURN" || type === "CONNECTION_FAILED") {
    await sendAlertEmailIfConfigured(`[${type}] ${storeName}`, message);
  }
  return true;
}

function getStoreCredentials(store) {
  const sellerId = String(store.sellerId || process.env.TRENDYOL_SELLER_ID || "").trim();
  const envApiKey = String(process.env.TRENDYOL_API_KEY || "").trim();
  const envApiSecret = String(process.env.TRENDYOL_API_SECRET || "").trim();
  const hasEnvironmentCredential = Boolean(envApiKey || envApiSecret);
  if (hasEnvironmentCredential && !(envApiKey && envApiSecret)) {
    throw new Error("Set both TRENDYOL_API_KEY and TRENDYOL_API_SECRET together; credentials are not mixed with stored values.");
  }
  const apiKey = hasEnvironmentCredential ? envApiKey : String(store.apiKey || "").trim();
  const apiSecret = hasEnvironmentCredential ? envApiSecret : String(store.apiSecret || "").trim();
  const integrationName = String(process.env.TRENDYOL_INTEGRATION_NAME || "SelfIntegration").trim();

  if (!sellerId || !apiKey || !apiSecret) {
    throw new Error("Missing live Trendyol API credentials (sellerId, apiKey, apiSecret)");
  }
  if (!integrationName || /[\r\n]/.test(integrationName)) {
    throw new Error("TRENDYOL_INTEGRATION_NAME must be non-empty and cannot contain line breaks.");
  }

  const authHeader = "Basic " + Buffer.from(`${apiKey}:${apiSecret}`).toString("base64");
  const headers = {
    Authorization: authHeader,
    "User-Agent": `${sellerId} - ${integrationName}`,
    Accept: "application/json"
  };

  return { sellerId, headers };
}

async function fetchClaimsForStore(store) {
  const { sellerId, headers } = getStoreCredentials(store);
  const fetchPage = async (page) => {
    const url = new URL(`https://apigw.trendyol.com/integration/order/sellers/${encodeURIComponent(sellerId)}/claims`);
    url.searchParams.set("page", String(page));
    url.searchParams.set("size", String(CLAIM_PAGE_SIZE));

    const res = await fetch(url, { headers });
    if (!res.ok) {
      const detail = res.status === 401
        ? " Verify the production seller ID, API key/secret pair, integration name, and Functions-scoped Netlify variables."
        : "";
      throw new Error(`Trendyol Claims API HTTP ${res.status}.${detail}`);
    }

    return res.json();
  };

  const firstPage = await fetchPage(0);
  const remainingPages = await runInBatches(
    getClaimPageNumbers(firstPage).slice(1),
    4,
    fetchPage
  );
  const claimsById = new Map();
  for (const claim of [...(firstPage.content || []), ...remainingPages.flatMap((page) => page.content || [])]) {
    const claimId = String(claim.claimId || claim.id || "");
    if (claimId) claimsById.set(claimId, claim);
  }

  return { ...firstPage, content: [...claimsById.values()] };
}

async function fetchApprovedProductsForStore(store, requestedBarcodes) {
  if (!requestedBarcodes.length) return new Map();
  const { sellerId, headers } = getStoreCredentials(store);
  const barcodeGroups = [];

  for (let index = 0; index < requestedBarcodes.length; index += 50) {
    barcodeGroups.push(requestedBarcodes.slice(index, index + 50));
  }

  const pages = await runInBatches(barcodeGroups, 4, async (barcodes) => {
    const url = new URL(`https://apigw.trendyol.com/integration/product/sellers/${encodeURIComponent(sellerId)}/products/approved`);
    url.searchParams.set("page", "0");
    url.searchParams.set("size", "100");
    url.searchParams.set("barcodes", barcodes.join(","));

    const res = await fetch(url, { headers });
    if (!res.ok) {
      throw new Error(`Trendyol approved products API HTTP ${res.status}.`);
    }
    return res.json();
  });

  return mapApprovedProductPages(pages, requestedBarcodes);
}

async function runInBatches(items, batchSize, callback) {
  const results = [];
  for (let index = 0; index < items.length; index += batchSize) {
    results.push(...await Promise.all(items.slice(index, index + batchSize).map(callback)));
  }
  return results;
}

async function syncProductsForStore(store, productVariants) {
  const nowIso = new Date().toISOString();

  await runInBatches([...productVariants], 20, async ([barcode, product]) => {
    const prodRef = db.collection("products").doc(barcode);
    const snap = await prodRef.get();
    const existing = snap.exists ? snap.data() : {};

    await prodRef.set(
      {
        barcode,
        title: product.title || existing.title || "Trendyol Product",
        stockCode: product.stockCode || existing.stockCode || "",
        brand: product.brand || existing.brand || "",
        productColor: product.productColor || existing.productColor || "",
        productSize: product.productSize || existing.productSize || "",
        imageUrl: product.imageUrl || existing.imageUrl || "",
        trendyolQuantity: product.trendyolQuantity,
        availableStock: typeof existing.availableStock === "number" ? existing.availableStock : product.trendyolQuantity,
        returnedCount: typeof existing.returnedCount === "number" ? existing.returnedCount : 0,
        storeId: store.id,
        storeName: store.storeName,
        lastSyncedAt: nowIso,
        updatedAt: nowIso
      },
      { merge: true }
    );
  });

  return productVariants.size;
}

async function restockReceivedReturn(item, actorName = "Trendyol Sync") {
  const barcode = String(item.barcode || "").trim();
  const claimId = String(item.claimId || item.id || "").trim();
  const claimLineId = String(item.claimLineId || "").trim();
  if (!barcode || barcode === "UNKNOWN" || !claimId || !claimLineId) {
    return { restocked: false, becameAvailable: false };
  }

  const restockGuardId = `restock_${claimId}_${claimLineId}`.replace(/[^a-zA-Z0-9:_-]/g, "_");
  const legacyGuardId = `restock_${claimId}_${barcode}`.replace(/[^a-zA-Z0-9:_-]/g, "_");
  const guardRef = db.collection("stock_restocks").doc(restockGuardId);
  const legacyGuardRef = db.collection("stock_restocks").doc(legacyGuardId);
  const productRef = db.collection("products").doc(barcode);
  const nowIso = new Date().toISOString();

  return db.runTransaction(async (transaction) => {
    const guardSnap = await transaction.get(guardRef);
    if (guardSnap.exists) return { restocked: false, becameAvailable: false };

    if (legacyGuardRef.id !== guardRef.id) {
      const legacyGuardSnap = await transaction.get(legacyGuardRef);
      if (legacyGuardSnap.exists) {
        transaction.set(guardRef, {
          claimId,
          claimLineId,
          barcode,
          migratedFromLegacyGuard: true,
          createdAt: nowIso
        });
        return { restocked: false, becameAvailable: false };
      }
    }

    const productSnap = await transaction.get(productRef);
    const product = productSnap.exists ? productSnap.data() : {};
    const currentStock = Number(product.availableStock ?? product.trendyolQuantity ?? 0);
    if (!Number.isFinite(currentStock) || currentStock < 0) {
      throw new Error(`Invalid available stock for barcode ${barcode}.`);
    }
    const nextStock = currentStock + 1;
    const becameAvailable = currentStock === 0 && nextStock === 1;
    const availabilityDedupKey = `STOCK_AVAILABLE:${item.storeId}:${item.id}`;
    const availabilityAlertRef = db.collection("notifications")
      .doc(availabilityDedupKey.replace(/[^a-zA-Z0-9:_-]/g, "_"));
    const availabilityAlertSnap = becameAvailable ? await transaction.get(availabilityAlertRef) : null;

    transaction.set(
      productRef,
      {
        barcode,
        title: item.productName || product.title || "Product",
        storeId: item.storeId || "",
        storeName: item.storeName || "",
        availableStock: nextStock,
        returnedCount: Number(product.returnedCount || 0) + 1,
        lastReturnAt: nowIso,
        updatedAt: nowIso
      }, { merge: true }
    );
    if (becameAvailable && !availabilityAlertSnap.exists) {
      transaction.set(availabilityAlertRef, {
        dedupKey: availabilityDedupKey,
        type: "STOCK_AVAILABLE",
        storeId: item.storeId || "",
        storeName: item.storeName || "",
        claimId,
        claimLineId,
        barcode,
        productName: item.productName || "Product",
        message: `${item.productName || "Product"}${item.productColor || item.productSize ? ` (${[item.productColor, item.productSize].filter(Boolean).join(" / ")})` : ""} is back in stock: 1 unit available.`,
        isRead: false,
        createdAt: nowIso
      });
    }
    transaction.set(guardRef, {
      claimId,
      claimLineId,
      barcode,
      productName: item.productName || "Product",
      actorName,
      createdAt: nowIso
    });

    return {
      restocked: true,
      becameAvailable,
      availableStock: nextStock
    };
  });
}

async function syncSingleStore(store) {
  const nowIso = new Date().toISOString();
  let fetchedCount = 0;
  let newCount = 0;
  let updatedCount = 0;

  try {
    const claimsPayload = await fetchClaimsForStore(store);
    const claimPackages = sortClaimPackages(claimsPayload);
    const preliminaryReturns = mapClaimsResponse(claimsPayload, store, new Map(), nowIso);
    fetchedCount = preliminaryReturns.length;
    const [productsWithoutImages, existingReturnsSnapshot] = await Promise.all([
      db.collection("products").where("storeId", "==", store.id).get(),
      db.collection("returns").where("storeId", "==", store.id).get()
    ]);
    const requestedBarcodes = [...new Set([
      ...preliminaryReturns.map((item) => item.barcode),
      ...productsWithoutImages.docs
        .filter((product) => !product.data().imageUrl)
        .map((product) => product.id)
    ].filter((barcode) => barcode && barcode !== "UNKNOWN"))];
    const productVariants = await fetchApprovedProductsForStore(store, requestedBarcodes);
    await syncProductsForStore(store, productVariants);
    const incomingReturns = mapClaimsResponse(claimsPayload, store, productVariants, nowIso);
    const existingReturnsById = new Map(existingReturnsSnapshot.docs.map((doc) => [doc.id, doc.data()]));
    const priorClosedReturns = new Map();
    existingReturnsSnapshot.docs.forEach((doc) => {
      const record = doc.data();
      if (record.status !== "REJECTED" && record.status !== "APPROVED") return;
      const key = JSON.stringify([String(record.orderNumber || ""), String(record.barcode || "")]);
      const existingPrior = priorClosedReturns.get(key);
      const recordTimestamp = Date.parse(record.createdAt || record.claimDate || "") || 0;
      const priorTimestamp = Date.parse(existingPrior?.createdAt || existingPrior?.claimDate || "") || 0;
      if (!existingPrior || recordTimestamp > priorTimestamp) priorClosedReturns.set(key, record);
    });
    const legacyDocsToDelete = new Set();

    await runInBatches(incomingReturns, 20, async (item) => {
      const claimId = String(item.claimId);
      const claimLineId = String(item.claimLineId);
      const orderNumber = String(item.orderNumber);
      const barcode = String(item.barcode);
      const returnRef = db.collection("returns").doc(item.id);
      const existing = existingReturnsById.get(item.id);
      const legacyData = item.id === claimId ? null : existingReturnsById.get(claimId);
      const current = existing || legacyData;
      const knownClaim = Boolean(existing || legacyData);
      const archiveFields = {};
      for (const field of ["isArchived", "archivedAt", "archivedBy", "restoredAt", "restoredBy"]) {
        if (current && Object.prototype.hasOwnProperty.call(current, field)) {
          archiveFields[field] = current[field];
        }
      }

      if (legacyData && (!legacyData.source || legacyData.source === "TRENDYOL_API")) {
        legacyDocsToDelete.add(claimId);
      }

      let priorClosed = null;
      if (!knownClaim) {
        const key = JSON.stringify([orderNumber, barcode]);
        const candidate = priorClosedReturns.get(key);
        if (candidate?.claimId !== claimId) priorClosed = candidate || null;
      }

      const isNewSinceLastSync = shouldAlertForNewClaim(
        item.claimDate || item.createdAt,
        store.lastSyncAt
      );
      const isRepeatClaim = Boolean(current?.isRepeatClaim || priorClosed);
      const statusChanged = Boolean(current && current.status !== item.status);
      const receivedAt = item.physicallyReceived ? current?.receivedAt || nowIso : current?.receivedAt || null;
      const restockResult = item.physicallyReceived && (knownClaim || isNewSinceLastSync)
        ? await restockReceivedReturn({ ...item, storeId: store.id, storeName: store.storeName })
        : { restocked: false, becameAvailable: false };

      await returnRef.set({
        ...item,
        ...archiveFields,
        isRepeatClaim,
        previousClaimId: current?.previousClaimId || priorClosed?.claimId || null,
        physicallyReceived: item.physicallyReceived,
        receivedAt,
        restockedAt: restockResult.restocked ? nowIso : current?.restockedAt || null,
        updatedAt: nowIso
      }, { merge: true });

      if (knownClaim) {
        updatedCount += 1;
      } else {
        newCount += 1;
      }

      if (statusChanged) {
        await createDeduplicatedAlert({
          dedupKey: `STATUS:${claimId}:${claimLineId}:${item.status}`,
          type: "STATUS_CHANGED",
          storeId: store.id,
          storeName: store.storeName,
          claimId,
          claimLineId,
          barcode,
          productName: item.productName,
          message: `Order #${orderNumber} (${item.productName}, ${item.productColor} ${item.productSize}) changed from ${current.status} to ${item.status}.`
        });
      } else if (!knownClaim && isNewSinceLastSync) {
        await createDeduplicatedAlert({
          dedupKey: `NEW:${claimId}:${claimLineId}`,
          type: "NEW_RETURN",
          storeId: store.id,
          storeName: store.storeName,
          claimId,
          claimLineId,
          barcode,
          productName: item.productName,
          message: `New return (${claimId}) on Order #${orderNumber} — ${item.productName} (${item.productColor} ${item.productSize}; ${item.reason}).`
        });
      }

      if (priorClosed && isNewSinceLastSync) {
        await createDeduplicatedAlert({
          dedupKey: `REPEAT:${claimId}:${claimLineId}`,
          type: "REPEAT_RETURN",
          storeId: store.id,
          storeName: store.storeName,
          claimId,
          claimLineId,
          barcode,
          productName: item.productName,
          message: `REPEAT RETURN ALERT: Order #${orderNumber} (${item.productName}, Barcode ${barcode}) submitted again after ${priorClosed.claimId} was ${priorClosed.status}.`
        });
      }

      if (item.deadlineAt) {
        const hoursLeft = (new Date(item.deadlineAt).getTime() - Date.now()) / 3600000;
        if (hoursLeft > 0 && hoursLeft <= 24) {
          await createDeduplicatedAlert({
            dedupKey: `DEADLINE:${claimId}:${claimLineId}`,
            type: "DEADLINE_APPROACHING",
            storeId: store.id,
            storeName: store.storeName,
            claimId,
            claimLineId,
            message: `Deadline approaching (<24h) for Order #${orderNumber} (${claimId}).`
          });
        }
      }
    });

    const legacyClaims = [...legacyDocsToDelete];
    for (let index = 0; index < legacyClaims.length; index += 450) {
      const batch = db.batch();
      legacyClaims.slice(index, index + 450).forEach((claimId) =>
        batch.delete(db.collection("returns").doc(claimId))
      );
      await batch.commit();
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
      details: `Synced ${claimPackages.length} claim packages; older Trendyol returns were retained.`,
      createdAt: nowIso
    });
    return {
      storeId: store.id,
      storeName: store.storeName,
      status: "SUCCESS",
      fetchedCount,
      newCount,
      updatedCount
    };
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
      fetchedCount,
      newCount,
      updatedCount,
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
    return {
      storeId: store.id,
      storeName: store.storeName,
      status: "FAILED",
      error: err.message
    };
  }
}

async function runFullSync() {
  const storesSnap = await db.collection("stores").where("active", "==", true).limit(50).get();
  const stores = storesSnap.docs
    .map((d) => ({ id: d.id, ...d.data() }))
    .filter((store) => String(store.mode || "").toUpperCase() === "LIVE");

  const batchSize = 10;
  const storeResults = [];
  for (let i = 0; i < stores.length; i += batchSize) {
    const batch = stores.slice(i, i + batchSize);
    const settledResults = await Promise.allSettled(batch.map((store) => syncSingleStore(store)));
    settledResults.forEach((result, index) => {
      if (result.status === "fulfilled") {
        storeResults.push(result.value);
        return;
      }

      storeResults.push({
        storeId: batch[index].id,
        storeName: batch[index].storeName,
        status: "FAILED",
        error: result.reason?.message || "Unexpected sync failure"
      });
    });
  }

  const failedStores = storeResults.filter((result) => result.status === "FAILED").length;
  return {
    syncedStores: stores.length,
    failedStores,
    storeResults,
    timestamp: new Date().toISOString()
  };
}

exports.runFullSync = runFullSync;

exports.handler = async (event) => {
  if (event.httpMethod !== "POST") {
    return {
      statusCode: 405,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ok: false, error: "Method not allowed" })
    };
  }

  const headers = event.headers || {};
  const authHeader = headers.authorization || headers.Authorization || "";
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  if (!match) {
    return {
      statusCode: 401,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ok: false, error: "Authentication required" })
    };
  }

  let decoded;
  try {
    decoded = await admin.auth().verifyIdToken(match[1]);
  } catch (err) {
    return {
      statusCode: 401,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ok: false, error: "Invalid or expired authentication token" })
    };
  }

  try {
    const callerSnap = await db.collection("users").doc(decoded.uid).get();
    if (!callerSnap.exists || String(callerSnap.data().role || "").toUpperCase() !== "ADMIN") {
      return {
        statusCode: 403,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ok: false, error: "Admin privileges required" })
      };
    }

    const summary = await runFullSync();
    return {
      statusCode: summary.failedStores ? 502 : 200,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ok: summary.failedStores === 0, ...summary })
    };
  } catch (err) {
    console.error("SYNC_TRENDYOL_ERROR:", err);
    return {
      statusCode: 500,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ok: false, error: err.message })
    };
  }
};