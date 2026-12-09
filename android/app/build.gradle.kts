plugins {
    id("com.android.application")
}

android {
    namespace = "com.rehabeasy.app"
    compileSdk = 34

    defaultConfig {
        applicationId = "com.rehabeasy.app"
        minSdk = 24
        targetSdk = 34
        versionCode = 2
        versionName = "1.1"
    }

    buildTypes {
        debug {
            // Debug APK for sideloading; no minification.
        }
        release {
            isMinifyEnabled = false
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
}

dependencies {
    // No external dependencies: plain framework Activity + WebView.
}
