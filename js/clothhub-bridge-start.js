import { db, IS_DEMO_MODE } from "./firebase-config.js";
import { waitForAuthReady } from "./auth-guard.js";
import { startClothHubBridge } from "./mockshop-bridge.js";
import * as firestore from "https://www.gstatic.com/firebasejs/11.0.2/firebase-firestore.js";

if (!IS_DEMO_MODE) {
  waitForAuthReady()
    .then(() => startClothHubBridge(db, firestore))
    .catch((error) => console.error("ClothHub bridge failed to start:", error));
}
