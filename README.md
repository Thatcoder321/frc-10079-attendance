# FRC Team 10079 · Attendance

Web application for **FRC Team 10079** built from the Google Stitch design system (**Black, White, and Blue** Material Design 3 aesthetic) with **Firebase Auth + Firestore** integration and an automatic **Local Demo Mode** fallback.

## Features

- **Member Check-In & Check-Out (`/`)**:
  - Select from the team roster or enter a name manually.
  - One-tap **Check In (Entering Building)** and **Check Out (Leaving Building)** with live duration tracking.
  - **In-Person Verification** (prevents remote check-ins from home): scan the daily shop QR code using the built-in camera scanner (or phone camera deep-link `?qr=...`), or enter the daily **6-digit shop PIN**.
- **Report Absence (`/absence`)**:
  - Searchable member combobox, meeting date picker with `Today` and `Next Meeting` quick pills, reason chips, optional note, and upcoming absence cancellation.
- **Admin Sign-In (`/admin/signin`)**:
  - Restricted to registered team admins via Firebase Email/Password or Google Sign-In verified against the Firestore `admins` collection.
- **Admin Console & Shop Kiosk (`/admin`)**:
  - Automatically generates and resets the daily **QR code** and **6-digit PIN** every day at midnight (plus manual **Rotate Code**).
  - **Kiosk Fullscreen** modal for projecting the QR code and PIN on a shop tablet or TV.
  - Live summary counts, searchable/filterable attendance log, **Manage Roster**, manual **Mark Left**, and **Export CSV**.

## Quick Start (Local Demo Mode)

```bash
npm install
npm run dev
```

When `.env` is not configured yet, the site automatically runs in **Local Demo Mode** using browser `localStorage` so you can test check-ins, absences, QR/PIN verification, and the Admin Console right away.

## Connect Firebase (Production)

1. Create a project in the [Firebase Console](https://console.firebase.google.com/).
2. Enable **Authentication** → **Sign-in method** → **Email/Password** and **Google**.
3. Create a **Firestore Database**.
4. Copy `.env.example` to `.env` and fill in your Firebase Web App credentials:
   ```bash
   cp .env.example .env
   ```
5. Register your admin accounts in Firestore:
   - Create a collection named `admins`.
   - For each mentor/lead, add a document whose **Document ID is their lowercase email** (e.g. `mentor@team10079.org`) with fields:
     - `displayName`: `"Coach Rivera"`
     - `role`: `"admin"`
6. Deploy the included security rules (`firestore.rules`) so students **cannot** read `dailyCodes` from Firestore directly, while check-in proofs are validated server-side against today's code:
   ```bash
   firebase deploy --only firestore:rules
   ```
7. Build and deploy hosting:
   ```bash
   npm run build
   firebase deploy --only hosting
   ```
