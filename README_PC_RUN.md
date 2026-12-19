# mIT (MHITSOLUTION) — PC & Android APK Build Guide

## ১. Windows 11 PC-তে সরাসরি চালানো:
1. Extract করা ফোল্ডারে (যেমন: `C:\windows 11\Elis\elis-—-personal-ai-desktop-assistant`) গিয়ে **`START_ELIS.bat`** ডাবল-ক্লিক করুন।
2. প্রথমবার `.env` ও প্যাকেজ সেটআপ হয়ে `http://localhost:3000`-এ mIT অ্যাপ চালু হবে।
3. AI চ্যাট চালাতে চাইলে `.env` ফাইলে আপনার `GEMINI_API_KEY` বসিয়ে Save করুন।

## ২. Android ফোনের .apk / Play Store .aab তৈরি (Capacitor):
1. Extract করা ফোল্ডারে **`BUILD_ANDROID_APK.bat`** ডাবল-ক্লিক করুন (অথবা PowerShell-এ চালান)।
2. Android Studio ওপেন হলে উপরের মেনু থেকে **Build > Build Bundle(s) / APK(s) > Build APK(s)** (ফোনে সরাসরি ইনস্টল) অথবা **Build App Bundle (.aab)** (Google Play Store) সিলেক্ট করুন।
