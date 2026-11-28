import { auth, db, IS_DEMO_MODE } from "./firebase-config.js";
import {
  signInWithEmailAndPassword,
  onAuthStateChanged
} from "https://www.gstatic.com/firebasejs/11.0.2/firebase-auth.js";
import {
  doc,
  getDoc
} from "https://www.gstatic.com/firebasejs/11.0.2/firebase-firestore.js";

const loginForm = document.getElementById("loginForm");
const loginEmail = document.getElementById("loginEmail");
const loginPassword = document.getElementById("loginPassword");
const loginError = document.getElementById("loginError");
const btnLoginSubmit = document.getElementById("btnLoginSubmit");

function showError(message) {
  loginError.textContent = message;
  loginError.classList.remove("hidden");
}

function hideError() {
  loginError.textContent = "";
  loginError.classList.add("hidden");
}

if (IS_DEMO_MODE && sessionStorage.getItem("demoUser")) {
  window.location.href = "index.html";
}

if (!IS_DEMO_MODE) {
  onAuthStateChanged(auth, async (user) => {
    if (user) {
      const userSnap = await getDoc(doc(db, "users", user.uid));
      const role = userSnap.exists() ? (userSnap.data().role || "STAFF").toUpperCase() : "STAFF";
      sessionStorage.setItem("userRole", role);
      window.location.href = "index.html";
    }
  });
}

loginForm?.addEventListener("submit", async (e) => {
  e.preventDefault();
  hideError();
  btnLoginSubmit.disabled = true;
  btnLoginSubmit.textContent = "Signing in...";

  const email = loginEmail.value.trim().toLowerCase();
  const password = loginPassword.value;

  if (IS_DEMO_MODE) {
    if (password !== "123456") {
      showError("Demo mode password is: 123456 (use admin@test.com or staff@test.com)");
      btnLoginSubmit.disabled = false;
      btnLoginSubmit.textContent = "Sign In";
      return;
    }

    const isStaff = email.includes("staff");
    const demoProfile = {
      uid: isStaff ? "demo-staff-1" : "demo-admin-1",
      email: email || "admin@test.com",
      name: isStaff ? "Demo Staff" : "Demo Admin",
      role: isStaff ? "STAFF" : "ADMIN"
    };

    sessionStorage.setItem("demoUser", JSON.stringify(demoProfile));
    window.location.href = "index.html";
    return;
  }

  try {
    const cred = await signInWithEmailAndPassword(auth, email, password);
    const userSnap = await getDoc(doc(db, "users", cred.user.uid));
    const role = userSnap.exists() ? (userSnap.data().role || "STAFF").toUpperCase() : "STAFF";
    sessionStorage.setItem("userRole", role);
    window.location.href = "index.html";
  } catch (err) {
    console.error("Login error:", err);
    showError("Invalid email or password. Please check your credentials.");
    btnLoginSubmit.disabled = false;
    btnLoginSubmit.textContent = "Sign In";
  }
});