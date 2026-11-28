import { subscribeCollection } from "./data-store.js";
import { isAdmin, logAuditAction } from "./auth-guard.js";
import { IS_DEMO_MODE, auth } from "./firebase-config.js";

const createUserForm = document.getElementById("createUserForm");
const teamUsersTableBody = document.getElementById("teamUsersTableBody");
const usersCountLabel = document.getElementById("usersCountLabel");
const feedbackEl = document.getElementById("createUserFeedback");

window.addEventListener("authReady", () => {
  const nonAdminNotice = document.getElementById("nonAdminNotice");
  if (nonAdminNotice) {
    nonAdminNotice.classList.toggle("hidden", isAdmin());
  }
});

createUserForm?.addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!isAdmin()) return;

  const fullName = document.getElementById("newUserName").value.trim();
  const email = document.getElementById("newUserEmail").value.trim().toLowerCase();
  const password = document.getElementById("newUserPassword").value;
  const role = document.getElementById("newUserRole").value;

  if (IS_DEMO_MODE) {
    const raw = localStorage.getItem("trendyol_hub_demo_db_v1");
    const parsed = raw ? JSON.parse(raw) : { users: [] };
    parsed.users.push({
      id: `u-${Date.now()}`,
      fullName,
      email,
      role,
      active: true
    });
    localStorage.setItem("trendyol_hub_demo_db_v1", JSON.stringify(parsed));
    window.dispatchEvent(new CustomEvent("hubDataUpdated"));
    feedbackEl.textContent = `Added ${email} (${role}) to demo user directory. (Connect Netlify + Firebase Admin to provision real Auth passwords.)`;
    createUserForm.reset();
    return;
  }

  try {
    const idToken = await auth.currentUser?.getIdToken();
    if (!idToken) throw new Error("Not authenticated");

    const res = await fetch("/.netlify/functions/manage-users", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${idToken}`
      },
      body: JSON.stringify({ fullName, email, password, role })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Failed to create account");

    await logAuditAction("CREATE_USER", email, `Created ${role} account for ${fullName}`);
    feedbackEl.textContent = `Account created for ${email} with role ${role}.`;
    createUserForm.reset();
  } catch (err) {
    feedbackEl.textContent = `Error: ${err.message}`;
  }
});

subscribeCollection("users", (users) => {
  if (usersCountLabel) usersCountLabel.textContent = String(users.length);
  if (!teamUsersTableBody) return;

  if (!users.length) {
    teamUsersTableBody.innerHTML = `<tr><td colspan="5" class="empty-state">No team accounts loaded yet.</td></tr>`;
    return;
  }

  teamUsersTableBody.innerHTML = users
    .map(
      (u) => `
      <tr>
        <td><strong>${u.fullName}</strong></td>
        <td>${u.email}</td>
        <td><span class="role-pill">${u.role}</span></td>
        <td><span class="pill pill-CONNECTED">${u.active !== false ? "ACTIVE" : "DISABLED"}</span></td>
        <td><span class="helper-text">Managed via Admin</span></td>
      </tr>
    `
    )
    .join("");
});