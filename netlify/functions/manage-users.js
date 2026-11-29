const admin = require("firebase-admin");

function formatPrivateKey(rawKey) {
  if (!rawKey) return "";

  // Trim whitespace and surrounding quotes if present
  let key = rawKey.trim().replace(/^["']+|["']+$/g, "");

  // Convert literal "\n" sequences into real newlines
  key = key.replace(/\\n/g, "\n");

  // If real newlines already exist and PEM is intact, return trimmed key
  if (key.includes("\n") && key.includes("-----BEGIN PRIVATE KEY-----")) {
    return key.trim();
  }

  // Fallback for when line breaks were flattened into spaces
  const beginMarker = "-----BEGIN PRIVATE KEY-----";
  const endMarker = "-----END PRIVATE KEY-----";

  if (key.includes(beginMarker) && key.includes(endMarker)) {
    const startIdx = key.indexOf(beginMarker) + beginMarker.length;
    const endIdx = key.indexOf(endMarker);
    const bodyClean = key.slice(startIdx, endIdx).replace(/\s+/g, "");
    const wrappedBody = bodyClean.match(/.{1,64}/g)?.join("\n") || bodyClean;
    return `${beginMarker}\n${wrappedBody}\n${endMarker}`;
  }

  return key;
}

if (!admin.apps.length) {
  admin.initializeApp({
    credential: admin.credential.cert({
      projectId: process.env.FIREBASE_PROJECT_ID,
      clientEmail: process.env.FIREBASE_CLIENT_EMAIL,
      privateKey: formatPrivateKey(process.env.FIREBASE_PRIVATE_KEY)
    })
  });
}

const db = admin.firestore();

exports.handler = async (event) => {
  if (event.httpMethod !== "POST") {
    return { statusCode: 405, body: JSON.stringify({ error: "Method not allowed" }) };
  }

  try {
    const authHeader = event.headers.authorization || event.headers.Authorization || "";
    const match = authHeader.match(/^Bearer\s+(.+)$/i);
    if (!match) {
      return { statusCode: 401, body: JSON.stringify({ error: "Missing Authorization Bearer token" }) };
    }

    let decoded;
    try {
      decoded = await admin.auth().verifyIdToken(match[1]);
    } catch (err) {
      return { statusCode: 401, body: JSON.stringify({ error: "Invalid or expired Authorization token" }) };
    }

    const callerSnap = await db.collection("users").doc(decoded.uid).get();
    if (!callerSnap.exists || String(callerSnap.data().role || "").toUpperCase() !== "ADMIN") {
      return { statusCode: 403, body: JSON.stringify({ error: "Forbidden: Admin privileges required" }) };
    }

    const { fullName, email, password, role } = JSON.parse(event.body || "{}");
    if (!fullName || !email || !password || password.length < 6) {
      return { statusCode: 400, body: JSON.stringify({ error: "Name, email, and 6+ char password are required." }) };
    }

    const cleanRole = role === "ADMIN" ? "ADMIN" : "STAFF";
    const userRecord = await admin.auth().createUser({
      email,
      password,
      displayName: fullName
    });

    await db.collection("users").doc(userRecord.uid).set({
      fullName,
      email,
      role: cleanRole,
      active: true,
      createdAt: new Date().toISOString()
    });

    return {
      statusCode: 200,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ok: true, uid: userRecord.uid })
    };
  } catch (err) {
    console.error("MANAGE_USERS_ERROR:", err);
    return {
      statusCode: 400,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ error: err.message })
    };
  }
};
