// BMS Protocol Types and Parsers
// Supports: JBD, JK, DALY, ANT BMS

export type BMSModel = "JBD" | "JK" | "DALY" | "ANT" | "UNKNOWN";

export interface BMSData {
  model: BMSModel;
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
  rawData?: number[];
}

export interface BMSProtocol {
  model: BMSModel;
  name: string;
  serviceUUID: string;
  rxCharUUID: string;
  txCharUUID: string;
  commands: {
    readInfo: number[];
    readCells: number[];
    readTemps?: number[];
  };
  parse: (data: number[]) => BMSData | null;
}

// Service UUIDs for different BMS brands
export const BMS_PROTOCOLS: BMSProtocol[] = [
  {
    model: "JBD",
    name: "JBD BMS",
    serviceUUID: "0000ff00-0000-1000-8000-00805f9b34fb",
    rxCharUUID: "0000ff01-0000-1000-8000-00805f9b34fb",
    txCharUUID: "0000ff02-0000-1000-8000-00805f9b34fb",
    commands: {
      readInfo: [0xDD, 0xA5, 0x03, 0xFF, 0x77],
      readCells: [0xDD, 0xA5, 0x04, 0xFF, 0x77],
    },
    parse: parseJBD,
  },
  {
    model: "JK",
    name: "JK BMS",
    serviceUUID: "0000ffe0-0000-1000-8000-00805f9b34fb",
    rxCharUUID: "0000ffe1-0000-1000-8000-00805f9b34fb",
    txCharUUID: "0000ffe2-0000-1000-8000-00805f9b34fb",
    commands: {
      readInfo: [0xDD, 0xA5, 0x03, 0xFF, 0x77],
      readCells: [0xDD, 0xA5, 0x04, 0xFF, 0x77],
    },
    parse: parseJK,
  },
  {
    model: "DALY",
    name: "DALY BMS",
    serviceUUID: "0000fff0-0000-1000-8000-00805f9b34fb",
    rxCharUUID: "0000fff1-0000-1000-8000-00805f9b34fb",
    txCharUUID: "0000fff2-0000-1000-8000-00805f9b34fb",
    commands: {
      readInfo: [0x01, 0x03, 0x00, 0x00, 0x00, 0x00, 0xC8],
      readCells: [0x01, 0x04, 0x00, 0x00, 0x00, 0x00, 0xC8],
    },
    parse: parseDALY,
  },
  {
    model: "ANT",
    name: "ANT BMS",
    serviceUUID: "0000ff60-0000-1000-8000-00805f9b34fb",
    rxCharUUID: "0000ff61-0000-1000-8000-00805f9b34fb",
    txCharUUID: "0000ff62-0000-1000-8000-00805f9b34fb",
    commands: {
      readInfo: [0x55, 0x03, 0x00, 0x00, 0x00, 0x00, 0xC8],
      readCells: [0x55, 0x04, 0x00, 0x00, 0x00, 0x00, 0xC8],
    },
    parse: parseANT,
  },
];

// All service UUIDs for scanning
export const ALL_SERVICE_UUIDS = BMS_PROTOCOLS.map(p => p.serviceUUID);

// Find protocol by service UUID
export function findProtocol(serviceUUID: string): BMSProtocol | undefined {
  return BMS_PROTOCOLS.find(p => 
    p.serviceUUID.toLowerCase() === serviceUUID.toLowerCase()
  );
}

// Default empty BMS data
export function emptyBMSData(model: BMSModel = "UNKNOWN"): BMSData {
  return {
    model,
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
    version: "",
    deviceName: "",
  };
}

// ==================== JBD BMS Parser ====================
function parseJBD(data: number[]): BMSData | null {
  if (!data || data.length < 10 || data[0] !== 0xDD) return null;

  try {
    const cmd = data[1];
    const len = data[2];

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

      // MOSFET status: byte 20
      const mosByte = data[20] || 0;
      const mosfetStatus = {
        charge: (mosByte & 0x10) !== 0,
        discharge: (mosByte & 0x20) !== 0,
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

      // Temperature: NTC 10K (3950)
      const tempStart = 22 + cellCount * 2;
      const ntcCount = data[22] || 1;
      const temperatures: number[] = [];
      
      for (let i = 0; i < ntcCount && (tempStart + 1 + i * 2) < data.length; i++) {
        const tRaw = (data[tempStart + 1 + i * 2] << 8) | data[tempStart + i * 2];
        if (tRaw > 0 && tRaw < 65535) {
          const temp = (tRaw / (1024 - tRaw)) * 3950;
          temperatures.push(Math.round(temp - 273));
        }
      }

      // Protection status
      const protectionStatus = data[19] || 0;

      return {
        model: "JBD",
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

    return null;
  } catch {
    return null;
  }
}

// ==================== JK BMS Parser ====================
function parseJK(data: number[]): BMSData | null {
  if (!data || data.length < 20) return null;

  try {
    // JK BMS typically starts with different header
    // Common header: 0x55 0xAA or similar
    
    // Try to find valid data start
    let startIdx = 0;
    for (let i = 0; i < data.length - 10; i++) {
      if (data[i] === 0x55 && data[i + 1] === 0xAA) {
        startIdx = i;
        break;
      }
    }

    if (startIdx >= data.length - 10) return null;

    // JK parsing - adjust based on actual protocol
    // Voltage: bytes at offset
    const voltage = ((data[startIdx + 4] << 8) | data[startIdx + 3]) / 100;
    const currentRaw = (data[startIdx + 6] << 8) | data[startIdx + 5];
    const current = currentRaw > 32767 ? currentRaw - 65536 : currentRaw;
    const soc = data[startIdx + 7] || 0;
    const cycles = (data[startIdx + 9] << 8) | data[startIdx + 8];

    return {
      model: "JK",
      voltage,
      current: current / 100,
      soc,
      cycles,
      protectionStatus: "",
      mosfetStatus: { charge: true, discharge: true },
      cellCount: 0,
      cellVoltages: [],
      tempCount: 0,
      temperatures: [],
      version: "",
      deviceName: "",
    };
  } catch {
    return null;
  }
}

// ==================== DALY BMS Parser ====================
function parseDALY(data: number[]): BMSData | null {
  if (!data || data.length < 20) return null;

  try {
    // DALY BMS protocol
    // Header: 0x01 (device address), then command
    
    // Total voltage: bytes 3-4, 0.1V
    const voltage = ((data[4] << 8) | data[3]) / 10;
    
    // Current: bytes 5-6, 0.1A, signed
    const currentRaw = (data[6] << 8) | data[5];
    const current = currentRaw > 32767 ? currentRaw - 65536 : currentRaw;
    
    // SOC: byte 7, 1%
    const soc = data[7];
    
    // Cycles: bytes 8-9
    const cycles = (data[9] << 8) | data[8];

    // MOSFET: byte 10
    const mosByte = data[10] || 0;
    const mosfetStatus = {
      charge: (mosByte & 0x01) !== 0,
      discharge: (mosByte & 0x02) !== 0,
    };

    // Cell count: byte 11
    const cellCount = data[11] || 0;

    // Cell voltages: bytes 12 onwards, 2 bytes each, mV
    const cellVoltages: number[] = [];
    for (let i = 0; i < cellCount && (12 + i * 2 + 1) < data.length; i++) {
      const v = ((data[12 + i * 2 + 1] << 8) | data[12 + i * 2]) / 1000;
      cellVoltages.push(v);
    }

    // Temperatures: after cells, bytes
    const tempStart = 12 + cellCount * 2;
    const temperatures: number[] = [];
    // Up to 4 temperature sensors
    for (let i = 0; i < 4 && (tempStart + i) < data.length; i++) {
      const t = data[tempStart + i];
      if (t > 0 && t < 150) {
        temperatures.push(t - 40); // DALY uses offset-40
      }
    }

    // Protection status: byte
    const protectionStatus = data[22] || 0;

    return {
      model: "DALY",
      voltage,
      current: current / 10,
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
  } catch {
    return null;
  }
}

// ==================== ANT BMS Parser ====================
function parseANT(data: number[]): BMSData | null {
  if (!data || data.length < 20) return null;

  try {
    // ANT BMS protocol
    // Header: 0x55
    
    // Total voltage: bytes 2-3, 0.01V
    const voltage = ((data[3] << 8) | data[2]) / 100;
    
    // Current: bytes 4-5, 0.01A, signed
    const currentRaw = (data[5] << 8) | data[4];
    const current = currentRaw > 32767 ? currentRaw - 65536 : currentRaw;
    
    // SOC: byte 6
    const soc = data[6];
    
    // Cycles: bytes 7-8
    const cycles = (data[8] << 8) | data[7];

    // MOSFET status: byte 9
    const mosByte = data[9] || 0;
    const mosfetStatus = {
      charge: (mosByte & 0x01) !== 0,
      discharge: (mosByte & 0x02) !== 0,
    };

    // Cell count: byte 10
    const cellCount = data[10] || 0;

    // Cell voltages: bytes 11 onwards, 2 bytes each, mV
    const cellVoltages: number[] = [];
    for (let i = 0; i < cellCount && (11 + i * 2 + 1) < data.length; i++) {
      const v = ((data[11 + i * 2 + 1] << 8) | data[11 + i * 2]) / 1000;
      cellVoltages.push(v);
    }

    // Temperatures: after cells
    const tempStart = 11 + cellCount * 2;
    const temperatures: number[] = [];
    for (let i = 0; i < 2 && (tempStart + i * 2 + 1) < data.length; i++) {
      const tRaw = (data[tempStart + i * 2 + 1] << 8) | data[tempStart + i * 2];
      if (tRaw > 0 && tRaw < 65535) {
        const temp = (tRaw / (1024 - tRaw)) * 3950;
        temperatures.push(Math.round(temp - 273));
      }
    }

    // Protection: byte
    const protectionStatus = data[tempStart + cellCount] || 0;

    return {
      model: "ANT",
      voltage,
      current: current / 100,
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
  } catch {
    return null;
  }
}

// Try to parse data with any known protocol
export function parseBMSData(data: number[], model?: BMSModel): BMSData | null {
  // If model specified, try that parser first
  if (model) {
    const protocol = BMS_PROTOCOLS.find(p => p.model === model);
    if (protocol) {
      const result = protocol.parse(data);
      if (result) return result;
    }
  }

  // Try each protocol
  for (const protocol of BMS_PROTOCOLS) {
    const result = protocol.parse(data);
    if (result) return result;
  }

  // Return unknown
  return emptyBMSData("UNKNOWN");
}
