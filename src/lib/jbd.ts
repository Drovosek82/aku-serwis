/**
 * JBD BMS Protocol Library
 * Реалізація протоколу JBD BMS з підтримкою EEPROM (Disable Mask) та калібрування.
 */

export const JBD_COMMANDS = {
  READ: 0xA5,
  WRITE: 0x5A,
};

export const JBD_REGISTERS = {
  BASIC_INFO: 0x03,
  CELL_VOLTAGES: 0x04,
  DEVICE_INFO: 0x05,
  FET_CONTROL: 0xE1,
  // Factory/EEPROM Commands
  FACTORY_ENTER: 0x00,
  FACTORY_EXIT: 0x01,
  // EEPROM Address Map (0x10 - 0xAA)
  EEPROM_START: 0x10,
  DESIGN_CAP: 0x10,
  CYCLE_CAP: 0x11,
  CAP_100: 0x12,
  CAP_80: 0x32,
  CAP_60: 0x33,
  CAP_40: 0x34,
  CAP_20: 0x35,
  CAP_0: 0x13,
  DSG_RATE: 0x14,
  MFG_DATE: 0x15,
  SERIAL_NUM: 0x16,
  CYCLE_CNT: 0x17,
  // Temperature (0.1K)
  CHG_OT: 0x18,
  CHG_OT_REL: 0x19,
  CHG_UT: 0x1A,
  CHG_UT_REL: 0x1B,
  DSG_OT: 0x1C,
  DSG_OT_REL: 0x1D,
  DSG_UT: 0x1E,
  DSG_UT_REL: 0x1F,
  // Voltage (10mV or 1mV)
  POVP: 0x20,
  POVP_REL: 0x21,
  PUVP: 0x22,
  PUVP_REL: 0x23,
  COVP: 0x24,
  COVP_REL: 0x25,
  CUVP: 0x26,
  CUVP_REL: 0x27,
  COVP_HIGH: 0x36,
  CUVP_HIGH: 0x37,
  // Current (10mA)
  CHG_OC: 0x28,
  DSG_OC: 0x29,
  // Balance
  BAL_START: 0x2A,
  BAL_WINDOW: 0x2B,
  // Calibration & Config
  SHUNT_RES: 0x2C,
  FUNC_CONFIG: 0x2D,
  NTC_CONFIG: 0x2E,
  CELL_CNT: 0x2F,
  FET_CTRL: 0x30,
  LED_TIMER: 0x31,
  SC_CONFIG: 0x38,
  // Delays (0x39 - 0x4F)
  CHGOC_DELAY_FULL: 0x39,
  CHG_T_DELAYS: 0x3A,
  DSG_T_DELAYS: 0x3B,
  POVP_DELAY: 0x3C,
  COVP_DELAY: 0x3D,
  CHGOC_DELAY: 0x3E,
  DSGOC_DELAY: 0x3F,
  // Calibration Block (0x50 - 0x8F)
  V_CALIB_START: 0x50,
  I_CALIB_START: 0x71,
  T_CALIB_START: 0x80,
  // Errors
  ERROR_COUNTERS: 0xAA,
};

export interface JBDBasicInfo {
  totalVoltage: number;
  current: number;
  remainingCapacity: number;
  nominalCapacity: number;
  cycles: number;
  productionDate: string;
  balanceStatus: number;
  balancingCells: boolean[];
  protectionStatus: {
    overVoltage: boolean;
    underVoltage: boolean;
    overCurrentCharge: boolean;
    overCurrentDischarge: boolean;
    shortCircuit: boolean;
    icError: boolean;
    softwareLock: boolean;
  };
  version: number;
  rsoc: number;
  fetStatus: {
    chargeEnabled: boolean;
    dischargeEnabled: boolean;
  };
  cellCount: number;
  ntcCount: number;
  temperatures: number[];
}

export interface JBDEepromConfig {
  [key: number]: number; // Map address to 16-bit value
}

/**
 * Parse JBD BMS Basic Info (Command 0x03)
 * Data layout:
 *   [0-1]   Total Voltage (mV)
 *   [2-3]   Current (mA, signed)
 *   [4-5]   Remaining Capacity (mAh)
 *   [6-7]   Nominal Capacity (mAh)
 *   [8-9]   Cycles
 *   [10-11] Production Date
 *   [12-13] Balance Status
 *   [14-15] Protection Status
 *   [16]    Version
 *   [17]    RSOC %
 *   [18]    FET Status (some models)
 *   [19]    Cell Count
 *   [20]    NTC Count
 *   [21+]   Reserved / Temperature Data (starts at offset 22 or 23)
 */
export function parseBasicInfo(data: Uint8Array): JBDBasicInfo {
  if (data.length < 23) throw new Error("Payload too short");
  
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  
  const totalVoltage = view.getUint16(0) / 100;
  const current = view.getInt16(2) / 100;
  const remainingCapacity = view.getUint16(4) / 100;
  const nominalCapacity = view.getUint16(6) / 100;
  const cycles = view.getUint16(8);
  const dateRaw = view.getUint16(10);
  
  const balanceStatus = view.getUint16(12);
  const balancingCells: boolean[] = [];
  for (let i = 0; i < 16; i++) {
    balancingCells.push(!!(balanceStatus & (1 << i)));
  }

  const protStatusRaw = view.getUint16(14);
  const version = view.getUint16(16);
  const rsoc = view.getUint8(17);
  
  // FET Status at byte 18 or 20 depending on model
  const fetStatusRaw = data.length > 20 ? view.getUint8(20) : view.getUint8(18);
  
  const cellCount = data.length > 21 ? view.getUint8(21) : 0;
  const ntcCount = data.length > 22 ? view.getUint8(22) : 0;
  
  // Temperature: NTC count at byte 22, temps start at byte 24 (after reserved byte at 23)
  // Data format: 2 bytes per NTC in Kelvin (0.1K resolution)
  const temperatures: number[] = [];
  for (let i = 0; i < ntcCount; i++) {
    const offset = 24 + i * 2;  // Start at byte 24 (fixed from 23)
    if (offset + 1 < data.length) {
      const kelvin = view.getUint16(offset);
      // Convert from 0.1K to Celsius: (kelvin/10) - 273.15
      temperatures.push((kelvin / 10) - 273.15);
    }
  }

  return {
    totalVoltage,
    current,
    remainingCapacity,
    nominalCapacity,
    cycles,
    productionDate: parseJBDDate(dateRaw),
    balanceStatus,
    balancingCells,
    protectionStatus: {
      overVoltage: !!(protStatusRaw & 0x0001),
      underVoltage: !!(protStatusRaw & 0x0002),
      overCurrentCharge: !!(protStatusRaw & 0x0004),
      overCurrentDischarge: !!(protStatusRaw & 0x0008),
      shortCircuit: !!(protStatusRaw & 0x0010),
      icError: !!(protStatusRaw & 0x0020),
      softwareLock: !!(protStatusRaw & 0x0040),
    },
    version,
    rsoc,
    fetStatus: {
      chargeEnabled: !(fetStatusRaw & 0x10),  // Bit 4 = charge (inverted)
      dischargeEnabled: !(fetStatusRaw & 0x20), // Bit 5 = discharge (inverted)
    },
    cellCount,
    ntcCount,
    temperatures,
  };
}

/**
 * Parse MOSFET Status from E1 Command Response
 * Response: DD E1 00 00 [low] [high] 77
 * Returns: 16-bit value where bit 0 = discharge MOSFET, bit 1 = charge MOSFET
 * 0 = enabled, 1 = disabled
 */
export function parseMosfetStatus(data: Uint8Array): { chargeEnabled: boolean; dischargeEnabled: boolean } {
  if (data.length < 4) {
    return { chargeEnabled: false, dischargeEnabled: false };
  }
  
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  // Data starts at offset 2 (skip 0xDD and 0xE1)
  const status = view.getUint16(2);
  
  // Bit 0: Discharge MOSFET (1 = disabled, 0 = enabled)
  // Bit 1: Charge MOSFET (1 = disabled, 0 = enabled)
  const dischargeEnabled = !(status & 0x01);
  const chargeEnabled = !(status & 0x02);
  
  return { chargeEnabled, dischargeEnabled };
}

export function parseEepromBlock(data: Uint8Array, addr: number): JBDEepromConfig {
  const config: JBDEepromConfig = {};
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  if (data.length >= 2) {
    config[addr] = view.getUint16(0);
  }
  return config;
}

export function parseCellVoltages(data: Uint8Array): number[] {
  const voltages: number[] = [];
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const count = Math.floor(data.length / 2);
  for (let i = 0; i < count; i++) {
    voltages.push(view.getUint16(i * 2) / 1000);
  }
  return voltages;
}

export function createReadRequest(register: number, length = 0x00): Uint8Array {
  const payload = [register, length];
  const checksum = calculateChecksum(payload);
  return new Uint8Array([0xDD, JBD_COMMANDS.READ, register, length, ...checksum, 0x77]);
}

export function createWriteRequest(register: number, data: number[]): Uint8Array {
  const payload = [register, data.length, ...data];
  const checksum = calculateChecksum(payload);
  return new Uint8Array([0xDD, JBD_COMMANDS.WRITE, ...payload, ...checksum, 0x77]);
}

export function createFactoryEnter(): Uint8Array {
  return new Uint8Array([0xDD, 0x5A, 0x00, 0x02, 0x56, 0x78, 0xFF, 0x30, 0x77]);
}

export function createFactoryExit(): Uint8Array {
  return new Uint8Array([0xDD, 0x5A, 0x01, 0x02, 0x28, 0x28, 0xFF, 0xAD, 0x77]);
}

/**
 * Create MOSFET Control Command (Direct Register Write)
 * Address 0x0001 = Charge MOSFET, 0x0002 = Discharge MOSFET
 * Value: 0x0000 = enable, 0x0001 = disable
 */
export function createMosfetControl(address: number, enable: boolean): Uint8Array {
  const reg = address; // 0x0001 = charge, 0x0002 = discharge
  const value = enable ? 0x0000 : 0x0001;
  const data = [(reg >> 8) & 0xFF, reg & 0xFF, (value >> 8) & 0xFF, value & 0xFF];
  return createWriteRequest(0xE1, data);
}

function calculateChecksum(payload: number[] | Uint8Array): [number, number] {
  let sum = 0;
  for (const byte of payload) sum += byte;
  const final = (0x10000 - sum) & 0xFFFF;
  return [(final >> 8) & 0xFF, final & 0xFF];
}

function parseJBDDate(raw: number): string {
  const day = raw & 0x1F;
  const month = (raw >> 5) & 0x0F;
  const year = (raw >> 9) + 2000;
  return `${year}-${month.toString().padStart(2, '0')}-${day.toString().padStart(2, '0')}`;
}
