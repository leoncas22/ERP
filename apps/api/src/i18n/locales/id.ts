import type { Catalog } from '../catalog.js';

/** Pesan server dalam Bahasa Indonesia (FR-L10N-01). Must mirror `en` key for key. */
export const id: Catalog = {
  errors: {
    REQUEST_ERROR: 'Permintaan tidak dapat diproses.',
    UNAUTHENTICATED: 'Silakan masuk untuk melanjutkan.',
    NOT_FOUND: 'Data yang diminta tidak ditemukan.',
    FORBIDDEN: 'Anda tidak memiliki izin untuk melakukan tindakan ini.',
    VALIDATION_FAILED: 'Beberapa isian tidak valid. Periksa kembali lalu coba lagi.',
    RATE_LIMITED: 'Terlalu banyak permintaan. Tunggu sebentar lalu coba lagi.',
    INTERNAL_ERROR: 'Terjadi kesalahan di sistem kami. Silakan coba lagi nanti.',
    SERVICE_UNAVAILABLE: 'Layanan sedang tidak tersedia. Silakan coba lagi nanti.',
    TENANT_SUSPENDED: 'Organisasi ini sedang ditangguhkan. Perubahan tidak diizinkan.',
    SUPPORT_SESSION_READ_ONLY: 'Sesi dukungan ini hanya dapat membaca.',
    CROSS_COMPANY_REFERENCE: 'Data yang dirujuk milik perusahaan lain.',
    INACTIVE_MASTER_RECORD:
      'Data yang dirujuk tidak aktif atau tidak diaktifkan untuk perusahaan ini.',
    SUPPLIER_ON_HOLD: 'Pemasok sedang ditahan.',
    INVALID_STATUS_TRANSITION: 'Tindakan ini tidak diizinkan pada status saat ini.',
    STALE_VERSION: 'Data ini telah diubah oleh pengguna lain. Muat ulang lalu coba lagi.',
    IDEMPOTENCY_KEY_REUSED: 'Kunci permintaan ini sudah dipakai untuk permintaan lain.',
    CONCURRENT_UPDATE:
      'Ada perubahan lain yang sedang berjalan. Tidak ada yang disimpan; silakan coba lagi.',
    PERIOD_LOCKED: 'Tanggal posting berada dalam periode yang dikunci.',
    FUTURE_DATED_STOCK_DOCUMENT: 'Dokumen stok tidak boleh bertanggal di masa depan.',
    VALUATION_SEQUENCE_VIOLATION:
      'Posting bertanggal mundur ini akan mendahului pergerakan barang yang sama yang lebih baru.',
    INSUFFICIENT_STOCK: 'Stok yang tersedia di gudang tidak mencukupi.',
    INSUFFICIENT_AVAILABLE_STOCK: 'Stok yang dapat digunakan tidak mencukupi.',
    NEGATIVE_VALUE_PREVENTED: 'Posting ini akan membuat nilai persediaan menjadi negatif.',
    OVER_RECEIPT: 'Jumlah yang diterima melebihi toleransi yang diizinkan.',
    REVERSAL_NOT_SAFE: 'Dokumen ini tidak dapat dibatalkan karena stok sudah keluar setelahnya.',
    OPNAME_FREEZE_ACTIVE: 'Barang atau lokasi sedang dibekukan untuk stok opname.',
    COST_REQUIRED: 'Harga pokok satuan wajib diisi untuk pergerakan ini.',
    OPENING_STOCK_EXISTS: 'Stok awal untuk barang dan gudang ini sudah diposting.',
    SOD_VIOLATION: 'Pemisahan tugas tidak mengizinkan Anda melakukan tindakan ini.',
    APPROVAL_NOT_AUTHORIZED: 'Anda tidak berwenang memutuskan persetujuan ini.',
    APPROVAL_INVALIDATED: 'Dokumen berubah setelah disetujui; persetujuan diperlukan kembali.',
    CREDIT_LIMIT_EXCEEDED: 'Batas kredit pelanggan akan terlampaui.',
    INVOICE_QTY_EXCEEDS_SHIPPED: 'Jumlah yang ditagih melebihi jumlah yang dikirim.',
    INVOICE_MISMATCH: 'Faktur pemasok tidak sesuai dengan pesanan atau penerimaan.',
    ALLOCATION_EXCEEDS_BALANCE: 'Alokasi melebihi saldo terbuka.',
    PROBABLE_DUPLICATE: 'Ini tampaknya duplikat. Konfirmasi untuk melanjutkan.',
    NOTE_EXCEEDS_SOURCE: 'Total nota melebihi nilai dokumen sumber.',
    REFUND_EXCEEDS_CREDIT: 'Pengembalian dana melebihi kredit yang tersedia.',
    VOID_NOT_ALLOWED: 'Dokumen ini tidak dapat dibatalkan karena sudah memiliki alokasi.',
    TAX_VERSION_IMMUTABLE: 'Versi pajak ini tidak dapat diubah lagi.',
    TAX_VERSION_OVERLAP: 'Versi pajak ini tumpang tindih dengan versi yang sudah ada.',
    TAX_RULE_NOT_FOUND: 'Tidak ada aturan pajak yang berlaku untuk baris ini.',
    VAT_NOT_ALLOWED_NON_PKP: 'PPN tidak dapat dikenakan oleh perusahaan yang bukan PKP.',
    IDENTIFIER_FORMAT_INVALID: 'Format nomor identitas tidak valid.',
    NPWP_NITKU_MISMATCH: 'NITKU tidak sesuai dengan NPWP.',
    BASE_CURRENCY_LOCKED: 'Mata uang dasar tidak dapat diubah lagi.',
    ITEM_ATTRIBUTE_LOCKED: 'Atribut barang ini tidak dapat diubah lagi.',
    DEACTIVATION_BLOCKED: 'Data ini tidak dapat dinonaktifkan karena masih digunakan.',
    LAST_OWNER: 'Pemilik terakhir organisasi tidak dapat dihapus.',
    SELF_ROLE_ASSIGNMENT_PROHIBITED: 'Anda tidak dapat mengubah peran atau cakupan Anda sendiri.',
    LINK_INVALID: 'Tautan ini sudah tidak berlaku.',
    MFA_REQUIRED: 'Autentikasi multifaktor diperlukan.',
    MFA_FACTOR_LOCKED: 'Faktor autentikasi terkunci. Silakan coba lagi nanti.',
    MFA_RESET_PATH_P_REQUIRED: 'Reset MFA ini memerlukan verifikasi platform.',
    MFA_SELF_RESET_FORBIDDEN: 'Anda tidak dapat mereset autentikasi multifaktor Anda sendiri.',
    RESERVATION_RELEASED: 'Reservasi stok telah dilepas.',
    IMPORT_VALIDATION_FAILED: 'Berkas impor berisi kesalahan. Tidak ada data yang diimpor.',
    AUTH_INVALID_CREDENTIALS: 'Email atau kata sandi salah.',
    MFA_CODE_INVALID: 'Kode verifikasi salah atau sudah kedaluwarsa.',
    MFA_ENROLLMENT_REQUIRED: 'Atur verifikasi dua langkah sebelum melanjutkan.',
    MFA_ALREADY_ENROLLED: 'Verifikasi dua langkah sudah diatur.',
    CSRF_REJECTED: 'Permintaan diblokir karena tidak berasal dari aplikasi ini.',
    TENANT_SELECTION_REQUIRED: 'Pilih organisasi untuk melanjutkan.',
  },
  validation: {
    required: 'Isian ini wajib diisi.',
    invalid_type: 'Jenis nilai tidak sesuai.',
    invalid_format: 'Format nilai tidak valid.',
    invalid_value: 'Nilai tidak termasuk pilihan yang diizinkan.',
    too_small: 'Nilai terlalu kecil atau terlalu pendek.',
    too_big: 'Nilai terlalu besar atau terlalu panjang.',
    unrecognized_keys: 'Permintaan berisi isian yang tidak diizinkan.',
    not_multiple_of: 'Nilai memiliki terlalu banyak angka desimal.',
    invalid: 'Nilai tidak valid.',
    password_too_short: 'Gunakan minimal 15 karakter.',
    password_too_long: 'Gunakan maksimal 128 karakter.',
    password_compromised: 'Kata sandi ini terlalu umum atau mudah ditebak. Pilih yang lain.',
    password_contains_email: 'Kata sandi tidak boleh memuat nama email Anda.',
    password_unchanged: 'Kata sandi baru harus berbeda dari kata sandi saat ini.',
    scope_not_allowed: 'Peran ini tidak dapat diberikan pada tingkat cakupan tersebut.',
    duplicate: 'Nilai ini sudah digunakan di sini.',
    parent_inactive: 'Unit induknya nonaktif.',
    npwp_required: 'Isi NPWP perusahaan terlebih dahulu.',
    active_children: 'Masih ada unit aktif di bawahnya.',
    last_active_branch: 'Perusahaan harus memiliki minimal satu cabang aktif.',
    in_use: 'Masih ada cabang aktif yang terhubung.',
    npwp_mismatch:
      '16 digit pertama setiap NITKU harus NPWP perusahaan. Nilai ini melanggar aturan itu.',
    head_office_tax_location:
      'Lokasi pajak kantor pusat wajib ada selama perusahaan memiliki NPWP.',
    already_member: 'Orang ini sudah menjadi pengguna organisasi.',
    already_invited:
      'Sudah ada undangan terbuka untuk alamat ini. Kirim ulang atau batalkan undangan itu.',
    mismatch: 'Tidak cocok. Ketik persis seperti yang ditampilkan.',
    unchanged: 'Nilai baru sama dengan nilai saat ini.',
    unknown_account: 'Tidak ada akun dengan alamat ini.',
    operator_address: 'Alamat ini milik operator platform. Gunakan alamat lain.',
    range_too_long: 'Pilih rentang paling lama 366 hari.',
  },
  /** Emails (FR-NOTIF-01, FR-NOTIF-06, FR-IAM-03, FR-IAM-09). */
  mail: {
    footer: 'Pesan ini dikirim otomatis oleh STOCKWISE. Balasan tidak dibaca.',
    invitation: {
      subject: 'Undangan bergabung dengan {{tenant}} di STOCKWISE',
      intro: '{{inviter}} mengundang Anda bergabung dengan {{tenant}} di STOCKWISE.',
      button: 'Terima undangan',
      expiry: 'Tautan ini hanya berlaku sekali dan kedaluwarsa pada {{expires}}.',
      ignore:
        'Jika Anda tidak menantikan undangan ini, abaikan email ini. Jangan teruskan tautannya.',
    },
    privilegedRole: {
      title: 'Peran administrator berubah di {{tenant}}',
      added: '{{subject}} kini memiliki peran {{role}} di {{tenant}}.',
      removed: '{{subject}} tidak lagi memiliki peran {{role}} di {{tenant}}.',
      advice:
        'Anda menerima email ini karena Anda adalah Pemilik. Jika perubahan ini tidak Anda duga, periksa di halaman Pengguna.',
    },
    ownRole: {
      title: 'Peran Anda di {{tenant}} berubah',
      added: 'Anda kini memiliki peran {{role}} di {{tenant}}.',
      removed: 'Anda tidak lagi memiliki peran {{role}} di {{tenant}}.',
      advice: 'Jika perubahan ini tidak Anda duga, hubungi Pemilik {{tenant}}.',
    },
    passwordReset: {
      subject: 'Atur ulang kata sandi STOCKWISE Anda',
      intro:
        'Seseorang meminta pengaturan ulang kata sandi akun STOCKWISE Anda. Buat kata sandi baru melalui tautan di bawah ini.',
      button: 'Buat kata sandi baru',
      expiry:
        'Tautan ini hanya berlaku sekali dan kedaluwarsa pada {{expires}}. Jika Anda meminta lebih dari sekali, hanya tautan di email terbaru yang berlaku.',
      secondFactor:
        'Jika Anda memakai verifikasi dua langkah, kodenya tetap diperlukan saat Anda masuk berikutnya.',
      ignore:
        'Jika Anda tidak meminta ini, abaikan email ini: kata sandi Anda tidak berubah. Jangan teruskan tautannya.',
    },
    security: {
      advice:
        'Jika ini bukan Anda, segera buat kata sandi baru melalui "Lupa kata sandi?" di halaman masuk, dan beri tahu Pemilik organisasi Anda.',
      password_changed: {
        title: 'Kata sandi Anda diubah',
        text: 'Kata sandi akun STOCKWISE Anda diubah pada {{at}}. Semua perangkat lain telah dikeluarkan.',
      },
      password_reset: {
        title: 'Kata sandi Anda diatur ulang',
        text: 'Kata sandi baru dibuat untuk akun STOCKWISE Anda pada {{at}}, melalui tautan yang dikirim lewat email. Semua perangkat telah dikeluarkan.',
      },
      factor_enrolled: {
        title: 'Verifikasi dua langkah aktif',
        text: 'Aplikasi autentikator dihubungkan ke akun STOCKWISE Anda pada {{at}}. Kodenya diperlukan setiap kali Anda masuk.',
      },
      factor_replaced: {
        title: 'Aplikasi autentikator Anda diganti',
        text: 'Aplikasi autentikator baru dihubungkan ke akun STOCKWISE Anda pada {{at}}. Aplikasi dan kode pemulihan sebelumnya tidak berlaku lagi.',
      },
      recovery_used: {
        title: 'Kode pemulihan digunakan',
        text: 'Kode pemulihan digunakan untuk masuk ke akun STOCKWISE Anda pada {{at}}. Kode itu tidak berlaku lagi, dan aplikasi autentikator harus diatur ulang sebelum data apa pun ditampilkan.',
      },
      recovery_renewed: {
        title: 'Kode pemulihan baru dibuat',
        text: 'Kode pemulihan baru dibuat untuk akun STOCKWISE Anda pada {{at}}. Kode sebelumnya tidak berlaku lagi.',
      },
      recovery_locked: {
        title: 'Terlalu banyak kode pemulihan yang salah',
        text: 'Seseorang yang mengetahui kata sandi Anda memasukkan terlalu banyak kode pemulihan yang salah untuk akun STOCKWISE Anda. Sejak {{at}}, kode pemulihan ditolak hingga satu jam.',
      },
      email_changed: {
        title: 'Alamat email akun Anda diganti',
        text: 'Dukungan STOCKWISE mengganti alamat masuk akun Anda pada {{at}}. Ini alamat yang baru: gunakan alamat ini mulai sekarang. Semua perangkat telah dikeluarkan.',
      },
      former_changed:
        'Dukungan STOCKWISE mengganti alamat masuk akun Anda pada {{at}}. Alamat ini tidak dapat dipakai lagi untuk masuk atau mengatur ulang kata sandi. Semua perangkat telah dikeluarkan.',
      former_reason:
        'Anda menerima salinan ini karena alamat ini belum lama ini masih milik akun tersebut.',
      former_advice:
        'Jika Anda tidak meminta penggantian alamat, segera beri tahu Pemilik organisasi Anda dan dukungan STOCKWISE.',
    },
    tenantStatus: {
      suspended: {
        title: '{{tenant}} ditangguhkan',
        text: 'Dukungan STOCKWISE menangguhkan {{tenant}} pada {{at}}. Semua orang masih dapat masuk dan membaca data, tetapi tidak ada yang dapat diubah.',
        advice:
          'Anda menerima email ini karena Anda adalah Pemilik. Hubungi dukungan STOCKWISE jika ada pertanyaan.',
      },
      reactivated: {
        title: '{{tenant}} aktif kembali',
        text: 'Dukungan STOCKWISE mengaktifkan kembali {{tenant}} pada {{at}}. Semua fungsi berjalan kembali.',
        advice:
          'Anda menerima email ini karena Anda adalah Pemilik. Hubungi dukungan STOCKWISE jika ada pertanyaan.',
      },
    },
    memberSecurity: {
      title: 'Pemberitahuan keamanan tentang pengguna {{tenant}}',
      password_changed: 'Kata sandi {{subject}} ({{email}}) diubah pada {{at}}.',
      password_reset:
        'Kata sandi {{subject}} ({{email}}) diatur ulang pada {{at}} melalui tautan yang dikirim ke alamat emailnya.',
      factor_replaced: '{{subject}} ({{email}}) mengatur aplikasi autentikator baru pada {{at}}.',
      recovery_used: '{{subject}} ({{email}}) masuk dengan kode pemulihan pada {{at}}.',
      recovery_locked:
        'Terlalu banyak kode pemulihan yang salah dimasukkan untuk {{subject}} ({{email}}). Sejak {{at}}, kode pemulihan akun ini ditolak hingga satu jam.',
      email_changed:
        'Dukungan STOCKWISE mengganti alamat masuk {{subject}} menjadi {{email}} pada {{at}}.',
      advice:
        'Anda menerima email ini karena Anda adalah Pemilik {{tenant}}. Jika ini tidak Anda duga, hubungi orang tersebut. Anda dapat menonaktifkan aksesnya di halaman Pengguna.',
    },
  },
  /** Predefined role names (05 §2; 10 §3.5, API-05). */
  roles: {
    TO: 'Pemilik Organisasi',
    TA: 'Administrator Organisasi',
    CM: 'Manajer Perusahaan',
    PUR: 'Staf Pembelian',
    WH: 'Staf Gudang',
    SAL: 'Staf Penjualan',
    FIN: 'Staf Keuangan',
    AUD: 'Auditor (hanya baca)',
    AUDX: 'Auditor dengan Ekspor',
  },
};
