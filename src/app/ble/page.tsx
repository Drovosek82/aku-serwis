"use client";

import { useState, useEffect, useRef, useCallback } from "react";

// JBD BMS Protocol Commands
const JBD_COMMANDS = {
  // Read basic info (0x03)
  READ_INFO: [0xDD, 0xA5, 0x03, 0xFF, 0x77],
  // Read cell voltages (0x04)
  READ_CELLS: [0xDD, 0xA5, 0x04, 0xFF, 0x77],
  // Read hardware info (0x05)
  READ_HW_INFO: [0xDD, 0xA5, 0x05, 0xFF, 0x77],
  // MOSFET control (0xE1)
  MOSFET_CONTROL: [0xDD, 0xA5, 0xE1, 0xFF, 0x77],
  // EEPROM read (0xE2)
  EEPROM_READ: [0xDD, 0xA5, 0xE2, 0xFF, 0x77],
  // Factory mode entry (for EEPROM write)
  FACTORY_MODE: [0xDD, 0xA5, 0x00, 0xFF, 0x77],
};

// Service UUIDs for JBD BMS
const JBD_SERVICE_UUID = "0000ff00-0000-1000-8000-00805f9b34fb";
const JBD_CHAR_RX_UUID = "0000ff01-0000-1000-8000-00805f9b34fb";
const JBD_CHAR_TX_UUID = "0000ff02-0000-1000-8000-00805f9b34fb";

interface BMSData {
  voltage: number;
  current: number;
  soc: number;
  cycles: number;
  protectionStatus: string;
  mosfetStatus: {
    charge: boolean;
    discharge: boolean;
  };
  cellCount: number;
  cellVoltages: number[];
  tempCount: number;
  temperatures: number[];
  version: string;
  deviceName: string;
}

interface EEPROMData {
  protectVoltage: number[];
  overVoltage: number;
  overDischarge: number;
  overCurrentCharge: number;
  overCurrentDischarge: number;
  tempLimit: number[];
  capacity: number;
}

export default function BLEPage() {
  const [connected, setConnected] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [devices, setDevices] = useState<BluetoothDevice[]>([]);
  const [scanning, setScanning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [bmsData, setBmsData] = useState<BMSData | null>(null);
  const [eepromData, setEepromData] = useState<EEPROMData | null>(null);
  const [showEEPROM, setShowEEPROM] = useState(false);
  const [eepromLoading, setEepromLoading] = useState(false);
  const [rawData, setRawData] = useState<string>("");

  const gattRef = useRef<BluetoothRemoteGATTServer | null>(null);
  const txCharRef = useRef<BluetoothRemoteGATTCharacteristic | null>(null);
  const rxCharRef = useRef<BluetoothRemoteGATTCharacteristic | null>(null);
  const bufferRef = useRef<number[]>([]);

  // Parse JBD BMS data
  const parseJBDData = useCallback((data: number[]): BMSData | null => {
    if (!data || data.length < 10) return null;

    try {
      // Check for response header
      if (data[0] !== 0xDD) return null;

      const cmd = data[1];
      const len = data[2];

      // CMD 0x03 - Basic info
      if (cmd === 0x03 && len > 0) {
        // Voltage: bytes 3-4 (little endian), unit 0.01V
        const voltage = ((data[4] << 8) | data[3]) / 100;
        
        // Current: bytes 5-6 (little endian), unit 0.01A, signed
        const currentRaw = (data[6] << 8) | data[5];
        const current = currentRaw > 32767 ? currentRaw - 65536 : currentRaw;
        const currentA = current / 100;

        // SOC: byte 7, unit 1%
        const soc = data[7];

        // Cycles: bytes 8-9
        const cycles = (data[9] << 8) | data[8];

        // MOSFET status: byte 20 (index from start: 3+len)
        const mosByte = data[20] || 0;
        const mosfetStatus = {
          charge: (mosByte & 0x10) !== 0,  // bit 4 - charge enable
          discharge: (mosByte & 0x20) !== 0, // bit 5 - discharge enable
        };

        // Cell count: byte 21
        const cellCount = data[21] || 0;

        // Cell voltages: bytes 22-... (2 bytes each, unit 0.001V)
        const cellVoltages: number[] = [];
        const cellStart = 22;
        for (let i = 0; i < cellCount && (cellStart + i * 2 + 1) < data.length; i++) {
          const v = ((data[cellStart + i * 2 + 1] << 8) | data[cellStart + i * 2]) / 1000;
          cellVoltages.push(v);
        }

        // Temperature: starts after cells, NTC 10K (3950)
        // Find NTC count at byte 22 or auto-detect
        const tempStart = 22 + cellCount * 2;
        const ntcCount = data[22] || 1;
        const temperatures: number[] = [];
        
        for (let i = 0; i < ntcCount && (tempStart + 1 + i * 2) < data.length; i++) {
          const tRaw = (data[tempStart + 1 + i * 2] << 8) | data[tempStart + i * 2];
          if (tRaw > 0 && tRaw < 65535) {
            // Convert to Celsius: (T_res / (1024 - T_res)) * 3950
            const temp = (tRaw / (1024 - tRaw)) * 3950;
            temperatures.push(Math.round(temp - 273));
          }
        }

        // Protection status
        const protectionStatus = data[19] || 0;

        return {
          voltage,
          current: currentA,
          soc,
          cycles,
          protectionStatus: `0x${protectionStatus.toString(16).toUpperCase()}`,
          mosfetStatus,
          cellCount,
          cellVoltages,
          tempCount: temperatures.length,
          temperatures,
          version: "",
          deviceName: "",
        };
      }

      // CMD 0x05 - Hardware/Software info
      if (cmd === 0x05 && len > 0) {
        // Device name starts at byte 3, length is variable
        const nameBytes = data.slice(3, 3 + Math.min(len, 16));
        const deviceName = String.fromCharCode(...nameBytes.filter(b => b > 0));
        
        // Version at end of data
        const version = `v${data[data.length - 3]}.${data[data.length - 2]}.${data[data.length - 1]}`;

        return {
          voltage: 0,
          current: 0,
          soc: 0,
          cycles: 0,
          protectionStatus: "",
          mosfetStatus: { charge: false, discharge: false },
          cellCount: 0,
          cellVoltages: [],
          tempCount: 0,
          temperatures: [],
          version,
          deviceName,
        };
      }

      return null;
    } catch (e) {
      console.error("Parse error:", e);
      return null;
    }
  }, []);

  // Parse EEPROM data
  const parseEEPROMData = useCallback((data: number[]): EEPROMData | null => {
    if (!data || data.length < 30) return null;

    try {
      // Over-voltage protection (bytes 3-4)
      const overVoltage = ((data[4] << 8) | data[3]) / 100;
      // Over-discharge voltage (bytes 5-6)
      const overDischarge = ((data[6] << 8) | data[5]) / 100;
      // Over-current charge (bytes 7-8)
      const overCurrentCharge = ((data[8] << 8) | data[7]) / 10;
      // Over-current discharge (bytes 9-10)
      const overCurrentDischarge = ((data[10] << 8) | data[9]) / 10;

      // Temperature limits (bytes 11-12 for charge, 13-14 for discharge)
      const tempLimit = [
        ((data[12] << 8) | data[11]) / 10 - 273,
        ((data[14] << 8) | data[13]) / 10 - 273,
      ];

      // Capacity (bytes 17-18)
      const capacity = ((data[18] << 8) | data[17]) / 1000;

      // Protection voltages for each cell (bytes 28-43, 2 bytes each, 8 cells)
      const protectVoltage: number[] = [];
      for (let i = 0; i < 8; i++) {
        const idx = 28 + i * 2;
        if (idx + 1 < data.length) {
          protectVoltage.push(((data[idx + 1] << 8) | data[idx]) / 1000);
        }
      }

      return {
        protectVoltage,
        overVoltage,
        overDischarge,
        overCurrentCharge,
        overCurrentDischarge,
        tempLimit,
        capacity,
      };
    } catch (e) {
      console.error("EEPROM parse error:", e);
      return null;
    }
  }, []);

  // Handle notifications from BMS
  const handleNotification = useCallback((event: Event) => {
    const target = event.target as BluetoothRemoteGATTCharacteristic;
    const value = target.value;
    if (!value) return;

    const bytes = Array.from(new Uint8Array(value.buffer));
    bufferRef.current = [...bufferRef.current, ...bytes];

    // Add to raw display
    setRawData(prev => {
      const hex = bytes.map(b => b.toString(16).padStart(2, "0").toUpperCase()).join(" ");
      return prev + hex + "\n";
    });

    // Try to parse complete frames
    const buffer = bufferRef.current;
    while (buffer.length >= 4) {
      // Find frame start
      const startIdx = buffer.indexOf(0xDD);
      if (startIdx === -1) {
        bufferRef.current = [];
        break;
      }

      // Need at least header (4 bytes) to get length
      if (buffer.length < startIdx + 4) break;

      const cmd = buffer[startIdx + 1];
      const len = buffer[startIdx + 2];

      // Need full frame
      if (buffer.length < startIdx + 4 + len) break;

      const frame = buffer.slice(startIdx, startIdx + 4 + len);
      bufferRef.current = buffer.slice(startIdx + 4 + len);

      // Parse based on command
      if (cmd === 0x03) {
        const parsed = parseJBDData(frame);
        if (parsed) {
          setBmsData(prev => ({ ...prev!, ...parsed }));
        }
      } else if (cmd === 0x04) {
        // Cell voltages
        if (len > 0 && frame.length >= 4 + len) {
          const cellCount = len / 2;
          const cellVoltages: number[] = [];
          for (let i = 0; i < cellCount; i++) {
            const v = ((frame[3 + i * 2 + 1] << 8) | frame[3 + i * 2]) / 1000;
            cellVoltages.push(v);
          }
          setBmsData(prev => prev ? ({ ...prev, cellVoltages, cellCount }) : null);
        }
      } else if (cmd === 0x05) {
        const parsed = parseJBDData(frame);
        if (parsed) {
          setBmsData(prev => prev ? ({ ...prev, version: parsed.version, deviceName: parsed.deviceName }) : null);
        }
      } else if (cmd === 0xE1) {
        // MOSFET status response
        if (len >= 1) {
          const mosByte = frame[3];
          setBmsData(prev => prev ? ({
            ...prev,
            mosfetStatus: {
              charge: (mosByte & 0x10) !== 0,
              discharge: (mosByte & 0x20) !== 0,
            }
          }) : null);
        }
      } else if (cmd === 0xE2) {
        // EEPROM data
        const parsed = parseEEPROMData(frame);
        if (parsed) {
          setEepromData(parsed);
        }
      }
    }
  }, [parseJBDData, parseEEPROMData]);

  // Send command to BMS
  const sendCommand = useCallback(async (cmd: number[], wait = 100) => {
    if (!txCharRef.current) return;
    
    const data = new Uint8Array(cmd);
    await txCharRef.current.writeValue(data);
    
    if (wait > 0) {
      await new Promise(r => setTimeout(r, wait));
    }
  }, []);

  // Connect to BMS
  const connect = useCallback(async (device: BluetoothDevice) => {
    try {
      setConnecting(true);
      setError(null);

      // Connect to GATT server
      const server = await device.gatt!.connect();
      gattRef.current = server;

      // Get primary service
      const service = await server.getPrimaryService(JBD_SERVICE_UUID);

      // Get characteristics
      const txChar = await service.getCharacteristic(JBD_CHAR_TX_UUID);
      const rxChar = await service.getCharacteristic(JBD_CHAR_RX_UUID);

      txCharRef.current = txChar;
      rxCharRef.current = rxChar;

      // Enable notifications
      await rxChar.startNotifications();
      rxChar.addEventListener("characteristicvaluechanged", handleNotification);

      setConnected(true);

      // Start reading data
      await sendCommand(JBD_COMMANDS.READ_INFO);
      await new Promise(r => setTimeout(r, 200));
      await sendCommand(JBD_COMMANDS.READ_CELLS);
      await new Promise(r => setTimeout(r, 200));
      await sendCommand(JBD_COMMANDS.READ_HW_INFO);

    } catch (err: any) {
      console.error("Connection error:", err);
      setError(err.message || "Помилка підключення");
    } finally {
      setConnecting(false);
    }
  }, [handleNotification, sendCommand]);

  // Scan for devices
  const scan = useCallback(async () => {
    try {
      setScanning(true);
      setError(null);
      setDevices([]);

      const device = await navigator.bluetooth.requestDevice({
        filters: [{ services: [JBD_SERVICE_UUID] }],
        optionalServices: [JBD_SERVICE_UUID],
      });

      setDevices([device]);
    } catch (err: any) {
      if (err.name !== "NotFoundError") {
        setError(err.message || "Помилка сканування");
      }
    } finally {
      setScanning(false);
    }
  }, []);

  // Enter service mode and read EEPROM
  const readEEPROM = useCallback(async () => {
    if (!connected) return;

    try {
      setEepromLoading(true);
      setError(null);
      setEepromData(null);

      // Enter factory mode
      await sendCommand(JBD_COMMANDS.FACTORY_MODE, 500);
      
      // Read EEPROM
      await sendCommand(JBD_COMMANDS.EEPROM_READ, 500);

      // Exit factory mode (send again with different params if needed)
      await sendCommand(JBD_COMMANDS.FACTORY_MODE, 200);

    } catch (err: any) {
      setError(err.message || "Помилка читання EEPROM");
    } finally {
      setEepromLoading(false);
    }
  }, [connected, sendCommand]);

  // Refresh data
  const refresh = useCallback(async () => {
    if (!connected) return;
    
    setRawData("");
    await sendCommand(JBD_COMMANDS.READ_INFO, 200);
    await sendCommand(JBD_COMMANDS.READ_CELLS, 200);
  }, [connected, sendCommand]);

  // Disconnect
  const disconnect = useCallback(() => {
    if (gattRef.current?.connected) {
      gattRef.current.disconnect();
    }
    setConnected(false);
    setBmsData(null);
    setEepromData(null);
    bufferRef.current = [];
    setRawData("");
  }, []);

  // Auto-refresh
  useEffect(() => {
    if (!connected) return;

    const interval = setInterval(() => {
      sendCommand(JBD_COMMANDS.READ_INFO, 0);
    }, 2000);

    return () => clearInterval(interval);
  }, [connected, sendCommand]);

  // Cleanup - run on unmount
  useEffect(() => {
    return () => {
      disconnect();
    };
  }, [disconnect]);

  return (
    <div className="min-h-screen bg-gray-900 text-white pb-20">
      <div className="p-4 max-w-4xl mx-auto pt-20">
        <h1 className="text-2xl font-bold mb-6 text-green-400">JBD BMS Підключення</h1>

        {!connected ? (
          <div className="space-y-4">
            <button
              onClick={scan}
              disabled={scanning}
              className="w-full bg-green-600 hover:bg-green-700 disabled:bg-gray-600 text-white font-semibold py-3 px-6 rounded-lg transition-colors"
            >
              {scanning ? "Сканування..." : "🔍 Пошук BMS (Bluetooth)"}
            </button>

            {devices.map((device, i) => (
              <button
                key={i}
                onClick={() => connect(device)}
                disabled={connecting}
                className="w-full bg-gray-800 hover:bg-gray-700 border border-green-500 text-white font-semibold py-3 px-6 rounded-lg transition-colors"
              >
                {connecting ? "Підключення..." : `Підключитися до: ${device.name || "BMS"}`}
              </button>
            ))}

            {error && (
              <div className="bg-red-900/50 border border-red-500 text-red-200 p-4 rounded-lg">
                {error}
              </div>
            )}

            <div className="text-gray-400 text-sm text-center mt-4">
              <p>1. Натисніть &quot;Пошук BMS&quot;</p>
              <p>2. Виберіть ваш JBD BMS пристрій</p>
              <p>3. Дочекайтеся підключення</p>
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            {/* Connection status */}
            <div className="bg-green-900/30 border border-green-500 rounded-lg p-4 flex justify-between items-center">
              <span className="text-green-400">✅ Підключено до BMS</span>
              <button
                onClick={disconnect}
                className="bg-red-600 hover:bg-red-700 text-white px-4 py-2 rounded-lg"
              >
                Відключити
              </button>
            </div>

            {/* Refresh button */}
            <button
              onClick={refresh}
              className="w-full bg-gray-800 hover:bg-gray-700 text-white font-semibold py-2 px-6 rounded-lg"
            >
              🔄 Оновити дані
            </button>

            {/* BMS Data Display */}
            {bmsData && (
              <div className="space-y-4">
                {/* Device Info */}
                {(bmsData.deviceName || bmsData.version) && (
                  <div className="bg-gray-800 rounded-lg p-4">
                    <h3 className="text-lg font-semibold mb-2">Інформація про пристрій</h3>
                    <div className="grid grid-cols-2 gap-2 text-sm">
                      <span className="text-gray-400">Назва:</span>
                      <span>{bmsData.deviceName || "-"}</span>
                      <span className="text-gray-400">Версія:</span>
                      <span>{bmsData.version || "-"}</span>
                    </div>
                  </div>
                )}

                {/* Basic Data */}
                <div className="bg-gray-800 rounded-lg p-4">
                  <h3 className="text-lg font-semibold mb-2">Основні параметри</h3>
                  <div className="grid grid-cols-2 gap-4">
                    <div className="bg-gray-700 rounded-lg p-3 text-center">
                      <div className="text-2xl font-bold text-green-400">{bmsData.voltage.toFixed(2)}V</div>
                      <div className="text-xs text-gray-400">Напруга</div>
                    </div>
                    <div className="bg-gray-700 rounded-lg p-3 text-center">
                      <div className="text-2xl font-bold text-blue-400">{bmsData.current.toFixed(2)}A</div>
                      <div className="text-xs text-gray-400">Струм</div>
                    </div>
                    <div className="bg-gray-700 rounded-lg p-3 text-center">
                      <div className="text-2xl font-bold text-yellow-400">{bmsData.soc}%</div>
                      <div className="text-xs text-gray-400">Заряд (SOC)</div>
                    </div>
                    <div className="bg-gray-700 rounded-lg p-3 text-center">
                      <div className="text-2xl font-bold text-purple-400">{bmsData.cycles}</div>
                      <div className="text-xs text-gray-400">Цикли</div>
                    </div>
                  </div>
                </div>

                {/* MOSFET Status */}
                <div className="bg-gray-800 rounded-lg p-4">
                  <h3 className="text-lg font-semibold mb-2">Статус MOSFET</h3>
                  <div className="grid grid-cols-2 gap-4">
                    <div className={`rounded-lg p-3 text-center ${bmsData.mosfetStatus.charge ? "bg-green-900" : "bg-red-900"}`}>
                      <div className="text-xl font-bold">{bmsData.mosfetStatus.charge ? "🔋" : "⛔"}</div>
                      <div className="text-xs">Заряд: {bmsData.mosfetStatus.charge ? "Вкл" : "Викл"}</div>
                    </div>
                    <div className={`rounded-lg p-3 text-center ${bmsData.mosfetStatus.discharge ? "bg-green-900" : "bg-red-900"}`}>
                      <div className="text-xl font-bold">{bmsData.mosfetStatus.discharge ? "⚡" : "⛔"}</div>
                      <div className="text-xs">Розряд: {bmsData.mosfetStatus.discharge ? "Вкл" : "Викл"}</div>
                    </div>
                  </div>
                </div>

                {/* Cell Voltages */}
                <div className="bg-gray-800 rounded-lg p-4">
                  <h3 className="text-lg font-semibold mb-2">Напруга елементів ({bmsData.cellCount}S)</h3>
                  <div className="grid grid-cols-4 gap-2">
                    {bmsData.cellVoltages.map((v, i) => {
                      const minV = Math.min(...bmsData.cellVoltages);
                      const maxV = Math.max(...bmsData.cellVoltages);
                      const diff = maxV - minV;
                      const isMin = v === minV && diff > 0.1;
                      const isMax = v === maxV && diff > 0.1;
                      
                      return (
                        <div
                          key={i}
                          className={`rounded-lg p-2 text-center ${
                            isMin ? "bg-red-900" : isMax ? "bg-yellow-900" : "bg-gray-700"
                          }`}
                        >
                          <div className="text-sm font-bold">{v.toFixed(3)}V</div>
                          <div className="text-xs text-gray-400">#{i + 1}</div>
                        </div>
                      );
                    })}
                  </div>
                  {bmsData.cellVoltages.length > 0 && (
                    <div className="mt-2 text-sm text-gray-400 text-center">
                      Δ: {(Math.max(...bmsData.cellVoltages) - Math.min(...bmsData.cellVoltages)).toFixed(3)}V
                    </div>
                  )}
                </div>

                {/* Temperatures */}
                {bmsData.temperatures.length > 0 && (
                  <div className="bg-gray-800 rounded-lg p-4">
                    <h3 className="text-lg font-semibold mb-2">Температура</h3>
                    <div className="grid grid-cols-2 gap-2">
                      {bmsData.temperatures.map((t, i) => (
                        <div key={i} className="bg-gray-700 rounded-lg p-3 text-center">
                          <div className="text-xl font-bold text-orange-400">{t}°C</div>
                          <div className="text-xs text-gray-400">Датчик #{i + 1}</div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Protection Status */}
                {bmsData.protectionStatus && bmsData.protectionStatus !== "0x0" && (
                  <div className="bg-red-900/50 border border-red-500 rounded-lg p-4">
                    <h3 className="text-lg font-semibold mb-2 text-red-400">Захист</h3>
                    <div className="text-center font-mono">{bmsData.protectionStatus}</div>
                  </div>
                )}
              </div>
            )}

            {/* EEPROM Button */}
            <button
              onClick={readEEPROM}
              disabled={eepromLoading || !connected}
              className="w-full bg-blue-600 hover:bg-blue-700 disabled:bg-gray-600 text-white font-semibold py-3 px-6 rounded-lg transition-colors"
            >
              {eepromLoading ? "Читання EEPROM..." : "🔧 EEPROM (сервісний режим)"}
            </button>

            {/* EEPROM Data */}
            {eepromData && (
              <div className="bg-gray-800 rounded-lg p-4">
                <h3 className="text-lg font-semibold mb-2 text-blue-400">Параметри EEPROM</h3>
                <div className="space-y-2 text-sm">
                  <div className="flex justify-between">
                    <span className="text-gray-400">Захист від перенапруги:</span>
                    <span>{eepromData.overVoltage}V</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-gray-400">Захист від розряду:</span>
                    <span>{eepromData.overDischarge}V</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-gray-400">Ліміт струму заряду:</span>
                    <span>{eepromData.overCurrentCharge}A</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-gray-400">Ліміт струму розряду:</span>
                    <span>{eepromData.overCurrentDischarge}A</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-gray-400">Температура (заряд):</span>
                    <span>{eepromData.tempLimit[0]}°C</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-gray-400">Температура (розряд):</span>
                    <span>{eepromData.tempLimit[1]}°C</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-gray-400">Ємність:</span>
                    <span>{eepromData.capacity}Ah</span>
                  </div>
                </div>
              </div>
            )}

            {/* Raw Data Toggle */}
            <details className="bg-gray-800 rounded-lg p-4">
              <summary className="cursor-pointer text-gray-400 hover:text-white">
                📋 HEX дані
              </summary>
              <pre className="mt-2 text-xs font-mono overflow-x-auto max-h-40">
                {rawData || "Немає даних"}
              </pre>
            </details>
          </div>
        )}
      </div>
    </div>
  );
}
