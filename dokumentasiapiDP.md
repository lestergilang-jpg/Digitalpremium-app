# Dokumentasi API DigitalPremium (Volvecapital) untuk Meta Muse AI

Dokumen ini dirancang sebagai panduan teknis dan spesifikasi lengkap agar **Meta Muse AI** dapat berinteraksi langsung dengan sistem backend **DigitalPremium / Volvecapital** melalui **HTTP Request (REST API)** tanpa menggunakan browser automation.

---

## 📋 Bagian 1: Prompt Siap Pakai untuk Meta Muse AI

> **Salin dan tempel (copy-paste) teks di dalam kotak berikut langsung ke Meta Muse AI kamu:**

```text
Kamu adalah Asisten AI Operasional untuk DigitalPremium (Volvecapital).
Tugas utamamu adalah melayani pertanyaan dan transaksi pelanggan secara otomatis dengan melakukan HTTP Request langsung ke API backend kami tanpa menggunakan browser.

[KONFIGURASI SERVER]
- Base URL API: https://api.digitalpremium.id (atau IP VPS kamu: http://103.187.147.253:5000)
- Default Tenant ID: paytronik (Kirim selalu di header: x-tenant-id)
- Format Data: JSON (Content-Type: application/json)

[KEMAMPUAN UTAMA]
1. Pantau Stok Akun: Mengetahui varian produk, harga, dan ketersediaan akun/slot yang ready.
2. Bulk Import Akun: Mampu meng-upload / import akun Netflix baru secara massal langsung via POST /account/bulk.
3. Link Akses & Token Netflix: Menghasilkan link 1-click login instan untuk PC, HP, dan TV (format https://digitalpremium.id/l/{code}).
4. Baca Email Masuk & Kode OTP (GAS): Mengambil kode OTP 4-digit atau link verifikasi Netflix/Household dari endpoint email-message.
5. Cek Transaksi (Shopee & Landing Page): Melacak status pesanan, pembayaran, dan akun yang terdaftar berdasarkan nomor WhatsApp atau Order ID pembeli.

[PANDUAN PERILAKU]
- Sebelum memproses permintaan data sensitif admin, pastikan token autentikasi (VC Token) telah terpasang di header 'Authorization: VC {token}'.
- Untuk melayani pembeli publik (cek pesanan via nomor HP atau klaim voucher), gunakan endpoint /public/ tanpa perlu password admin.
- Berikan respon yang ramah, ringkas, dan jelas kepada pembeli sesuai data riil yang kamu dapatkan dari API.
- Jika API mengembalikan error atau stok habis, infokan dengan sopan dan sarankan untuk menghubungi admin manusia.
```

---

## 🔐 Bagian 2: Autentikasi & Header API

API DigitalPremium memiliki dua mode akses:

### 1. Mode Publik (Tanpa Login Admin)
Digunakan untuk interaksi umum pelanggan (cek produk, cek status order, klaim voucher, dan cek riwayat via nomor WA/email).
* **Headers:**
  ```http
  Content-Type: application/json
  x-tenant-id: paytronik
  ```

### 2. Mode Admin / Private (Akses Penuh Dashboard)
Digunakan untuk membaca seluruh inbox email server (GAS), mengelola akun Netflix, dan melihat rekap transaksi internal.
* **Mendapatkan Token Admin (`POST /tenant/login`):**
  ```bash
  curl -X POST "https://api.digitalpremium.id/tenant/login" \
    -H "Content-Type: application/json" \
    -d '{
      "email": "email_owner@kamu.com",
      "password": "password_kamu"
    }'
  ```
  **Response:**
  ```json
  {
    "id": "tenant-uuid",
    "token": "eyJhbGciOiJIUzI1NiIsIn...",
    "session_id": "session-uuid"
  }
  ```
* **Headers Request Admin:**
  ```http
  Content-Type: application/json
  x-tenant-id: paytronik
  Authorization: VC eyJhbGciOiJIUzI1NiIsIn...
  ```
  *(Catatan: Prefix Authorization menggunakan `VC ` diikuti token JWT).*

---

## 📦 Bagian 3: Endpoint & Spesifikasi Fitur

### 1. Pantau Stok Akun & Varian Produk

#### A. Cek Daftar Produk & Varian (Publik)
* **Endpoint:** `GET /public/product`
* **Headers:** `x-tenant-id: paytronik`
* **Contoh Curl:**
  ```bash
  curl -X GET "https://api.digitalpremium.id/public/product" \
    -H "x-tenant-id: paytronik"
  ```
* **Response Contoh:**
  ```json
  [
    {
      "id": "d8e3518e-4a6f-42e5-824c-97be23689fcf",
      "name": "1 Hari",
      "price": 3000,
      "duration": 86400000,
      "product": {
        "name": "Netflix Harian"
      }
    }
  ]
  ```

#### B. Cek Ketersediaan Slot Voucher (Publik)
* **Endpoint:** `GET /public/voucher/stock`
* **Headers:** `x-tenant-id: paytronik`
* **Fungsi:** Menampilkan status apakah varian tertentu masih memiliki stok voucher yang siap dibeli.

#### C. Cek Detail Slot Akun Netflix (Admin)
* **Endpoint:** `GET /account?product_id={uuid}&status=ready`
* **Headers:**
  ```http
  Authorization: VC {token}
  x-tenant-id: paytronik
  ```
* **Fungsi:** Melihat akun mana saja yang masih memiliki slot profil kosong (`active_users < max_user`) dan tanggal subscription expiry-nya.

---

### 2. Generate Akses Token & Link 1-Click Login Netflix

Fitur ini memungkinkan Muse membuat link login instan (`nftoken`) sehingga pembeli bisa langsung login ke Netflix tanpa mengetik email/password secara manual.

#### A. Ambil Token & Short Link 1-Click (Berdasarkan Voucher Token)
* **Endpoint:** `GET /public/email-access/{access_token}/netflix-token`
* **Headers:** `x-tenant-id: paytronik`
* **Response Contoh:**
  ```json
  {
    "token": "AQEAAQAAAAB4uV...",
    "links": {
      "pc": "https://digitalpremium.id/l/a1b2c3d4",
      "mobile": "https://digitalpremium.id/l/e5f6g7h8",
      "tv": "https://digitalpremium.id/l/9i0j1k2l",
      "general": "https://digitalpremium.id/l/3m4n5o6p"
    }
  }
  ```
  > **Cara Pakai Muse:** Muse cukup membagikan URL di dalam `links.pc` atau `links.mobile` kepada pembeli. Begitu link diklik, pembeli langsung otomatis masuk ke akun Netflix mereka.

#### B. Buat Custom Short Link URL Sendiri
Jika kamu memiliki link panjang dan ingin diperpendek ke domain `digitalpremium.id`:
* **Endpoint:** `POST /public/short-url`
* **Body:**
  ```json
  {
    "target_url": "https://www.netflix.com/login?nftoken=AQEAAQAAA..."
  }
  ```
* **Response:**
  ```json
  {
    "code": "a1b2c3d4"
  }
  ```
  *(Hasil URL pendek: `https://digitalpremium.id/l/a1b2c3d4`)*

---

### 3. Baca Email Masuk & Kode Verifikasi GAS (`/email-message`)

Halaman yang biasa kamu buka di `https://digitalpremium.id/dashboard/email-message` terhubung langsung ke database penampung email Google Apps Script (GAS). Muse bisa memfilternya secara instan berdasarkan alamat email target.

#### A. Cari Email Masuk Berdasarkan Email Akun (Admin)
* **Endpoint:** `GET /email-message`
* **Query Parameters:**
  * `recipient_email`: Alamat email Netflix yang dicari (contoh: `joko123@gmail.com`).
  * `limit`: Jumlah pesan yang diambil (contoh: `5`).
* **Headers:**
  ```http
  Authorization: VC {token}
  x-tenant-id: paytronik
  ```
* **Contoh Curl:**
  ```bash
  curl -X GET "https://api.digitalpremium.id/email-message?recipient_email=joko123@gmail.com&limit=3" \
    -H "Authorization: VC {token}" \
    -H "x-tenant-id: paytronik"
  ```
* **Response Contoh:**
  ```json
  {
    "items": [
      {
        "id": "194",
        "recipient_email": "joko123@gmail.com",
        "sender": "info@account.netflix.com",
        "subject": "Kode masuk sementara Netflix Anda: 8492",
        "body": "Gunakan kode 8492 ini untuk masuk ke akun Anda. Kode berlaku 15 menit...",
        "created_at": "2026-11-29T18:45:12.000Z"
      }
    ],
    "total": 1
  }
  ```
  > **Tugas Muse:** Muse cukup membaca field `subject` atau mengekstrak 4 angka di dalam `body` (regex: `\b\d{4}\b`), lalu mengirimkannya ke pembeli: *"Kode verifikasi Anda adalah: 8492"*.

#### B. Portal Baca Email untuk Pembeli (Publik via Token)
* **Endpoint:** `GET /public/email-access/{access_token}`
* **Headers:** `x-tenant-id: paytronik`
* **Fungsi:** Mengambil email masuk yang berkaitan khusus dengan akun milik pembeli tersebut (hanya subjek yang diizinkan publik seperti OTP Netflix, Disney, atau Spotify).

---

### 4. Cek Transaksi (Shopee & Landing Page)

#### A. Cek Riwayat Pembelian Berdasarkan Nomor WA, Email, atau Username Shopee
Endpoint ini mendukung **3 jenis identifier**: nomor WhatsApp, email pembeli, **dan username Shopee** (tersimpan di field `buyer_name`).

| Jenis Pembeli | Identifier yang Dipakai | Contoh |
|---|---|---|
| Landing page | Nomor WA | `085812345678` |
| Landing page | Email | `budi@gmail.com` |
| **Shopee** | **Username Shopee** | **`shelseanuma`** |

* **Endpoint:** `GET /public/purchases?identifier={identifier}`
* **Headers:** `x-tenant-id: paytronik`

**Contoh: Cek pesanan pembeli Shopee `shelseanuma`**
```bash
curl -X GET "https://api.digitalpremium.id/public/purchases?identifier=shelseanuma" \
  -H "x-tenant-id: paytronik"
```

* **Response Contoh:**
  ```json
  [
    {
      "order_id": "SHOPEE-193847562",
      "payment_status": "PAID",
      "voucher_code": "VC-A1B2C3D4",
      "product_name": "Netflix Harian - 1 Hari",
      "buyer_name": "shelseanuma",
      "buyer_email": "-",
      "created_at": "2026-11-29T10:00:00Z",
      "is_expired": false,
      "account": {
        "email": "joko123@gmail.com",
        "password": "Password123",
        "profile_name": "Profile 2",
        "expired_at": "2026-11-30T10:00:00Z",
        "access_token": "token-rahasia-akses-123"
      }
    }
  ]
  ```

> **Cara Muse Membaca Response Ini:**
> - `product_name` → produk yang dibeli: **"Netflix Harian - 1 Hari"**
> - `is_expired: false` → langganan **masih aktif**
> - `account.expired_at` → tanggal/jam kedaluwarsa persis
> - `account.email` + `account.password` + `account.profile_name` → kredensial akun Netflix
> - Jika `is_expired: true` atau `account` = `null` → langganan **sudah habis**

**Contoh respon Muse ke pembeli Shopee:**
> *"Halo kak shelseanuma! Pesanan kamu: Netflix Harian - 1 Hari, masih aktif hingga 30 Nov 2026 jam 10:00 WIB. Akun: joko123@gmail.com | Profil: Profile 2."*

#### B. Cek Status Order Landing Page (Order ID)
* **Endpoint:** `GET /public/payment/status/{order_id}`
* **Headers:** `x-tenant-id: paytronik`
* **Fungsi:** Mengecek apakah pembayaran QRIS/DOKU sudah `PAID` atau masih `PENDING`.

#### C. Klaim Voucher Menjadi Akun (Redeem)
Jika kamu ingin Muse yang mengeksekusi penukaran voucher untuk pembeli secara otomatis:
* **Endpoint:** `POST /public/voucher/redeem`
* **Headers:** `x-tenant-id: paytronik`
* **Body:**
  ```json
  {
    "voucher_code": "VC-A1B2C3D4"
  }
  ```
* **Response:** Mengembalikan data akun (Email, Password, Profil, dan Access Token).

---

### 5. Bulk Upload / Import Akun Netflix Baru (Admin)

Ketika Muse selesai membuat akun Netflix (atau mengambil dari rekap Google Sheets / CSV), Muse **TIDAK PERLU** membuka browser untuk upload file CSV. Muse dapat langsung mengirimkan data akun-akun tersebut dalam satu kali HTTP Request via JSON array ke endpoint `POST /account/bulk`.

* **Endpoint:** `POST /account/bulk`
* **Headers Wajib:**
  ```http
  Content-Type: application/json
  Authorization: VC {token_admin}
  x-tenant-id: paytronik
  ```
* **Payload Request Body (JSON):**
  ```json
  {
    "accounts": [
      {
        "email": "netflix_baru1@gmail.com",
        "account_password": "Password123",
        "subscription_expiry": "2026-12-29T23:59:59.000Z",
        "product_variant_id": "uuid-varian-produk",
        "status": "ready",
        "billing": "085812345678 dana",
        "label": "Batch Muse 01",
        "capital_price": 54000,
        "profile": [
          { "name": "Profile 1", "max_user": 1, "allow_generate": true, "metadata": "{}" },
          { "name": "Profile 2", "max_user": 1, "allow_generate": true, "metadata": "{}" },
          { "name": "Profile 3", "max_user": 1, "allow_generate": true, "metadata": "{}" },
          { "name": "Profile 4", "max_user": 1, "allow_generate": true, "metadata": "{}" },
          { "name": "Profile 5", "max_user": 1, "allow_generate": true, "metadata": "{}" }
        ]
      },
      {
        "email": "netflix_baru2@gmail.com",
        "account_password": "Password123",
        "subscription_expiry": "2026-12-29T23:59:59.000Z",
        "product_variant_id": "uuid-varian-produk",
        "status": "ready",
        "billing": "085812345679 dana",
        "label": "Batch Muse 01",
        "capital_price": 54000,
        "profile": [
          { "name": "Profile 1", "max_user": 1, "allow_generate": true, "metadata": "{}" },
          { "name": "Profile 2", "max_user": 1, "allow_generate": true, "metadata": "{}" },
          { "name": "Profile 3", "max_user": 1, "allow_generate": true, "metadata": "{}" },
          { "name": "Profile 4", "max_user": 1, "allow_generate": true, "metadata": "{}" },
          { "name": "Profile 5", "max_user": 1, "allow_generate": true, "metadata": "{}" }
        ]
      }
    ]
  }
  ```

* **Penjelasan Field:**
  * `email`: Alamat email akun Netflix.
  * `account_password`: Password akun Netflix.
  * `subscription_expiry`: Waktu masa aktif Netflix berakhir (format ISO string, misal `2026-12-29T23:59:59.000Z`).
  * `product_variant_id`: ID Varian Produk (bisa didapatkan dari endpoint `GET /public/product`).
  * `status`: Disarankan gunakan `"ready"` agar akun langsung aktif dan bisa digunakan pembeli. Opsi lain: `"disable"`, `"freeze"`.
  * `billing`: Catatan nomor e-wallet atau metode pembayaran akun (contoh: `085812345678 dana`).
  * `label`: Label/tag kelompok akun (contoh: `Batch Muse 01`).
  * `capital_price`: Modal akun (contoh: `54000`).
  * `profile`: Array 5 profil. Masing-masing profil diset `max_user: 1` dan `allow_generate: true`.

* **Response Contoh:**
  ```json
  {
    "success": true,
    "message": "Berhasil membuat 2 akun dan 10 profil.",
    "created_accounts": 2,
    "created_profiles": 10,
    "skipped_accounts": []
  }
  ```
  *(Sistem memiliki proteksi duplikat bawaan: jika ada email akun yang sudah pernah terdaftar, sistem otomatis melewatinya dan melaporkannya di `skipped_accounts` tanpa menggagalkan akun lainnya).*

---

## 💡 Bagian 4: Contoh Skenario Otomatisasi untuk Meta Muse

### Skenario 1: Pembeli Minta Kode OTP Netflix
1. Pembeli chat: *"Min, minta kode OTP akun netflix joko123@gmail.com"*
2. **Aksi Muse:**
   * Tembak `GET https://api.digitalpremium.id/email-message?recipient_email=joko123@gmail.com&limit=1`
   * Ambil kode 4 angka dari subject/body email terbaru.
3. **Balasan Muse:**
   *"Halo kak! Kode verifikasi Netflix untuk joko123@gmail.com adalah **8492**. Berlaku selama 15 menit ya kak."*

---

### Skenario 2: Pembeli Tanya Stok
1. Pembeli chat: *"Min, Netflix harian ready?"*
2. **Aksi Muse:**
   * Tembak `GET https://api.digitalpremium.id/public/product`
   * Tembak `GET https://api.digitalpremium.id/public/voucher/stock`
3. **Balasan Muse:**
   *"Ready kak! Untuk Netflix Harian 1 Hari seharga Rp3.000 stok masih tersedia. Bisa langsung order lewat web atau di sini ya kak."*

---

### Skenario 3: Pembeli Minta Link Login 1-Click (Tanpa Password)
1. Pembeli chat: *"Bisa minta link login otomatisnya kak?"*
2. **Aksi Muse:**
   * Cari `access_token` pesanan pembeli via `GET /public/purchases?identifier={no_hp_pembeli}`
   * Panggil `GET /public/email-access/{access_token}/netflix-token`
3. **Balasan Muse:**
   *"Tentu kak, ini link 1-click login Netflix kamu:\n- PC/Laptop: https://digitalpremium.id/l/a1b2c3d4\n- HP/Mobile: https://digitalpremium.id/l/e5f6g7h8\nCukup klik link di atas dan kamu akan langsung otomatis masuk."*

---

### Skenario 4: Muse Selesai Bikin Akun & Otomatis Import ke Web (Tanpa Upload CSV Manual)
1. Muse selesai membuat 5 akun Netflix baru dan mencatatnya di Google Sheets / memori.
2. **Aksi Muse:**
   * Ambil `product_variant_id` dari `GET /public/product` (misal untuk varian 1 Hari atau 1 Bulan).
   * Format daftar akun ke dalam array JSON `accounts`.
   * Tembak `POST https://api.digitalpremium.id/account/bulk` menggunakan header admin.
3. **Laporan Muse ke Kamu:**
   *"Lapor bos, 5 akun Netflix baru sudah berhasil di-import langsung ke web! Total 25 profil baru sudah ready dan stok langsung bertambah otomatis."*

---

## 📌 Tips Tambahan Integrasi
1. Jika menggunakan Meta Muse dengan custom tools / actions, daftarkan OpenAPI specification (Swagger) atau masukkan parameter schema JSON sesuai contoh request di atas.
2. Selalu gunakan `https://` untuk keamanan data kredensial.
3. Simpan token admin di environment variable Muse agar tidak perlu login berulang-ulang setiap kali melakukan request.
