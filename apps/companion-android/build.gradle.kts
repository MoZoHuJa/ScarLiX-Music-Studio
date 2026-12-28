// ScarLiX Companion (Milestone 4). No third-party runtime dependencies:
// the app uses only the Android SDK (HttpsURLConnection + org.json), which
// keeps the permission and supply-chain surface minimal.
plugins {
    id("com.android.application") version "8.5.2" apply false
    id("org.jetbrains.kotlin.android") version "2.0.20" apply false
}
