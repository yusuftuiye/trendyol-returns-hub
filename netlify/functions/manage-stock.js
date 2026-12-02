const admin = require("firebase-admin");

function getServiceAccount() {
  if (process.env.FIREBASE_SERVICE_ACCOUNT_JSON) {
    const serviceAccount = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT_JSON);
    const privateKey = serviceAccount.privateKey || serviceAccount.private_key;
    return {
      ...serviceAccount,
      privateKey: typeof privateKey === "string" ? privateKey.replace(/\\n/g, "\n").trim() : privateKey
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

function jsonResponse(statusCode, body) {
  return {
    statusCode,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body)
  };
}

exports.handler = async (event) => {
  if (!["GET", "POST"].includes(event.httpMethod)) {
    return jsonResponse(405, { ok: false, error: "Method not allowed" });
  }

  const headers = event.headers || {};
  const authHeader = headers.authorization || headers.Authorization || "";
  const tokenMatch = authHeader.match(/^Bearer\s+(.+)$/i);
  if (!tokenMatch) {
    return jsonResponse(401, { ok: false, error: "Missing Authorization Bearer token" });
  }

  let decoded;
  try {
    decoded = await admin.auth().verifyIdToken(tokenMatch[1]);
  } catch (error) {
    return jsonResponse(401, { ok: false, error: "Invalid or expired Authorization token" });
  }

  try {
    const callerSnapshot = await db.collection("users").doc(decoded.uid).get();
    const caller = callerSnapshot.data();
    const role = String(caller?.role || "").toUpperCase();
    if (!callerSnapshot.exists || caller.active === false || !["ADMIN", "STAFF"].includes(role)) {
      return jsonResponse(403, { ok: false, error: "Forbidden: an active dashboard account is required" });
    }

    if (event.httpMethod === "GET") {
      const snapshot = await db.collection("products").get();
      const products = snapshot.docs.map((product) => ({ id: product.id, ...product.data() }));
      return jsonResponse(200, { ok: true, products });
    }

    let input;
    try {
      input = JSON.parse(event.body || "{}");
    } catch (error) {
      return jsonResponse(400, { ok: false, error: "Request body must be valid JSON" });
    }

    const barcode = String(input.barcode || "").trim();
    const delta = Number(input.delta);
    if (!barcode || barcode.length > 200 || barcode.includes("/") || ![-1, 1].includes(delta)) {
      return jsonResponse(400, { ok: false, error: "A valid barcode and stock adjustment of +1 or -1 are required" });
    }

    const productRef = db.collection("products").doc(barcode);
    const auditRef = db.collection("audit_logs").doc();
    const now = new Date().toISOString();
    let updatedProduct;

    await db.runTransaction(async (transaction) => {
      const productSnapshot = await transaction.get(productRef);
      if (!productSnapshot.exists) {
        const error = new Error("The product no longer exists");
        error.statusCode = 404;
        throw error;
      }

      const product = productSnapshot.data();
      const currentStock = Number(product.availableStock || 0);
      if (!Number.isFinite(currentStock) || currentStock < 0) {
        throw new Error("The product has an invalid stock quantity");
      }
      if (currentStock + delta < 0) {
        const error = new Error("Stock cannot be reduced below zero");
        error.statusCode = 409;
        throw error;
      }

      const availableStock = currentStock + delta;
      transaction.update(productRef, { availableStock, updatedAt: now });
      transaction.set(auditRef, {
        userId: decoded.uid,
        userEmail: decoded.email || "",
        userName: caller.fullName || decoded.name || decoded.email || "Operator",
        role,
        actionType: "STOCK_ADJUSTMENT",
        targetEntity: barcode,
        details: `${delta > 0 ? "+" : ""}${delta} units (${String(input.reason || "Manual adjustment").slice(0, 160)})`,
        createdAt: now
      });

      updatedProduct = { id: productSnapshot.id, ...product, availableStock, updatedAt: now };
    });

    return jsonResponse(200, { ok: true, product: updatedProduct });
  } catch (error) {
    console.error("MANAGE_STOCK_ERROR:", error);
    return jsonResponse(error.statusCode || 500, {
      ok: false,
      error: error.message || "Stock request failed"
    });
  }
};
