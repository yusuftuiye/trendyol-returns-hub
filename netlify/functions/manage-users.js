const admin = require("firebase-admin");

function getServiceAccount() {
  if (process.env.FIREBASE_SERVICE_ACCOUNT_JSON) {
    return JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT_JSON);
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
  const serviceAccount = getServiceAccount();
  admin.initializeApp({
    credential: admin.credential.cert(serviceAccount)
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
