# Mobile apps (iPhone and Android)

Step-by-step for the owner or a developer on a Mac. Both apps are the same React web apps wrapped with **Capacitor 7**; there is no separate native code to maintain beyond the small project settings described here.

| App | Folder | Bundle id / application id | Who uses it |
|---|---|---|---|
| **IAS Team** | `apps/team` | `com.iasflorida.team` | Owner, dispatcher, technicians |
| **IAS Florida** | `apps/client` | `com.iasflorida.client` | Customers (homes and businesses) |

Each app folder has:

- `capacitor.config.ts` — app id, name, brand background color, push presentation, Android edge-to-edge.
- `ios/` — Xcode project using **Swift Package Manager** (no CocoaPods). Open `ios/App/App.xcodeproj`.
- `android/` — Android Studio / Gradle project.

Committed: the native projects, their settings, icons and splash screens. **Not committed** (see `ias-app/.gitignore` and the `.gitignore` inside each `ios/` and `android/`): the copied web build (`ios/App/App/public`, `android/app/src/main/assets/public`), generated `capacitor.config.json`, Gradle/Xcode build folders, `local.properties`, `Pods`, signing keys (`*.jks`, `*.keystore`, `*.p8`, `*.p12`, `*.mobileprovision`).

---

## 1. What was prepared, and what only a Mac can do

Done in the repository (Linux, Capacitor CLI 7.6):

- `npx cap add android` and `npx cap add ios --packagemanager SPM` for both apps, then `npx cap sync`. The iOS step that runs CocoaPods is not used with SPM; `cap sync ios` reports "Writing Package.swift" and succeeds.
- iOS: display names, `CFBundleLocalizations` (English, Spanish), Spanish system prompts (`es.lproj/InfoPlist.strings`), camera / photo library usage texts (IAS Team only: the client app never opens the camera), light status bar text on the dark app, `ITSAppUsesNonExemptEncryption = NO` (HTTPS only), push entitlement (`App/App.entitlements`, `aps-environment`), and the two `AppDelegate.swift` methods the push plugin needs.
- Android: `POST_NOTIFICATIONS`; `CAMERA` (IAS Team only, with `android.hardware.camera` not required), brand colors behind the status and navigation bars, Android 12+ splash on the brand color, a white notification icon (`ic_stat_ias`) and accent color.
- Icons and splash screens: the client app uses the IAS mark from `icon-512.png` (redrawn as a vector so the 1024 px App Store icon is sharp; it matches the PNG), IAS Team uses its own web icon (`apps/team/public/icon.svg`, snowflake + sun), so the two apps are easy to tell apart on a phone.

Not possible here (no Xcode, no Android SDK) — **do these on the Mac**: build and run, signing, push certificates, store uploads. The projects have never been opened in Xcode or Android Studio yet: the first time, let Xcode resolve the Swift packages and Android Studio sync Gradle.

---

## 2. Prerequisites

1. **A Mac** with the latest macOS, **Xcode 16** or newer (App Store), and the iOS simulators it offers to install.
2. **Android Studio** (latest), with Android SDK 35 and a recent JDK (Android Studio's bundled JDK 21 is fine).
3. **Node.js 22** and the repository: `git clone …`, then `cd ias-app && npm ci`.
4. **Apple Developer Program** — $99/year. Enroll as an **organization** (IAS Florida LLC) so the store shows the company name; it needs a D-U-N-S number (free, takes a few days).
5. **Google Play Console** — $25 once. Also enroll as an **organization** (D-U-N-S again). Personal accounts created recently must run a closed test with 12 testers for 14 days before publishing; organization accounts don't.
6. A **Firebase** project (free) for Android push.

---

## 3. API settings the apps need (production)

On the API server (see `docs/OPERATIONS.md`):

- `CORS_ORIGINS` must include the apps' own origins: **`capacitor://localhost`** (iPhone) and **`https://localhost`** (Android), e.g.
  `CORS_ORIGINS=https://app.iasflorida.com,https://team.iasflorida.com,capacitor://localhost,https://localhost`
- Push: `PUSH_PROVIDER=native` plus the APNs and Firebase values in section 7.
- Photos come from Cloudflare R2 presigned links. The apps' Content-Security-Policy allows `https://*.r2.cloudflarestorage.com` for images. If you ever move files to another host (a custom R2 domain, AWS S3), add it to `img-src` in `apps/team/index.html` and in `contentSecurityPolicy()` in `apps/client/vite.config.ts`.

### How photos and PDFs work in the apps

`<img>` tags and the phone's browser can't send the app's sign-in token, so both apps (web and native, same code) first ask the API for a short-lived link:

| Request (signed in) | Gives |
|---|---|
| `GET /api/v1/team/attachments/:id/url?size=thumb\|full`, `GET /api/v1/portal/attachments/:id/url` | photo link |
| `GET /api/v1/team/estimates/:id/pdf-url?lang=en\|es`, `GET /api/v1/portal/estimates/:id/pdf-url` | estimate PDF link |
| `GET /api/v1/team/invoices/:id/pdf-url?lang=en\|es`, `GET /api/v1/portal/invoices/:id/pdf-url` | invoice PDF link |

Same access rules as the files themselves (technicians: their jobs; customers: their own records). The answer is `{ url, expiresAt }`, valid **5 minutes**: an R2 presigned URL for photos in production, otherwise `/api/v1/files/<token>`, an HMAC-signed (`APP_HMAC_KEY`) token naming one file, one person and their session. That public route checks the token, then the person's session and access again, then streams the photo or renders the PDF. Signing out kills outstanding links. In the native apps PDFs open in Safari / the default Android browser (the link is fetched before the tap, because iOS only opens the browser straight from a tap). Code: `apps/api/src/modules/files`, `apps/*/src/lib/signedUrls.ts`, `SecureImage.tsx`.

---

## 4. Build and run on a phone

Native builds call the API directly, so set the API address **at build time**. Create `apps/team/.env.production.local` and `apps/client/.env.production.local` (git-ignored):

```
VITE_API_URL=https://api.iasflorida.com
VITE_STRIPE_PUBLISHABLE_KEY=pk_live_…   # client app only; leave empty if the API provides it
```

`VITE_API_URL` is required for the native apps: without it they would call `capacitor://localhost/api/...` and nothing works. Its origin is added to the CSP automatically.

Then, for each app:

```bash
cd ias-app
npm run build -w @ias/client        # or @ias/team
cd apps/client                      # or apps/team
npx cap sync                        # copies dist/ and plugin lists into ios/ and android/
npx cap open ios                    # Xcode
npx cap open android                # Android Studio
```

Repeat `npm run build` + `npx cap sync` after every change to the web app. Native settings (Info.plist, AndroidManifest, icons) only change when you edit them.

Testing against your own computer's API: the apps run on `https://localhost` / `capacitor://localhost`, so they can only call an **HTTPS** API (phones block plain `http://`). Use the staging API, or a tunnel to your local API (e.g. `cloudflared tunnel --url http://localhost:4000`), set `VITE_API_URL` to the tunnel URL and add nothing else: `capacitor://localhost` and `https://localhost` are already what the API expects in `CORS_ORIGINS`.

### iPhone (Xcode)

1. Open `ios/App/App.xcodeproj`. Wait for "Resolving Package Graph" (Capacitor and the plugins come as Swift packages).
2. Target **App** → **Signing & Capabilities**: check "Automatically manage signing", choose the IAS Florida team. The bundle id is already set. **Push Notifications** must be listed (it comes from `App.entitlements`; if Xcode doesn't show it, click "+ Capability" → Push Notifications).
3. Pick your iPhone (connected by cable, Developer Mode on) and press Run.
4. Version: **General → Identity**: Version (e.g. 1.0.0) and Build (1, 2, 3… must grow with every upload).

### Android (Android Studio)

1. Open the `android` folder; let Gradle sync finish (first time downloads a lot).
2. Put the app's `google-services.json` in `android/app/` (section 7). Without it the app builds but push is off.
3. Pick a phone (USB debugging on) and press Run.
4. Version: `android/app/build.gradle` → `versionCode` (1, 2, 3… must grow) and `versionName` (1.0.0).

---

## 5. Signing for the stores

- **iPhone**: Xcode handles certificates with automatic signing. **Product → Archive**, then **Distribute App → App Store Connect → Upload**. Xcode switches the push entitlement to production for store builds.
- **Android**: **Build → Generate Signed App Bundle** → create an upload keystore once (`ias-team-upload.jks` / `ias-client-upload.jks`). Keep the keystore and its passwords in the owner's password manager, never in git. Enroll in **Play App Signing** (default): Google holds the real signing key, so a lost upload key can be reset.

---

## 6. Store listings and testing

1. **App Store Connect → My Apps → +**: one app per bundle id (`com.iasflorida.client` "IAS Florida", `com.iasflorida.team` "IAS Team").
2. **TestFlight**: after an upload finishes processing, add internal testers (up to 100 people on the App Store Connect team, no review). External testers need a short beta review.
3. **Google Play Console → Create app** for each package. Upload the `.aab` to **Testing → Internal testing**, add testers by email, share the opt-in link.
4. **IAS Team is for employees only.** Options: (a) a normal listing with a review **demo account** (a technician account without two-step: owner and dispatcher accounts require an authenticator code the reviewer doesn't have); (b) Apple **Unlisted app distribution** (request in App Store Connect; only people with the link find it) and a Play **closed testing track** or **private app** (Managed Google Play) for Android. (b) keeps the staff app out of public search.
5. **IAS Florida** needs a demo customer account for the reviewer: an approved portal user with a phone/email that receives sign-in codes you can pass on, or instructions in the review notes. Explain that new sign-ups wait for office approval.

### Requirements already met

- **In-app account deletion** (Apple 5.1.1(v), Google Play): client app → Account → Delete account (`DELETE /auth/portal/account`; business records are kept as the law requires, and the app says so). Staff accounts are company accounts managed by the owner (deactivation), which the stores accept for employee apps; say so in the review notes.
- **Payments with Stripe** for HVAC services done in the real world: allowed outside Apple/Google in-app purchase (Apple 3.1.5(a): goods and services consumed outside the app; Play: physical goods and services). No digital goods are sold.
- **Privacy policy URL**: https://iasflorida.com/privacy.html — **Support URL**: https://iasflorida.com/contact.html.
- **Permissions asked only when needed**: notifications after the first sign-in (team) or after a visit request / the Account switch (client); camera only when a technician takes a photo. All prompts are in English and Spanish.
- **Encryption**: HTTPS only, declared exempt (`ITSAppUsesNonExemptEncryption = NO`), so no export compliance documents.

### Privacy labels (App Store) and Data safety (Google Play)

Nothing is used for tracking or ads, nothing is sold, data is encrypted in transit, and customers can delete their account in the app. Declare, all **linked to the person** and used for **App Functionality** (plus Customer Support):

| Data | IAS Florida (client) | IAS Team (staff) |
|---|---|---|
| Contact info: name, email, phone | yes | yes |
| Contact info: physical address (service addresses) | yes | yes (customers' addresses they work at) |
| Photos | no (the app shows job photos, doesn't collect them) | **yes** (job photos taken by technicians) |
| Other user content (signatures, visit requests, notes) | yes | yes |
| Financial info: payment info | yes, collected by **Stripe** in the payment form (cards/bank never reach our servers) | only if staff take card payments in the app |
| Purchases (invoices, payments) | yes | yes |
| Identifiers: user ID | yes | yes |
| Location (GPS) | **no** | **no** |
| Diagnostics / analytics | no (none are collected today) | no |

Google Play also asks: "Is data deleted on request?" → yes (client app; staff through the owner).

---

## 7. Push notifications

### Apple (APNs) — both iPhone apps

1. developer.apple.com → **Certificates, IDs & Profiles → Keys → +** → name "IAS APNs", check **Apple Push Notifications service (APNs)** → Continue → Register → **Download** the `.p8` file (only downloadable once; store it in the password manager). Note the **Key ID** and your **Team ID** (top right of the developer site).
2. On the API (worker) environment:

```
PUSH_PROVIDER=native
APNS_KEY_ID=ABC123DEFG
APNS_TEAM_ID=XYZ987TEAM
APNS_PRIVATE_KEY=<contents of the .p8, or base64 of the file>
APNS_CLIENT_BUNDLE_ID=com.iasflorida.client
APNS_TEAM_BUNDLE_ID=com.iasflorida.team
APNS_SANDBOX=false
```

`APNS_SANDBOX=true` only for an API that serves phones running builds installed **from Xcode** (development). TestFlight and App Store builds use production (`false`). Use the staging API for Xcode builds.

### Android (Firebase Cloud Messaging)

1. console.firebase.google.com → **Add project** "IAS Florida" (Analytics off is fine).
2. **Add app → Android** twice: package `com.iasflorida.client`, then `com.iasflorida.team`. Download each `google-services.json` and put it in `apps/client/android/app/` and `apps/team/android/app/`. It holds public identifiers only, so it can be committed.
3. **Project settings → Service accounts → Generate new private key**: this JSON **is secret**. On the API: `FCM_SERVICE_ACCOUNT_JSON=<the JSON, or base64 of it>`. Never commit it.

### How the apps behave

- **IAS Team** asks for permission right after the first sign-in on a phone, then registers the phone at `POST /team/push-devices`.
- **IAS Florida** never asks at launch. It asks once after the customer requests a visit ("we'll tell you when it's scheduled"), or when they turn on **Account → Notifications on this phone** (turning it off removes the phone).
- Every launch refreshes the phone's token (`POST …/push-devices`; a replaced token is removed). Signing out deletes it (`DELETE …/push-devices/:token`) before the session ends.
- Tapping a notification opens the screen it's about: the API adds `path` to every push payload (`/invoices/<id>`, `/visits/<id>`, …; `modules/notifications/providers/push.ts`). Technicians are sent to their own job screen.
- With the app open, notifications still show as banners (`presentationOptions` in `capacitor.config.ts`).
- Test from the team app: Settings → Messages → send a test push to your own phones.

---

## 8. Release checklist

1. API in production has `CORS_ORIGINS` with `capacitor://localhost,https://localhost`, push variables set, `PUSH_PROVIDER=native`.
2. `.env.production.local` in each app with the production `VITE_API_URL`.
3. `cd ias-app && npm run typecheck && npm run lint && npm test`.
4. `npm run build -w @ias/team && npm run build -w @ias/client`, then `npx cap sync` in each app folder.
5. Bump versions: iOS Version/Build in Xcode; Android `versionName`/`versionCode` in `android/app/build.gradle`.
6. On a real iPhone and a real Android phone, with the release build: sign in, sign out, sign in again; open a job photo and a PDF (estimate and invoice, both languages); take a photo (team); request a visit and accept notifications (client); receive a push and tap it (opens the right screen); pay a test invoice (client); delete a test customer account (client).
7. Upload: Xcode Archive → TestFlight; Android Studio signed bundle → Play internal testing. Test there, then submit for review with the demo accounts and review notes (section 6).
8. After approval, release; keep the store screenshots and texts in English and Spanish.

---

## 9. Troubleshooting

| Symptom | Likely cause |
|---|---|
| Blank screen or "No connection" everywhere | `VITE_API_URL` missing at build time, or the API origin not reachable over HTTPS. Rebuild, `npx cap sync`. |
| Requests fail with CORS errors (Safari Web Inspector / `chrome://inspect`) | `CORS_ORIGINS` on the API lacks `capacitor://localhost` or `https://localhost`. |
| Photos don't show | CSP `img-src` lacks the storage host (section 3), or the link expired: the image retries once with a new link. |
| PDF doesn't open | The link is fetched before the tap; on a very slow network wait a second and tap again. |
| No push on iPhone | Push Notifications capability missing, `APNS_SANDBOX` doesn't match the build (Xcode = sandbox), wrong bundle id, or the app never asked (Settings → IAS Team → Notifications). |
| No push on Android | `google-services.json` missing from `android/app/`, or notifications blocked in Android settings. |
| "This link has expired" page | A PDF/photo link was older than 5 minutes; go back and tap again. |

Inspect the web view: iPhone → Safari → Develop menu → your phone; Android → Chrome → `chrome://inspect` (debug builds).

### Icons and splash screens

Generated from `icon-512.png` (client) and `apps/team/public/icon.svg` (team) into `ios/App/App/Assets.xcassets` (`AppIcon`, `Splash`) and `android/app/src/main/res` (`mipmap-*`, `drawable*/splash.png`, `drawable-*/ic_stat_ias.png`). To replace them with designer artwork, ask for a 1024×1024 PNG per app (no transparency) and regenerate with `npx @capacitor/assets generate` on the Mac (needs installing that tool), or drop the files into Xcode's AppIcon and Android Studio's Image Asset wizard.

### Known limits

- Status bar text follows the theme (`src/lib/native-shell.ts`, `@capacitor/status-bar`): light text on the dark theme, dark text on "Sol". The Android back button walks back through the app (`@capacitor/app`).
- The session token is stored in the iOS Keychain / Android Keystore (`@aparajita/capacitor-secure-storage`, not synced to iCloud); tokens saved by earlier test builds in Preferences are moved there on first launch.
- Links from emails/texts (e.g. "View your bill") open the website, not the installed app. Opening the app from links would need universal links / app links (an `apple-app-site-association` and `assetlinks.json` on the website) plus an `appUrlOpen` listener (`@capacitor/app` is already installed).
- CSV exports in IAS Team are meant for a computer; on a phone the download may do nothing.
