# Rancangan Upgrade UX & Sistem Motion Landing Page (`UXLP.md`)

Dokumen ini berisi rencana implementasi untuk menghadirkan **rasa scroll, ritme reveal, dan micro-interaction ala `rapatonline.com`** di `apps/landingpage` **tanpa mengubah struktur section, alur bisnis, tema tenant (`LANDING_THEME_CSS`), maupun fitur yang sudah berjalan**.

> **Kesimpulan singkat: Sangat bisa.** Stack saat ini (`Next.js 16 App Router`, `Tailwind CSS v4`, `Plus Jakarta Sans`, `lucide-react`) sudah memakai struktur section yang selaras di [home-content.tsx](file:///d:/coding/Digitalpremium-app/apps/landingpage/src/components/home-content.tsx) dan sudah memiliki hook [use-scroll-reveal.ts](file:///d:/coding/Digitalpremium-app/apps/landingpage/src/hooks/use-scroll-reveal.ts). Cukup merapikan fondasi CSS + `IntersectionObserver` + micro-interaction di komponen existing tanpa menambah library animasi apa pun (tanpa GSAP, tanpa Lenis, tanpa scroll-hijacking).

---

## 1. Audit Kondisi Saat Ini (`apps/landingpage`)

Berdasarkan inspeksi kode saat ini, ada beberapa penyebab mengapa rasa scroll belum sehalus referensi:

1. **Pola Reveal & Timing Belum Seragam:**
   - Saat ini memakai `.reveal-hidden` / `.reveal-visible` dengan `translateY(30px)`, durasi `0.8s`, kurva `cubic-bezier(0.16, 1, 0.3, 1)`, dan `rootMargin: '0px 0px -50px 0px'`.
   - Agar lebih lembut dan tidak pernah terasa pop-in terlambat, ubah ke **`translateY(32px)` → `translateY(0)`**, durasi **`0.85s`**, kurva **`cubic-bezier(0.22, 1, 0.36, 1)`** (ease-out quart), dan trigger `threshold: 0.15` + `rootMargin: '0px 0px -12% 0px'`.
2. **Bug Stagger Dynamic Tailwind (`delay-${...}`):**
   - Di `steps.tsx`, `features.tsx`, `testimonials.tsx`, `social-proof.tsx`, dan `faq.tsx` terdapat template string dinamis seperti ``delay-${((index % 3) + 2) * 100}``. Tailwind v4 tidak memindai string dinamis tersebut, dan hanya `.delay-100` s/d `.delay-500` yang ada di [globals.css](file:///d:/coding/Digitalpremium-app/apps/landingpage/src/app/globals.css). Akibatnya beberapa stagger tidak aktif.
3. **Konten Tersembunyi Permanen Jika JS Gagal + Belum Ada `prefers-reduced-motion`:**
   - `.reveal-hidden` langsung dipasang di HTML SSR. Jika JS gagal load/terlambat, elemen di bawah lipatan tetap `opacity: 0`.
   - Belum ada media query `@media (prefers-reduced-motion: reduce)`.
4. **Kebocoran GPU Layer (`will-change` Permanen) & Transisi Terlalu Agresif:**
   - `will-change: opacity, transform` menempel selamanya setelah transisi selesai; `nav, .fixed { transform: translateZ(0); will-change: transform; }` di `globals.css` memaksa layer permanen.
   - Kartu menggunakan `hover:-translate-y-4` (lompat 16px) dan `hover:scale-110` / `scale-105` + `transition-all duration-500` (terlalu berat & ada zoom).
5. **Navbar & Scroll Performance:**
   - [navbar.tsx](file:///d:/coding/Digitalpremium-app/apps/landingpage/src/components/navbar.tsx) memasang scroll listener tanpa `{ passive: true }`, threshold `> 50px` (target `> 40px`), dan masih memakai `framer-motion` untuk animasi kecil yang sebenarnya cukup CSS transition.
6. **Bagian yang Belum Memakai Sistem Motion:**
   - [product-grid.tsx](file:///d:/coding/Digitalpremium-app/apps/landingpage/src/components/product-grid.tsx) belum memberi `.reveal` stagger ke kartu produk, masih memakai `scale-105` pada kartu tengah, dan memiliki `import { motion } from 'framer-motion'` yang tidak dipakai.
   - [social-proof.tsx](file:///d:/coding/Digitalpremium-app/apps/landingpage/src/components/social-proof.tsx) belum menjalankan animasi counter statistik (`0 -> target`).
   - [hero.tsx](file:///d:/coding/Digitalpremium-app/apps/landingpage/src/components/hero.tsx) belum memakai stagger `180ms` dan animasi kata berputar lembut pada headline.
   - [testimonials.tsx](file:///d:/coding/Digitalpremium-app/apps/landingpage/src/components/testimonials.tsx) mengambil review live async (`/public/reviews/testimonials`): saat data async masuk setelah section ter-observe, kartu baru perlu dipastikan ikut ter-reveal jika container sudah terlihat.
   - [faq.tsx](file:///d:/coding/Digitalpremium-app/apps/landingpage/src/components/faq.tsx) menghitung `scrollHeight` lewat React ref & state; dapat disederhanakan menjadi `<details>/<summary>` native dengan ikon `+` → `-` tanpa mengubah tampilan kartu FAQ.

---

## 2. Arsitektur Motion System (Satu Sistem Terpusat)

Prinsip utama: **Satu class `.reveal` + atribut `data-delay` (atau CSS variable `--reveal-delay`)**, bukan animasi berbeda-beda per section.

### A. Progressive Enhancement Tanpa Flash ([layout.tsx](file:///d:/coding/Digitalpremium-app/apps/landingpage/src/app/layout.tsx))
- Tambahkan flag kecil di inline blocking script `<head>` (berdampingan dengan script anti-FOUC theme yang sudah ada):
  ```js
  document.documentElement.classList.add('reveal-ready');
  ```
- **Manfaat ganda:**
  1. Jika JavaScript aktif, `.reveal` langsung siap tersembunyi di bawah lipatan sebelum first paint (tidak ada kedip muncul lalu hilang).
  2. Jika JavaScript gagal / diblokir, class `.reveal-ready` tidak ada di `<html>`, sehingga **seluruh konten tetap `opacity: 1` dan bisa dibaca**.

### B. Token CSS Motion Terpadu ([globals.css](file:///d:/coding/Digitalpremium-app/apps/landingpage/src/app/globals.css))
Ganti `.reveal-hidden` / `.reveal-visible` dengan sistem tunggal yang bersih (pertahankan alias opsional bila ada halaman sub-route yang masih memakai nama lama):

```css
html {
  scroll-behavior: smooth; /* Hanya untuk klik anchor #id; scroll halaman tetap 100% native */
}

:root {
  --ease-out-quart: cubic-bezier(0.22, 1, 0.36, 1);
  --reveal-duration: 0.85s;
}

/* Progressive enhancement: hanya sembunyikan saat JS aktif */
html.reveal-ready .reveal:not(.in-view) {
  opacity: 0;
  transform: translate3d(0, 32px, 0);
  will-change: opacity, transform;
}

html.reveal-ready .reveal {
  transition:
    opacity var(--reveal-duration) var(--ease-out-quart),
    transform var(--reveal-duration) var(--ease-out-quart);
  transition-delay: var(--reveal-delay, 0ms);
}

html.reveal-ready .reveal.in-view {
  opacity: 1;
  transform: translate3d(0, 0, 0);
}

/* Bersihkan will-change setelah selesai animasi */
html.reveal-ready .reveal.reveal-settled {
  will-change: auto;
}

@media (prefers-reduced-motion: reduce) {
  html {
    scroll-behavior: auto;
  }
  html.reveal-ready .reveal,
  html.reveal-ready .reveal:not(.in-view) {
    opacity: 1 !important;
    transform: none !important;
    transition: none !important;
    will-change: auto !important;
  }
}
```

### C. Upgrade Hook `useScrollReveal` ([use-scroll-reveal.ts](file:///d:/coding/Digitalpremium-app/apps/landingpage/src/hooks/use-scroll-reveal.ts))
- Amati tiap elemen `.reveal` dengan opsi:
  - `threshold: 0.05` dan `rootMargin: '0px 0px -6% 0px'`.
  - Animasi berulang halus (bidirectional): saat masuk viewport tambahkan `.in-view` + delay stagger dari `data-delay`; saat benar-benar keluar viewport reset `.in-view` dengan `--reveal-delay: 0ms` dan batalkan timer `reveal-settled` agar scroll naik maupun turun selalu menganimasikan elemen secara mulus.
- Fallback safety check saat mount/async update untuk elemen yang sudah berada di dalam viewport.
- Saat elemen masuk viewport & selesai transisi:
  1. Baca `data-delay`, set `--reveal-delay: <ms>ms`.
  2. Tambahkan class `.in-view`.
  3. Pasang listener `{ once: true }` pada `transitionend` (dengan timeout fallback) untuk menambahkan `.reveal-settled` agar `will-change` dilepas sampai elemen keluar viewport lagi.
- Jika `window.matchMedia('(prefers-reduced-motion: reduce)').matches`, langsung tandai `.in-view` + `.reveal-settled` tanpa animasi.

### D. Aturan Utilitas Hover Kartu & Tombol CTA (Konsisten di Semua Section)
Tambahkan 2 utility class bersih di `globals.css` menggantikan `hover:-translate-y-4 hover:scale-110 transition-all duration-500`:
- **`.motion-card`:**
  - Transition hanya `transform 0.3s cubic-bezier(0.22, 1, 0.36, 1), box-shadow 0.3s ease, border-color 0.3s ease`.
  - Hover desktop (`@media (hover: hover)`): `transform: translate3d(0, -8px, 0);`, shadow membesar lembut `0 24px 48px rgba(10, 26, 58, 0.12)` (di dark mode menyesuaikan opacity gelap), dan `border-color` menghangat ke `color-mix(in oklab, var(--primary) 40%, transparent)`.
  - **Tanpa `scale` / zoom** pada kartu maupun ikon di dalamnya.
- **`.motion-cta`:**
  - Transition `transform 0.28s cubic-bezier(0.22, 1, 0.36, 1), box-shadow 0.28s ease, background-color 0.25s ease`.
  - Hover: `transform: translate3d(0, -2px, 0);` + shadow primary/oranye menguat lembut (`0 16px 32px color-mix(in oklab, var(--primary) 28%, transparent)`), ikon panah di dalamnya (`ArrowRight`) bergeser `translateX(4px)`.
- Hapus rule global berat `nav, .fixed { transform: translateZ(0); will-change: transform; }` dari `globals.css` (pakai compositing hanya pada elemen yang benar-benar bertransisi).

---

## 3. Rencana Detail Per Komponen (Tanpa Mengubah Struktur Web)

Susunan section di [home-content.tsx](file:///d:/coding/Digitalpremium-app/apps/landingpage/src/components/home-content.tsx) **tetap dipertahankan persis**:
`Navbar` → `Hero` → `SocialProof` → `DecisionSplit` → `Steps` → `ProductGrid` → `Features` → `Testimonials` → `Faq` → `Footer` (+ modal & popup existing tetap utuh).

### 1. Header / Navbar ([navbar.tsx](file:///d:/coding/Digitalpremium-app/apps/landingpage/src/components/navbar.tsx))
- Scroll threshold diubah menjadi `window.scrollY > 40` dengan `{ passive: true }` (plus sinkronisasi awal saat mount agar reload di posisi tengah halaman langsung akurat).
- Transisi header menggunakan `transition-[background-color,color,box-shadow,border-color,backdrop-filter] duration-[350ms] ease-out` (bukan `transition-all`).
- Saat belum scroll di atas hero (transparan + teks putih), dan saat scroll `> 40px`: background translusen (`bg-background/85 backdrop-blur-md shadow-[0_8px_30px_rgba(10,26,58,0.08)]`).
- Hover link navigasi transisi warna ke primary/oranye `duration-[250ms] ease-out`.

### 2. Hero ([hero.tsx](file:///d:/coding/Digitalpremium-app/apps/landingpage/src/components/hero.tsx))
- Pertahankan seluruh layout, `LANDING_HERO` CMS config, background image + gradient navy gelap di kiri/bawah, badge kaca pill, dan 2 tombol CTA.
- **Stagger Hero `180ms` bertingkat:**
  - Badge pill: `0ms`
  - Headline `<h1>`: `180ms`
  - Subheadline `<p>`: `360ms`
  - Container 2 tombol CTA: `540ms`
- **Kata Berputar di Headline (`RotatingWord`):**
  - Bagian kata penekanan di akhir headline berputar tiap `2.8 detik` (contoh default: `Seketika.` → `Otomatis.` → `Terpercaya.`, atau bila admin mengisi `config.title` custom yang unik, tetap pertahankan kata terakhir atau daftar kata putar opsional agar kompatibel dengan CMS).
  - Transisi ganti kata: fade + slide vertikal tipis (`translateY(8px)` → `0` → `-8px`, `0.4s cubic-bezier(0.22, 1, 0.36, 1)`) dengan teks gradient oranye dan kontainer `inline-grid` stabil sehingga headline tidak pernah mengalami layout shift saat kata berganti.
  - Matikan rotasi bila `prefers-reduced-motion: reduce`.
- **CTA Hero:** ubah dari `rounded-2xl hover:scale-110` ke bentuk pill (`rounded-full`) dengan `.motion-cta` (`-2px` + ikon panah `group-hover:translate-x-1`, tanpa zoom).

### 3. Statistik Counter ([social-proof.tsx](file:///d:/coding/Digitalpremium-app/apps/landingpage/src/components/social-proof.tsx))
- Pertahankan struktur grid item statistik & support config `LANDING_SOCIAL_PROOF`.
- Tambahkan stagger `.reveal` dengan `data-delay={i * 100}`.
- **Animasi Counter (`useCountUp`):**
  - Saat section masuk viewport (`in-view`), jalankan `requestAnimationFrame` selama `~2000ms` dengan kurva ease-out (`Math.pow(progress, 0.3)` atau `easeOutExpo`: cepat di awal, melambat sangat halus menjelang angka target).
  - Parser cerdas mendukung nilai CMS/default:
    - Angka ribuan seperti `"94.469+"` → menghitung `0` → `94.469` memakai `Intl.NumberFormat('id-ID')` + suffix `"+"`.
    - Angka desimal/rasio seperti `"4.9/5"` → menghitung `0.0` → `4.9` + `"/5"`.
    - Nilai non-counter seperti `"24/7"` tetap tampil langsung.
  - Berjalan **hanya sekali** saat pertama kali masuk viewport.

### 4. Kartu Pilihan Besar ([decision-split.tsx](file:///d:/coding/Digitalpremium-app/apps/landingpage/src/components/decision-split.tsx))
- Heading & subtitle pakai `.reveal` (`0ms` → `100ms`), 2 kartu besar pakai `.reveal` (`100ms` → `200ms`) + `.motion-card` (`translateY(-8px)` saat hover, radius `rounded-[28px]`, shadow lembut).
- Tombol di dalam kartu memakai `.motion-cta` (hilangkan `hover:scale-105` / `group-hover:scale-110`).

### 5. Cara Kerja 3 Langkah ([steps.tsx](file:///d:/coding/Digitalpremium-app/apps/landingpage/src/components/steps.tsx))
- Heading (`0ms`), subtitle (`100ms`), 3 langkah berurutan pakai `.reveal` dengan `data-delay={index * 100}` (`0ms`, `100ms`, `200ms` di dalam grid langkah).
- Hilangkan `group-hover:-translate-y-4` yang terlalu tinggi; ganti dengan elevasi ringan `-4px` / `.motion-card` style dengan kurva `cubic-bezier(0.22, 1, 0.36, 1)`.

### 6. Paket Harga / Produk Populer ([product-grid.tsx](file:///d:/coding/Digitalpremium-app/apps/landingpage/src/components/product-grid.tsx))
- Pertahankan logika penempatan produk terlaris di tengah (`orderedProducts[1]`) & badge `"Terlaris"`.
- Hapus import `framer-motion` yang tidak terpakai dan hapus `scale-105` pada kartu unggulan.
- Kartu unggulan tengah cukup sedikit terangkat secara elegan (`md:-translate-y-2 border-primary shadow-[0_24px_48px_rgba(255,122,24,0.12)]`), sementara ke-3 kartu memakai `.reveal` (`data-delay={idx * 100}`) dan `.motion-card` (hover `-8px`, border menghangat, shadow lembut).
- Pastikan seluruh tombol CTA di kartu & tombol `"Lihat Semua Produk"` memakai pill `rounded-full` + `.motion-cta`.

### 7. Fitur ([features.tsx](file:///d:/coding/Digitalpremium-app/apps/landingpage/src/components/features.tsx))
- Grid 3x2 tetap dipertahankan; tiap item memakai `.reveal` dengan `data-delay={index * 100}` (bekerja bersih untuk 6+ kartu karena memakai CSS custom property `--reveal-delay`, bukan class Tailwind dinamis).
- Kartu memakai `.motion-card` dengan chip ikon `bg-primary/10 text-primary` (konsisten tanpa zoom `scale-110`).

### 8. Review / Testimonials ([testimonials.tsx](file:///d:/coding/Digitalpremium-app/apps/landingpage/src/components/testimonials.tsx))
- Pertahankan fetch live `/public/reviews/testimonials` + fallback default/CMS.
- Hook `useScrollReveal` menerima dependency `[displayItems.length]` agar ketika data ulasan live selesai di-fetch dari API, kartu-kartu baru ikut ter-observe atau langsung diberi `.in-view` jika section sudah terlihat.
- Tiap kartu memakai `.reveal` (`data-delay={(index % 3) * 100}`) + `.motion-card`.

### 9. FAQ ([faq.tsx](file:///d:/coding/Digitalpremium-app/apps/landingpage/src/components/faq.tsx))
- Ubah mekanisme buka-tutup menjadi `<details>` / `<summary>` HTML native (`open={index === 0}` untuk item pertama bila diinginkan) dengan animasi rotasi / pergantian ikon `+` ↔ `−` yang ringan.
- Tidak perlu menghitung `contentRef.current?.scrollHeight` lewat JavaScript sehingga bebas layout thrashing saat klik maupun scroll.
- Tiap item FAQ memakai `.reveal` dengan stagger `100ms` per item.

### 10. Footer & Halaman Terkait ([footer.tsx](file:///d:/coding/Digitalpremium-app/apps/landingpage/src/components/footer.tsx))
- Pertahankan struktur kolom, link, dan konfigurasi `LANDING_FOOTER` (dengan sentuhan stagger `.reveal` halus bila masuk viewport dan link hover `duration-[250ms]` ke warna primary).
- Pastikan tidak ada elemen dengan `overflow-x` atau `fixed` berat yang mengganggu kehalusan scroll mobile (`390px`).

---

## 4. Ringkasan File yang Akan Diubah Saat Eksekusi

- [layout.tsx](file:///d:/coding/Digitalpremium-app/apps/landingpage/src/app/layout.tsx) — tambah `reveal-ready` di inline blocking script `<head>`.
- [globals.css](file:///d:/coding/Digitalpremium-app/apps/landingpage/src/app/globals.css) — token `--ease-out-quart`, sistem tunggal `.reveal` / `.in-view` / `.reveal-settled`, `prefers-reduced-motion`, `.motion-card`, `.motion-cta`, `scroll-behavior: smooth`, serta hapus rule compositing berlebih.
- [use-scroll-reveal.ts](file:///d:/coding/Digitalpremium-app/apps/landingpage/src/hooks/use-scroll-reveal.ts) — observer `threshold: 0.15`, `rootMargin: '0px 0px -12% 0px'`, sekali jalan (`unobserve`), stagger dari `data-delay`, pembersihan `will-change` via `transitionend`, dan support async children.
- [navbar.tsx](file:///d:/coding/Digitalpremium-app/apps/landingpage/src/components/navbar.tsx) — threshold `40px`, `{ passive: true }`, transisi eksplisit `0.35s` & link hover `0.25s`.
- [hero.tsx](file:///d:/coding/Digitalpremium-app/apps/landingpage/src/components/hero.tsx) — stagger `180ms`, kata berputar `2.8s` (fade + slide `0.4s`), pill CTA `.motion-cta`.
- [social-proof.tsx](file:///d:/coding/Digitalpremium-app/apps/landingpage/src/components/social-proof.tsx) — counter `requestAnimationFrame` ~2 detik (ease-out, format `id-ID`, sekali jalan) + `.reveal` stagger `100ms`.
- [decision-split.tsx](file:///d:/coding/Digitalpremium-app/apps/landingpage/src/components/decision-split.tsx), [steps.tsx](file:///d:/coding/Digitalpremium-app/apps/landingpage/src/components/steps.tsx), [product-grid.tsx](file:///d:/coding/Digitalpremium-app/apps/landingpage/src/components/product-grid.tsx), [features.tsx](file:///d:/coding/Digitalpremium-app/apps/landingpage/src/components/features.tsx), [testimonials.tsx](file:///d:/coding/Digitalpremium-app/apps/landingpage/src/components/testimonials.tsx), [faq.tsx](file:///d:/coding/Digitalpremium-app/apps/landingpage/src/components/faq.tsx), [footer.tsx](file:///d:/coding/Digitalpremium-app/apps/landingpage/src/components/footer.tsx) — penyeragaman ke `.reveal` + `data-delay`, `.motion-card`, `.motion-cta`, serta `<details>/<summary>` native di FAQ.

---

## 5. Rencana Verifikasi Setelah Implementasi

1. **Build & Typecheck:**
   - `pnpm --filter landingpage exec tsc --noEmit`
   - `pnpm --filter landingpage exec eslint` pada file komponen/hook yang diubah
   - `pnpm --filter landingpage build`
2. **Uji Interaktif di Browser (Desktop & Mobile `390px`):**
   - **Scroll turun perlahan → naik lagi:** pastikan reveal `opacity 0→1` + `translateY(32px→0)` berjalan mulus `0.85s`, mulai muncul sebelum terpotong layar (`rootMargin -12%`), dan **tidak pernah replay** saat scroll naik.
   - **Reload halaman di top:** Hero stagger `180ms` berjalan halus, kata di headline berputar tiap `2.8s` tanpa layout shift, dan counter statistik menghitung mulus ke target (`94.469+`).
   - **Reload di tengah halaman:** semua section di atas scroll tetap terlihat langsung, section di bawah berjalan normal.
   - **Hover kartu & CTA:** kartu naik `-8px` dengan shadow lembut, CTA naik `-2px` dengan panah bergeser `+4px`, link navbar berubah warna dalam `0.25s`, dan tidak ada overflow horizontal di lebar `390px`.
   - **Reduced Motion & No-JS check:** aktifkan `Emulate CSS media feature prefers-reduced-motion: reduce` di DevTools → seluruh konten tampil instan tanpa animasi; pastikan tanpa class `reveal-ready` seluruh konten terlihat `opacity: 1`.
