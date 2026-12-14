# Blueprint Implementasi: Kategori Produk (`Product Category`)

Dokumen ini berisi rencana teknis lengkap untuk menambahkan fitur **Kategori Produk** yang dapat dikelola dari Dashboard (membuat kategori & meng-assign produk ke kategori) dan ditampilkan sebagai filter pill di halaman katalog produk Landing Page (`/product`).

- **Workspace Terdampak:** `apps/api`, `apps/dashboard`, `apps/landingpage`
- **Pola Referensi:** Mengikuti pola `ManualBookCategory` & `Product` yang sudah ada (multi-tenant schema PostgreSQL + permission `product.*`).

---

## 1. Gambaran Fitur & Alur Pengguna

### 1.1 Di Dashboard Admin (`apps/dashboard`)
1. **Menu Baru di Sidebar (Grup `Produk`):**
   - **Kategori Produk** (`/dashboard/product-category`) di bawah menu `Produk`.
   - Admin dapat:
     - **Membuat** kategori baru (misal: `Streaming Video`, `Desain & Edit`, `AI & Produktivitas`, `Layanan Pilihan`) beserta urutan tampil (`sort_order`).
     - **Mengedit** nama / urutan kategori.
     - **Menghapus** kategori (produk di dalamnya **tidak ikut terhapus**, hanya menjadi *Tanpa Kategori* via `ON DELETE SET NULL`).
     - **Assign produk secara cepat (Bulk / Checklist)** langsung dari halaman Kategori Produk: pilih kategori → centang produk mana saja (misal Netflix, Disney+, Viu → `Streaming Video`; CapCut, Canva → `Desain & Edit`) → simpan.
2. **Assign Kategori Langsung di Halaman Produk (`/dashboard/product`):**
   - **Buat Produk (`/dashboard/product/create`):** Tambah dropdown pilih **Kategori (Opsional)**.
   - **Edit Produk (Dialog Edit di `/dashboard/product`):** Tambah dropdown ubah **Kategori** (termasuk pilihan *Tanpa Kategori*).
   - **Daftar Produk (`/dashboard/product`):** Tampilkan badge nama kategori di tiap card/baris produk + dropdown filter berdasarkan kategori.

### 1.2 Di Landing Page (`apps/landingpage/src/app/product/page.tsx`)
- Tampilkan baris **Filter Pill Kategori** tepat di bawah search bar (mengikuti referensi UI pill tabs):
  ```text
  [ Semua Layanan ]  [ Streaming Video ]  [ AI & Produktivitas ]  [ Desain & Edit ]  [ Layanan Pilihan ]
  ```
- **Perilaku Filter:**
  - Default terpilih: **`Semua Layanan`**.
  - Klik salah satu kategori → menyaring daftar card produk secara instan di sisi client sesuai `product.category_id` (dan bekerja bersamaan dengan kotak pencarian `Cari Produk`).
  - Mendukung query URL `?category={slug}` (misal `/product?category=streaming-video`) agar link per kategori bisa dibagikan langsung.
  - Urutan pill mengikuti `sort_order ASC, name ASC`.
  - Kategori yang belum memiliki produk tetap tidak membuat halaman kosong mengganggu (atau bisa disaring agar hanya kategori yang punya produk yang muncul di landing page).
  - Desain pill tetap memakai token tema website (`bg-primary/10 border-primary text-primary` untuk pill aktif; `bg-background border-border text-muted-foreground hover:border-primary/40` untuk pill tidak aktif) sehingga konsisten di light & dark mode.

---

## 2. Desain Database & Migration (`apps/api`)

### 2.1 Relasi Data (Keputusan Final: Many-to-Many)
- **Many-to-Many:** 1 Produk dapat masuk ke **lebih dari 1 kategori** (contoh: Netflix bisa masuk `Streaming Video` sekaligus `Layanan Pilihan`), melalui tabel pivot `product_category_map`.
- Jika kategori dihapus, relasi di `product_category_map` otomatis terhapus (`ON DELETE CASCADE`) tanpa menghapus produk.
- Di halaman `/product` Landing Page, kategori yang **belum memiliki produk** (`product_count === 0`) **disembunyikan** sampai minimal ada 1 produk di dalamnya.

### 2.2 File Migration Baru
**File:** `apps/api/migrations/tenant/20261214161000_create_product_category_table.ts`

```sql
CREATE TABLE IF NOT EXISTS "${schema}"."product_category" (
  "id" BIGSERIAL PRIMARY KEY,
  "name" VARCHAR(100) NOT NULL,
  "slug" VARCHAR(120) NOT NULL UNIQUE,
  "sort_order" INTEGER NOT NULL DEFAULT 0,
  "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS "${schema}"."product_category_map" (
  "product_id" BIGINT NOT NULL REFERENCES "${schema}"."product"("id") ON UPDATE CASCADE ON DELETE CASCADE,
  "category_id" BIGINT NOT NULL REFERENCES "${schema}"."product_category"("id") ON UPDATE CASCADE ON DELETE CASCADE,
  PRIMARY KEY ("product_id", "category_id")
);

CREATE INDEX IF NOT EXISTS "idx_product_category_map_category_id"
  ON "${schema}"."product_category_map" ("category_id");
```

### 2.3 Model Sequelize (`apps/api/src/database/`)
1. **Model baru:** `apps/api/src/database/models/product-category.model.ts`
   - Fields: `id` (`BIGINT`, PK, AutoIncrement), `name` (`STRING`), `slug` (`STRING`, unique), `sort_order` (`INTEGER`, default `0`), `created_at`, `updated_at`.
   - Relasi: `@HasMany(() => Product, 'category_id') declare products?: Product[]`.
2. **Update model:** `apps/api/src/database/models/product.model.ts`
   - Tambah `@ForeignKey(() => ProductCategory) @Column(DataType.BIGINT) declare category_id?: string | null;`
   - Tambah `@BelongsTo(() => ProductCategory, 'category_id') declare category?: ProductCategory;`
3. **Registrasi Provider:**
   - `apps/api/src/constants/database.const.ts` → tambah `PRODUCT_CATEGORY_REPOSITORY = 'PRODUCT_CATEGORY_REPOSITORY'`.
   - `apps/api/src/database/postgres.provider.ts` → daftarkan `ProductCategory` di `sequelize.addModels([...])`.
   - `apps/api/src/database/repository.provider.ts` → daftarkan `{ provide: PRODUCT_CATEGORY_REPOSITORY, useValue: ProductCategory }`.

---

## 3. Desain Backend API (`apps/api`)

### 3.1 Module Baru: `ProductCategoryModule`
Folder: `apps/api/src/modules/product-category/`
- `product-category.module.ts` (didaftarkan di `apps/api/src/app.module.ts`)
- `product-category.controller.ts`
- `product-category.service.ts`
- `dto/create-product-category.dto.ts` (`name: string`, `sort_order?: number`)
- `dto/update-product-category.dto.ts` (`name?: string`, `sort_order?: number`)
- `dto/assign-products-category.dto.ts` (`product_ids: string[]`)

#### Daftar Endpoint Dashboard (Protected — memakai permission `product.*` yang sudah ada)

| Method | Endpoint | Permission | Fungsi |
|---|---|---|---|
| `GET` | `/product-category` | `product.view` | Ambil semua kategori milik tenant (urut `sort_order ASC, name ASC`) beserta jumlah produk (`product_count`) & daftar ringkas `products` (`id`, `name`, `slug`). |
| `POST` | `/product-category` | `product.create` | Buat kategori baru; `slug` otomatis dibentuk dari `name` (validasi unik). |
| `PATCH` | `/product-category/:id` | `product.edit` | Ubah nama (update slug jika nama berubah) dan/atau `sort_order`. |
| `DELETE` | `/product-category/:id` | `product.delete` | Hapus kategori (`product.category_id` otomatis jadi `NULL`). |
| `PUT` | `/product-category/:id/products` | `product.edit` | **Assign cepat daftar produk ke kategori ini:** set `category_id = :id` untuk semua `product_ids` yang dipilih, dan set `category_id = NULL` untuk produk yang sebelumnya ada di kategori ini tetapi tidak dicentang lagi. |

### 3.2 Update Module `Product` (`apps/api/src/modules/product/`)
- `CreateProductDto`, `CreateProductWithVariantDto`, `UpdateProductDto`: tambah field opsional `category_id?: string | null`.
- `ProductService.findAll` & `findOne`:
  - Sertakan `include: [{ model: ProductCategory, as: 'category', attributes: ['id', 'name', 'slug', 'sort_order'] }]`.
  - Mendukung filter query `?category_id=...` di `GetAllProductQueryUrlDto` (untuk filter di dashboard).
- `ProductService.create`, `createWithVariant`, `update`: simpan `category_id` (izinkan `null` untuk melepas kategori).

### 3.3 Update Public API (`apps/api/src/modules/public/`)
1. **Update `GET /public/product`** (`PublicService.getProducts`):
   - Tambahkan `include` relasi `ProductCategory` pada query `productRepository.findAll`:
     ```ts
     include: [
       { model: ProductVariant, as: 'variants' },
       { model: ProductCategory, as: 'category', attributes: ['id', 'name', 'slug', 'sort_order'] },
     ]
     ```
   - Dengan ini setiap item produk di landing page langsung membawa `category: { id, name, slug, sort_order } | null`.
2. **Endpoint Baru `GET /public/product-categories`** (`PublicController` & `PublicService`):
   - Mengembalikan daftar kategori milik tenant (diurutkan `sort_order ASC, name ASC`) beserta `product_count`.
   - Landing page bisa langsung menampilkan daftar filter pill secara konsisten.

---

## 4. Desain Frontend Dashboard (`apps/dashboard`)

### 4.1 Service Baru
**File:** `apps/dashboard/src/services/product-category.service.ts`
- `getAll()` → `GET /product-category`
- `create(payload)` → `POST /product-category`
- `update(id, payload)` → `PATCH /product-category/:id`
- `remove(id)` → `DELETE /product-category/:id`
- `assignProducts(id, productIds)` → `PUT /product-category/:id/products`

### 4.2 Halaman Baru: `/dashboard/product-category`
**File:** `apps/dashboard/src/routes/dashboard/product-category/index.tsx`

Layout bersih 2 kolom (konsisten dengan halaman `voucher-generator` & `product`):
1. **Kiri — Form Tambah / Edit Kategori:**
   - Input **Nama Kategori** (contoh: `Streaming Video`, `Desain & Edit`)
   - Input **Urutan Tampil (`sort_order`)** (angka, semakin kecil tampil lebih kiri di landing page)
   - Tombol **Simpan Kategori**
2. **Kanan — Daftar Kategori & Quick Assign Produk:**
   - Menampilkan kartu/baris tiap kategori:
     - Nama kategori, slug, urutan (`#1`), jumlah produk (`3 Produk`)
     - Badge produk-produk yang sudah ter-assign (misal `Netflix`, `Disney+`, `Viu`)
     - Tombol **Atur Produk** → membuka Dialog checklist semua produk di toko (yang sudah masuk kategori lain diberi keterangan kecil *"(Saat ini: ...)"*), admin tinggal centang produk lalu klik **Simpan Penugasan**.
     - Tombol **Edit** & **Hapus** (dengan konfirmasi alert dialog).

### 4.3 Update Sidebar & Halaman Produk Existing
1. **`apps/dashboard/src/routes/dashboard/route.tsx`:**
   - Tambah item menu `{ title: 'Kategori Produk', url: '/dashboard/product-category', icon: Tags, permission: 'product.view' }` di grup `Produk`.
2. **`apps/dashboard/src/components/forms/product.form.tsx` & `product-edit.form.tsx`:**
   - Tambah dropdown **Kategori** (opsional, pilihan `Tanpa Kategori` + semua kategori tenant).
3. **`apps/dashboard/src/routes/dashboard/product/index.tsx`:**
   - Tampilkan badge kategori kecil di tiap card produk.
   - Tambah dropdown filter kategori di samping kolom pencarian produk.
4. **`apps/dashboard/src/services/product.service.ts`:**
   - Tambah tipe `category_id?: string | null` dan `category?: ProductCategory | null` pada interface `Product` & payload create/update.

---

## 5. Desain Frontend Landing Page (`apps/landingpage`)

### 5.1 Update Hook & Tipe
- **`apps/landingpage/src/hooks/use-products.ts`:**
  - Tambah interface `ProductCategory { id: string; name: string; slug: string; sort_order: number }`.
  - Tambah `category_id?: string | null` dan `category?: ProductCategory | null` pada interface `Product`.
  - Tambah hook `useProductCategories(tenantId)` memanggil `GET /public/product-categories`.

### 5.2 Update Halaman `/product` (`apps/landingpage/src/app/product/page.tsx`)
- Tambahkan state `selectedCategory` (`'ALL'` atau `category.slug`), disinkronkan dengan query `?category=...`.
- Tampilkan baris **Category Filter Pills** di bawah search bar (hanya tampil jika tenant sudah membuat minimal 1 kategori):
  - Pill pertama: **`Semua Layanan`**
  - Pill berikutnya: setiap kategori sesuai `sort_order ASC` (misal: `Streaming Video`, `AI & Produktivitas`, `Desain & Edit`)
  - Styling serasi dengan tema website:
    - Aktif: `bg-primary/10 text-primary border-primary font-bold shadow-sm`
    - Tidak aktif: `bg-background text-muted-foreground border-border hover:border-primary/40 hover:text-foreground`
- Logika filter gabungan:
  ```ts
  const filteredProducts = products?.filter((p) => {
    const matchesCategory =
      selectedCategory === 'ALL' || p.category?.slug === selectedCategory
    const matchesSearch =
      searchTerms.length === 0 ||
      searchTerms.every(
        (term) =>
          p.name.toLowerCase().includes(term) ||
          p.category?.name.toLowerCase().includes(term) ||
          p.variants?.some((v) => v.name.toLowerCase().includes(term)),
      )
    return matchesCategory && matchesSearch
  }) || []
  ```
- Card produk tetap memakai tampilan minimalis yang baru dibuat (tidak perlu menambah teks ramai di dalam card).

---

## 6. Rencana Pengujian & Verifikasi

1. **Database Migration:**
   - Jalankan migration `20261214161000_create_product_category_table.ts` di seluruh schema tenant lokal (`capital`, `paytronik`, `rojolapak`).
2. **Backend (`apps/api`):**
   - Unit/integration test CRUD kategori (`POST`, `GET`, `PATCH`, `DELETE`), validasi duplikat slug, dan `PUT /product-category/:id/products`.
   - Pastikan penghapusan kategori mengeset `product.category_id = NULL` tanpa menghapus produk.
   - `pnpm --filter @volvecapital/api exec tsc --noEmit` & `pnpm --filter @volvecapital/api test`.
3. **Dashboard (`apps/dashboard`):**
   - Buat kategori `Streaming` & `Editing` di `/dashboard/product-category`.
   - Assign `Netflix`, `Viu`, `Vidio` ke `Streaming` dan `CapCut`, `Canva` ke `Editing`.
   - Verifikasi perubahan kategori juga bekerja dari form Edit Produk di `/dashboard/product`.
   - `pnpm --filter @volvecapital/dashboard exec tsc --noEmit`.
4. **Landing Page (`apps/landingpage`):**
   - Buka `http://paytronik.localhost:3001/product`.
   - Pastikan pill filter tampil rapi (`Semua Layanan`, `Streaming`, `Editing`, dst.) dan menyaring card produk dengan benar, termasuk saat dikombinasikan dengan search bar.
   - `pnpm --filter landingpage exec tsc --noEmit` & `pnpm --filter landingpage build`.

---

## 7. Status Konfirmasi

- [x] **Relasi Produk ↔ Kategori:** Many-to-Many (1 produk bisa masuk lebih dari 1 kategori via `product_category_map`).
- [x] **Kategori Kosong di `/product`:** Disembunyikan sampai minimal memiliki 1 produk.
