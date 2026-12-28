# U2Pay Android WebView Wrapper

Native Android Studio project (Kotlin DSL) that wraps the existing **U2Pay** Progressive Web App inside a hardened full-screen `WebView`. None of the original web app source files are modified by this project.

## Project Structure

- `settings.gradle.kts`, `build.gradle.kts`, `gradle.properties`, `gradle/wrapper/gradle-wrapper.properties` — Root Kotlin DSL Gradle setup (AGP 8.5.2, Kotlin 1.9.24, Gradle 8.7).
- `app/build.gradle.kts` — App module configuration (`compileSdk 34`, `minSdk 24`, `targetSdk 34`, `PWA_URL` `BuildConfig` field).
- `app/src/main/AndroidManifest.xml` — Permissions (`INTERNET`, `ACCESS_NETWORK_STATE`, optional `CAMERA`), launcher icons, `allowBackup="false"`, and security/backup XML references.
- `app/src/main/res/layout/activity_main.xml` — Full-screen `WebView` with loading bar and offline retry overlay.
- `app/src/main/java/com/u2pay/webview/MainActivity.kt` — Safe `WebView` configuration, inset padding, back navigation, camera permission bridge, offline retry, and Chrome Custom Tabs handoff.
- `app/src/main/res/xml/` — HTTPS-only `network_security_config.xml`, plus `backup_rules.xml` and `data_extraction_rules.xml`.
- `app/src/main/res/mipmap-*/` & `res/drawable/` — Adaptive icons and legacy PNG fallbacks.

## Changing the PWA URL

Edit `PWA_URL` in `app/build.gradle.kts` to point to your deployed HTTPS URL:

```kotlin
buildConfigField("String", "PWA_URL", "\"https://your-deployed-pwa.example.com\"")
```

## Open & Run in Android Studio (Install via USB)

1. Open Android Studio and choose **Open** → select the `android-webview-app/` folder.
2. Wait for **Gradle Sync** to finish (Android Studio will prompt if an SDK or Gradle download is needed).
3. On your Android phone, enable **Settings → Developer options → USB debugging** and connect it via USB.
4. Select your device in the toolbar and click **Run** (▶) to build and install the APK onto the phone.

## Google Sign-In Note

Google blocks OAuth sign-in inside embedded Android WebViews (`403: disallowed_useragent`). `MainActivity.kt` detects `accounts.google.com` and opens it in **Chrome Custom Tabs** automatically, while keeping the PWA itself inside the WebView. For seamless in-app Google Sign-In without leaving the app surface, consider migrating to Trusted Web Activities (TWA) with Digital Asset Links (`assetlinks.json`) or native Credential Manager.
