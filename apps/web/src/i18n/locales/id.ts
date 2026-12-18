import type { Catalog } from '../catalog';

/** Teks antarmuka dalam Bahasa Indonesia (FR-L10N-01). Must mirror `en` key for key. */
export const id: Catalog = {
  app: {
    skipToContent: 'Langsung ke konten',
    menu: 'Menu',
    close: 'Tutup',
    primaryNavigation: 'Utama',
    mainNavigation: 'Navigasi utama',
    laterPhases: 'Fase berikutnya',
    footer: 'v{{version}} · Fondasi (P0.3)',
  },
  nav: {
    systemStatus: 'Status sistem',
    inventory: 'Persediaan',
    purchasing: 'Pembelian',
    sales: 'Penjualan',
    reports: 'Laporan',
  },
  language: {
    label: 'Bahasa',
    en: 'English',
    id: 'Bahasa Indonesia',
  },
  status: {
    title: 'Status sistem',
    subtitle: 'Konektivitas aplikasi web, API, dan basis data STOCKWISE.',
    notice: 'Versi fondasi. Fitur masuk, tenant, dan modul bisnis belum tersedia.',
    checksHeading: 'Pemeriksaan layanan',
    refresh: 'Muat ulang',
    checking: 'Memeriksa…',
    checkingServices: 'Memeriksa layanan…',
    lastChecked: 'Terakhir diperiksa {{time}}',
    companyContext: 'Tanggal dan angka mengikuti lokal perusahaan ({{locale}}, {{timeZone}}).',
    unavailable: 'Tidak tersedia',
    api: 'API',
    database: 'Basis data',
    operational: 'Beroperasi',
    connected: 'Terhubung',
    version: 'Versi',
    uptime: 'Waktu aktif',
    responseTime: 'Waktu respons',
    milliseconds: '{{value}} md',
  },
  duration: {
    d: '{{value}} hr',
    h: '{{value}} j',
    m: '{{value}} mnt',
    s: '{{value}} dtk',
  },
};
