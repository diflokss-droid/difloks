import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  RefreshCw,
  Save,
  XCircle,
} from 'lucide-react';
import type {
  ApiSettings,
  DataCenterSnapshot,
  FootballProvider,
  ProxyDiagnosticResult,
} from '../types/bola';

interface SettingsViewProps {
  settings: ApiSettings;
  onSaveSettings: (next: ApiSettings) => void;
  selectedDate: string;
  onNotify: (msg: string, tone?: 'info' | 'success' | 'error') => void;
}

const SPORT_OPTIONS = [
  { value: 'soccer_epl', label: 'Premier League (soccer_epl)' },
  { value: 'soccer_spain_la_liga', label: 'La Liga (soccer_spain_la_liga)' },
  { value: 'soccer_italy_serie_a', label: 'Serie A (soccer_italy_serie_a)' },
  { value: 'soccer_germany_bundesliga', label: 'Bundesliga (soccer_germany_bundesliga)' },
  { value: 'soccer_france_ligue_one', label: 'Ligue 1 (soccer_france_ligue_one)' },
  { value: 'soccer_uefa_champs_league', label: 'Champions League (soccer_uefa_champs_league)' },
  { value: 'soccer_uefa_europa_league', label: 'Europa League (soccer_uefa_europa_league)' },
  { value: 'upcoming', label: 'Semua Liga Terdekat (upcoming)' },
];

const WORKER_1_TEMPLATE = `export default {
  async fetch(request, env) {
    const corsHeaders = {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
      'Content-Type': 'application/json; charset=utf-8',
    };
    if (request.method === 'OPTIONS') {
      return new Response(null, { headers: corsHeaders });
    }

    const url = new URL(request.url);
    const path = url.pathname === '/' ? '/matches' : url.pathname;

    // Mode football-data.org (Secret: FD_TOKEN)
    if (env.FD_TOKEN) {
      const upstream = 'https://api.football-data.org/v4' + path + url.search;
      const res = await fetch(upstream, {
        headers: { 'X-Auth-Token': env.FD_TOKEN }
      });
      const body = await res.text();
      return new Response(body, { status: res.status, headers: corsHeaders });
    }

    // Mode API-Football (Secret: API_KEY)
    if (env.API_KEY) {
      const upstream = 'https://v3.football.api-sports.io' + path + url.search;
      const res = await fetch(upstream, {
        headers: { 'x-apisports-key': env.API_KEY }
      });
      const body = await res.text();
      return new Response(body, { status: res.status, headers: corsHeaders });
    }

    return new Response(
      JSON.stringify({ error: 'Secret FD_TOKEN atau API_KEY belum dipasang di Cloudflare Worker.' }),
      { status: 500, headers: corsHeaders }
    );
  }
};`;

const WORKER_2_TEMPLATE = `export default {
  async fetch(request, env) {
    const corsHeaders = {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
      'Content-Type': 'application/json; charset=utf-8',
    };
    if (request.method === 'OPTIONS') {
      return new Response(null, { headers: corsHeaders });
    }
    if (!env.ODDS_API_KEY) {
      return new Response(
        JSON.stringify({ error: 'Secret ODDS_API_KEY belum dipasang di Cloudflare Worker.' }),
        { status: 500, headers: corsHeaders }
      );
    }

    const url = new URL(request.url);
    let path = url.pathname;
    if (path === '/' || path === '') {
      const sport = url.searchParams.get('sport') || 'soccer_epl';
      path = '/v4/sports/' + sport + '/odds';
    } else if (!path.startsWith('/v4/')) {
      path = '/v4' + (path.startsWith('/') ? path : '/' + path);
    }

    const upstream = new URL('https://api.the-odds-api.com' + path);
    url.searchParams.forEach((v, k) => {
      if (k !== 'sport' && k !== 'apiKey') upstream.searchParams.set(k, v);
    });
    if (!upstream.searchParams.has('regions')) upstream.searchParams.set('regions', 'eu,uk');
    if (!upstream.searchParams.has('markets')) upstream.searchParams.set('markets', 'h2h,spreads,totals');
    if (!upstream.searchParams.has('oddsFormat')) upstream.searchParams.set('oddsFormat', 'decimal');
    upstream.searchParams.set('apiKey', env.ODDS_API_KEY);

    const res = await fetch(upstream.toString());
    const body = await res.text();
    const outHeaders = new Headers(corsHeaders);
    const rem = res.headers.get('x-requests-remaining');
    const used = res.headers.get('x-requests-used');
    if (rem) outHeaders.set('x-requests-remaining', rem);
    if (used) outHeaders.set('x-requests-used', used);

    return new Response(body, { status: res.status, headers: outHeaders });
  }
};`;

const WORKER_CRON_TEMPLATE = `// Pasang KV Namespace binding bernama ODDS_KV + Cron Trigger "*/25 * * * *"
export default {
  async scheduled(_event, env, ctx) {
    const sports = ['soccer_epl', 'soccer_spain_la_liga', 'soccer_italy_serie_a'];
    ctx.waitUntil((async () => {
      for (const sport of sports) {
        const res = await fetch(\`https://api.the-odds-api.com/v4/sports/\${sport}/odds?regions=eu,uk&markets=h2h,spreads,totals&oddsFormat=decimal&apiKey=\${env.ODDS_API_KEY}\`);
        if (!res.ok) continue;
        const events = await res.json();
        const now = new Date().toISOString();
        for (const ev of events) {
          const key = 'hist:' + ev.id;
          const prev = await env.ODDS_KV.get(key, { type: 'json' });
          const snap = { capturedAt: now, bookmakers: ev.bookmakers?.[0] || null };
          const next = prev ? { ...prev, latest: snap, count: (prev.count || 1) + 1 } : { opening: snap, latest: snap, count: 1 };
          await env.ODDS_KV.put(key, JSON.stringify(next), { expirationTtl: 60 * 60 * 72 });
        }
      }
    })());
  }
};`;

export const SettingsView: React.FC<SettingsViewProps> = ({
  settings,
  onSaveSettings,
  selectedDate,
  onNotify,
}) => {
  const [form, setForm] = useState<ApiSettings>(settings);
  const [testingFb, setTestingFb] = useState(false);
  const [testingOd, setTestingOd] = useState(false);
  const [testingSm, setTestingSm] = useState(false);
  const [testingBsd, setTestingBsd] = useState(false);
  const [diagFb, setDiagFb] = useState<ProxyDiagnosticResult | null>(null);
  const [diagOd, setDiagOd] = useState<ProxyDiagnosticResult | null>(null);
  const [diagSm, setDiagSm] = useState<ProxyDiagnosticResult | null>(null);
  const [diagBsd, setDiagBsd] = useState<ProxyDiagnosticResult | null>(null);
  const [showTemplates, setShowTemplates] = useState(false);
  const [dataCenter, setDataCenter] = useState<DataCenterSnapshot | null>(null);
  const [loadingDc, setLoadingDc] = useState(false);

  const loadDataCenter = useCallback(async () => {
    setLoadingDc(true);
    try {
      const res = await fetch('/api/data-center');
      const json = await res.json();
      if (res.ok && json.ok && json.dataCenter) {
        setDataCenter(json.dataCenter as DataCenterSnapshot);
      }
    } catch {
      // silent
    } finally {
      setLoadingDc(false);
    }
  }, []);

  useEffect(() => {
    void loadDataCenter();
  }, [loadDataCenter]);

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    onSaveSettings({
      ...form,
      footballWorkerUrl: form.footballWorkerUrl.trim().replace(/\/+$/, ''),
      apiFootballWorkerUrl: form.apiFootballWorkerUrl.trim().replace(/\/+$/, ''),
      oddsWorkerUrl: form.oddsWorkerUrl.trim().replace(/\/+$/, ''),
      sportmonksWorkerUrl: (form.sportmonksWorkerUrl || '').trim().replace(/\/+$/, ''),
      bsdWorkerUrl: (form.bsdWorkerUrl || '').trim().replace(/\/+$/, ''),
    });
    onNotify('Pengaturan API Worker 1–5 tersimpan.', 'success');
  };

  const runDiagnostic = async (target: 'football' | 'odds' | 'sportmonks' | 'bsd') => {
    if (target === 'football') setTestingFb(true);
    else if (target === 'odds') setTestingOd(true);
    else if (target === 'sportmonks') setTestingSm(true);
    else setTestingBsd(true);

    try {
      const payload =
        target === 'football'
          ? {
              type: 'football',
              workerUrl: form.footballWorkerUrl,
              provider: form.footballProvider,
              customPath: form.footballCustomPath,
              date: selectedDate,
            }
          : target === 'odds'
            ? {
                type: 'odds',
                workerUrl: form.oddsWorkerUrl,
                sportKey: form.oddsSportKey,
                regions: form.oddsRegions,
                markets: form.oddsMarkets,
                pathMode: form.oddsPathMode,
              }
            : target === 'sportmonks'
              ? {
                  type: 'sportmonks',
                  workerUrl: form.sportmonksWorkerUrl || '',
                  date: selectedDate,
                }
              : {
                  type: 'bsd',
                  workerUrl: form.bsdWorkerUrl || '',
                  date: selectedDate,
                };

      const res = await fetch('/api/proxy/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const result: ProxyDiagnosticResult = await res.json();
      if (target === 'football') setDiagFb(result);
      else if (target === 'odds') setDiagOd(result);
      else if (target === 'sportmonks') setDiagSm(result);
      else setDiagBsd(result);
    } catch (err: unknown) {
      const fail: ProxyDiagnosticResult = {
        ok: false,
        targetUrl: '',
        status: 0,
        latencyMs: 0,
        contentType: 'none',
        detectedFormat: 'Error',
        quota: {},
        samplePreview: '',
        errorMessage: err instanceof Error ? err.message : 'Gagal menghubungi server proxy.',
      };
      if (target === 'football') setDiagFb(fail);
      else if (target === 'odds') setDiagOd(fail);
      else if (target === 'sportmonks') setDiagSm(fail);
      else setDiagBsd(fail);
    } finally {
      if (target === 'football') setTestingFb(false);
      else if (target === 'odds') setTestingOd(false);
      else if (target === 'sportmonks') setTestingSm(false);
      else setTestingBsd(false);
    }
  };

  const copyCode = async (code: string, label: string) => {
    try {
      await navigator.clipboard.writeText(code);
      onNotify(`Template ${label} berhasil disalin.`, 'success');
    } catch {
      onNotify('Gagal menyalin otomatis. Silakan blok dan salin manual.', 'error');
    }
  };

  const renderDiagnosticBox = (diag: ProxyDiagnosticResult | null) => {
    if (!diag) return null;
    return (
      <div
        className={`mt-3 rounded-md border p-3.5 text-xs flex flex-col gap-2 ${
          diag.ok
            ? 'bg-emerald-950/30 border-emerald-800/60 text-emerald-100'
            : 'bg-red-950/30 border-red-800/60 text-red-100'
        }`}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 font-semibold">
            {diag.ok ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
            ) : (
              <XCircle className="w-4 h-4 text-red-400 shrink-0" />
            )}
            <span>
              {diag.ok ? 'Koneksi API Berhasil' : 'Koneksi API Bermasalah'} · HTTP{' '}
              <span className="font-mono-tabular">{diag.status || 'ERR'}</span>
            </span>
          </div>
          <span className="font-mono-tabular text-slate-300">{diag.latencyMs} ms</span>
        </div>

        {diag.targetUrl && (
          <div className="font-mono text-[11px] text-slate-300 break-all">
            Endpoint diuji: {diag.targetUrl}
          </div>
        )}

        <div className="flex flex-wrap gap-x-4 gap-y-1 text-slate-300">
          <span>Format: {diag.detectedFormat}</span>
          {diag.quota?.remaining && (
            <span className="font-mono-tabular">Sisa kuota: {diag.quota.remaining}</span>
          )}
        </div>

        {diag.errorMessage && (
          <div className="text-red-300 font-medium">{diag.errorMessage}</div>
        )}
        {diag.hint && (
          <div className="text-amber-200 bg-amber-950/40 border border-amber-800/50 rounded px-2.5 py-1.5">
            Solusi: {diag.hint}
          </div>
        )}
        {diag.samplePreview && (
          <pre className="bg-[#090D11] border border-slate-800 rounded p-2.5 overflow-x-auto text-[11px] font-mono text-slate-300 max-h-36">
            {diag.samplePreview}
          </pre>
        )}
      </div>
    );
  };

  return (
    <form onSubmit={handleSave} className="flex flex-col gap-6">
      <div className="bg-amber-950/30 border border-amber-800/50 rounded-lg p-4 text-xs text-amber-200 leading-relaxed">
        <strong className="text-amber-300">Aturan Kuota &amp; Keamanan:</strong> API Key/Token
        tidak pernah disimpan di browser atau dikirim dari UI—simpan tetap di Cloudflare Worker
        Secrets (<code className="text-white">FD_TOKEN</code>,{' '}
        <code className="text-white">API_KEY</code>,{' '}
        <code className="text-white">ODDS_API_KEY</code>,{' '}
        <code className="text-white">SPORTMONKS_API_KEY</code>,{' '}
        <code className="text-white">BSD_API_KEY</code>). Aplikasi ini mem-proxy lewat server
        agar bebas error CORS dan men-cache tarikan tanggal+liga yang sama serta memanggil Worker
        cadangan hanya saat data utama kosong.
      </div>

      <div className="bg-[#11171D] border border-slate-800 rounded-lg p-5 flex flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-800">
          <div>
            <h3 className="text-base font-semibold text-[#D4AF37]">
              Section 1 · API-Football / football-data.org
            </h3>
            <p className="text-xs text-slate-400 mt-0.5">
              Untuk jadwal pertandingan, skor FT, status match, lineup, dan data tim.
            </p>
          </div>
          <button
            type="button"
            onClick={() => runDiagnostic('football')}
            disabled={testingFb}
            className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold rounded-md bg-slate-800 hover:bg-slate-700 text-white border border-slate-700 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
          >
            <Activity className={`w-3.5 h-3.5 ${testingFb ? 'animate-spin' : ''}`} />
            {testingFb ? 'Menguji...' : 'Tes Koneksi API 1'}
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1.5">
              URL Proxy Cloudflare Worker 1
            </label>
            <input
              type="url"
              value={form.footballWorkerUrl}
              onChange={(e) => setForm({ ...form, footballWorkerUrl: e.target.value })}
              placeholder="https://proud-queen-302d.diflokss.workers.dev"
              className="w-full px-3 py-2 text-sm font-mono bg-[#090D11] border border-slate-800 rounded-md text-slate-100 focus:outline-none focus:border-[#D4AF37]"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1.5">
              Format Upstream Worker 1
            </label>
            <select
              value={form.footballProvider}
              onChange={(e) =>
                setForm({ ...form, footballProvider: e.target.value as FootballProvider })
              }
              className="w-full px-3 py-2 text-sm bg-[#090D11] border border-slate-800 rounded-md text-slate-100 focus:outline-none focus:border-[#D4AF37]"
            >
              <option value="football-data">football-data.org (/matches?dateFrom=...)</option>
              <option value="api-football">API-Football v3 (/fixtures?date=...)</option>
            </select>
            <p className="text-[11px] text-slate-400 mt-1">
              Pakai <code className="text-slate-200">football-data.org</code> untuk{' '}
              <code className="text-slate-300">proud-queen-302d</code>, atau{' '}
              <code className="text-slate-200">API-Football v3</code> untuk{' '}
              <code className="text-slate-300">solitary-sea-9b9g</code>.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1.5">
              Worker Pelengkap H-1j (API-Football: Lineup, Cedera, H2H, xG &amp; Corner/Kartu)
            </label>
            <input
              type="url"
              value={form.apiFootballWorkerUrl}
              onChange={(e) => setForm({ ...form, apiFootballWorkerUrl: e.target.value })}
              placeholder="https://solitary-sea-9b9g.diflokss.workers.dev"
              className="w-full px-3 py-2 text-sm font-mono bg-[#090D11] border border-slate-800 rounded-md text-slate-100 focus:outline-none focus:border-[#D4AF37]"
            />
            <p className="text-[11px] text-slate-400 mt-1">
              Dipakai otomatis saat menarik Lineup Resmi H-1 jam, daftar cedera/OUT, H2H, &amp; statistik xG/Corner/Kartu (hemat kuota 100/hari).
            </p>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1.5">
              Path Kustom Worker 1 (Opsional — isi hanya jika memakai route khusus)
            </label>
            <input
              type="text"
              value={form.footballCustomPath}
              onChange={(e) => setForm({ ...form, footballCustomPath: e.target.value })}
              placeholder="Kosongkan untuk standar, atau: /matches?dateFrom={date}&dateTo={date}"
              className="w-full px-3 py-2 text-xs font-mono bg-[#090D11] border border-slate-800 rounded-md text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-[#D4AF37]"
            />
          </div>
        </div>

        {renderDiagnosticBox(diagFb)}
      </div>

      <div className="bg-[#11171D] border border-slate-800 rounded-lg p-5 flex flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-800">
          <div>
            <h3 className="text-base font-semibold text-[#D4AF37]">
              Section 2 · The Odds API
            </h3>
            <p className="text-xs text-slate-400 mt-0.5">
              Patokan bursa resmi: 1X2, Asian Handicap (Spreads), Over/Under (Totals), dan perbandingan Odds.
            </p>
          </div>
          <button
            type="button"
            onClick={() => runDiagnostic('odds')}
            disabled={testingOd}
            className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold rounded-md bg-slate-800 hover:bg-slate-700 text-white border border-slate-700 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
          >
            <Activity className={`w-3.5 h-3.5 ${testingOd ? 'animate-spin' : ''}`} />
            {testingOd ? 'Menguji...' : 'Tes Koneksi API 2'}
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1.5">
              URL Proxy Cloudflare Worker 2
            </label>
            <input
              type="url"
              value={form.oddsWorkerUrl}
              onChange={(e) => setForm({ ...form, oddsWorkerUrl: e.target.value })}
              placeholder="https://calm-king-e985.diflokss.workers.dev"
              className="w-full px-3 py-2 text-sm font-mono bg-[#090D11] border border-slate-800 rounded-md text-slate-100 focus:outline-none focus:border-[#D4AF37]"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1.5">
              Liga Target (Sport Key)
            </label>
            <select
              value={form.oddsSportKey}
              onChange={(e) => setForm({ ...form, oddsSportKey: e.target.value })}
              className="w-full px-3 py-2 text-sm bg-[#090D11] border border-slate-800 rounded-md text-slate-100 focus:outline-none focus:border-[#D4AF37]"
            >
              {SPORT_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1.5">
              Mode Path Worker 2
            </label>
            <select
              value={form.oddsPathMode}
              onChange={(e) => setForm({ ...form, oddsPathMode: e.target.value as any })}
              className="w-full px-3 py-2 text-sm bg-[#090D11] border border-slate-800 rounded-md text-slate-100 focus:outline-none focus:border-[#D4AF37]"
            >
              <option value="auto">Auto Deteksi (/sports/... lalu /v4/sports/...)</option>
              <option value="sports_odds">/sports/&#123;sport&#125;/odds</option>
              <option value="v4_sports_odds">/v4/sports/&#123;sport&#125;/odds</option>
              <option value="root">Root (/?sport=&#123;sport&#125;)</option>
            </select>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">
                Regions
              </label>
              <input
                type="text"
                value={form.oddsRegions}
                onChange={(e) => setForm({ ...form, oddsRegions: e.target.value })}
                placeholder="eu,uk"
                className="w-full px-3 py-2 text-sm font-mono bg-[#090D11] border border-slate-800 rounded-md text-slate-100 focus:outline-none focus:border-[#D4AF37]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">
                Markets
              </label>
              <input
                type="text"
                value={form.oddsMarkets}
                onChange={(e) => setForm({ ...form, oddsMarkets: e.target.value })}
                placeholder="h2h,spreads,totals"
                className="w-full px-3 py-2 text-sm font-mono bg-[#090D11] border border-slate-800 rounded-md text-slate-100 focus:outline-none focus:border-[#D4AF37]"
              />
            </div>
          </div>
        </div>

        {renderDiagnosticBox(diagOd)}
      </div>

      {/* Section 3 · Worker 4 (Sportmonks V2) & Worker 5 (BSD V3) Cadangan */}
      <div className="bg-[#11171D] border border-slate-800 rounded-lg p-5 flex flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-800">
          <div>
            <h3 className="text-base font-semibold text-[#D4AF37]">
              Section 3 · Worker 4 (Sportmonks V2) &amp; Worker 5 (BSD V3) Cadangan
            </h3>
            <p className="text-xs text-slate-400 mt-0.5">
              Worker 4 untuk cadangan Lineup/Standings (5 endpoint aman; tanpa /xg, /injuries, /odds). Worker 5 untuk xG, Cedera &amp; Odds cadangan (ID 6 angka BSD).
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => runDiagnostic('sportmonks')}
              disabled={testingSm}
              className="inline-flex items-center gap-2 px-3 py-2 text-xs font-semibold rounded-md bg-slate-800 hover:bg-slate-700 text-white border border-slate-700 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
            >
              <Activity className={`w-3.5 h-3.5 ${testingSm ? 'animate-spin' : ''}`} />
              {testingSm ? 'Menguji W4...' : 'Tes Worker 4'}
            </button>
            <button
              type="button"
              onClick={() => runDiagnostic('bsd')}
              disabled={testingBsd}
              className="inline-flex items-center gap-2 px-3 py-2 text-xs font-semibold rounded-md bg-slate-800 hover:bg-slate-700 text-white border border-slate-700 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
            >
              <Activity className={`w-3.5 h-3.5 ${testingBsd ? 'animate-spin' : ''}`} />
              {testingBsd ? 'Menguji W5...' : 'Tes Worker 5'}
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1.5">
              URL Proxy Worker 4 · Sportmonks V2 (Cadangan Lineup &amp; Form)
            </label>
            <input
              type="url"
              value={form.sportmonksWorkerUrl || ''}
              onChange={(e) => setForm({ ...form, sportmonksWorkerUrl: e.target.value })}
              placeholder="https://soft-union-31bb.diflokss.workers.dev"
              className="w-full px-3 py-2 text-sm font-mono bg-[#090D11] border border-slate-800 rounded-md text-slate-100 focus:outline-none focus:border-[#D4AF37]"
            />
            <p className="text-[11px] text-slate-400 mt-1">
              Hanya dipanggil jika Lineup Worker 1 kosong. Gratis selamanya untuk Denmark &amp; Skotlandia.
            </p>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1.5">
              URL Proxy Worker 5 · BSD V3 (xG, Injuries &amp; Odds Cadangan)
            </label>
            <input
              type="url"
              value={form.bsdWorkerUrl || ''}
              onChange={(e) => setForm({ ...form, bsdWorkerUrl: e.target.value })}
              placeholder="https://little-cherry-dc24.diflokss.workers.dev"
              className="w-full px-3 py-2 text-sm font-mono bg-[#090D11] border border-slate-800 rounded-md text-slate-100 focus:outline-none focus:border-[#D4AF37]"
            />
            <p className="text-[11px] text-slate-400 mt-1">
              Otomatis mencocokkan ID BSD 6 angka; jika <code className="text-slate-200">has_xg=false</code> tetap memakai Goals M1/M2 tanpa error.
            </p>
          </div>
        </div>

        {renderDiagnosticBox(diagSm)}
        {renderDiagnosticBox(diagBsd)}
      </div>

      <div className="flex items-center justify-end">
        <button
          type="submit"
          className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold rounded-md bg-[#D4AF37] hover:bg-[#E0BE4A] text-[#090D11] transition-colors whitespace-nowrap shrink-0"
        >
          <Save className="w-4 h-4" />
          Simpan Konfigurasi Worker
        </button>
      </div>

      {/* Section 4 · Data Center: Provider Health, Freshness Policy & Error Logs */}
      <div className="bg-[#11171D] border border-slate-800 rounded-lg p-5 flex flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-800">
          <div>
            <h3 className="text-base font-semibold text-[#D4AF37]">
              Section 4 · Data Center, Freshness &amp; Log Provider
            </h3>
            <p className="text-xs text-slate-400 mt-0.5">
              Pantau status API Worker, kebijakan kedaluwarsa tiap jenis data, cache hit, dan kegagalan sinkronisasi.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void loadDataCenter()}
            disabled={loadingDc}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-md bg-slate-800 hover:bg-slate-700 text-white border border-slate-700 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loadingDc ? 'animate-spin' : ''}`} />
            {loadingDc ? 'Memuat...' : 'Segarkan Data Center'}
          </button>
        </div>

        {dataCenter ? (
          <>
            <div className="grid grid-cols-2 lg:grid-cols-5 gap-3 text-xs">
              <div className="bg-[#090D11] border border-slate-800/80 rounded p-3">
                <div className="text-slate-400">Request Provider</div>
                <div className="text-lg font-semibold font-mono-tabular text-white mt-0.5">
                  {dataCenter.providerHealthSummary.totalRequests}
                </div>
                <div className="text-[11px] text-slate-500 font-mono-tabular">
                  Cache hit: {dataCenter.providerHealthSummary.cacheHitCount}
                </div>
              </div>
              <div className="bg-[#090D11] border border-slate-800/80 rounded p-3">
                <div className="text-slate-400">Sukses / Gagal</div>
                <div className="text-lg font-semibold font-mono-tabular mt-0.5">
                  <span className="text-emerald-400">{dataCenter.providerHealthSummary.successCount}</span>
                  <span className="text-slate-500"> / </span>
                  <span className={dataCenter.providerHealthSummary.failureCount > 0 ? 'text-red-400' : 'text-slate-300'}>
                    {dataCenter.providerHealthSummary.failureCount}
                  </span>
                </div>
                <div className="text-[11px] text-slate-500 font-mono-tabular">
                  Avg Latency: {dataCenter.providerHealthSummary.avgLatencyMs} ms
                </div>
              </div>
              <div className="bg-[#090D11] border border-slate-800/80 rounded p-3">
                <div className="text-slate-400">Entri Cache Server</div>
                <div className="text-lg font-semibold font-mono-tabular text-[#D4AF37] mt-0.5">
                  {dataCenter.cacheEntriesCount}
                </div>
                <div className="text-[11px] text-slate-500 font-mono-tabular">
                  Odds timeline: {dataCenter.trackedOddsEventsCount} event
                </div>
              </div>
              <div className="bg-[#090D11] border border-slate-800/80 rounded p-3">
                <div className="text-slate-400">Auto-Sync Harian</div>
                <div className="text-sm font-semibold text-slate-100 mt-1 truncate">
                  {dataCenter.dailySync.lastSyncedDate || 'Belum ada'}
                </div>
                <div className="text-[11px] text-slate-400 truncate">
                  {dataCenter.dailySync.lastStatus}
                </div>
              </div>
              <div className="bg-[#090D11] border border-slate-800/80 rounded p-3">
                <div className="text-slate-400">Pelacak Odds 25m</div>
                <div className="text-sm font-semibold text-slate-100 mt-1">
                  {dataCenter.oddsTracker.enabled ? 'Aktif' : 'Nonaktif'} · {dataCenter.oddsTracker.runsCount}x
                </div>
                <div className="text-[11px] text-slate-400 truncate">
                  {dataCenter.oddsTracker.lastQuotaRemaining
                    ? `Sisa kuota: ${dataCenter.oddsTracker.lastQuotaRemaining}`
                    : dataCenter.oddsTracker.lastStatus}
                </div>
              </div>
            </div>

            <div className="bg-[#090D11] border border-slate-800/80 rounded p-3 text-xs">
              <div className="font-semibold text-slate-200 mb-2">
                Kebijakan Freshness per Jenis Data
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2">
                {dataCenter.freshnessPolicies.map((pol) => (
                  <div key={pol.dataType} className="border border-slate-800/70 rounded px-2.5 py-1.5">
                    <div className="text-slate-200 font-medium">{pol.dataType}</div>
                    <div className="text-[11px] font-mono-tabular text-slate-400 mt-0.5">
                      {pol.ttlLabel}
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="overflow-x-auto bg-[#090D11] border border-slate-800/80 rounded max-h-64 overflow-y-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-800 text-slate-400 sticky top-0 bg-[#090D11]">
                  <tr>
                    <th className="py-2 px-3 font-medium">Waktu</th>
                    <th className="py-2 px-3 font-medium">Provider</th>
                    <th className="py-2 px-3 font-medium">Jenis</th>
                    <th className="py-2 px-3 font-medium">Status</th>
                    <th className="py-2 px-3 font-medium text-right">Latency</th>
                    <th className="py-2 px-3 font-medium">Keterangan</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/60 font-mono-tabular">
                  {dataCenter.logs.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-4 px-3 text-center text-slate-500 font-sans">
                        Belum ada request provider tercatat pada sesi server ini.
                      </td>
                    </tr>
                  ) : (
                    dataCenter.logs.map((log) => (
                      <tr key={log.id}>
                        <td className="py-1.5 px-3 text-slate-400 whitespace-nowrap">
                          {new Date(log.timestamp).toLocaleTimeString('id-ID', {
                            hour: '2-digit',
                            minute: '2-digit',
                            second: '2-digit',
                          })}
                        </td>
                        <td className="py-1.5 px-3 text-slate-200">{log.provider}</td>
                        <td className="py-1.5 px-3 text-slate-300">{log.endpointType}</td>
                        <td
                          className={`py-1.5 px-3 ${
                            log.ok ? 'text-emerald-400' : 'text-red-400'
                          }`}
                        >
                          {log.fromCache ? 'CACHE 200' : `HTTP ${log.status || 'ERR'}`}
                        </td>
                        <td className="py-1.5 px-3 text-right text-slate-300">
                          {log.fromCache ? '0 ms' : `${log.latencyMs} ms`}
                        </td>
                        <td className="py-1.5 px-3 font-sans text-slate-400 max-w-xs truncate">
                          {log.errorMessage ? (
                            <span className="text-red-300">{log.errorMessage}</span>
                          ) : (
                            log.targetPath
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </>
        ) : (
          <div className="text-xs text-slate-400">Memuat informasi Data Center server...</div>
        )}
      </div>

      <div className="bg-[#11171D] border border-slate-800 rounded-lg overflow-hidden">
        <button
          type="button"
          onClick={() => setShowTemplates((v) => !v)}
          className="w-full p-4 flex items-center justify-between text-left hover:bg-slate-800/30 transition-colors"
        >
          <div>
            <h3 className="text-sm font-semibold text-white">
              Panduan Perbaikan Cloudflare Worker (Jika Tes Koneksi Masih Error)
            </h3>
            <p className="text-xs text-slate-400 mt-0.5">
              Salin kode Worker siap pakai untuk Worker 1 (FD_TOKEN / API_KEY) dan Worker 2 (ODDS_API_KEY).
            </p>
          </div>
          {showTemplates ? (
            <ChevronUp className="w-4 h-4 text-slate-400 shrink-0" />
          ) : (
            <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" />
          )}
        </button>

        {showTemplates && (
          <div className="p-4 pt-0 border-t border-slate-800 grid grid-cols-1 lg:grid-cols-3 gap-4 mt-4">
            <div className="flex flex-col gap-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-200">
                  Worker 1 · football-data / API-Football
                </span>
                <button
                  type="button"
                  onClick={() => copyCode(WORKER_1_TEMPLATE, 'Worker 1')}
                  className="inline-flex items-center gap-1 text-xs text-[#D4AF37] hover:underline"
                >
                  <Copy className="w-3.5 h-3.5" />
                  Salin
                </button>
              </div>
              <pre className="bg-[#090D11] border border-slate-800 rounded p-3 text-[11px] font-mono text-slate-300 overflow-x-auto max-h-72">
                {WORKER_1_TEMPLATE}
              </pre>
            </div>

            <div className="flex flex-col gap-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-200">
                  Worker 2 · The Odds API
                </span>
                <button
                  type="button"
                  onClick={() => copyCode(WORKER_2_TEMPLATE, 'Worker 2')}
                  className="inline-flex items-center gap-1 text-xs text-[#D4AF37] hover:underline"
                >
                  <Copy className="w-3.5 h-3.5" />
                  Salin
                </button>
              </div>
              <pre className="bg-[#090D11] border border-slate-800 rounded p-3 text-[11px] font-mono text-slate-300 overflow-x-auto max-h-72">
                {WORKER_2_TEMPLATE}
              </pre>
            </div>

            <div className="flex flex-col gap-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-200">
                  Worker Cron + KV · Pantau Odds 24/7
                </span>
                <button
                  type="button"
                  onClick={() => copyCode(WORKER_CRON_TEMPLATE, 'Worker Cron')}
                  className="inline-flex items-center gap-1 text-xs text-[#D4AF37] hover:underline"
                >
                  <Copy className="w-3.5 h-3.5" />
                  Salin
                </button>
              </div>
              <pre className="bg-[#090D11] border border-slate-800 rounded p-3 text-[11px] font-mono text-slate-300 overflow-x-auto max-h-72">
                {WORKER_CRON_TEMPLATE}
              </pre>
            </div>
          </div>
        )}
      </div>
    </form>
  );
};
