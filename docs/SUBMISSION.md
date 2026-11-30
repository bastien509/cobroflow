# Devpost submission: CobroFlow

Paste each section into the matching Devpost field.

---

## Project name
CobroFlow: your AI employee that makes sure your business gets paid

## Elevator pitch (200 characters max)
Hybrid AI that helps Dominican small businesses collect what they're owed: who to contact today, respectful WhatsApp drafts, replies understood, fake receipts caught. Nano first, cloud without names.

## Platforms
Android (native Kotlin app) and Web (Chrome)

## Links
- Live web app: https://petiht.com/cobroflow/app.html (no sign-up; one click loads invented demo data; opens in English, ES switch in the header)
- Landing page: https://petiht.com/cobroflow/
- Android APK: https://petiht.com/cobroflow/download/cobroflow.apk
- Code (MIT): https://github.com/bastien509/cobroflow
- Video (3:00): https://www.youtube.com/watch?v=AFAGBNB6u6Y

---

## About the project

### Inspiration
In the Dominican Republic, a huge part of small business runs on credit. The hardware store gives cement to the builder, the distributor supplies the corner store, the workshop fixes the truck, and everyone pays "el viernes". Owners like Rafael, our demo character in Santiago, end up with hundreds of thousands of pesos owed to them, more than half overdue. Some customers promised to pay on Friday three Fridays ago, some stopped answering, and one sent a transfer screenshot nobody checked.

The owner is busy running the store, so the money just sits there. These businesses do not need another accounting system (there are already good ones). They need someone whose only job is collecting: deciding who to call today, writing the message, reading the answer, checking the "proof". That is CobroFlow.

And it must respect customer data. Debt is personal. Names, phone numbers, cédulas and bank details should not be sent to a cloud model by default. That is exactly where on-device AI with Gemini Nano, plus a careful cloud fallback, makes the product possible.

### What it does
CobroFlow is an AI accounts-receivable assistant, in English or Spanish, on Android and in Chrome:

- **Debt intelligence:** import the records the business already has: an Excel/CSV export (read on the device with a dependency-free .xlsx reader) or a photo of the handwritten credit notebook. Gemini reads the photo; local rules drop the TOTAL line and check that the rows add up to the written total.
- **Collect today:** every morning, accounts are ranked 0–100 by amount owed, days late, broken promises and silence. Disputes are cleared up, not chased. A customer who opted out gets a call, never a message. No reminders at night, and a cool-down between messages (both live in Remote Config).
- **Respectful WhatsApp drafts:** one tap writes a reminder in Spanish (friendly, firm or final notice). Before it reaches the owner, a local check verifies the exact balance, no threats or third parties, and adds the opt-out line ("responde NO"). The owner edits, approves, and WhatsApp opens with the message ready.
- **Replies understood:** paste "Estoy esperando que me paguen mañana. El viernes te transfiero." and CobroFlow reads a promise to pay. The payment date (Friday, December 4) is **computed by rules from the customer's own words**, never guessed by the model. One tap records the promise and schedules the follow-up.
- **Payment verification:** a transfer screenshot is read (amount, date, reference, bank, payee, status), then checked against every open invoice and every past payment: reused reference, wrong payee, "en proceso" transfers, future dates, photo-editor signatures in the file, partial or over-payments. CobroFlow never marks money as received from a screenshot; the owner confirms it in the bank first.
- **Revenue recovery dashboard:** the first screen shows money recovered this month, overdue, promised, aging buckets and promises due this week. Not AI chatter: money.
- **Hybrid Intelligence Inspector:** every AI call shows where it ran (device or cloud), which model, the mode requested, latency, bytes sent, how many personal items were hidden, why the router chose that path, and **the exact text that was sent to the cloud**, with the placeholders highlighted.

### How we built it
The hybrid design is the product, not an add-on. Each task runs where it runs best:

| Task | On the device (Gemini Nano) | In the cloud (Gemini) | Local rules |
|---|---|---|---|
| Ledger photo, receipt | First read | Second read **only with the owner's consent**; image re-encoded without EXIF/GPS | Sums, reused references, payee, dates |
| Customer reply | First read | When Nano is unsure, the message is long, or Nano disagrees with the rules, **after redaction** | Intent cross-check, payment date |
| Reminder | Simple cases with the real data | Disputes and broken promises (larger model, 20 s cap, then the lighter model), **on anonymized facts** | Exact amount, no threats, opt-out, quiet hours |

**Redaction:** before any text leaves the device, names, phone numbers, Dominican cédulas, e-mails and account numbers become `[CLIENTE]`, `[NEGOCIO]`, `[TEL]`, `[CEDULA]`, `[CUENTA]`. Amounts stay (the model needs them). The real values are put back on the device.

**Firebase:**
- **Firebase AI Logic** with hybrid inference: one model definition carries both engines (`onDeviceParams` / `OnDeviceConfig` and `inCloudParams`), with the same JSON schema on both sides. `inferenceSource` feeds the Inspector. Web uses the Chrome Prompt API (Gemini Nano); Android uses AICore through `firebase-ai-ondevice`.
- **App Check**, enforced on AI Logic: reCAPTCHA Enterprise on the web, Play Integrity on Android.
- **Remote Config:** cloud models, on-device on/off, cloud photos on/off, reply confidence floor, long-message threshold, quiet hours and cool-down days, all changeable without a release.
- **Authentication** (anonymous accounts, upgradeable) and **Cloud Firestore** (`/biz/{uid}/accounts`, `payments`, `ai_log`) with owner-only, shape-checked security rules and the offline cache on web and Android.

**Stack:** web in vanilla JavaScript bundled with esbuild (no framework), Android in Kotlin + Jetpack Compose. The same rules engine exists in both (`rules.js`, `Rules.kt`) with tests: 14 Node tests and 7 JVM tests (dates in Dominican Spanish, money formats, priority, redaction round-trip, receipt checks, message guard, CSV import).

### Challenges we ran into
- **Small models and dates.** On the real reply "Estoy esperando que me paguen mañana. El viernes te transfiero.", Gemini Nano pointed at "mañana" (when Pedro gets paid), not "el viernes" (when he will pay). We fixed it the right way: rules now read the whole message first ("mañana me pagan… el viernes te transfiero" means Friday), and the model's phrase is only a fallback. Numbers and dates never come from the model.
- **Spanish on Android.** Gemini Nano on Android is validated for English, so Spanish reminders on the phone are written by the cloud model on anonymized facts, or by a safe local template in Private mode. The Inspector says this out loud.
- **Busy models.** The larger cloud model sometimes answered "high demand". Complex drafts now get a 20 s cap and retry on the lighter model; if everything fails, a guarded template is used.
- **No Nano on our test phone.** Our Samsung reports AICore "feature not available", so the Android demo shows the cloud fallback honestly. The on-device path was measured in Chrome on a laptop.

### Accomplishments that we're proud of
- A hybrid design where **privacy is visible**: the Inspector shows the exact anonymized text that went to the cloud and the number of items hidden.
- Measured on real runs (2026-11-30):
  - Gemini Nano in Chrome on a CPU-only laptop understood a customer reply **on the device: 33.3 s cold start, 13.7 s once loaded, 0 bytes sent**.
  - Cloud draft of a WhatsApp reminder: about 1.4 s, 2 items hidden, exact amount verified.
  - Ledger photo: 6 of 6 rows read, RD$73,550 matched the handwritten total.
  - Receipts: a reused reference and a wrong payee were both flagged "Suspicious"; a correct transfer matched invoice F-2055 exactly.
- A business model that pays for itself: the product is measured in pesos recovered.

### What we learned
Small on-device models are excellent readers and terrible accountants. The winning pattern is to let Gemini Nano read language on the device, let the cloud help only when it adds value (and without personal data), and let plain code own every number, date and verdict.

### What's next for CobroFlow
- Seven-day assisted pilots with distributors and hardware stores in Santo Domingo and Santiago, paid only after they see money recovered.
- WhatsApp Business API with explicit customer consent, for scheduled, opted-in reminders.
- Firebase Cloud Messaging alerts for promises due today.
- Multi-user businesses (owner + collector) with roles in Firestore rules.
- Proposed pricing: Starter RD$990/month, Professional RD$2,490, Business RD$5,990, setup RD$1,500.

### Responsible collection
CobroFlow is for collecting a business's own legitimate invoices. A person approves every message, every message includes an opt-out, nothing is sent at night, and the guard blocks threats and mentions of third parties. All demo names, phone numbers, invoices and receipts are invented.

---

## Built with
firebase-ai-logic, gemini-nano, gemini, chrome-prompt-api, android, aicore, kotlin, jetpack-compose, javascript, esbuild, firebase-app-check, recaptcha-enterprise, play-integrity, firebase-remote-config, firebase-authentication, cloud-firestore, html5, css3

## Judging criteria map
| Criterion | Where to see it |
|---|---|
| Use of hybrid AI (Firebase AI Logic) | Hybrid Inspector (web and Android), mode switch Private / Hybrid / Cloud, README routing diagram, `client/src/ai.js`, `android/.../Ai.kt` |
| Design and UX | English/Spanish UI, light and dark themes, phone header with the AI status line, owner approval before every send |
| Impact | Money recovered as the first screen; built for Dominican businesses that sell on credit |
| Idea / originality | A collections employee, not another accounting app; redaction + rules make the cloud safe for personal debt data |

## Try it (for judges)
1. Open https://petiht.com/cobroflow/app.html and click **Try it with demo data**.
2. **Collect today** → open **Pedro Construcción** → **Draft with AI**.
3. In the same account: **Use an example reply** → **Understand reply** → see "Promise to pay, December 4" computed by rules.
4. **Receipts** → try the **Reused reference** sample → "Suspicious".
5. **Hybrid Inspector** → see where each call ran and the exact text sent to the cloud.
6. With Chrome 139+ and Gemini Nano available, switch to **Private** to run everything on your device.
7. Android: install the APK; on the **Payments** tab, try the sample receipts.
