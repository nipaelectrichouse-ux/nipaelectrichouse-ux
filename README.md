# ⚡ ইলেকট্রিক্যাল শপ — Offline-First Full-Stack App

PHP (KSWEB) অ্যাপ থেকে আপগ্রেড করা **সম্পূর্ণ Offline-First** Next.js অ্যাপ্লিকেশন —
সব ফিচার ও ডিজাইন অপরিবর্তিত, সাথে অটো-সিঙ্ক + TiDB Cloud + ImgBB + Capacitor Android APK।

## 🧱 আর্কিটেকচার

```
📱 ফোন / APK
 └── IndexedDB (Dexie.js) ← প্রাইমারি ডাটাবেস (100% অফলাইন)
      │  প্রতিটি যোগ/এডিট/ডিলিট সাথে সাথে synced:false + updatedAt সহ সেভ
      │  ছবি: ক্লায়েন্ট কম্প্রেশন → অফলাইনে Blob স্টোরেজ
      ▼  Auto-Sync Engine (online event + 30s polling + Capacitor Network)
🌐 /api/sync  →  আনসিঙ্কড ডাটা push + সার্ভার স্টেট pull (LWW merge)
🌐 /api/upload →  ImgBB API (server-side key) → hosted URL
      ▼
🗄️ TiDB Cloud MySQL (Prisma) — সব ডাটা ক্লাউডে
```

## 📁 ফাইল স্ট্রাকচার

```
├── .env / .env.example          # DATABASE_URL (TiDB), IMGBB_API_KEY, GITHUB_*, APP_PIN
├── capacitor.config.ts          # Capacitor (appId, webDir: out)
├── .github/workflows/build-apk.yml  # push → APK অটো-বিল্ড
├── prisma/schema.prisma         # mysql provider + ৫টি মডেল + soft-delete
├── public/shop_uploads/         # আইটেমের লোকাল ছবি
├── scripts/convert-sql.mjs      # (ডেভ-টুল) SQL dump → seed জেনারেটর
└── src/
    ├── app/
    │   ├── page.tsx             # মূল অ্যাপ (PIN গেইট → রেট খাতা)
    │   ├── layout.tsx / globals.css
    │   └── api/
    │       ├── sync/route.ts    # POST: push changes + pull server state
    │       ├── upload/route.ts  # POST: ছবি → ImgBB → URL
    │       └── health/route.ts  # GET: সার্ভার + TiDB স্ট্যাটাস
    ├── components/app/          # LoginScreen, AppHeader(+SyncBadge), CategoryTabs,
    │                            # ItemCard, ItemFormModal, MemoWorkspace (POS),
    │                            # CustomerModal, DueModal, ReturnModal, CategoryModal,
    │                            # ToolsModal, PhotoModal, BottomNav, Modal
    ├── hooks/useAppData.ts      # Dexie useLiveQuery হুক
    └── lib/
        ├── types.ts             # সব টাইপ + sync ফিল্ড
        ├── rateMath.ts          # রেট ক্যালকুলেশন (coil/pipe/packet/piece)
        ├── dexie/db.ts          # IndexedDB স্কিমা
        ├── dexie/bootstrap.ts   # প্রথমবার seed (আপনার dump-ডাটা)
        ├── dexie/seed-data.ts   # phpMyAdmin dump → JSON
        ├── dexie/sync.ts        # 🔄 Auto-Sync Engine + status store
        ├── imageStore.ts        # কম্প্রেশন + অফলাইন Blob পাইপলাইন
        ├── localStore.ts        # ড্রাফট/UI-state/PIN persistence
        ├── print.ts             # মেমো প্রিন্ট HTML
        ├── uiStore.ts           # zustand UI state
        └── actionsStore.ts      # ড্রাফট + রিটার্ন লিস্ট state
```

## 🚀 লোকাল ডেভেলপমেন্ট

```bash
npm install
npx prisma generate          # Prisma client (mysql)
npx prisma db push            # TiDB-তে টেবিল তৈরি
npm run dev                   # → http://localhost:3000
```

## ☁️ Vercel-এ ব্যাকএন্ড ডিপ্লয়

```bash
npm i -g vercel
vercel login
vercel                        # প্রথম ডিপ্লয়
# Vercel Dashboard → Settings → Environment Variables:
#   DATABASE_URL  = mysql://...tidbcloud.../electric_shop?sslaccept=accept_invalid_certs  (আপনার .env থেকে কপি করুন)
#   IMGBB_API_KEY = আপনার ImgBB key (আপনার .env থেকে কপি করুন)
vercel --prod
```

## 📲 GitHub-এ Push → অটো APK বিল্ড

```bash
git init
git add -A
git commit -m "feat: offline-first electrical shop"
git branch -M main
git remote add origin https://github.com/nipaelectrichouse-ux/nipaelectrichouse-ux.git
git push -u origin main        # → Actions চালু হবে, APK Artifacts-এ যাবে
```

GitHub → **Settings → Secrets and variables → Actions** → variable `NEXT_PUBLIC_API_URL` = Vercel URL
(না দিলেও চলবে — APK-র Tools → “সার্ভার URL”-এ বসিয়ে দিতে পারবেন।)

**APK ডাউনলোড:** repo → Actions → সফল রান → Artifacts → `electric-shop-debug-apk`

ম্যানুয়াল APK (লোকাল মেশিনে, JDK 17 + Android SDK লাগবে):

```bash
npx cap add android
npm run apk:build   # = static build + cap sync + gradlew assembleDebug
```

## 🔄 সিঙ্ক স্ট্যাটাস ব্যাজ (হেডারে)

| ব্যাজ | মানে |
|---|---|
| 🟢 Online • Synced | সব ডাটা TiDB-তে সিঙ্কড |
| 🟠 Syncing... | এইমাত্র push/pull চলছে |
| 🔴 Offline Mode | ইন্টারনেট নেই — সব কাজ লোকালেই চলছে |
| 🟡 N Pending | N-টা রেকর্ড অনলাইনের অপেক্ষায় |

## 🔐 সিকিউরিটি নোট
- সব key ব্যাকএন্ড `process.env` থেকে পড়ে — ফ্রন্টএন্ড বান্ডেলে **নেই**
- ডিফল্ট পিন `1234`
- PIN গেইট, ড্রাফট, UI-state — সব localStorage/sessionStorage-এ টিকে থাকে (অফলাইন)

## 🌐 ওয়েব অটো-ডিপ্লয় (একবার সেটআপ — ৩ মিনিট)

গিটহাবে push করলেই APK-র পাশাপাশি **ওয়েব ভার্সনও** (nipaelectrichouse-ux.vercel.app) অটো আপডেট হবে — শুধু একটা সিক্রেট যোগ করতে হবে:

1. **vercel.com**-এ লগইন করুন (যে অ্যাকাউন্টে nipaelectrichouse-ux প্রজেক্টটি আছে)
2. **Settings → Tokens → Create** → Account scope → টোকেন কপি করুন
3. GitHub-এ এই রিপো → **Settings → Secrets and variables → Actions → New repository secret**
   - Name: `VERCEL_TOKEN`
   - Secret: (টোকেন পেস্ট করুন)

ব্যস! এরপর প্রতিটা push-এ `Deploy Web to Vercel` ওয়ার্কফ্লো চলবে।

---

# 🆕 v2 (ERP রূপান্তর) — ফেজ ০ ও ১ সম্পন্ন

## নিরাপত্তা (ফেজ ০)
- ❌ হার্ডকোড পিন `1234` সম্পূর্ণ বাদ — এখন আসল লগইন (নিচে দেখুন)
- ✅ `/api/sync` ও `/api/upload`-এ **ডিভাইস-টোকেন + ইউজার-টোকেন** যাচাই (invalid → 401; রিভোকড ডিভাইস → 401)
- ✅ প্রথম ইউজার তৈরির পর থেকে **anonymous সিঙ্ক বন্ধ** (আগের v1 APK তখন থেকে সিঙ্ক-এরর দেখাবে — নতুন APK/ওয়েব থেকে লগইন করুন)
- ✅ CORS allowlist (নিজের ডোমেইন + capacitor origin) — wildcard `*` বাদ
- ✅ রেট লিমিট: 300/min per-IP + 60/min per-ডিভাইস + লগইন 10/min + সেটআপ 5/min
- ✅ রিপো পরিষ্কার: `upload/`, `db/custom.db`, `*.sql` আনট্র্যাকড; `.env.example` যোগ হয়েছে
- ✅ `next-auth` ডিপেন্ডেন্সি বাদ (অফলাইন-ফার্স্ট কাস্টম অথই ব্যবহৃত)
- ✅ অটো-মাইগ্রেশন: নতুন টেবিল (Device/User/AuditLog) Vercel-এ প্রথম API কলেই `CREATE TABLE IF NOT EXISTS` দিয়ে তৈরি হয় — আলাদা `db push` লাগে না (⚠️ তাই `prisma db push` চালাবেন না — DDL-প্রাইমারি)

## ইউজার / রোল / পারমিশন (ফেজ ১)
- প্রথমবার চালু করলে **"প্রথমবার সেটআপ"** — মালিক (super_admin) অ্যাকাউন্ট তৈরি
- লগইন: ইউজারনেম/ফোন + পাসওয়ার্ড; **অফলাইনেও লাগবে** (bcrypt যাচাই ফোনে)
- দ্রুত আনলক: ৪-৬ সংখ্যার পিন (অ্যাপ লক করলে)
- 👥 ইউজার ম্যানেজমেন্ট (শুধু মালিক): স্টাফ/ম্যানেজার তৈরি, নিষ্ক্রিয়, পাসওয়ার্ড রিসেট
- 📜 অডিট লগ (মালিক/অ্যাডমিন): কে কী করেছে — আইটেম/দাম/বাকি/কাস্টমার পরিবর্তন, লগইন, প্রিন্ট, ব্যাকআপ

### রোল ম্যাট্রিক্স
| রোল | পারে |
|---|---|
| super_admin (মালিক) | সবকিছু + ইউজার ম্যানেজ + সেটিংস + ব্যাকআপ + ডিলিট |
| admin | সব ব্যবসার ডাটা, রিপোর্ট, প্রাইস এডিট, অডিট ভিউ (ইউজার-ম্যানেজ নয়) |
| manager | সেলস/স্টক রিপোর্ট, পারচেজ/রিটার্ন/স্টক অনুমোদন, নতুন আইটেম |
| staff_sales | POS বিল, কাস্টমার, বাকি দেখা/জমা (দাম/ডিলিট নয়) |
| staff_warehouse | গুডস রিসিভ, ট্রান্সফার, স্টক কাউন্ট (বিক্রি নয়) |

## ⚠️ Breaking changes (v1 ক্লায়েন্ট)
- পুরনো APK (v1, পিন-ভিত্তিক): প্রথম ইউজার তৈরির পর সিঙ্ক 401 পাবে — **নতুন APK ইনস্টল করুন**
- `/api/sync` CORS: শুধু নিজের ডোমেইন + capacitor origin

## টেস্ট
```bash
bun test tests/    # permissions ম্যাট্রিক্স + rateMath (coil/pipe/packet/piece)
```

## নতুন env vars (Vercel/GitHub-এ সেট করুন)
- `APP_SECRET` — জরুরি মাইগ্রেশন এন্ডপয়েন্টের গার্ড (এলোমেলো লম্বা স্ট্রিং)
- `ALLOWED_ORIGINS` — (ঐচ্ছিক) বাড়তি ডোমেইন

## সামনের ফেজ (পরিকল্পিত)
ফেজ ২: মাল্টি-শপ + ওয়্যারহাউস + স্টক (StockLevel/StockMovement) · ফেজ ৩: Sales/Invoice/PaymentLog + ডাটা-মাইগ্রেশন · ফেজ ৪: পারচেজ/সাপ্লায়ার · ফেজ ৫: খরচা/বেতন/হাজিরা · ফেজ ৬: রিপোর্টস/ড্যাশবোর্ড/বারকোড/SMS
