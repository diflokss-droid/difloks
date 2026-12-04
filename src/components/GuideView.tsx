import React from 'react';

export const GuideView: React.FC = () => {
  return (
    <div className="bg-[#11171D] border border-slate-800 rounded-lg p-6 flex flex-col gap-6">
      <div className="border-b border-slate-800 pb-4">
        <h2 className="text-lg font-semibold text-white">
          Cara Pakai &amp; Prinsip Kerja Analisa ANGINE
        </h2>
        <p className="text-xs text-slate-400 mt-1">
          Disusun khusus untuk disiplin analisa bola &amp; parlay — analisa only, bukan asal tebak.
        </p>
      </div>

      <ol className="space-y-4 text-sm text-slate-300 list-decimal pl-5">
        <li>
          <strong className="text-white">Uji &amp; Simpan 2 API di Menu Setting / API:</strong>{' '}
          Pastikan URL Worker 1 (API-Football / football-data.org) dan Worker 2 (The Odds API)
          sudah terpasang. Gunakan tombol <em>Tes Koneksi</em> untuk memastikan Worker mengembalikan
          JSON valid. Jika Worker Anda belum beres, salin template kode Worker di halaman Setting.
        </li>
        <li>
          <strong className="text-white">Tarik Jadwal &amp; Pasangkan Bursa Odds:</strong>{' '}
          Di halaman <em>Semua Match</em>, pilih tanggal lalu klik <em>Tarik Jadwal Match</em> dan{' '}
          <em>Pasangkan Odds API</em>. Sistem otomatis menyimpan cache selama 30 menit agar kuota
          API tidak terkuras. Gunakan mode <em>Tempel JSON</em> kapan saja sebagai jalur cadangan.
        </li>
        <li>
          <strong className="text-white">Bedah Match Pakai Parameter ANGINE:</strong>{' '}
          Klik tombol <em>Bedah</em> pada pertandingan yang ingin dianalisa. Catat Pemain OUT per
          peran (Kiper, Bek Pilar, Gelandang, Striker), tentukan posisi X Bursa (<em>Ngepur</em>,{' '}
          <em>Nahan</em>, atau <em>Jebak</em>), isi Pompa dan Kamar Gol, serta tuliskan{' '}
          <strong>Alasan Analisa</strong> secara wajib. Data yang belum rilis biarkan kosong/kuning.
        </li>
        <li>
          <strong className="text-white">Susun &amp; Uji Risiko di Slip Parlay:</strong>{' '}
          Tambahkan 2–4 match teruji ke <em>Slip Parlay</em>. Periksa total odds perkalian,
          peringatan jika ada leg bertanda <em>Jebak</em> atau data kuning yang belum lengkap, lalu
          arsipkan tiket parlay untuk dipantau sampai FT.
        </li>
        <li>
          <strong className="text-white">Evaluasi FT &amp; Arsipkan History:</strong>{' '}
          Setelah pertandingan selesai (Full Time), isi skor akhir dan hasil pick (Menang Penuh,
          Menang Setengah, Void, Kalah Setengah, Kalah Penuh) di <em>Hasil Analisa Kita</em> lalu
          arsipkan ke <em>History</em>. History tidak dihapus, hanya diarsipkan dan dapat diekspor
          sebagai file backup JSON.
        </li>
      </ol>
    </div>
  );
};
