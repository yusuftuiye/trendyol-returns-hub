# Trendyol Returns Hub — Centralized Multi-Store Returns Management System

**Candidate:** Youssef Mohamed Abdelwahab (يوسف محمد عبد الوهاب)  / youssef mohamed abdelwahab 
**Assessment:** Active Online — Technical Assessment 
**Role:** Programmer & Systems Developer (مبرمج ومطور أنظمة) / programer and system devolper

---

## 1. Project Overview

**Trendyol Returns Hub** is a centralized web application built to monitor, triage, and resolve customer return requests across multiple Trendyol seller accounts from a single unified dashboard. Instead of logging into dozens of individual seller panels daily, operations teams receive real-time smart alerts, automated 15-minute synchronization, duplicate-claim detection, and role-based access control.

### Live Deployed Environments
- **Trendyol Returns Hub (Main Admin & Operations Dashboard):** `<INSERT_YOUR_ACTIVE_ONLINE_NETLIFY_URL>`
- **ClothHub Simulated E-Commerce Storefront (`mockshop-62dae`):** `<INSERT_YOUR_CLOTHUB_NETLIFY_URL>`

### Demo Login Credentials
- **System Admin:** `<INSERT_ADMIN_EMAIL>` / `<INSERT_ADMIN_PASSWORD>`
- **Returns Staff:** `<INSERT_STAFF_EMAIL>` / `<INSERT_STAFF_PASSWORD>`

---

## 2. Real Features vs. Simulated (Mock) Components

In accordance with Section 4 of the assessment guidelines, the system separates production-ready infrastructure from simulated Trendyol storefront endpoints:

### Production-Ready Implemented Features
- **Real Cloud Database & Auth:** Powered by **Firebase Firestore** and **Firebase Authentication** with strict role-based access control (`ADMIN` vs. `STAFF`) enforced on both UI routes (`auth-guard.js`) and server functions (`manage-users.js`).
- **Serverless API Proxy & Secret Protection:** All sensitive credentials (Firebase Admin SDK keys and Trendyol API secrets) reside exclusively in **Netlify Environment Variables** (`process.env`) and are accessed only by server-side Netlify Functions (`netlify/functions/sync-trendyol.js`, `scheduled-sync.js`, `manage-users.js`)—never exposed in browser source code.
- **Live End-to-End Storefront Integration:** Connected to the live **ClothHub** storefront via a real-time Firestore bridge (`js/mockshop-bridge.js`) supporting two-way synchronization (incoming return requests with photo evidence and outgoing `APPROVED` / `REJECTED` decisions).
- **Smart Alerts & Deduplication Engine:** Real-time detection of new returns, repeat claims (`orderId + barcode`), status transitions, approaching SLA deadlines, and store sync errors—with deterministic alert IDs preventing duplicate notifications.
- **Employee Audit Logging:** Staff and admin actions (return approvals, rejections, store updates) are recorded with user identity and timestamps.

### Simulated / Mock Components
- **Trendyol Partner API (`mock-trendyol.html` & `mockshop-bridge.js`):** Because live Trendyol Seller Panel credentials are not required during evaluation, the system provides both an interactive **Mock Trendyol Simulator** (to test custom test cases such as `Order 10001` multi-product scenarios) and a live **ClothHub** storefront bridge.
- **Plug-and-Play Real Trendyol Adapter:** `netlify/functions/sync-trendyol.js` is structured around Trendyol's Partner Claims REST API (`GET /sapigw/suppliers/{supplierId}/claims` with Basic Auth `apiKey:apiSecret` and `User-Agent: {supplierId} - SelfIntegration`), normalizing payloads into the exact Firestore schema used by the UI.

---

## 3. How to Run Locally & Deploy

### Prerequisites
- A modern web browser and a static/serverless host (Netlify CLI or Netlify GitHub integration)
- A Firebase project with **Firestore** and **Email/Password Authentication** enabled

### Quick Start (Local or Netlify)
1. **Clone or download** this repository:

   ```bash
  Configure Firebase Client (js/firebase-config.js)
  Configure Server Environment Variables (Netlify Dashboard → Site Configuration → Environment Variables):

FIREBASE_PROJECT_ID

FIREBASE_CLIENT_EMAIL

FIREBASE_PRIVATE_KEY
TRENDYOL_SUPPLIER_ID, TRENDYOL_API_KEY, TRENDYOL_API_SECRET
## 4. Database Structure (Firestore Schema)

The system uses a normalized NoSQL document structure in Cloud Firestore divided into six core collections. The **`stores`** collection holds connected Trendyol seller accounts using each store's unique ID (`storeId`), tracking the store name, Trendyol `supplierId`, connection `status` (`active` or `error`), `lastSyncAt` timestamp, configurable `syncIntervalMinutes`, and any `errorMessage` from failed API calls. All incoming return requests across all connected accounts are centralized in the **`returns`** collection, where each document uses a deterministic ID (`claimId` or `clothhub_<docId>`) to prevent duplicates and stores `returnId`, `orderId`, `storeId`, `storeName`, `productName`, `barcode`, `reason`, `status` (`In Progress`, `Approved`, or `Rejected`), `isRepeatClaim`, `photoUrl`, `decisionNote`, `deadlineAt`, `createdAt`, and `updatedAt`.

Real-time alerts are stored in the **`notifications`** collection using deterministic event-keyed document IDs (`alert_<eventType>_<returnId>`) so the same event never generates duplicate alerts, recording the alert `type`, `severity`, `title`, `message`, `storeName`, `returnId`, `orderId`, `read` state, and `createdAt` timestamp. User access permissions are managed through the **`users`** collection, where each document ID matches the user's Firebase Authentication `uid` and stores their `email`, `name`, `role` (`ADMIN` or `STAFF`), and `createdAt` date. Finally, operational traceability is maintained by two append-only logging collections: **`sync_logs`**, which records every scheduled or manual sync run (`storeId`, `status`, `fetchedCount`, `newCount`, `errorMessage`, `durationMs`, and `timestamp`), and **`audit_logs`**, which records every employee decision (`actorUid`, `actorEmail`, `action`, `targetId`, `details`, and `timestamp`).
