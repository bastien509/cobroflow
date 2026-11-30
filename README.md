# CobroFlow — your AI employee that makes sure your business gets paid

**Stop chasing payments. Start collecting money.** CobroFlow is a hybrid-AI accounts-receivable assistant for small businesses in the Dominican Republic. It reads your Excel export or a photo of your credit notebook, tells you **who to contact today**, drafts a respectful WhatsApp reminder, **understands what the customer answers** ("el viernes te transfiero" becomes a promise dated Friday), and **checks payment screenshots** before anyone marks money as received.

Built for **#BuildHybridAI 2026** with **Firebase AI Logic**: Gemini Nano on the device first, Gemini in the cloud only when it adds value — with customer names, phones and cédulas hidden before anything leaves the device.

- **Demo video (3:00):** https://www.youtube.com/watch?v=AFAGBNB6u6Y
- **Web / Chrome app:** https://petiht.com/cobroflow/app.html (no sign-up: anonymous account, one click loads invented demo data)
- **Landing page:** https://petiht.com/cobroflow/
- **Android APK:** https://petiht.com/cobroflow/download/cobroflow.apk
- **Language:** the UI opens in English; one tap on **ES** switches to Spanish (web and Android). Reminders sent to customers are always in Spanish, because they go to Dominican customers.
- License: MIT

| Dashboard: money recovered first | Today's list, ranked by what to collect first |
|---|---|
| ![CobroFlow dashboard with RD$125,000 recovered this month, overdue and promised totals](docs/img/dashboard.jpg) | ![Collection list ranked by priority score with reasons and next action](docs/img/today.jpg) |
| **Reply understood; date computed by rules** | **Hybrid Inspector: where each AI call ran and what was sent** |
| ![Customer reply classified as promise to pay, Friday date computed from "el viernes"](docs/img/reply.jpg) | ![Inspector log with model, latency, bytes sent, redacted items and the exact cloud payload](docs/img/inspector-log.jpg) |

| Receipt check: reused reference flagged | Android app (Samsung S24 Ultra) | Android: complex case, cloud draft with names restored on the phone |
|---|---|---|
| ![Payment receipt marked suspicious because its reference was already used](docs/img/receipt.jpg) | ![Android dashboard in English with the ES switch](docs/img/android-home.jpg) | ![Android draft (Spanish UI) written by cloud Gemini after the larger model was busy, retried on flash-lite](docs/img/android-draft.jpg) |

## The problem

A materials distributor in Santiago has RD$500,000 owed by customers. Some promised to pay "el viernes", some don't answer, some sent a transfer screenshot nobody checked. The owner is busy selling. Money gets stuck. CobroFlow doesn't replace their accounting software — it is the **collections intelligence layer** on top of the records they already have.

## What it does

1. **Debt intelligence** — import `.xlsx` / `.csv` (parsed on the device by a dependency-free reader) or a **photo of a handwritten ledger** (Gemini Nano reads it; rules drop the TOTAL line and check that the rows add up to the written total).
2. **Collection agent** — a 0–100 priority per account from balance, days overdue, broken promises, silence and disputes. Disputes are *resolved, not chased*; open promises wait; opt-outs become "call"; quiet hours (19:00–08:00) and a 3-day cool-down are enforced (Remote Config).
3. **Reminder drafting** — tone (amable / firme / final). Every draft passes a local guard: exact balance, no threats or third parties, ≤700 chars, opt-out line ("responde NO"). If a draft fails, the safe template is used. The owner edits and approves; one tap opens WhatsApp.
4. **Reply understanding** — intent (promise, claims paid, partial, dispute, hardship, ask info, opt-out, refuse) from the model **and** from local rules; if they disagree, a cloud second opinion runs on redacted text. The **date is computed by code** from the customer's own words ("pasado mañana", "el 15 de diciembre", "la quincena").
5. **Payment verification** — reads amount, date, reference, bank, beneficiary, sender, status; rules flag future dates, reused references, wrong beneficiary, "en proceso" transfers, editor signatures in the file (Photoshop/Canva/PicsArt), partial or over-payments. **It never marks a payment as received** — the owner confirms in their bank first.
6. **Revenue recovery dashboard** — recovered this month, overdue, promised, aging buckets, weekly recovered chart, promises due this week.
7. **Hybrid Intelligence Inspector** — every AI call: device or cloud, model, mode, latency, bytes sent, items redacted, why the router chose it, the pipeline, and **the exact text sent to the cloud** with placeholders highlighted.

## How the hybrid routing works

```mermaid
flowchart LR
  subgraph Device["On the device"]
    L[Ledger photo / receipt] --> N1{Gemini Nano<br/>available?}
    R[Customer reply] --> N2{Gemini Nano}
    M[Reminder] --> C{Complex case?<br/>dispute · broken promise}
    N1 -- yes --> X[Extract fields] --> V[Rules: sums, dates,<br/>reference reuse, beneficiary]
    N2 --> I[Intent] --> RC{Agrees with rules<br/>and confident?}
    RD[Redact names, phones,<br/>cédulas, accounts]
    G[Guard: exact amount,<br/>no threats, opt-out]
    REST[Restore names]
  end
  subgraph Cloud["Firebase AI Logic · cloud (App Check enforced)"]
    GF[gemini-3.5-flash-lite]
    GD[gemini-3.5-flash<br/>complex cases, 20 s cap]
  end
  N1 -- no / unsure --> Q[Owner consent] --> GF
  RC -- no --> RD --> GF
  C -- yes --> RD --> GD -. busy .-> GF
  GF --> REST --> G --> A[Owner approves → WhatsApp]
  GD --> REST
  V --> F[(Firestore offline cache)]
```

- **Text** (replies, reminder facts) goes to the cloud only **after redaction** — `[CLIENTE]`, `[NEGOCIO]`, `[TEL]`, `[CEDULA]`, `[CUENTA]` — and real values are restored on the device.
- **Images** go to the cloud only **after the owner says yes**, re-encoded without EXIF/GPS.
- **Numbers never come from the model**: dates, amounts, priorities and verdicts are computed by `rules.js` / `Rules.kt`.
- Modes: **Privado** (device only + template), **Híbrido** (default), **Nube**.

## Firebase used

| Product | How CobroFlow uses it |
|---|---|
| **Firebase AI Logic** | Hybrid inference: `PREFER/ONLY_ON_DEVICE` (Gemini Nano via Chrome Prompt API / Android AICore) and `ONLY_IN_CLOUD` (Gemini Developer API), JSON schemas on both sides |
| **App Check** | reCAPTCHA Enterprise (web) and Play Integrity (Android); enforced on AI Logic |
| **Authentication** | Anonymous accounts per business (upgradeable) |
| **Cloud Firestore** | `/biz/{uid}/accounts, payments, ai_log` with owner-only, shape-checked rules ([firestore.rules](firestore.rules)); offline cache on web and Android |
| **Remote Config** | Cloud models, device on/off, cloud images on/off, reply confidence floor, quiet hours, cool-down days |

## Measured results (real runs, 2026-11-30)

| What | Where it ran | Result | Time | Sent to cloud |
|---|---|---|---|---|
| Draft reminder, Pedro Construcción | Web, cloud (flash-lite) | Exact RD$85,000, names restored, guard OK | 1.4 s | 780 B, 2 items hidden |
| Understand "Estoy esperando que me paguen mañana. El viernes te transfiero." | Web, cloud | Promise to pay; rules computed **Fri 4 Dec 2026** | 0.9 s | redacted text |
| Read handwritten ledger photo (6 rows) | Web, cloud with consent | 6/6 rows, RD$73,550 matches written TOTAL | 2.1 s | 1 image (no EXIF) |
| Receipt with reused reference BR90455120 | Web, cloud with consent | **Suspicious**: reference already used + partial | 1.9 s | 1 image |
| Receipt to "Juan Carlos Gómez", status "En proceso" | Web, cloud with consent | **Suspicious**: wrong beneficiary + not completed | 1.5 s | 1 image |
| Receipt RD$45,000 for Carlos Trading | Web, cloud with consent | Exact match to invoice F-2055 | 2.1 s | 1 image |
| Complex draft, Ferretería Don Bosco | Android (S24 Ultra), cloud | flash busy → retried on flash-lite, empathetic message, guard OK | 1.4 s (after retry) | redacted facts |

The test machines here had no Gemini Nano (Chrome in a test profile; S24 Ultra reports AICore "feature not available"), so every row above is the **fallback** path, shown honestly in the Inspector. On a machine with Nano, the same calls run on the device and send 0 bytes.

## Tests

```bash
cd client && npm install && npm test          # 14 node tests: dates, money, priority, redaction, receipts, guard, CSV
cd android && ./gradlew testDebugUnitTest     # 7 JVM tests for Rules.kt (same behaviour)
```

## Repository layout

```
client/            web app source (vanilla JS, esbuild) → web/assets/cobroflow.js
  src/rules.js     local rules: dates, money, priority, redaction, receipt checks, message guard
  src/ai.js        hybrid router (Firebase AI Logic) + inspector log
  src/xlsx.js      dependency-free .xlsx reader (DecompressionStream + DOMParser)
  tools/           sample generator (ledger photo, .xlsx), screenshot script
web/               static site: landing, app.html, service worker, samples
android/           Kotlin + Jetpack Compose app (com.petiht.cobroflow)
firestore.rules    owner-only, shape-checked security rules
```

## Run it yourself

1. Create a Firebase project; enable AI Logic (Gemini Developer API), Anonymous Auth, Firestore, App Check (reCAPTCHA Enterprise for web, Play Integrity for Android).
2. Put your web config in `client/src/firebase.js`, your Android values in `android/app/src/main/res/values/firebase.xml`, and publish `firestore.rules`.
3. `cd client && npm install && npm run build`, then serve `web/` over HTTPS (or `localhost`).
4. Android: `cd android && ./gradlew assembleDebug`.

## Responsible collection

CobroFlow is for collecting a business's **own legitimate invoices**. Every message is approved by a person, includes an opt-out, is never sent at night, and never threatens or mentions third parties. Opt-outs are respected (the account switches to "call"). All demo names, phones, invoices and receipts are invented.

## Business model (proposed launch prices)

Starter RD$990/month · Professional RD$2,490/month · Business RD$5,990/month · assisted setup RD$1,500. Pilot plan: 7-day assisted pilots with distributors in Santo Domingo and Santiago, paid only after they see money recovered.
