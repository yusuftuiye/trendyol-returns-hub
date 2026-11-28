import { initializeApp } from "https://www.gstatic.com/firebasejs/11.0.2/firebase-app.js";
import { getAuth } from "https://www.gstatic.com/firebasejs/11.0.2/firebase-auth.js";
import { getFirestore } from "https://www.gstatic.com/firebasejs/11.0.2/firebase-firestore.js";

// Replace these placeholder values with your Firebase Web App config when connecting
export const firebaseConfig = {
  apiKey: "AIzaSyD2JnJYDrgHR-m1zb6x5GpHzQClWWOHSJ0",
  authDomain: "activeonline-22643.firebaseapp.com",
  projectId: "activeonline-22643",
  storageBucket: "activeonline-22643.firebasestorage.app",
  messagingSenderId: "394027772666",
  appId: "1:394027772666:web:4143b93fb8fdfc876c7743",
  measurementId: "G-551MC0K236"
};

export const IS_DEMO_MODE = firebaseConfig.apiKey === "YOUR_FIREBASE_API_KEY";

export const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const db = getFirestore(app);