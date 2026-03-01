"use client";

import { useState, useEffect, useCallback } from "react";

interface BridgeData {
  id: string;
  name: string;
  ip: string;
  lastSeen: number;
  rssi: number;
  voltage: number;
  current: number;
  soc: number;
  temperature: number;
  cellMin: number;
  cellMax: number;
  cellCount: number;
  status: "online" | "offline" | "warning";
  cycles: number;
  capacity: number;
  remainingCapacity: number;
}

function generateMockBridge(id: string, name: string, ip: string): BridgeData {
  const soc = Math.floor(Math.random() * 60) + 30;
  const voltage = 48 + Math.random() * 6;
  const current = (Math.random() - 0.3) * 20;
  const temp = 22 + Math.random() * 15;
  const status: BridgeData["status"] =
    temp > 45 ? "warning" : Math.random() > 0.15 ? "online" : "offline";
  return {
    id,
    name,
    ip,
    lastSeen: Date.now() - Math.floor(Math.random() * 30000),
    rssi: -(Math.floor(Math.random() * 40) + 50),
    voltage: parseFloat(voltage.toFixed(2)),
    current: parseFloat(current.toFixed(2)),
    soc,
    temperature: parseFloat(temp.toFixed(1)),
    cellMin: parseFloat((3.2 + Math.random() * 0.2).toFixed(3)),
    cellMax: parseFloat((3.4 + Math.random() * 0.2).toFixed(3)),
    cellCount: 16,
    status,
    cycles: Math.floor(Math.random() * 300) + 50,
    capacity: 100,
    remainingCapacity: parseFloat((soc).toFixed(1)),
  };
}

const INITIAL_BRIDGES: BridgeData[] = [
  generateMockBridge("esp32-01", "Міст ESP32 #1", "192.168.1.101"),
  generateMockBridge("esp32-02", "Міст ESP32 #2", "192.168.1.102"),
  generateMockBridge("esp32-03", "Міст ESP32 #3", "192.168.1.103"),
];

function StatusBadge({ status }: { status: BridgeData["status"] }) {
  const map = {
    online: "bg-green-500/20 text-green-400 border-green-500/30",
    offline: "bg-red-500/20 text-red-400 border-red-500/30",
    warning: "bg-yellow-500/20 text-yellow-400 border-yellow-500/30",
  };
  const labels = { online: "Онлайн", offline: "Офлайн", warning: "Увага" };
  return (
    <span className={`text-xs px-2 py-0.5 rounded-full border font-medium ${map[status]}`}>
      {labels[status]}
    </span>
  );
}

function SignalIcon({ rssi }: { rssi: number }) {
  const bars = rssi > -60 ? 4 : rssi > -70 ? 3 : rssi > -80 ? 2 : 1;
  return (
    <span className="flex items-end gap-0.5 h-4">
      {[1, 2, 3, 4].map((b) => (
        <span
          key={b}
          className={`w-1 rounded-sm ${b <= bars ? "bg-green-400" : "bg-gray-700"}`}
          style={{ height: `${b * 4}px` }}
        />
      ))}
    </span>
  );
}

function SocBar({ soc }: { soc: number }) {
  const color = soc > 50 ? "bg-green-500" : soc > 20 ? "bg-yellow-500" : "bg-red-500";
  return (
    <div className="w-full bg-gray-800 rounded-full h-2 overflow-hidden">
      <div
        className={`h-2 rounded-full transition-all duration-500 ${color}`}
        style={{ width: `${soc}%` }}
      />
    </div>
  );
}

function BridgeCard({ bridge, now }: { bridge: BridgeData; now: number }) {
  const ago = Math.floor((now - bridge.lastSeen) / 1000);
  const delta = bridge.cellMax - bridge.cellMin;

  return (
    <div
      className={`bg-gray-900 border rounded-xl p-4 flex flex-col gap-3 transition-all ${
        bridge.status === "offline"
          ? "border-red-800/50 opacity-60"
          : bridge.status === "warning"
          ? "border-yellow-700/50"
          : "border-gray-800"
      }`}
    >
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <p className="font-semibold text-gray-100">{bridge.name}</p>
          <p className="text-xs text-gray-500">{bridge.ip}</p>
        </div>
        <div className="flex items-center gap-2">
          <SignalIcon rssi={bridge.rssi} />
          <StatusBadge status={bridge.status} />
        </div>
      </div>

      {/* SOC */}
      <div>
        <div className="flex justify-between text-sm mb-1">
          <span className="text-gray-400">Заряд (SOC)</span>
          <span className="font-bold text-gray-100">{bridge.soc}%</span>
        </div>
        <SocBar soc={bridge.soc} />
      </div>

      {/* Stats grid */}
      <div className="grid grid-cols-2 gap-2 text-sm">
        <div className="bg-gray-800/60 rounded-lg p-2">
          <p className="text-gray-500 text-xs">Напруга</p>
          <p className="font-mono font-semibold text-blue-300">{bridge.voltage} В</p>
        </div>
        <div className="bg-gray-800/60 rounded-lg p-2">
          <p className="text-gray-500 text-xs">Струм</p>
          <p className={`font-mono font-semibold ${bridge.current >= 0 ? "text-green-300" : "text-orange-300"}`}>
            {bridge.current >= 0 ? "+" : ""}{bridge.current} А
          </p>
        </div>
        <div className="bg-gray-800/60 rounded-lg p-2">
          <p className="text-gray-500 text-xs">Температура</p>
          <p className={`font-mono font-semibold ${bridge.temperature > 45 ? "text-red-400" : "text-yellow-300"}`}>
            {bridge.temperature} °C
          </p>
        </div>
        <div className="bg-gray-800/60 rounded-lg p-2">
          <p className="text-gray-500 text-xs">Цикли</p>
          <p className="font-mono font-semibold text-purple-300">{bridge.cycles}</p>
        </div>
      </div>

      {/* Cell delta */}
      <div className="bg-gray-800/60 rounded-lg p-2 text-sm">
        <div className="flex justify-between">
          <span className="text-gray-500 text-xs">Клітинки ({bridge.cellCount}шт)</span>
          <span className={`text-xs font-mono ${delta > 0.05 ? "text-red-400" : "text-green-400"}`}>
            Δ {(delta * 1000).toFixed(0)} мВ
          </span>
        </div>
        <div className="flex justify-between mt-1">
          <span className="text-gray-400 text-xs">Мін: <span className="font-mono text-gray-200">{bridge.cellMin} В</span></span>
          <span className="text-gray-400 text-xs">Макс: <span className="font-mono text-gray-200">{bridge.cellMax} В</span></span>
        </div>
      </div>

      <p className="text-xs text-gray-600 text-right">Оновлено {ago}с тому</p>
    </div>
  );
}

export default function DashboardPage() {
  const [bridges, setBridges] = useState<BridgeData[]>([]);
  const [serverUrl, setServerUrl] = useState("http://192.168.1.100:8080");
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [lastUpdate, setLastUpdate] = useState<Date | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [now, setNow] = useState<number>(0);
  const [mounted, setMounted] = useState(false);

  // Initialize on client only to avoid hydration mismatch
  useEffect(() => {
    // Use setTimeout to avoid synchronous setState in effect
    const timer = setTimeout(() => {
      setMounted(true);
      setBridges(INITIAL_BRIDGES);
      setNow(Date.now());
    }, 0);
    return () => clearTimeout(timer);
  }, []);

  const refresh = useCallback(() => {
    setIsLoading(true);
    // Simulate fetching from ESP32 bridges
    setTimeout(() => {
      const ts = Date.now();
      setBridges((prev) =>
        prev.map((b) => ({
          ...b,
          lastSeen: ts,
          voltage: parseFloat((b.voltage + (Math.random() - 0.5) * 0.1).toFixed(2)),
          current: parseFloat((b.current + (Math.random() - 0.5) * 0.5).toFixed(2)),
          temperature: parseFloat((b.temperature + (Math.random() - 0.5) * 0.3).toFixed(1)),
          soc: Math.max(5, Math.min(100, b.soc + Math.floor((Math.random() - 0.5) * 2))),
          rssi: Math.max(-95, Math.min(-40, b.rssi + Math.floor((Math.random() - 0.5) * 4))),
        }))
      );
      setNow(ts);
      setLastUpdate(new Date());
      setIsLoading(false);
    }, 600);
  }, []);

  useEffect(() => {
    if (!autoRefresh) return;
    const interval = setInterval(refresh, 5000);
    return () => clearInterval(interval);
  }, [autoRefresh, refresh]);

  const online = bridges.filter((b) => b.status !== "offline").length;
  const avgSoc = bridges.length > 0 ? Math.round(bridges.reduce((s, b) => s + b.soc, 0) / bridges.length) : 0;
  const totalCurrent = bridges.length > 0 ? parseFloat(bridges.reduce((s, b) => s + b.current, 0).toFixed(2)) : 0;
  const warnings = bridges.filter((b) => b.status === "warning").length;

  return (
    <div className="max-w-5xl mx-auto px-4 py-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-6">
        <div>
          <h1 className="text-2xl font-bold text-gray-100">Дашборд мостів</h1>
          <p className="text-sm text-gray-500">
            Оновлено: {lastUpdate?.toLocaleTimeString("uk-UA") ?? "—"}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={() => setAutoRefresh((v) => !v)}
            className={`text-xs px-3 py-1.5 rounded-lg border transition-colors ${
              autoRefresh
                ? "bg-green-500/20 border-green-500/40 text-green-400"
                : "bg-gray-800 border-gray-700 text-gray-400"
            }`}
          >
            {autoRefresh ? "⏱ Авто" : "⏸ Пауза"}
          </button>
          <button
            onClick={refresh}
            disabled={isLoading}
            className="flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white transition-colors disabled:opacity-50"
          >
            <svg
              xmlns="http://www.w3.org/2000/svg"
              className={`w-3.5 h-3.5 ${isLoading ? "animate-spin" : ""}`}
              fill="none"
              viewBox="0 0 24 24"
              stroke="currentColor"
            >
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
            </svg>
            Оновити
          </button>
        </div>
      </div>

      {/* Server URL */}
      <div className="bg-gray-900 border border-gray-800 rounded-xl p-3 mb-6 flex flex-col sm:flex-row gap-2 items-start sm:items-center">
        <label className="text-xs text-gray-500 whitespace-nowrap">Сервер агрегації:</label>
        <input
          type="text"
          value={serverUrl}
          onChange={(e) => setServerUrl(e.target.value)}
          className="flex-1 bg-gray-800 border border-gray-700 rounded-lg px-3 py-1.5 text-sm font-mono text-gray-200 focus:outline-none focus:border-blue-500 w-full"
          placeholder="http://192.168.1.100:8080"
        />
        <button className="text-xs px-3 py-1.5 rounded-lg bg-gray-700 hover:bg-gray-600 text-gray-200 transition-colors whitespace-nowrap">
          Підключити
        </button>
      </div>

      {/* Summary cards */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-6">
        <div className="bg-gray-900 border border-gray-800 rounded-xl p-3 text-center">
          <p className="text-xs text-gray-500 mb-1">Онлайн</p>
          <p className="text-2xl font-bold text-green-400">{online}/{bridges.length}</p>
        </div>
        <div className="bg-gray-900 border border-gray-800 rounded-xl p-3 text-center">
          <p className="text-xs text-gray-500 mb-1">Сер. SOC</p>
          <p className={`text-2xl font-bold ${avgSoc > 50 ? "text-green-400" : avgSoc > 20 ? "text-yellow-400" : "text-red-400"}`}>
            {avgSoc}%
          </p>
        </div>
        <div className="bg-gray-900 border border-gray-800 rounded-xl p-3 text-center">
          <p className="text-xs text-gray-500 mb-1">Заг. струм</p>
          <p className={`text-2xl font-bold ${totalCurrent >= 0 ? "text-blue-400" : "text-orange-400"}`}>
            {totalCurrent >= 0 ? "+" : ""}{totalCurrent}А
          </p>
        </div>
        <div className="bg-gray-900 border border-gray-800 rounded-xl p-3 text-center">
          <p className="text-xs text-gray-500 mb-1">Попередження</p>
          <p className={`text-2xl font-bold ${warnings > 0 ? "text-yellow-400" : "text-gray-500"}`}>
            {warnings}
          </p>
        </div>
      </div>

      {/* Bridge cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {now && bridges.map((bridge) => (
          <BridgeCard key={bridge.id} bridge={bridge} now={now} />
        ))}
      </div>

      <p className="text-center text-xs text-gray-700 mt-6">
        Дані симульовані. Підключіть реальний сервер агрегації ESP32 вище.
      </p>
    </div>
  );
}
