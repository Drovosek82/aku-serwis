"use client";

import { useState, useEffect, useRef, useCallback } from "react";
import {
  BMS_PROTOCOLS,
  ALL_SERVICE_UUIDS,
  findProtocol,
  parseBMSData,
  BMSData,
  BMSModel,
} from "@/lib/bms-protocols";

export default function BLEPage() {
  const [connected, setConnected] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [selectedProtocol, setSelectedProtocol] = useState<BMSModel | "AUTO">("AUTO");
  const [scanning, setScanning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [bmsData, setBmsData] = useState<BMSData | null>(null);
  const [rawData, setRawData] = useState<string>("");
  const [showRaw, setShowRaw] = useState(false);
  const [deviceName, setDeviceName] = useState<string>("");
  const [mosfetControlling, setMosfetControlling] = useState(false);
  const mosfetControllingRef = useRef(false);

  const gattRef = useRef<BluetoothRemoteGATTServer | null>(null);
  const txCharRef = useRef<BluetoothRemoteGATTCharacteristic | null>(null);
  const rxCharRef = useRef<BluetoothRemoteGATTCharacteristic | null>(null);
  const bufferRef = useRef<number[]>([]);
  const protocolRef = useRef(BMS_PROTOCOLS[0]);

  // Handle notifications from BMS
  const handleNotification = useCallback((event: Event) => {
    const target = event.target as BluetoothRemoteGATTCharacteristic;
    const value = target.value;
    if (!value) return;

    const bytes = Array.from(new Uint8Array(value.buffer));
    bufferRef.current = [...bufferRef.current, ...bytes];

    // Add to raw display
    setRawData((prev) => {
      const hex = bytes.map((b) => b.toString(16).padStart(2, "0").toUpperCase()).join(" ");
      return prev + hex + "\n";
    });

    // Try to parse complete frames
    const buffer = bufferRef.current;
    while (buffer.length >= 4) {
      // Find frame start - different for each BMS
      let startIdx = -1;
      
      // Try to find 0xDD (JBD) or 0x55 (ANT) or 0x01 (DALY)
      for (let i = 0; i < Math.min(buffer.length, 20); i++) {
        if (buffer[i] === 0xDD || buffer[i] === 0x55 || buffer[i] === 0x01 || buffer[i] === 0xAA) {
          startIdx = i;
          break;
        }
      }

      if (startIdx === -1) {
        bufferRef.current = [];
        break;
      }

      // For JBD: header is DD CMD LEN DATA...
      if (buffer[startIdx] === 0xDD) {
        if (buffer.length < startIdx + 4) break;
        
        const cmd = buffer[startIdx + 1];
        const len = buffer[startIdx + 2];
        
        if (buffer.length < startIdx + 4 + len) break;
        
        const frame = buffer.slice(startIdx, startIdx + 4 + len);
        bufferRef.current = buffer.slice(startIdx + 4 + len);
        
        const parsed = parseBMSData(frame, protocolRef.current.model);
        if (parsed && parsed.voltage > 0) {
          setBmsData(parsed);
        }
      } 
      // For DALY: header is 01 03 ... or 01 04 ...
      else if (buffer[startIdx] === 0x01) {
        // Daly uses different framing - look for next 0x01 or end
        let frameEnd = buffer.length;
        for (let i = startIdx + 1; i < buffer.length - 2; i++) {
          if (buffer[i] === 0x01) {
            frameEnd = i;
            break;
          }
        }
        
        const frame = buffer.slice(startIdx, frameEnd);
        bufferRef.current = buffer.slice(frameEnd);
        
        const parsed = parseBMSData(frame, "DALY");
        if (parsed && parsed.voltage > 0) {
          setBmsData(parsed);
        }
      }
      // For JK/ANT: header 0x55 or 0xAA
      else if (buffer[startIdx] === 0x55 || buffer[startIdx] === 0xAA) {
        let frameEnd = startIdx + 40; // typical max length
        if (frameEnd > buffer.length) frameEnd = buffer.length;
        
        const frame = buffer.slice(startIdx, frameEnd);
        bufferRef.current = buffer.slice(frameEnd);
        
        const parsed = parseBMSData(frame, "JK");
        if (!parsed || parsed.voltage === 0) {
          const antParsed = parseBMSData(frame, "ANT");
          if (antParsed && antParsed.voltage > 0) {
            setBmsData(antParsed);
          }
        } else {
          setBmsData(parsed);
        }
      }
      else {
        bufferRef.current = buffer.slice(startIdx + 1);
      }
    }
  }, []);

  // Send command to BMS
  const sendCommand = useCallback(async (cmd: number[], wait = 100) => {
    if (!txCharRef.current) return;
    
    try {
      const data = new Uint8Array(cmd);
      await txCharRef.current.writeValue(data);
      
      if (wait > 0) {
        await new Promise((r) => setTimeout(r, wait));
      }
    } catch (e) {
      console.error("Send command error:", e);
    }
  }, []);

  // Connect to BMS
  const connect = useCallback(async (device: BluetoothDevice) => {
    try {
      setConnecting(true);
      setError(null);
      setDeviceName(device.name || "BMS");

      // Get service UUID from device
      const services = await device.gatt!.getPrimaryServices();
      
      let matchedProtocol = null;
      
      // Find matching protocol
      for (const service of services) {
        const found = findProtocol(service.uuid);
        if (found) {
          matchedProtocol = found;
          break;
        }
      }

      // If auto-detect didn't work, use selected
      if (!matchedProtocol && selectedProtocol !== "AUTO") {
        matchedProtocol = BMS_PROTOCOLS.find(p => p.model === selectedProtocol) || BMS_PROTOCOLS[0];
      }

      if (!matchedProtocol) {
        // Try each protocol
        matchedProtocol = BMS_PROTOCOLS[0];
      }

      protocolRef.current = matchedProtocol;

      // Connect to GATT server
      const server = await device.gatt!.connect();
      gattRef.current = server;

      // Get primary service
      const service = await server.getPrimaryService(matchedProtocol.serviceUUID);

      // Get characteristics
      const txChar = await service.getCharacteristic(matchedProtocol.txCharUUID);
      const rxChar = await service.getCharacteristic(matchedProtocol.rxCharUUID);

      txCharRef.current = txChar;
      rxCharRef.current = rxChar;

      // Enable notifications
      await rxChar.startNotifications();
      rxChar.addEventListener("characteristicvaluechanged", handleNotification);

      setConnected(true);

      // Start reading data
      await sendCommand(matchedProtocol.commands.readInfo);
      await new Promise((r) => setTimeout(r, 200));
      await sendCommand(matchedProtocol.commands.readCells);

    } catch (err: any) {
      console.error("Connection error:", err);
      setError(err.message || "Помилка підключення");
    } finally {
      setConnecting(false);
    }
  }, [handleNotification, sendCommand, selectedProtocol]);

  // Scan for devices
  const scan = useCallback(async () => {
    try {
      setScanning(true);
      setError(null);

      const device = await navigator.bluetooth.requestDevice({
        filters: [{ services: ALL_SERVICE_UUIDS }],
        optionalServices: ALL_SERVICE_UUIDS,
      });

      if (device) {
        await connect(device);
      }
    } catch (err: any) {
      if (err.name !== "NotFoundError") {
        setError(err.message || "Помилка сканування");
      }
    } finally {
      setScanning(false);
    }
  }, [connect]);

  // Refresh data
  const refresh = useCallback(async () => {
    if (!connected) return;
    
    setRawData("");
    await sendCommand(protocolRef.current.commands.readInfo, 200);
    await sendCommand(protocolRef.current.commands.readCells, 200);
  }, [connected, sendCommand]);

  // JBD MOSFET Control
  const sendMosControl = useCallback(async (charge: boolean | null, discharge: boolean | null) => {
    if (!connected || protocolRef.current.model !== "JBD") return;
    if (mosfetControllingRef.current) return;
    
    setMosfetControlling(true);
    mosfetControllingRef.current = true;
    try {
      // Enter factory mode: DD A5 E1 00 5A 77
      await sendCommand([0xDD, 0xA5, 0xE1, 0x00, 0x5A, 0x77], 300);
      
      // Wait for BMS to process
      await new Promise(r => setTimeout(r, 200));
      
      // Build control command: DD A5 E2 04 [charge_addr] [charge_val] [discharge_addr] [discharge_val]
      // Address 0x01 = charge MOSFET, 0x02 = discharge MOSFET
      // Value 0x00 = OFF (disable), 0x01 = ON (enable)
      let chargeAddr = 0x01;
      let chargeVal = charge !== null ? (charge ? 0x01 : 0x00) : 0x01;
      let dischargeAddr = 0x02;
      let dischargeVal = discharge !== null ? (discharge ? 0x01 : 0x00) : 0x01;
      
      // For turning OFF, we need to set the disable bit
      if (charge === false) chargeVal = 0x00;
      if (discharge === false) dischargeVal = 0x00;
      
      // Build command: DD A5 E2 04 ADDR1 VAL1 ADDR2 VAL2 SUM
      const cmd = [
        0xDD, 0xA5, 0xE2, 0x04,
        chargeAddr, chargeVal,
        dischargeAddr, dischargeVal
      ];
      // Calculate checksum
      const sum = cmd.slice(1).reduce((a, b) => a + b, 0) & 0xFF;
      cmd.push(sum);
      
      await sendCommand(cmd, 300);
      
      // Exit factory mode: DD A5 E1 01 5A 77
      await new Promise(r => setTimeout(r, 200));
      await sendCommand([0xDD, 0xA5, 0xE1, 0x01, 0x5A, 0x77], 300);
      
      // Refresh data
      await new Promise(r => setTimeout(r, 500));
      await sendCommand(protocolRef.current.commands.readInfo, 300);
      
    } catch (e) {
      console.error("MOSFET control error:", e);
    } finally {
      setMosfetControlling(false);
      mosfetControllingRef.current = false;
    }
  }, [connected, sendCommand]);

  // Disconnect
  const disconnect = useCallback(() => {
    if (gattRef.current?.connected) {
      gattRef.current.disconnect();
    }
    setConnected(false);
    setBmsData(null);
    bufferRef.current = [];
    setRawData("");
  }, []);

  // Auto-refresh
  useEffect(() => {
    if (!connected) return;

    const interval = setInterval(() => {
      sendCommand(protocolRef.current.commands.readInfo, 0);
    }, 2000);

    return () => clearInterval(interval);
  }, [connected, sendCommand]);

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      disconnect();
    };
  }, [disconnect]);

  // Calculate cell stats
  const cellStats = bmsData?.cellVoltages.length ? {
    min: Math.min(...bmsData.cellVoltages),
    max: Math.max(...bmsData.cellVoltages),
    avg: bmsData.cellVoltages.reduce((a, b) => a + b, 0) / bmsData.cellVoltages.length,
    diff: Math.max(...bmsData.cellVoltages) - Math.min(...bmsData.cellVoltages),
  } : null;

  return (
    <div className="min-h-screen bg-gray-900 text-white pb-20">
      <div className="p-4 max-w-4xl mx-auto pt-20">
        <h1 className="text-2xl font-bold mb-6 text-green-400">🔌 Пряме підключення BMS</h1>

        {!connected ? (
          <div className="space-y-4">
            {/* Protocol selector */}
            <div className="bg-gray-800 rounded-lg p-4">
              <label className="block text-sm text-gray-400 mb-2">Виберіть тип BMS (або Auto):</label>
              <select
                value={selectedProtocol}
                onChange={(e) => setSelectedProtocol(e.target.value as BMSModel | "AUTO")}
                className="w-full bg-gray-700 text-white rounded px-3 py-2"
              >
                <option value="AUTO">🔍 Auto (автовизначення)</option>
                {BMS_PROTOCOLS.map((p) => (
                  <option key={p.model} value={p.model}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>

            <button
              onClick={scan}
              disabled={scanning}
              className="w-full bg-green-600 hover:bg-green-700 disabled:bg-gray-600 text-white font-semibold py-4 px-6 rounded-lg transition-colors text-lg"
            >
              {scanning ? "⏳ Сканування..." : "🔍 Пошук BMS (Bluetooth)"}
            </button>

            {error && (
              <div className="bg-red-900/50 border border-red-500 text-red-200 p-4 rounded-lg">
                {error}
              </div>
            )}

            <div className="bg-gray-800 rounded-lg p-4 text-sm">
              <h3 className="font-semibold text-gray-300 mb-2">Підтримувані BMS:</h3>
              <ul className="text-gray-400 space-y-1">
                <li>• <span className="text-green-400">JBD BMS</span> - найпоширеніші Li-ion BMS</li>
                <li>• <span className="text-blue-400">JK BMS</span> - JK-Power / Smart BMS</li>
                <li>• <span className="text-yellow-400">DALY BMS</span> - Daly Electronics</li>
                <li>• <span className="text-purple-400">ANT BMS</span> - ANT Technology</li>
              </ul>
              <p className="mt-3 text-gray-500">
                Інструкція: Натисніть &quot;Пошук BMS&quot;, виберіть ваш пристрій, дочекайтеся підключення
              </p>
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            {/* Connection status */}
            <div className="bg-green-900/30 border border-green-500 rounded-lg p-4 flex justify-between items-center">
              <div>
                <span className="text-green-400 font-semibold">✅ Підключено</span>
                <span className="text-gray-400 ml-2">| {deviceName} | {bmsData?.model || "UNKNOWN"}</span>
              </div>
              <button
                onClick={disconnect}
                className="bg-red-600 hover:bg-red-700 text-white px-4 py-2 rounded-lg"
              >
                Відключити
              </button>
            </div>

            {/* Refresh and Raw buttons */}
            <div className="flex gap-2">
              <button
                onClick={refresh}
                className="flex-1 bg-blue-600 hover:bg-blue-700 text-white font-semibold py-2 px-4 rounded-lg"
              >
                🔄 Оновити
              </button>
              <button
                onClick={() => setShowRaw(!showRaw)}
                className={`flex-1 font-semibold py-2 px-4 rounded-lg ${
                  showRaw ? "bg-orange-600" : "bg-gray-700 hover:bg-gray-600"
                }`}
              >
                {showRaw ? "📄 Приховати HEX" : "📄 Показати HEX"}
              </button>
            </div>

            {bmsData && (
              <>
                {/* Main metrics */}
                <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                  <div className="bg-gray-800 rounded-lg p-4 text-center">
                    <div className="text-gray-400 text-xs">Напруга</div>
                    <div className="text-2xl font-bold text-green-400">
                      {bmsData.voltage.toFixed(2)} V
                    </div>
                  </div>
                  <div className="bg-gray-800 rounded-lg p-4 text-center">
                    <div className="text-gray-400 text-xs">Струм</div>
                    <div className={`text-2xl font-bold ${bmsData.current >= 0 ? "text-blue-400" : "text-red-400"}`}>
                      {bmsData.current.toFixed(2)} A
                    </div>
                  </div>
                  <div className="bg-gray-800 rounded-lg p-4 text-center">
                    <div className="text-gray-400 text-xs">Заряд (SOC)</div>
                    <div className="text-2xl font-bold text-yellow-400">{bmsData.soc}%</div>
                    <div className="w-full bg-gray-700 rounded-full h-2 mt-1">
                      <div
                        className="bg-yellow-400 h-2 rounded-full"
                        style={{ width: `${bmsData.soc}%` }}
                      />
                    </div>
                  </div>
                  <div className="bg-gray-800 rounded-lg p-4 text-center">
                    <div className="text-gray-400 text-xs">Цикли</div>
                    <div className="text-2xl font-bold text-purple-400">{bmsData.cycles}</div>
                  </div>
                </div>

                {/* MOSFET Status */}
                <div className="bg-gray-800 rounded-lg p-4">
                  <h3 className="font-semibold text-gray-300 mb-3">🔌 MOSFET Статус</h3>
                  <div className="flex gap-4">
                    <div className={`flex-1 p-3 rounded-lg text-center ${
                      bmsData.mosfetStatus.charge ? "bg-green-900/50" : "bg-red-900/50"
                    }`}>
                      <div className="text-xs text-gray-400">Зарядка</div>
                      <div className={`font-bold ${bmsData.mosfetStatus.charge ? "text-green-400" : "text-red-400"}`}>
                        {bmsData.mosfetStatus.charge ? "✅ УВІМКНЕНО" : "❌ ВИМКНЕНО"}
                      </div>
                    </div>
                    <div className={`flex-1 p-3 rounded-lg text-center ${
                      bmsData.mosfetStatus.discharge ? "bg-green-900/50" : "bg-red-900/50"
                    }`}>
                      <div className="text-xs text-gray-400">Розрядка</div>
                      <div className={`font-bold ${bmsData.mosfetStatus.discharge ? "text-green-400" : "text-red-400"}`}>
                        {bmsData.mosfetStatus.discharge ? "✅ УВІМКНЕНО" : "❌ ВИМКНЕНО"}
                      </div>
                    </div>
                  </div>
                  
                  {/* MOSFET Control Buttons - JBD only */}
                  {bmsData.model === "JBD" && (
                    <div className="mt-4 pt-4 border-t border-gray-700">
                      <div className="text-xs text-gray-500 mb-2">Керування MOSFET (JBD):</div>
                      <div className="flex gap-2">
                        <button
                          onClick={() => sendMosControl(true, null)}
                          disabled={mosfetControlling || bmsData.mosfetStatus.charge}
                          className="flex-1 bg-green-700 hover:bg-green-600 disabled:bg-gray-600 disabled:cursor-not-allowed text-white text-sm py-2 px-3 rounded"
                        >
                          🔌 Заряд ВКЛ
                        </button>
                        <button
                          onClick={() => sendMosControl(false, null)}
                          disabled={mosfetControlling || !bmsData.mosfetStatus.charge}
                          className="flex-1 bg-red-700 hover:bg-red-600 disabled:bg-gray-600 disabled:cursor-not-allowed text-white text-sm py-2 px-3 rounded"
                        >
                          🔌 Заряд ВИКЛ
                        </button>
                        <button
                          onClick={() => sendMosControl(null, true)}
                          disabled={mosfetControlling || bmsData.mosfetStatus.discharge}
                          className="flex-1 bg-green-700 hover:bg-green-600 disabled:bg-gray-600 disabled:cursor-not-allowed text-white text-sm py-2 px-3 rounded"
                        >
                          ⚡ Розряд ВКЛ
                        </button>
                        <button
                          onClick={() => sendMosControl(null, false)}
                          disabled={mosfetControlling || !bmsData.mosfetStatus.discharge}
                          className="flex-1 bg-red-700 hover:bg-red-600 disabled:bg-gray-600 disabled:cursor-not-allowed text-white text-sm py-2 px-3 rounded"
                        >
                          ⚡ Розряд ВИКЛ
                        </button>
                      </div>
                    </div>
                  )}
                </div>

                {/* Cell Voltages */}
                <div className="bg-gray-800 rounded-lg p-4">
                  <h3 className="font-semibold text-gray-300 mb-3">
                    🔋 Напруга елементів ({bmsData.cellCount}S)
                  </h3>
                  
                  {cellStats && (
                    <div className="grid grid-cols-4 gap-2 mb-4 text-center text-sm">
                      <div className="bg-gray-700 rounded p-2">
                        <div className="text-gray-400">MIN</div>
                        <div className="text-red-400 font-bold">{cellStats.min.toFixed(3)}V</div>
                      </div>
                      <div className="bg-gray-700 rounded p-2">
                        <div className="text-gray-400">MAX</div>
                        <div className="text-green-400 font-bold">{cellStats.max.toFixed(3)}V</div>
                      </div>
                      <div className="bg-gray-700 rounded p-2">
                        <div className="text-gray-400">СРЕД</div>
                        <div className="text-blue-400 font-bold">{cellStats.avg.toFixed(3)}V</div>
                      </div>
                      <div className="bg-gray-700 rounded p-2">
                        <div className="text-gray-400">Δ</div>
                        <div className={`font-bold ${cellStats.diff > 0.1 ? "text-red-400" : "text-green-400"}`}>
                          {(cellStats.diff * 1000).toFixed(0)}mV
                        </div>
                      </div>
                    </div>
                  )}

                  <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-6 gap-2">
                    {bmsData.cellVoltages.map((v, i) => {
                      const isMin = cellStats && v === cellStats.min;
                      const isMax = cellStats && v === cellStats.max;
                      return (
                        <div
                          key={i}
                          className={`p-2 rounded text-center ${
                            isMin ? "bg-red-900/50 border border-red-500" :
                            isMax ? "bg-green-900/50 border border-green-500" :
                            "bg-gray-700"
                          }`}
                        >
                          <div className="text-xs text-gray-400">#{i + 1}</div>
                          <div className={`font-bold ${isMin ? "text-red-400" : isMax ? "text-green-400" : "text-white"}`}>
                            {v.toFixed(3)}V
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Temperatures */}
                {bmsData.temperatures.length > 0 && (
                  <div className="bg-gray-800 rounded-lg p-4">
                    <h3 className="font-semibold text-gray-300 mb-3">🌡️ Температура</h3>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                      {bmsData.temperatures.map((t, i) => (
                        <div key={i} className="bg-gray-700 rounded-lg p-3 text-center">
                          <div className="text-xs text-gray-400">Датчик {i + 1}</div>
                          <div className={`text-xl font-bold ${
                            t > 50 ? "text-red-400" : t > 40 ? "text-yellow-400" : "text-blue-400"
                          }`}>
                            {t}°C
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Protection Status */}
                {bmsData.protectionStatus && (
                  <div className="bg-gray-800 rounded-lg p-4">
                    <h3 className="font-semibold text-gray-300 mb-2">⚠️ Захист</h3>
                    <div className="text-orange-400 font-mono">
                      Статус: {bmsData.protectionStatus || "Норма"}
                    </div>
                  </div>
                )}
              </>
            )}

            {/* Raw HEX Data */}
            {showRaw && (
              <div className="bg-gray-800 rounded-lg p-4">
                <div className="flex justify-between items-center mb-2">
                  <h3 className="font-semibold text-gray-300">📄 RAW HEX Data</h3>
                  <button
                    onClick={() => {
                      navigator.clipboard.writeText(rawData);
                    }}
                    className="text-sm bg-gray-700 hover:bg-gray-600 px-3 py-1 rounded"
                  >
                    📋 Копіювати
                  </button>
                </div>
                <pre className="bg-black p-3 rounded text-xs text-green-400 overflow-x-auto whitespace-pre-wrap font-mono">
                  {rawData || "Немає даних"}
                </pre>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
