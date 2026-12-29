# HRIS Modern (v2)

Sistem Human Resource Information System (HRIS) modern yang dibangun sebagai peningkatan dari Google Apps Script (GAS) ke platform yang lebih terukur, cepat, dan 100% gratis.

## Tech Stack
- **Frontend & Backend**: Next.js (App Router)
- **Styling**: Tailwind CSS
- **Database & Auth**: Supabase (PostgreSQL)
- **Hosting**: Vercel

## Fitur Utama
- **Progressive Web App (PWA)**: Dapat di-install di smartphone (Android & iOS) dan desktop (Chrome/Edge) layaknya aplikasi native, mendukung mode offline dengan halaman fallback, caching aset otomatis, dan notifikasi instalasi.
- **Sistem Autentikasi**: Login aman dengan Supabase Auth.
- **Dashboard Karyawan**: Check-In dan Check-Out (Absensi) dengan verifikasi selfie dan GPS.
- **Dashboard Admin**: Pengelolaan data karyawan, lembur, kasbon, dan slip gaji (Payroll).

## Cara Menjalankan Secara Lokal

1. Clone repositori ini.
2. Masuk ke folder proyek: `cd next-hris`
3. Install dependencies: `npm install`
4. Buat file `.env.local` dan tambahkan kredensial Supabase Anda:
   ```env
   NEXT_PUBLIC_SUPABASE_URL=url_anda_disini
   NEXT_PUBLIC_SUPABASE_ANON_KEY=anon_key_anda_disini
   ```
5. Jalankan server lokal: `npm run dev`
6. Buka [http://localhost:3000](http://localhost:3000)

## Pengujian
Jalankan `npm test` dari folder `next-hris` untuk menguji logika absensi dan notifikasi tanpa koneksi database.

## Ekspor Laporan Absensi
CSV menggunakan jam masuk dan pulang dalam format `hh:mm:ss` (24 jam, WIB), tanpa label zona waktu. Kolom `Durasi (Menit)` berisi total menit penuh antara masuk dan pulang; kosong jika salah satu waktu tidak tersedia.

## Skema Database
Silakan eksekusi perintah SQL yang terdapat pada `supabase_schema.sql` di SQL Editor pada proyek Supabase Anda.

## Skrip Migrasi
Terdapat skrip `scripts/migrate.js` yang digunakan untuk memigrasi data `users.csv` dari sistem Google Sheets lama ke Supabase secara otomatis.
