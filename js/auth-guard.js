import { auth, db, IS_DEMO_MODE } from "./firebase-config.js";
import {
  onAuthStateChanged,
  signOut
} from "https://www.gstatic.com/firebasejs/11.0.2/firebase-auth.js";
import {
  doc,
  getDoc,
  collection,
  addDoc,
  onSnapshot,
  query,
  where,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/11.0.2/firebase-firestore.js";

let currentUserProfile = {
  uid: null,
  email: "",
  name: "User",
  role: "STAFF"
};

let countdownInterval = null;
let remainingSeconds = 15 * 60;
let resolveAuthReady;
const authReady = new Promise((resolve) => {
  resolveAuthReady = resolve;
});

export function getCurrentUser() {
  return currentUserProfile;
}

export function waitForAuthReady() {
  return authReady;
}

export function isAdmin() {
  return currentUserProfile.role === "ADMIN";
}

export async function logAuditAction(actionType, targetEntity, details) {
  if (IS_DEMO_MODE || !currentUserProfile.uid) return;
  try {
    await addDoc(collection(db, "audit_logs"), {
      userId: currentUserProfile.uid,
      userEmail: currentUserProfile.email,
      userName: currentUserProfile.name,
      role: currentUserProfile.role,
      actionType,
      targetEntity,
      details,
      createdAt: serverTimestamp()
    });
  } catch (err) {
    console.error("Audit log failed:", err);
  }
}

function applyRoleVisibility(role) {
  const isUserAdmin = role === "ADMIN";
  document.querySelectorAll(".admin-only").forEach((el) => {
    el.classList.toggle("hidden", !isUserAdmin);
  });
  document.getElementById("btnSyncNow")?.classList.toggle("hidden", !isUserAdmin);
  document.getElementById("syncStatusPill")?.classList.toggle("hidden", !isUserAdmin);
}

function startCountdownTimer(minutes = 15) {
  if (countdownInterval) clearInterval(countdownInterval);
  remainingSeconds = Math.max(1, Number(minutes) || 15) * 60;

  const labelEl = document.getElementById("autoSyncCountdown");
  countdownInterval = setInterval(() => {
    remainingSeconds -= 1;
    if (remainingSeconds <= 0) {
      remainingSeconds = Math.max(1, Number(minutes) || 15) * 60;
      triggerSyncNow(true);
    }
    if (labelEl) {
      const mins = String(Math.floor(remainingSeconds / 60)).padStart(2, "0");
      const secs = String(remainingSeconds % 60).padStart(2, "0");
      labelEl.textContent = `Auto-sync: ${mins}:${secs}`;
    }
  }, 1000);
}

export async function triggerSyncNow(isAutomatic = false) {
  if (IS_DEMO_MODE) {
    alert(window.SiteI18n?.t("Demo preview mode: Sync triggered! (Connect Firebase + Netlify Functions to persist sync data.)")
      || "Demo preview mode: Sync triggered! (Connect Firebase + Netlify Functions to persist sync data.)");
    return;
  }

  const btn = document.getElementById("btnSyncNow");
  const dot = document.querySelector("#syncStatusPill .status-dot");

  if (btn) btn.disabled = true;
  if (dot) {
    dot.classList.remove("idle");
    dot.classList.add("syncing");
  }

  try {
    const user = auth.currentUser;
    if (!user) {
      throw new Error(window.SiteI18n?.t("You must be signed in to sync.") || "You must be signed in to sync.");
    }
    const idToken = await user.getIdToken();

    const res = await fetch("/.netlify/functions/sync-trendyol", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${idToken}`
      },
      body: JSON.stringify({
        triggeredBy: isAutomatic ? "AUTO_TIMER" : "MANUAL_BUTTON",
        actorEmail: currentUserProfile.email || "system"
      })
    });

    const result = await res.json();
    if (!res.ok || !result.ok) {
      const failures = (result.storeResults || [])
        .filter((store) => store.status === "FAILED")
        .map((store) => `${store.storeName}: ${store.error || "Sync failed"}`);
      throw new Error(failures.join("\n") || result.error || `Sync endpoint returned ${res.status}`);
    }

    await logAuditAction(
      isAutomatic ? "AUTO_SYNC" : "MANUAL_SYNC",
      "trendyol_stores",
      `Triggered ${isAutomatic ? "automatic" : "manual"} sync across active stores`
    );
    if (!isAutomatic) {
      alert(window.SiteI18n?.t("Sync completed for {count} active LIVE store(s).", { count: result.syncedStores })
        || `Sync completed for ${result.syncedStores} active LIVE store(s).`);
    }
  } catch (err) {
    console.error("Sync request error:", err);
    if (!isAutomatic) {
      alert(window.SiteI18n?.t("Sync failed:\n{error}", { error: err.message }) || `Sync failed:\n${err.message}`);
    }
  } finally {
    if (btn) btn.disabled = false;
    if (dot) {
      dot.classList.remove("syncing");
      dot.classList.add("idle");
    }
    remainingSeconds = 15 * 60;
  }
}

function mountHeaderUI(profile) {
  currentUserProfile = profile;
  resolveAuthReady(profile);
  const nameEl = document.getElementById("currentUserName");
  const roleEl = document.getElementById("currentUserRole");
  if (nameEl) nameEl.textContent = profile.name;
  if (roleEl) roleEl.textContent = profile.role;

  applyRoleVisibility(profile.role);
  if (profile.role === "ADMIN") {
    startCountdownTimer(15);
    document.getElementById("btnSyncNow")?.addEventListener("click", () => triggerSyncNow(false));
  }

  document.getElementById("btnLogout")?.addEventListener("click", async () => {
    if (IS_DEMO_MODE) {
      sessionStorage.removeItem("demoUser");
      window.location.href = "login.html";
      return;
    }
    await logAuditAction("LOGOUT", "auth", "User signed out");
    await signOut(auth);
    window.location.href = "login.html";
  });

  window.dispatchEvent(new CustomEvent("authReady", { detail: currentUserProfile }));
}

if (IS_DEMO_MODE) {
  const raw = sessionStorage.getItem("demoUser");
  if (!raw) {
    window.location.href = "login.html";
  } else {
    mountHeaderUI(JSON.parse(raw));
  }
} else {
  onAuthStateChanged(auth, async (user) => {
    if (!user) {
      window.location.href = "login.html";
      return;
    }

    let role = "STAFF";
    let displayName = user.email || "Operator";

    try {
      const userSnap = await getDoc(doc(db, "users", user.uid));
      if (userSnap.exists()) {
        const data = userSnap.data();
        role = (data.role || "STAFF").toUpperCase();
        displayName = data.fullName || displayName;
      }
    } catch (err) {
      console.error("Error reading profile:", err);
    }

    mountHeaderUI({ uid: user.uid, email: user.email || "", name: displayName, role });

    const badgeEl = document.getElementById("navAlertBadge");
    if (badgeEl) {
      const q = query(collection(db, "notifications"), where("isRead", "==", false));
      onSnapshot(q, (snap) => {
        badgeEl.textContent = String(snap.size);
      });
    }

    if (role === "ADMIN") {
      onSnapshot(doc(db, "settings", "sync_config"), (snap) => {
        if (snap.exists() && snap.data().intervalMinutes) {
          startCountdownTimer(Number(snap.data().intervalMinutes));
        }
      });
    }
  });
}