# Play Console answers — Virtual Lab

Answers for **Policy and programs → App content**. Each one gives the reason from the code, so you can check it yourself.

Quick facts the answers rely on:

| Fact | Where it comes from |
|---|---|
| No internet permission. The app cannot send data anywhere. | `android/app/src/main/AndroidManifest.xml` has no `<uses-permission>` lines. The built APK lists none except Android's internal `DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION`. |
| No external requests at all | `scripts/build-www.mjs` fails the build if any `http(s)://` URL is in the app files. The Playwright tests block and count external requests (0 found). |
| Data lives only in the WebView's localStorage on the phone | `js/core.js` (`store`, key `vl.v1`) |
| Stored: first name, reports, drafts, quiz scores, active days, theme | `js/core.js` `migrate()` / `js/student.js` |
| User can delete everything in the app | Settings → "Delete all my data" → `VL.deleteAllData()` in `js/core.js` |
| No ads SDK, no analytics, no login | `package.json` dependencies: only `@capacitor/core`, `@capacitor/android`, `@capacitor/app` |
| `allowBackup="true"` | Android Auto Backup may copy app data to the user's own Google account. Google does not count this as developer data collection. |

---

## 1. Privacy policy

- **URL:** `https://yashdubey191.github.io/Virtual-Lab/docs/privacy-policy.html`
- It goes live after `docs/privacy-policy.html` is on the `main` branch (see the push step).

## 2. App access

- Choose: **All functionality in my app is available without any access restrictions.**
- Reason: there is no login. The first screen only asks for a first name, which is stored on the phone.

## 3. Ads

- **Does your app contain ads?** → **No, my app does not contain ads.**
- Reason: no ad SDK in `package.json` or the Android project, and no network access.

## 4. Content rating (IARC questionnaire)

- **Email:** yashtechworks1234@gmail.com
- **Category:** *Reference, News, or Educational* (if it is offered; otherwise "All other app types")
- Answer **No** to every content question:
  - Violence, blood, fear/horror: No
  - Sexuality, nudity: No
  - Bad language / crude humour: No
  - Drugs, alcohol, tobacco: No. Chemistry topics (HCl titration, pH, flame test) are school lab science, not drug references.
  - Gambling or simulated gambling: No
  - **Can users interact or exchange content with each other?** No. There is no network, chat or sharing.
  - **Does the app share the user's current physical location with other users?** No
  - **Does the app allow users to purchase digital goods?** No
  - **Is the app a web browser or search engine?** No. It is a WebView showing only its own bundled pages.
  - **Does the app contain unrestricted internet access?** No
- Expected result: **Everyone / PEGI 3 / IARC 3+**

## 5. Target audience and content

- **Target age groups:** tick **13–15**, **16–17** and **18 and over**.
  - Reason: the experiments (titration, Snell's law, magnetic field, convex lens) are secondary-school level.
  - Not ticking under-13 groups keeps the app out of the stricter Families policy. If you really want younger children, tell me first: Google then needs extra declarations, and review takes longer.
- **Could your store listing unintentionally appeal to children?** → **No.** The listing is plain school-science text and screenshots, with no cartoon characters or games.
- **Is your app designed for children?**: not asked if no under-13 group is ticked.

## 6. Data safety

- **Does your app collect or share any of the required user data types?** → **No**
  - Reason: "collect" means sending data off the device. This app has no internet permission and makes no network requests. The name, reports and scores never leave the phone.
  - Google's rules say data that stays only on the device is not "collected". Android's own system backup to the user's Google account also does not count.
- Because the answer is No, Play skips the questions on encryption in transit and the data types.
- **Account creation:** the app has no accounts, so choose **"My app does not allow users to create an account"** if asked.
- **Data deletion:** you can mention that users can delete all data in the app (Settings → Delete all my data), but it isn't required when no data is collected.
- Expected store label: **"No data collected · No data shared with third parties."**

## 7. Advertising ID

- **Does your app use advertising ID?** → **No**
- Reason: no ads or analytics libraries. The merged manifest has no `com.google.android.gms.permission.AD_ID`.

## 8. Government apps

- **No.** This is a personal student project, not made for a government.

## 9. Financial features

- **My app doesn't provide any financial features.**

## 10. Health

- **My app does not have any health features.**

## 11. News apps

- **No.** It is not a news app.

## 12. Other declarations you may see

- **Data deletion / account deletion URL:** not needed (no accounts).
- **Foreground service, exact alarms, photo/video, full-screen intent permissions:** not used (the app requests no permissions).
- **Families / Teacher Approved:** not applicable (no under-13 target).

## 13. App category and contact details (Store settings)

- **App or game:** App
- **Category:** Education
- **Email:** yashtechworks1234@gmail.com
- **Free or paid:** Free. Note: a free app can never be changed to paid later.
