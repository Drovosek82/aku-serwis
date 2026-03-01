"use client";

import { useState, useCallback, useRef } from "react";

interface BleDevice {
  id: string;
  name: string;
  rssi: number;
  serviceUUIDs: string[];
  isBms: boolean;
}

interface BmsData {
  voltage: number;
  current: number;
  soc: number;
  temperature: number[];
  cellVoltages: number[];
  cycles: number;
  capacity: number;
  remainingCapacity: number;
  status: string;
  balancing: boolean;
  chargeMos: boolean;
  dischargeMos: boolean;
  cellCount: number;
}

const MOCK_DEVICES: BleDevice[] = [
  { id: "AA:BB:CC:DD:EE:01", name: "JK-BMS-24S", rssi: -62, serviceUUIDs: ["0000ff00-0000-1000-8000-00805f9b34fb"], isBms: true },
  { id: "AA:BB:CC:DD:EE:02", name: "DALY-BMS-16S", rssi: -75, serviceUUIDs: ["0000fff0-0000-1000-8000-00805f9b34fb"], isBms: true },
  { id: "AA:BB:CC:DD:EE:03", name: "ANT-BMS-20S", rssi: -81, serviceUUIDs: ["0000ffe0-0000-1000-8000-00805f9b34fb"], isBms: true },
  { id: "AA:BB:CC:DD:EE:04", name: "Unknown Device", rssi: -88, serviceUUIDs: ["0000180f-0000-1000-8000-00805f9b34fb"], isBms: false },
];

function generateMockBmsData(cellCount: number = 16): BmsData {
  const cells = Array.from({ length: cellCount }, () =>
    parseFloat((3.2 + Math.random() * 0.25).toFixed(3))
  );
  const voltage = parseFloat(cells.reduce((s, v) => s + v, 0).toFixed(2));
  const soc = Math.floor(Math.random() * 60) + 30;
  return {
    voltage,
    current: parseFloat(((Math.random() - 0.3) * 20).toFixed(2)),
    soc,
    temperature: [
      parseFloat((25 + Math.random() * 15).toFixed(1)),
      parseFloat((24 + Math.random() * 15).toFixed(1)),
    ],
    cellVoltages: cells,
    cycles: Math.floor(Math.random() * 300) + 50,
    capacity: 100,
    remainingCapacity: soc,
    status: "Нормально",
    balancing: Math.random() > 0.7,
    chargeMos: true,
    dischargeMos: true,
    cellCount,
  };
}

function RssiBar({ rssi }: { rssi: number }) {
  const pct = Math.max(0, Math.min(100, ((rssi + 100) / 60) * 100));
  const color = rssi > -65 ? "bg-green-500" : rssi > -80 ? "bg-yellow-500" : "bg-red-500";
  return (
    <div className="flex items-center gap-2">
      <div className="w-16 bg-gray-800 rounded-full h-1.5 overflow-hidden">
        <div className={`h-1.5 rounded-full ${color}`} style={{ width: `${pct}%` }} />
      </div>
      <span className="text-xs text-gray-500 font-mono">{rssi} dBm</span>
    </div>
  );
}

function CellGrid({ cells }: { cells: number[] }) {
  const min = Math.min(...cells);
  const max = Math.max(...cells);
  return (
    <div className="grid grid-cols-4 sm:grid-cols-8 gap-1.5">
      {cells.map((v, i) => {
        const isMin = v === min;
        const isMax = v === max;
        const pct = ((v - 3.0) / 0.8) * 100;
        return (
          <div
            key={i}
            className={`rounded-lg p-1.5 text-center border ${
              isMin
                ? "border-red-500/50 bg-red-500/10"
                : isMax
                ? "border-green-500/50 bg-green-500/10"
                : "border-gray-700 bg-gray-800/60"
            }`}
          >
            <p className="text-xs text-gray-500">#{i + 1}</p>
            <p className="text-xs font-mono font-semibold text-gray-200">{v.toFixed(3)}</p>
            <div className="w-full bg-gray-700 rounded-full h-1 mt-1 overflow-hidden">
              <div
                className={`h-1 rounded-full ${isMin ? "bg-red-500" : isMax ? "bg-green-500" : "bg-blue-500"}`}
                style={{ width: `${Math.max(5, Math.min(100, pct))}%` }}
              />
            </div>
          </div>
        );
      })}
    </div>
  );
}

export default function BlePage() {
  const [scanning, setScanning] = useState(false);
  const [devices, setDevices] = useState<BleDevice[]>([]);
  const [connected, setConnected] = useState<BleDevice | null>(null);
  const [bmsData, setBmsData] = useState<BmsData | null>(null);
  const [connecting, setConnecting] = useState<string | null>(null);
  const [autoRead, setAutoRead] = useState(false);
  const [bleSupported] = useState(() => typeof navigator !== "undefined" && "bluetooth" in navigator);
  const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const startScan = useCallback(async () => {
    setScanning(true);
    setDevices([]);

    if (bleSupported) {
      try {
        const device = await (navigator as Navigator & { bluetooth: { requestDevice: (opts: object) => Promise<{ id: string; name?: string }> } }).bluetooth.requestDevice({
          acceptAllDevices: true,
          optionalServices: [
            "0000ff00-0000-1000-8000-00805f9b34fb",
            "0000fff0-0000-1000-8000-00805f9b34fb",
            "0000ffe0-0000-1000-8000-00805f9b34fb",
          ],
        });
        const bleDevice: BleDevice = {
          id: device.id,
          name: device.name ?? "Невідомий пристрій",
          rssi: -70,
          serviceUUIDs: [],
          isBms: true,
        };
        setDevices([bleDevice]);
      } catch {
        // User cancelled or error
      }
    } else {
      // Simulate scan with mock data
      await new Promise((r) => setTimeout(r, 2000));
      setDevices(MOCK_DEVICES);
    }
    setScanning(false);
  }, [bleSupported]);

  const connect = useCallback(async (device: BleDevice) => {
    setConnecting(device.id);
    await new Promise((r) => setTimeout(r, 1500));
    setConnected(device);
    setBmsData(generateMockBmsData(device.name.includes("24S") ? 24 : device.name.includes("20S") ? 20 : 16));
    setConnecting(null);
  }, []);

  const disconnect = useCallback(() => {
    if (intervalRef.current) clearInterval(intervalRef.current);
    setConnected(null);
    setBmsData(null);
    setAutoRead(false);
  }, []);

  const readData = useCallback(() => {
    if (!connected) return;
    setBmsData(generateMockBmsData(connected.name.includes("24S") ? 24 : connected.name.includes("20S") ? 20 : 16));
  }, [connected]);

  const toggleAutoRead = useCallback(() => {
    setAutoRead((v) => {
      if (!v) {
        intervalRef.current = setInterval(readData, 3000);
      } else {
        if (intervalRef.current) clearInterval(intervalRef.current);
      }
      return !v;
    });
  }, [readData]);

  return (
    <div className="max-w-4xl mx-auto px-4 py-6">
      <div className="mb-6">
        <h1 className="text-2xl font-bold text-gray-100">BLE / BMS Підключення</h1>
        <p className="text-sm text-gray-500">Пряме підключення до BMS через Bluetooth Low Energy</p>
      </div>

      {!bleSupported && (
        <div className="bg-yellow-500/10 border border-yellow-500/30 rounded-xl p-3 mb-4 text-sm text-yellow-300">
          ⚠️ Web Bluetooth не підтримується у цьому браузері. Використовується симуляція. Для реального BLE використовуйте Chrome/Edge на Android або ПК.
        </div>
      )}

      {/* Scan section */}
      {!connected && (
        <div className="bg-gray-900 border border-gray-800 rounded-xl p-4 mb-4">
          <div className="flex items-center justify-between mb-4">
            <h2 className="font-semibold text-gray-200">Сканування пристроїв</h2>
            <button
              onClick={startScan}
              disabled={scanning}
              className="flex items-center gap-2 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-sm font-medium transition-colors disabled:opacity-50"
            >
              {scanning ? (
                <>
                  <svg className="w-4 h-4 animate-spin" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
                  </svg>
                  Сканування...
                </>
              ) : (
                <>
                  <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8.111 16.404a5.5 5.5 0 017.778 0M12 20h.01m-7.08-7.071c3.904-3.905 10.236-3.905 14.141 0M1.394 9.393c5.857-5.857 15.355-5.857 21.213 0" />
                  </svg>
                  Сканувати BLE
                </>
              )}
            </button>
          </div>

          {scanning && (
            <div className="flex items-center gap-3 py-6 justify-center text-gray-400">
              <div className="w-8 h-8 border-2 border-blue-500 border-t-transparent rounded-full animate-spin" />
              <span>Пошук BLE пристроїв...</span>
            </div>
          )}

          {!scanning && devices.length === 0 && (
            <p className="text-center text-gray-600 py-6">Натисніть «Сканувати BLE» для пошуку пристроїв</p>
          )}

          {devices.length > 0 && (
            <div className="flex flex-col gap-2">
              {devices.map((device) => (
                <div
                  key={device.id}
                  className="flex items-center justify-between bg-gray-800/60 rounded-lg p-3 border border-gray-700"
                >
                  <div>
                    <div className="flex items-center gap-2">
                      <p className="font-medium text-gray-200">{device.name}</p>
                      {device.isBms && (
                        <span className="text-xs bg-green-500/20 text-green-400 border border-green-500/30 px-1.5 py-0.5 rounded-full">
                          BMS
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-gray-500 font-mono">{device.id}</p>
                    <RssiBar rssi={device.rssi} />
                  </div>
                  <button
                    onClick={() => connect(device)}
                    disabled={connecting === device.id}
                    className="px-3 py-1.5 rounded-lg bg-green-600 hover:bg-green-500 text-white text-sm font-medium transition-colors disabled:opacity-50 flex items-center gap-1.5"
                  >
                    {connecting === device.id ? (
                      <svg className="w-4 h-4 animate-spin" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
                      </svg>
                    ) : null}
                    {connecting === device.id ? "З'єднання..." : "Підключити"}
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Connected BMS data */}
      {connected && bmsData && (
        <div className="flex flex-col gap-4">
          {/* Connection header */}
          <div className="bg-green-500/10 border border-green-500/30 rounded-xl p-3 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <div className="w-2.5 h-2.5 bg-green-400 rounded-full animate-pulse" />
              <span className="font-medium text-green-300">{connected.name}</span>
              <span className="text-xs text-gray-500 font-mono">{connected.id}</span>
            </div>
            <div className="flex items-center gap-2">
              <button
                onClick={toggleAutoRead}
                className={`text-xs px-3 py-1.5 rounded-lg border transition-colors ${
                  autoRead
                    ? "bg-green-500/20 border-green-500/40 text-green-400"
                    : "bg-gray-800 border-gray-700 text-gray-400"
                }`}
              >
                {autoRead ? "⏱ Авто" : "⏸ Ручний"}
              </button>
              <button
                onClick={readData}
                className="text-xs px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white transition-colors"
              >
                Читати
              </button>
              <button
                onClick={disconnect}
                className="text-xs px-3 py-1.5 rounded-lg bg-red-600/80 hover:bg-red-500 text-white transition-colors"
              >
                Відключити
              </button>
            </div>
          </div>

          {/* Main stats */}
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            {[
              { label: "Напруга", value: `${bmsData.voltage} В`, color: "text-blue-300" },
              { label: "Струм", value: `${bmsData.current >= 0 ? "+" : ""}${bmsData.current} А`, color: bmsData.current >= 0 ? "text-green-300" : "text-orange-300" },
              { label: "SOC", value: `${bmsData.soc}%`, color: bmsData.soc > 50 ? "text-green-300" : bmsData.soc > 20 ? "text-yellow-300" : "text-red-300" },
              { label: "Цикли", value: `${bmsData.cycles}`, color: "text-purple-300" },
            ].map((s) => (
              <div key={s.label} className="bg-gray-900 border border-gray-800 rounded-xl p-3 text-center">
                <p className="text-xs text-gray-500 mb-1">{s.label}</p>
                <p className={`text-xl font-bold font-mono ${s.color}`}>{s.value}</p>
              </div>
            ))}
          </div>

          {/* Temperature & MOS */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div className="bg-gray-900 border border-gray-800 rounded-xl p-4">
              <h3 className="text-sm font-semibold text-gray-300 mb-3">Температура</h3>
              <div className="flex gap-3">
                {bmsData.temperature.map((t, i) => (
                  <div key={i} className="flex-1 bg-gray-800/60 rounded-lg p-2 text-center">
                    <p className="text-xs text-gray-500">Датчик {i + 1}</p>
                    <p className={`text-lg font-bold font-mono ${t > 45 ? "text-red-400" : "text-yellow-300"}`}>
                      {t}°C
                    </p>
                  </div>
                ))}
              </div>
            </div>
            <div className="bg-gray-900 border border-gray-800 rounded-xl p-4">
              <h3 className="text-sm font-semibold text-gray-300 mb-3">Стан MOS / Балансування</h3>
              <div className="flex flex-col gap-2">
                {[
                  { label: "Зарядний MOS", value: bmsData.chargeMos },
                  { label: "Розрядний MOS", value: bmsData.dischargeMos },
                  { label: "Балансування", value: bmsData.balancing },
                ].map((item) => (
                  <div key={item.label} className="flex items-center justify-between">
                    <span className="text-sm text-gray-400">{item.label}</span>
                    <span className={`text-xs px-2 py-0.5 rounded-full border font-medium ${
                      item.value
                        ? "bg-green-500/20 text-green-400 border-green-500/30"
                        : "bg-red-500/20 text-red-400 border-red-500/30"
                    }`}>
                      {item.value ? "Увімк." : "Вимк."}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* Cell voltages */}
          <div className="bg-gray-900 border border-gray-800 rounded-xl p-4">
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-sm font-semibold text-gray-300">
                Напруга клітинок ({bmsData.cellCount} шт)
              </h3>
              <div className="flex gap-3 text-xs">
                <span className="text-red-400">Мін: {Math.min(...bmsData.cellVoltages).toFixed(3)} В</span>
                <span className="text-green-400">Макс: {Math.max(...bmsData.cellVoltages).toFixed(3)} В</span>
                <span className="text-yellow-400">
                  Δ {((Math.max(...bmsData.cellVoltages) - Math.min(...bmsData.cellVoltages)) * 1000).toFixed(0)} мВ
                </span>
              </div>
            </div>
            <CellGrid cells={bmsData.cellVoltages} />
          </div>
        </div>
      )}
    </div>
  );
}
