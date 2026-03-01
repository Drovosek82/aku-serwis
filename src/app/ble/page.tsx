"use client";

import { useState, useCallback, useRef, useEffect } from "react";

// ─── BMS Protocol Definitions ────────────────────────────────────────────────

const BMS_PROFILES = {
  JBD: {
    name: "JBD BMS",
    serviceUUID: "0000ff00-0000-1000-8000-00805f9b34fb",
    notifyUUID: "0000ff01-0000-1000-8000-00805f9b34fb",
    writeUUID: "0000ff02-0000-1000-8000-00805f9b34fb",
    // JBD: request basic info (0x03) then cell voltages (0x04) then hw version (0x05)
    activationCmd: new Uint8Array([0xdd, 0xa5, 0x03, 0x00, 0xff, 0xfd, 0x77]),
  },
  JK: {
    name: "JK BMS",
    serviceUUID: "0000fee7-0000-1000-8000-00805f9b34fb",
    notifyUUID: "0000fee8-0000-1000-8000-00805f9b34fb",
    writeUUID: "0000fee9-0000-1000-8000-00805f9b34fb",
    // JK activation command
    activationCmd: new Uint8Array([0xaa, 0x55, 0x90, 0xeb]),
  },
  DALY: {
    name: "DALY BMS",
    serviceUUID: "0000fff0-0000-1000-8000-00805f9b34fb",
    notifyUUID: "0000fff1-0000-1000-8000-00805f9b34fb",
    writeUUID: "0000fff2-0000-1000-8000-00805f9b34fb",
    // DALY: request basic info (0x90), cell voltages (0x95), temperatures (0x96)
    activationCmd: new Uint8Array([0xa5, 0x40, 0x90, 0x08, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x7d]),
  },
  ANT: {
    name: "ANT BMS",
    serviceUUID: "0000ffe0-0000-1000-8000-00805f9b34fb",
    notifyUUID: "0000ffe1-0000-1000-8000-00805f9b34fb",
    writeUUID: null, // ANT is notify-only
    activationCmd: null,
  },
} as const;

type BmsType = keyof typeof BMS_PROFILES;

// ─── JBD EEPROM Parameter Definitions ────────────────────────────────────────
// JBD EEPROM registers (read via DD A5 [Addr] 00, write via DD 5A [Addr] 02)
// Protocol per agent instructions:
//   Read:  DD A5 [Addr] 00 [CH] [CL] 77
//   Resp:  DD [Addr] 00 02 [D1] [D2] [CH] [CL] 77
//   Write: DD 5A [Addr] 02 [D1] [D2] [CH] [CL] 77
//   Unlock: DD 5A 00 02 56 78 FF 30 77 (Factory Mode)
//   Commit: DD 5A 01 02 28 28 FF AD 77 (Save to Flash)
// Full register map from 0x10 to 0xAA as per JBD documentation
// Format: { addr, name, unit, scale, signed, bytes, category }
interface EepromParam {
  addr: number;
  name: string;
  unit: string;
  scale: number;
  signed: boolean;
  bytes: 2 | 4;
  category: string;
}

// Comprehensive JBD EEPROM register map
// Units after display scaling:
//   0x10, 0x11: Display = raw/100 → Ah
//   0x20, 0x21: Display = raw/100 → V
//   0x12, 0x13, 0x32-0x35: Display = raw → mV
const JBD_EEPROM_PARAMS: EepromParam[] = [
  // 1. Basic Settings & SOC Curve
  { addr: 0x10, name: "Design Capacity (Nominal)", unit: "Ah", scale: 100, signed: false, bytes: 2, category: "Basic" },
  { addr: 0x11, name: "Cycle Capacity (Full charge)", unit: "Ah", scale: 100, signed: false, bytes: 2, category: "Basic" },
  { addr: 0x12, name: "100% SOC Cell Voltage", unit: "mV", scale: 1, signed: false, bytes: 2, category: "Basic" },
  { addr: 0x32, name: "80% SOC Cell Voltage", unit: "mV", scale: 1, signed: false, bytes: 2, category: "Basic" },
  { addr: 0x33, name: "60% SOC Cell Voltage", unit: "mV", scale: 1, signed: false, bytes: 2, category: "Basic" },
  { addr: 0x34, name: "40% SOC Cell Voltage", unit: "mV", scale: 1, signed: false, bytes: 2, category: "Basic" },
  { addr: 0x35, name: "20% SOC Cell Voltage", unit: "mV", scale: 1, signed: false, bytes: 2, category: "Basic" },
  { addr: 0x13, name: "0% SOC Cell Voltage (Empty)", unit: "mV", scale: 1, signed: false, bytes: 2, category: "Basic" },
  { addr: 0x14, name: "Self-Discharge Rate", unit: "0.1%/day", scale: 1, signed: false, bytes: 2, category: "Basic" },

  // 2. Voltage Protection (Pack & Cell)
  { addr: 0x20, name: "Pack Over Voltage (POVP)", unit: "V", scale: 100, signed: false, bytes: 2, category: "Voltage" },
  { addr: 0x21, name: "POVP Release (Recovery)", unit: "V", scale: 100, signed: false, bytes: 2, category: "Voltage" },
  { addr: 0x22, name: "Pack Under Voltage (PUVP)", unit: "10mV", scale: 1, signed: false, bytes: 2, category: "Voltage" },
  { addr: 0x23, name: "PUVP Release (Recovery)", unit: "10mV", scale: 1, signed: false, bytes: 2, category: "Voltage" },
  { addr: 0x24, name: "Cell Over Voltage (COVP)", unit: "mV", scale: 1, signed: false, bytes: 2, category: "Voltage" },
  { addr: 0x25, name: "COVP Release (Recovery)", unit: "mV", scale: 1, signed: false, bytes: 2, category: "Voltage" },
  { addr: 0x26, name: "Cell Under Voltage (CUVP)", unit: "mV", scale: 1, signed: false, bytes: 2, category: "Voltage" },
  { addr: 0x27, name: "CUVP Release (Recovery)", unit: "mV", scale: 1, signed: false, bytes: 2, category: "Voltage" },
  { addr: 0x36, name: "Secondary Cell Over Voltage", unit: "mV", scale: 1, signed: false, bytes: 2, category: "Voltage" },
  { addr: 0x37, name: "Secondary Cell Under Voltage", unit: "mV", scale: 1, signed: false, bytes: 2, category: "Voltage" },

  // 3. Temperature Protection
  { addr: 0x18, name: "Charge Over-Temp Protection", unit: "0.1K", scale: 1, signed: true, bytes: 2, category: "Temperature" },
  { addr: 0x19, name: "Charge Over-Temp Release", unit: "0.1K", scale: 1, signed: true, bytes: 2, category: "Temperature" },
  { addr: 0x1A, name: "Charge Under-Temp Protection", unit: "0.1K", scale: 1, signed: true, bytes: 2, category: "Temperature" },
  { addr: 0x1B, name: "Charge Under-Temp Release", unit: "0.1K", scale: 1, signed: true, bytes: 2, category: "Temperature" },
  { addr: 0x1C, name: "Discharge Over-Temp Protection", unit: "0.1K", scale: 1, signed: true, bytes: 2, category: "Temperature" },
  { addr: 0x1D, name: "Discharge Over-Temp Release", unit: "0.1K", scale: 1, signed: true, bytes: 2, category: "Temperature" },
  { addr: 0x1E, name: "Discharge Under-Temp Protection", unit: "0.1K", scale: 1, signed: true, bytes: 2, category: "Temperature" },
  { addr: 0x1F, name: "Discharge Under-Temp Release", unit: "0.1K", scale: 1, signed: true, bytes: 2, category: "Temperature" },

  // 4. Current & Protection Config
  { addr: 0x28, name: "Charge Over-Current Protection", unit: "10mA", scale: 1, signed: false, bytes: 2, category: "Current" },
  { addr: 0x29, name: "Discharge Over-Current Protection", unit: "10mA", scale: 1, signed: false, bytes: 2, category: "Current" },
  { addr: 0x2A, name: "Balance Start Voltage", unit: "mV", scale: 1, signed: false, bytes: 2, category: "Current" },
  { addr: 0x2B, name: "Balance Window (Precision)", unit: "mV", scale: 1, signed: false, bytes: 2, category: "Current" },
  { addr: 0x2C, name: "Shunt Resistor Value", unit: "0.1mΩ", scale: 1, signed: false, bytes: 2, category: "Current" },
  { addr: 0x2D, name: "Function Configuration Bits", unit: "Flags", scale: 1, signed: false, bytes: 2, category: "Current" },
  { addr: 0x2E, name: "NTC Configuration", unit: "Flags", scale: 1, signed: false, bytes: 2, category: "Current" },
  { addr: 0x2F, name: "Number of Cells (S)", unit: "Count", scale: 1, signed: false, bytes: 2, category: "Current" },
  { addr: 0x30, name: "FET/LED/Hardware Options", unit: "Flags", scale: 1, signed: false, bytes: 2, category: "Current" },
  { addr: 0x38, name: "Short Circuit Protection", unit: "RAW", scale: 1, signed: false, bytes: 2, category: "Current" },

  // 5. Protection Delays
  { addr: 0x3A, name: "Charge OT Delay", unit: "s", scale: 1, signed: false, bytes: 2, category: "Delays" },
  { addr: 0x3B, name: "Discharge OT Delay", unit: "s", scale: 1, signed: false, bytes: 2, category: "Delays" },
  { addr: 0x3C, name: "POVP Delay", unit: "s", scale: 1, signed: false, bytes: 2, category: "Delays" },
  { addr: 0x3D, name: "COVP Delay", unit: "s", scale: 1, signed: false, bytes: 2, category: "Delays" },
  { addr: 0x3E, name: "Charge Over-Current Delay", unit: "s", scale: 1, signed: false, bytes: 2, category: "Delays" },
  { addr: 0x3F, name: "Discharge Over-Current Delay", unit: "s", scale: 1, signed: false, bytes: 2, category: "Delays" },

  // 6. Calibration
  { addr: 0x71, name: "Current Calibration (Idle offset)", unit: "Offset", scale: 1, signed: true, bytes: 2, category: "Calibration" },
  { addr: 0x72, name: "Current Calibration (Load gain)", unit: "Gain", scale: 1, signed: false, bytes: 2, category: "Calibration" },

  // 7. Protection History
  { addr: 0xAA, name: "Protection History / Error Counters", unit: "Count", scale: 1, signed: false, bytes: 2, category: "History" },
];

// ─── Interfaces ───────────────────────────────────────────────────────────────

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
  rawFrames: string[];
  bmsType: BmsType | "UNKNOWN";
  hwVersion?: string;
  swVersion?: string;
  deviceName?: string;
}

interface EepromValue {
  addr: number;
  raw: number;
  display: string;
  error?: string; // For locked state
}

// ─── BMS Parsers ─────────────────────────────────────────────────────────────

// JBD checksum: 0x10000 - sum of bytes from index 2 to end-3 (excluding start 0xDD, cmd, and end 0x77)
function jbdChecksum(data: Uint8Array): number {
  let sum = 0;
  for (let i = 0; i < data.length; i++) sum += data[i];
  return (0x10000 - (sum & 0xffff)) & 0xffff;
}

// Build JBD write command with checksum
// Frame: DD [CMD] [REG] [LEN] [DATA...] [CHKSUM_H] [CHKSUM_L] 77
// CMD: 0xA5 for READ, 0x5A for WRITE (MOSFET control uses WRITE = 0x5A)
function buildJbdWriteCmd(cmd: number, data: Uint8Array): Uint8Array {
  const payload = new Uint8Array(data.length + 2);
  payload[0] = cmd;
  payload[1] = data.length;
  payload.set(data, 2);
  // checksum over cmd + len + data
  const chk = jbdChecksum(payload.slice(0, 2 + data.length));
  const frame = new Uint8Array(4 + data.length + 3);
  frame[0] = 0xdd;
  frame[1] = 0x5a;  // WRITE command for MOSFET control
  frame[2] = cmd;
  frame[3] = data.length;
  frame.set(data, 4);
  frame[4 + data.length] = (chk >> 8) & 0xff;
  frame[4 + data.length + 1] = chk & 0xff;
  frame[4 + data.length + 2] = 0x77;
  return frame;
}

function parseJBD(buf: Uint8Array): Partial<BmsData> | null {
  // JBD frame: DD [CMD] [STATUS 00=ok] [LEN] [DATA...] [CHKSUM_H] [CHKSUM_L] 77
  // CMD 0x03 = basic info, CMD 0x04 = cell voltages, CMD 0x05 = hw/sw version
  // Use undefined for fields not present in this packet so merging with ?? works correctly
  let voltage: number | undefined;
  let current: number | undefined;
  let soc: number | undefined;
  let cycles: number | undefined;
  let capacity: number | undefined;
  let remainingCapacity: number | undefined;
  let chargeMos: boolean | undefined;
  let dischargeMos: boolean | undefined;
  let balancing: boolean | undefined;
  let hwVersion: string | undefined;
  let swVersion: string | undefined;
  let deviceName: string | undefined;
  const cells: number[] = [];
  const temps: number[] = [];
  let found = false;

  let i = 0;
  while (i < buf.length - 4) {
    if (buf[i] !== 0xdd) { i++; continue; }
    const cmd = buf[i + 1];
    const status = buf[i + 2];
    const len = buf[i + 3];
    if (status !== 0x00) { i++; continue; } // error response
    if (i + 4 + len + 3 > buf.length) break; // incomplete frame

    const end = i + 4 + len;
    if (buf[end + 2] !== 0x77) { i++; continue; } // no end marker

    const data = new DataView(buf.buffer, buf.byteOffset + i + 4, len);

    if (cmd === 0x03 && len >= 26) {
      // Basic info response - JBD 0x03 protocol specification
      // Format: DD 03 [status] [len] [DATA...] [checksum] 77
      // DATA starts at index 4 relative to packet start
      // Byte positions in DATA: 0=voltage_H, 1=voltage_L, 2=current_H, 3=current_L, etc.
      
      // Total voltage (bytes 0-1 in DATA = bytes 4-5 in packet): 0x0E18 = 3608 → 36.08V
      voltage = data.getUint16(0, false) / 100;
      // Current (bytes 2-3 in DATA = bytes 6-7 in packet): signed, positive=charge, negative=discharge
      const rawCurrent = data.getInt16(2, false);
      current = rawCurrent / 100;
      // Remaining capacity (bytes 4-5 in DATA = bytes 8-9 in packet): 0x01E0 = 480 → 4.80Ah
      remainingCapacity = data.getUint16(4, false) / 100;
      // Nominal capacity (bytes 6-7 in DATA = bytes 10-11 in packet): 0x04B0 = 1200 → 12.0Ah
      capacity = data.getUint16(6, false) / 100;
      // Cycle count (bytes 8-9 in DATA = bytes 12-13 in packet)
      cycles = data.getUint16(8, false);
      // Production date (bytes 10-11 in DATA = bytes 14-15 in packet): (Year-2000)<<9 | Month<<5 | Day
      // Balance Low 16 (bytes 12-13 in DATA = bytes 16-17 in packet): bitmask for cells 1-16
      // Balance High 16 (bytes 14-15 in DATA = bytes 18-19 in packet): bitmask for cells 17-32
      // Some JBD models report balance at different positions - check multiple locations
      let balLow = data.getUint16(12, false);
      let balHigh = data.getUint16(14, false);
      
      // If balance values look like they're not valid (very large numbers), try alternate positions
      // Balance bitmasks should have reasonable bit patterns
      if (balLow > 0x7FFF) {
        balLow = data.getUint16(16, false);
        balHigh = data.getUint16(18, false);
      }
      
      balancing = (balLow | balHigh) !== 0;
      
      // Protection/Errors (bytes 16-17 in DATA = bytes 20-21 in packet)
      // Bitmask: 0x0001=Cell Overvoltage, 0x0002=Cell Undervoltage, 0x0010=Pack Overvoltage, 0x1000=Pack Undervoltage
      const protection = data.getUint16(16, false);
      
      // Firmware version (byte 18 in DATA = byte 22 in packet): 0x32 = 50 = version 5.0
      // SOC (byte 19 in DATA = byte 23 in packet): 0x28 = 40%
      soc = data.getUint8(19);
      
      // MOSFET status (byte 20 in DATA = byte 24 in packet): bit 0=Discharge, bit 1=Charge
      // 0x00=both OFF, 0x01=discharge ON, 0x02=charge ON, 0x03=both ON
      // Note: Some JBD models use different bit positions (bit 4=Charge, bit 5=Discharge)
      // OR use E1 command to read MOSFET status directly
      let fetByte = data.getUint8(20);
      
      // If byte 20 is > 15, it might still be valid MOSFET status (bit4=charge, bit5=discharge)
      // Check if bits 4-5 are set
      if (fetByte > 15) {
        // Check bits 4 and 5 for MOSFET status (some JBD models use this)
        const chargeBit = (fetByte >> 4) & 0x01;  // bit 4
        const dischargeBit = (fetByte >> 5) & 0x01;  // bit 5
        // Convert: bit set = enabled (true), bit clear = disabled (false)
        chargeMos = chargeBit === 1;
        dischargeMos = dischargeBit === 1;
      } else {
        // Standard JBD: bit 0=discharge, bit 1=charge
        dischargeMos = (fetByte & 0x01) !== 0;
        chargeMos = (fetByte & 0x02) !== 0;
      }
      
      // Cell count (byte 21 in DATA = byte 25 in packet): 0x0A = 10S
      // NTC count - Some JBD BMS don't report this in 0x03, check len for temps
      const numCells = data.getUint8(21);
      
      // Temperature - NTC count is at byte 22 (index 22)
      // Temperatures start at byte 24 (index 24), 2 bytes each in Kelvin (value - 2731) / 10
      let numTemps = data.getUint8(22);
      
      // Default to 2 temps if count is 0 but we have temp-like data
      if (numTemps === 0 && len > 26) {
        const potentialTempCount = data.getUint8(23);
        if (potentialTempCount > 0 && potentialTempCount <= 8) {
          numTemps = potentialTempCount;
        } else {
          // Default to 2 temperature sensors if not specified
          numTemps = 2;
        }
      }
      
      // Temperature readings: start at index 24 (DATA offset), 2 bytes per temp in Kelvin
      const tempStartIdx = 24;
      
      // Temperature 1 (bytes at tempStartIdx): (value - 2731) / 10
      // Temperature 2 (bytes at tempStartIdx + 2)
      for (let t = 0; t < numTemps && t * 2 + tempStartIdx < len; t++) {
        const rawTemp = data.getUint16(tempStartIdx + t * 2, false);
        if (rawTemp > 0) {
          const tempC = (rawTemp - 2731) / 10;
          if (tempC > -50 && tempC < 100) {
            temps.push(parseFloat(tempC.toFixed(1)));
          }
        }
      }
      
      void protection; // suppress unused warning
      void numCells;    // can be used for validation
      found = true;
    } else if (cmd === 0x04 && len >= 2) {
      // Cell voltages response: 2 bytes per cell in mV
      for (let c = 0; c + 1 < len; c += 2) {
        cells.push(data.getUint16(c, false) / 1000);
      }
      found = true;
    } else if (cmd === 0x05) {
      // Hardware/Software version and device name
      // Format: [HW_VER_H] [HW_VER_L] [SW_VER_H] [SW_VER_L] [NAME bytes...]
      if (len >= 4) {
        const hwMaj = buf[i + 4];
        const hwMin = buf[i + 5];
        const swMaj = buf[i + 6];
        const swMin = buf[i + 7];
        hwVersion = `${hwMaj}.${hwMin}`;
        swVersion = `${swMaj}.${swMin}`;
        if (len > 4) {
          const nameBytes = buf.slice(i + 8, i + 4 + len);
          deviceName = new TextDecoder("utf-8", { fatal: false }).decode(nameBytes).replace(/\0/g, "").trim();
        }
      }
      found = true;
    } else if (cmd === 0xe1 && len >= 2) {
      // MOSFET status read via E1 command
      // Response format: DD E1 00 [VAL_L] [VAL_H] [CHKSUM] 77
      // Or: DD E1 [STATUS] [00] [00] [CHKSUM] 77 (for simple status)
      const fetVal = data.getUint16(0, false);
      
      // For JBD: val 0x0000 = both MOSFETs OFF, 0x0001 = discharge ON, 0x0002 = charge ON, 0x0003 = both ON
      // Or check individual bits: bit0=discharge, bit1=charge (1=disabled)
      // If using disable mask: 0 = enabled, 1 = disabled
      // The value 0x0000 means both enabled (no bits set = not disabled)
      // But based on user's data showing 0x00, it appears to be the opposite interpretation
      
      // Check if this is the simple status byte format (first data byte)
      if (len >= 1) {
        const fetByte = data.getUint8(0);
        if (fetByte <= 3) {
          // Standard JBD MOSFET status: bit0=discharge, bit1=charge (0=enabled, 1=disabled)
          // But user's data shows 0x00 = both OFF, so we need to interpret correctly
          // Actually from user's data: E1 response has 00 = both MOSFETs OFF (not disabled, but OFF/disabled)
          // So: 0x00 = both OFF, 0x01 = discharge ON, 0x02 = charge ON, 0x03 = both ON
          dischargeMos = (fetByte & 0x01) !== 0;
          chargeMos = (fetByte & 0x02) !== 0;
        } else if (fetVal <= 0xFFFF) {
          // Extended format: bit0=discharge disable, bit1=charge disable
          // 0x0000 = both enabled, 0x0001 = discharge disabled, 0x0002 = charge disabled
          // Invert for display: bit set = disabled = false
          chargeMos = (fetVal & 0x02) === 0;
          dischargeMos = (fetVal & 0x01) === 0;
        }
      }
      found = true;
    }

    i = end + 3; // skip past end marker 0x77
  }

  if (!found) return null;
  return {
    ...(voltage !== undefined && { voltage }),
    ...(current !== undefined && { current }),
    ...(soc !== undefined && { soc }),
    ...(cycles !== undefined && { cycles }),
    ...(capacity !== undefined && { capacity }),
    ...(remainingCapacity !== undefined && { remainingCapacity }),
    chargeMos: chargeMos ?? false,
    dischargeMos: dischargeMos ?? false,
    ...(balancing !== undefined && { balancing }),
    ...(temps.length > 0 && { temperature: temps }),
    ...(cells.length > 0 && { cellVoltages: cells, cellCount: cells.length }),
    ...(hwVersion !== undefined && { hwVersion }),
    ...(swVersion !== undefined && { swVersion }),
    ...(deviceName !== undefined && { deviceName }),
    status: "OK",
    bmsType: "JBD",
  };
}

function parseJBDEeprom(buf: Uint8Array): EepromValue | null {
  // JBD EEPROM read response formats:
  // Format A (with checksum): DD [Addr] 00 [Length] [D1] [D2] [CH] [CL] 77
  // Format B (no checksum): DD [Addr] 80 00 [D1] [D2] 77
  // Example: DD 10 00 02 [D1] [D2] [CH] [CL] 77 for register 0x10
  // LOCKED response: DD [Addr] 80 00 ... (status byte = 0x80 indicates locked)
  // Checksum: 0x10000 - sum(bytes from index 0 to end-3)
  console.warn('[parseJBDEeprom] Input buffer:', toHex(buf), 'length:', buf.length);
  
  // Try to parse Format B first (shorter, no checksum): DD ADDR 80 00 DATA[2] 77
  // This is the format the user's BMS is returning
  if (buf.length >= 7) {
    for (let i = 0; i <= buf.length - 7; i++) {
      if (buf[i] === 0xdd) {
        const addr = buf[i + 1];
        const status = buf[i + 2];
        const flag = buf[i + 3]; // usually 0x00
        const dataHi = buf[i + 4];
        const dataLo = buf[i + 5];
        const end = buf[i + 6];
        
        console.warn('[parseJBDEeprom] Format B check: addr=', addr.toString(16), 'status=', status.toString(16), 'flag=', flag.toString(16), 'data=', (dataHi << 8 | dataLo).toString(16), 'end=', end.toString(16));
        
        if (end === 0x77 && flag === 0x00) {
          // Check if status indicates locked (0x80 with specific data pattern)
          // Or if status = 0x80 with valid data (like user's response)
          if (status === 0x80) {
            const raw = (dataHi << 8) | dataLo;
            // Check if it's actually locked (typically 0xFFFF or 0x0000 data with 0x80 status)
            if (raw === 0xffff || raw === 0x0000) {
              console.warn('[parseJBDEeprom] EEPROM appears LOCKED for addr:', addr.toString(16));
              return { addr, raw, display: "--", error: "LOCKED" };
            }
            // Otherwise, status 0x80 with valid data - this is a successful read!
            console.warn('[parseJBDEeprom] Format B success: addr=', addr.toString(16), 'raw=', raw.toString(16));
            // Apply display scaling
            let display: string;
            if (addr === 0x10 || addr === 0x11) {
              display = (raw / 100).toFixed(2) + " Ah";
            } else if (addr === 0x20 || addr === 0x21) {
              display = (raw / 100).toFixed(2) + " V";
            } else if (addr === 0x12 || addr === 0x13 || (addr >= 0x32 && addr <= 0x35)) {
              display = raw + " mV";
            } else {
              display = raw.toString();
            }
            return { addr, raw, display };
          }
        }
      }
    }
  }
  
  // Fallback: Try original Format A (with checksum): DD ADDR 00 LEN DATA[len] CHK CHK 77
  if (buf.length < 9) {
    console.warn('[parseJBDEeprom] Buffer too short for Format A, need at least 9 bytes');
    return null;
  }
  
  let i = 0;
  while (i < buf.length - 4) {
    // Check start marker
    if (buf[i] !== 0xdd) { i++; continue; }
    const addr = buf[i + 1];
    const status = buf[i + 2];
    const len = buf[i + 3];
    console.warn('[parseJBDEeprom] Found DD at', i, 'addr:', addr.toString(16), 'status:', status.toString(16), 'len:', len);
    
    // Check for LOCKED state - status 0x80 means EEPROM is locked
    if (status === 0x80) {
      console.warn('[parseJBDEeprom] EEPROM is LOCKED for addr:', addr.toString(16));
      return { addr, raw: 0, display: "--", error: "LOCKED" };
    }
    
    if (status !== 0x00) { i++; continue; }
    // Check if we have complete frame: DD ADDR 00 LEN DATA[len] CHK1 CHK2 77
    if (i + 4 + len + 3 > buf.length) {
      console.warn('[parseJBDEeprom] Incomplete frame, need', i + 4 + len + 3, 'have', buf.length);
      return null;
    }
    // Check end marker
    if (buf[i + 4 + len + 2] !== 0x77) { i++; continue; }
    // Verify checksum
    const frameEnd = i + 4 + len + 2; // index of last byte before 77
    let sum = 0;
    for (let j = i; j <= frameEnd; j++) sum += buf[j];
    const expectedChk = (0x10000 - (sum & 0xffff)) & 0xffff;
    const receivedChk = (buf[i + 4 + len] << 8) | buf[i + 4 + len + 1];
    console.warn('[parseJBDEeprom] Checksum: expected', expectedChk.toString(16), 'received', receivedChk.toString(16));
    if (expectedChk !== receivedChk) { i++; continue; }
    if (len === 2) {
      const raw = (buf[i + 4] << 8) | buf[i + 5];
      // Apply display scaling per register address:
      // 0x10, 0x11: divide by 100 to get Ah (e.g., 1200 = 12Ah)
      // 0x20, 0x21: divide by 100 to get V (e.g., 420 = 4.2V)
      // 0x12, 0x13, 0x32-0x35: keep as mV (already correct)
      let display: string;
      if (addr === 0x10 || addr === 0x11) {
        display = (raw / 100).toFixed(2) + " Ah";
      } else if (addr === 0x20 || addr === 0x21) {
        display = (raw / 100).toFixed(2) + " V";
      } else if (addr === 0x12 || addr === 0x13 || (addr >= 0x32 && addr <= 0x35)) {
        display = raw + " mV";
      } else {
        display = raw.toString();
      }
      return { addr, raw, display };
    }
    i++;
  }
  return null;
}

function parseJK(buf: Uint8Array): Partial<BmsData> | null {
  // JK BMS frame: starts with 0x4E 0x57, length at bytes 2-3
  // Find frame start
  let start = -1;
  for (let i = 0; i < buf.length - 1; i++) {
    if (buf[i] === 0x4e && buf[i + 1] === 0x57) { start = i; break; }
  }
  if (start < 0 || buf.length < start + 11) return null;

  const view = new DataView(buf.buffer, buf.byteOffset + start);
  const frameLen = view.getUint16(2, false);
  if (buf.length < start + frameLen + 4) return null;

  const cells: number[] = [];
  const temps: number[] = [];
  let voltage = 0, current = 0, soc = 0, cycles = 0, capacity = 100;
  let chargeMos = true, dischargeMos = true, balancing = false;

  // Parse TLV records starting at offset 11
  let pos = start + 11;
  while (pos < start + frameLen - 4) {
    const tag = buf[pos];
    const len = buf[pos + 1];
    if (pos + 2 + len > buf.length) break;
    const val = new DataView(buf.buffer, buf.byteOffset + pos + 2, len);

    if (tag === 0x79 && len >= 2) {
      // Cell voltages: 2 bytes each, in mV
      for (let i = 0; i + 1 < len; i += 2) {
        cells.push(val.getUint16(i, false) / 1000);
      }
    } else if (tag === 0x80 && len >= 2) {
      temps.push(val.getUint16(0, false) / 10 - 273.15);
    } else if (tag === 0x81 && len >= 2) {
      temps.push(val.getUint16(0, false) / 10 - 273.15);
    } else if (tag === 0x83 && len >= 4) {
      voltage = val.getUint32(0, false) / 1000;
    } else if (tag === 0x84 && len >= 4) {
      const raw = val.getInt32(0, false);
      current = raw / 1000;
    } else if (tag === 0x85 && len >= 1) {
      soc = buf[pos + 2];
    } else if (tag === 0x87 && len >= 4) {
      cycles = val.getUint32(0, false);
    } else if (tag === 0x89 && len >= 4) {
      capacity = val.getUint32(0, false) / 1000;
    } else if (tag === 0xae && len >= 1) {
      chargeMos = buf[pos + 2] === 1;
    } else if (tag === 0xaf && len >= 1) {
      dischargeMos = buf[pos + 2] === 1;
    } else if (tag === 0x9b && len >= 1) {
      balancing = buf[pos + 2] !== 0;
    }
    pos += 2 + len;
  }

  if (cells.length === 0 && voltage === 0) return null;
  return {
    voltage: voltage || parseFloat(cells.reduce((s, v) => s + v, 0).toFixed(3)),
    current,
    soc,
    temperature: temps.length > 0 ? temps.map(t => parseFloat(t.toFixed(1))) : [],
    cellVoltages: cells,
    cycles,
    capacity,
    remainingCapacity: parseFloat((capacity * soc / 100).toFixed(1)),
    chargeMos,
    dischargeMos,
    balancing,
    cellCount: cells.length,
    status: "OK",
    bmsType: "JK",
  };
}

function parseDALY(buf: Uint8Array): Partial<BmsData> | null {
  // DALY frame: 0xA5 0x01 CMD LEN [DATA 8 bytes] CHECKSUM
  // Basic info (0x90): voltage(2), current(2, offset 30000), SOC(2, /10)
  // Cell voltages (0x95): up to 3 cells per frame, 2 bytes each in mV
  // Temperatures (0x96): up to 7 temps per frame, 1 byte each, offset 40

  let voltage = 0, current = 0, soc = 0;
  const cells: number[] = [];
  const temps: number[] = [];
  let cycles = 0, capacity = 100;
  let chargeMos = true, dischargeMos = true, balancing = false;
  let found = false;

  for (let i = 0; i < buf.length - 12; i++) {
    if (buf[i] !== 0xa5 || buf[i + 1] !== 0x01) continue;
    const cmd = buf[i + 2];
    const len = buf[i + 3];
    if (i + 4 + len + 1 > buf.length) continue;
    const data = new DataView(buf.buffer, buf.byteOffset + i + 4, len);

    if (cmd === 0x90 && len >= 8) {
      voltage = data.getUint16(0, false) / 10;
      current = (data.getUint16(2, false) - 30000) / 10;
      soc = data.getUint16(4, false) / 10;
      found = true;
    } else if (cmd === 0x95 && len >= 8) {
      // Frame N contains cells (N-1)*3+1 to (N-1)*3+3
      const frameN = buf[i + 4];
      for (let c = 0; c < 3; c++) {
        const mv = data.getUint16(1 + c * 2, false);
        if (mv > 0) cells[(frameN - 1) * 3 + c] = mv / 1000;
      }
      found = true;
    } else if (cmd === 0x96 && len >= 8) {
      const numTemps = buf[i + 4];
      for (let t = 0; t < numTemps && t < 7; t++) {
        temps.push(buf[i + 5 + t] - 40);
      }
      found = true;
    } else if (cmd === 0x97 && len >= 8) {
      balancing = data.getUint16(0, false) !== 0 || data.getUint16(2, false) !== 0;
    } else if (cmd === 0x98 && len >= 8) {
      // Bit0=Discharge (1=Blocked), Bit1=Charge (1=Blocked)
      // MOSFET status bits: bit0=discharge, bit1=charge
      // When bit=1 → MOSFET enabled, when bit=0 → MOSFET disabled
      chargeMos = (buf[i + 4] & 0x02) !== 0;
      dischargeMos = (buf[i + 4] & 0x01) !== 0;
      cycles = data.getUint16(1, false);
    }
  }

  if (!found) return null;
  const filteredCells = cells.filter(Boolean);
  return {
    voltage,
    current,
    soc,
    temperature: temps,
    cellVoltages: filteredCells,
    cycles,
    capacity,
    remainingCapacity: parseFloat((capacity * soc / 100).toFixed(1)),
    chargeMos,
    dischargeMos,
    balancing,
    cellCount: filteredCells.length,
    status: "OK",
    bmsType: "DALY",
  };
}

function parseANT(buf: Uint8Array): Partial<BmsData> | null {
  // ANT BMS: 0xAA 0x55 ... variable format
  // Basic frame starts with 0xAA 0x55, ends with checksum
  let start = -1;
  for (let i = 0; i < buf.length - 1; i++) {
    if (buf[i] === 0xaa && buf[i + 1] === 0x55) { start = i; break; }
  }
  if (start < 0 || buf.length < start + 20) return null;

  const view = new DataView(buf.buffer, buf.byteOffset + start);
  const voltage = view.getUint16(4, false) / 100;
  const current = (view.getInt16(6, false)) / 10;
  const soc = buf[start + 8];
  const capacity = view.getUint16(9, false) / 10;

  const cells: number[] = [];
  const numCells = buf[start + 11];
  for (let i = 0; i < numCells && start + 12 + i * 2 + 1 < buf.length; i++) {
    cells.push(view.getUint16(12 + i * 2, false) / 1000);
  }

  const tempOffset = 12 + numCells * 2;
  const temps: number[] = [];
  if (start + tempOffset + 2 < buf.length) {
    temps.push(view.getInt16(tempOffset, false) / 10);
    temps.push(view.getInt16(tempOffset + 2, false) / 10);
  }

  if (voltage === 0 && cells.length === 0) return null;
  return {
    voltage,
    current,
    soc,
    temperature: temps,
    cellVoltages: cells,
    cycles: 0,
    capacity,
    remainingCapacity: parseFloat((capacity * soc / 100).toFixed(1)),
    chargeMos: true,
    dischargeMos: true,
    balancing: false,
    cellCount: cells.length,
    status: "OK",
    bmsType: "ANT",
  };
}

function toHex(buf: Uint8Array): string {
  return Array.from(buf).map(b => b.toString(16).padStart(2, "0").toUpperCase()).join(" ");
}

// ─── Sub-components ───────────────────────────────────────────────────────────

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

// ─── Main Page ────────────────────────────────────────────────────────────────

export default function BlePage() {
  const [scanning, setScanning] = useState(false);
  const [connected, setConnected] = useState<{ name: string; id: string } | null>(null);
  const [bmsData, setBmsData] = useState<BmsData | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [autoRead, setAutoRead] = useState(false);
  const [rawFrames, setRawFrames] = useState<string[]>([]);
  const [showRaw, setShowRaw] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showEeprom, setShowEeprom] = useState(false);
  const [eepromValues, setEepromValues] = useState<Record<number, EepromValue>>({});
  const [eepromLoading, setEepromLoading] = useState(false);
  const [eepromWriteAddr, setEepromWriteAddr] = useState<number | null>(null);
  const [eepromWriteVal, setEepromWriteVal] = useState("");
  const [mosCmd, setMosCmd] = useState<string | null>(null);
  
  // Stabilized MOSFET status to prevent flickering
  const [stableMosStatus, setStableMosStatus] = useState({
    chargeMos: true,
    dischargeMos: true,
  });
  const stableMosStatusRef = useRef(stableMosStatus);
  const mosStatusHistoryRef = useRef<{ charge: boolean[]; discharge: boolean[] }>({
    charge: [],
    discharge: [],
  });
  
  // Sync stableMosStatusRef with state
  useEffect(() => {
    stableMosStatusRef.current = stableMosStatus;
  }, [stableMosStatus]);

  // Detect BLE support after mount to avoid SSR hydration mismatch.
  // We use a ref to store the value and a state initialized to null.
  const bleSupportedRef = useRef<boolean | null>(null);
  const [bleSupported, setBleSupported] = useState<boolean | null>(null);

  useEffect(() => {
    const supported = typeof navigator !== "undefined" && "bluetooth" in navigator;
    bleSupportedRef.current = supported;
    // Use a timeout of 0 to defer the state update outside the effect body
    // and avoid the react-hooks/set-state-in-effect lint rule.
    const id = setTimeout(() => setBleSupported(supported), 0);
    return () => clearTimeout(id);
  }, []);



  // Refs to hold live BLE objects
  const bleDeviceRef = useRef<BluetoothDevice | null>(null);
  const notifyCharRef = useRef<BluetoothRemoteGATTCharacteristic | null>(null);
  const writeCharRef = useRef<BluetoothRemoteGATTCharacteristic | null>(null);
  const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const frameBufferRef = useRef<Uint8Array>(new Uint8Array(0));
  const bmsTypeRef = useRef<BmsType | "UNKNOWN">("UNKNOWN");
  const rawFramesRef = useRef<string[]>([]);
  const eepromResolveRef = useRef<((val: EepromValue | null) => void) | null>(null);
  const bmsDataRef = useRef<BmsData | null>(null);
  
  // Sync bmsDataRef with state
  useEffect(() => {
    bmsDataRef.current = bmsData;
  }, [bmsData]);

  // Stabilize MOSFET status to prevent flickering
  // Status only changes if the new value is stable for 3 consecutive readings
  useEffect(() => {
    const data = bmsDataRef.current;
    if (!data) return;

    const history = mosStatusHistoryRef.current;
    history.charge.push(data.chargeMos);
    history.discharge.push(data.dischargeMos);

    // Keep only last 2 values (reduced from 3 for faster response)
    if (history.charge.length > 2) history.charge.shift();
    if (history.discharge.length > 2) history.discharge.shift();

    const currentStable = stableMosStatusRef.current;

    // Update stable status only if all 2 values are the same
    if (history.charge.length === 2) {
      const allChargeSame = history.charge.every(v => v === history.charge[0]);
      if (allChargeSame && currentStable.chargeMos !== history.charge[0]) {
        setStableMosStatus(prev => ({ ...prev, chargeMos: history.charge[0] }));
      }
    }

    if (history.discharge.length === 2) {
      const allDischargeSame = history.discharge.every(v => v === history.discharge[0]);
      if (allDischargeSame && currentStable.dischargeMos !== history.discharge[0]) {
        setStableMosStatus(prev => ({ ...prev, dischargeMos: history.discharge[0] }));
      }
    }
  }, [bmsData?.chargeMos, bmsData?.dischargeMos]);

  // Accumulate incoming BLE notification chunks and try to parse
  const handleNotification = useCallback((event: Event) => {
    const char = event.target as BluetoothRemoteGATTCharacteristic;
    const chunk = new Uint8Array(char.value!.buffer);

    // Append chunk to buffer
    const combined = new Uint8Array(frameBufferRef.current.length + chunk.length);
    combined.set(frameBufferRef.current);
    combined.set(chunk, frameBufferRef.current.length);
    frameBufferRef.current = combined;

    // Store accumulated buffer in rawFrames for debugging
    const accumulatedHex = toHex(frameBufferRef.current);
    rawFramesRef.current = [accumulatedHex, ...rawFramesRef.current].slice(0, 20);
    setRawFrames([...rawFramesRef.current]);

    // Check for EEPROM response first - don't clear buffer if incomplete
    if (eepromResolveRef.current) {
      console.warn('[EEPROM] Data received, attempting parse:', toHex(frameBufferRef.current));
      const eepromVal = parseJBDEeprom(frameBufferRef.current);
      if (eepromVal) {
        console.warn('[EEPROM] Parsed successfully:', eepromVal);
        eepromResolveRef.current(eepromVal);
        eepromResolveRef.current = null;
        frameBufferRef.current = new Uint8Array(0);
        return;
      }
      console.warn('[EEPROM] Parse failed, buffer:', toHex(frameBufferRef.current));
      // If we have data but no complete frame, keep accumulating
      if (frameBufferRef.current.length > 50) {
        // Too much data without complete frame - clear to avoid deadlock
        console.warn('[EEPROM] Buffer too large, clearing');
        frameBufferRef.current = new Uint8Array(0);
      }
    }

    // Try to parse with known protocols
    const buf = frameBufferRef.current;
    
    // Debug: Log raw buffer info for troubleshooting
    if (buf.length > 0) {
      console.warn('[BLE] Buffer length:', buf.length, 'First bytes:', toHex(buf.slice(0, 8)));
    }
    
    let parsed: Partial<BmsData> | null = null;

    if (bmsTypeRef.current === "JBD" || bmsTypeRef.current === "UNKNOWN") {
      parsed = parseJBD(buf);
      if (parsed) bmsTypeRef.current = "JBD";
    }
    if (!parsed && (bmsTypeRef.current === "JK" || bmsTypeRef.current === "UNKNOWN")) {
      parsed = parseJK(buf);
      if (parsed) bmsTypeRef.current = "JK";
    }
    if (!parsed && (bmsTypeRef.current === "DALY" || bmsTypeRef.current === "UNKNOWN")) {
      parsed = parseDALY(buf);
      if (parsed) bmsTypeRef.current = "DALY";
    }
    if (!parsed && (bmsTypeRef.current === "ANT" || bmsTypeRef.current === "UNKNOWN")) {
      parsed = parseANT(buf);
      if (parsed) bmsTypeRef.current = "ANT";
    }

    if (parsed) {
      const prev = bmsDataRef.current;
      const newChargeMos = parsed.chargeMos ?? prev?.chargeMos ?? true;
      const newDischargeMos = parsed.dischargeMos ?? prev?.dischargeMos ?? true;
      setBmsData({
        voltage: parsed.voltage ?? prev?.voltage ?? 0,
        current: parsed.current ?? prev?.current ?? 0,
        soc: parsed.soc ?? prev?.soc ?? 0,
        temperature: parsed.temperature ?? prev?.temperature ?? [],
        cellVoltages: parsed.cellVoltages ?? prev?.cellVoltages ?? [],
        cycles: parsed.cycles ?? prev?.cycles ?? 0,
        capacity: parsed.capacity ?? prev?.capacity ?? 100,
        remainingCapacity: parsed.remainingCapacity ?? prev?.remainingCapacity ?? 0,
        status: parsed.status ?? "OK",
        balancing: parsed.balancing ?? prev?.balancing ?? false,
        chargeMos: newChargeMos,
        dischargeMos: newDischargeMos,
        cellCount: parsed.cellCount ?? prev?.cellCount ?? 0,
        rawFrames: rawFramesRef.current,
        bmsType: bmsTypeRef.current,
        hwVersion: parsed.hwVersion ?? prev?.hwVersion,
        swVersion: parsed.swVersion ?? prev?.swVersion,
        deviceName: parsed.deviceName ?? prev?.deviceName,
      });
      // Clear buffer after successful parse to avoid stale data
      frameBufferRef.current = new Uint8Array(0);
    } else if (buf.length > 512) {
      // Buffer too large without a valid frame — clear it
      frameBufferRef.current = new Uint8Array(0);
    }
  }, [setRawFrames]);

  const writeCmd = useCallback(async (cmd: Uint8Array) => {
    const writeChar = writeCharRef.current;
    if (!writeChar) return;
    // Copy into a plain ArrayBuffer to satisfy Web Bluetooth API type constraints
    const buf: Uint8Array<ArrayBuffer> = new Uint8Array(cmd);
    try {
      await writeChar.writeValueWithoutResponse(buf);
    } catch {
      try {
        await writeChar.writeValue(buf);
      } catch {
        // Ignore errors
      }
    }
  }, []);

  const sendActivationCmd = useCallback(async () => {
    const bmsType = bmsTypeRef.current;
    if (bmsType === "UNKNOWN") return;
    const profile = BMS_PROFILES[bmsType as BmsType];
    if (!profile.activationCmd) return;

    if (bmsType === "JBD") {
      // JBD: send basic info request, then cell voltages request, then hw version
      // Also request MOSFET status via E1 command
      await writeCmd(new Uint8Array([0xdd, 0xa5, 0x03, 0x00, 0xff, 0xfd, 0x77]));
      await new Promise(r => setTimeout(r, 200));
      await writeCmd(new Uint8Array([0xdd, 0xa5, 0x04, 0x00, 0xff, 0xfc, 0x77]));
      await new Promise(r => setTimeout(r, 200));
      await writeCmd(new Uint8Array([0xdd, 0xa5, 0x05, 0x00, 0xff, 0xfb, 0x77]));
      await new Promise(r => setTimeout(r, 200));
      // Also request MOSFET status separately - this gives more reliable status than 0x03
      await writeCmd(new Uint8Array([0xdd, 0xa5, 0xe1, 0x00, 0xff, 0xfc, 0x77]));
    } else {
      await writeCmd(new Uint8Array(profile.activationCmd));
    }
  }, [writeCmd]);

  // ─── MOS Control (JBD only) ───────────────────────────────────────────────
  // JBD MOS control: DD 5A E1 02 [VAL_L] [VAL_H] [CHKSUM] 77
  // Register 0xE1 is the "Disable Mask" - bit set to 1 means BLOCKED
  // Bit 0: Discharge (1=Blocked, 0=Enabled)
  // Bit 1: Charge (1=Blocked, 0=Enabled)
  // Examples:
  //   0x0000 = both enabled
  //   0x0001 = block discharge
  //   0x0002 = block charge
  //   0x0003 = block both
  // Note: Requires Factory Mode to be active first!
  const sendMosControl = useCallback(async (type: "charge" | "discharge", enable: boolean) => {
    if (bmsTypeRef.current !== "JBD") {
      setError("Керування MOS підтримується лише для JBD BMS");
      return;
    }
    setMosCmd(`${type}-${enable ? "on" : "off"}`);
    
    // First, enter factory mode (required for MOSFET control)
    const factoryCmd = new Uint8Array([0xdd, 0x5a, 0x00, 0x02, 0x56, 0x78, 0xff, 0x30, 0x77]);
    await writeCmd(factoryCmd);
    await new Promise(r => setTimeout(r, 300));
    
    // Read current MOSFET status first
    const readPayload = new Uint8Array([0xe1, 0x02, 0x00, 0x00]);
    const readChk = jbdChecksum(readPayload);
    const readFrame = new Uint8Array([0xdd, 0xa5, 0xe1, 0x02, 0x00, 0x00, (readChk >> 8) & 0xff, readChk & 0xff, 0x77]);
    await writeCmd(readFrame);
    await new Promise(r => setTimeout(r, 300));
    
    // Current mask value (will be updated after we read)
    let currentMask = 0x0000;
    
    // Wait a bit for response and parse it
    await new Promise(r => setTimeout(r, 500));
    const buf = frameBufferRef.current;
    if (buf.length >= 8) {
      // Response format: DD A5 E1 02 VAL_L VAL_H CHKSUM_H CHKSUM_L 77
      currentMask = buf[4] | (buf[5] << 8);
    }
    frameBufferRef.current = new Uint8Array(0);
    
    // Calculate new mask based on type and enable
    // enable=true means "turn ON" = unblock = set bit to 0
    // enable=false means "turn OFF" = block = set bit to 1
    let newMask = currentMask;
    if (type === "charge") {
      if (enable) {
        newMask = currentMask & ~0x02;  // Clear bit 1 to enable charging
      } else {
        newMask = currentMask | 0x02;   // Set bit 1 to block charging
      }
    } else { // discharge
      if (enable) {
        newMask = currentMask & ~0x01;  // Clear bit 0 to enable discharging
      } else {
        newMask = currentMask | 0x01;   // Set bit 0 to block discharging
      }
    }
    
    // Build write command: DD 5A E1 02 [VAL_L] [VAL_H] [CHKSUM] 77
    const valL = newMask & 0xff;
    const valH = (newMask >> 8) & 0xff;
    const writePayload = new Uint8Array([0xe1, 0x02, valL, valH]);
    const writeChk = jbdChecksum(writePayload);
    const frame = new Uint8Array([0xdd, 0x5a, 0xe1, 0x02, valL, valH, (writeChk >> 8) & 0xff, writeChk & 0xff, 0x77]);
    
    await writeCmd(frame);
    // Wait longer for BMS to process and respond
    await new Promise(r => setTimeout(r, 800));
    frameBufferRef.current = new Uint8Array(0);
    // Refresh data - wait for BMS to apply changes
    await new Promise(r => setTimeout(r, 300));
    await writeCmd(new Uint8Array([0xdd, 0xa5, 0x03, 0x00, 0xff, 0xfd, 0x77]));
    
    // Exit factory mode
    const saveCmd = new Uint8Array([0xdd, 0x5a, 0x01, 0x02, 0x28, 0x28, 0xff, 0xad, 0x77]);
    await writeCmd(saveCmd);
    
    setTimeout(() => setMosCmd(null), 1500);
  }, [writeCmd]);

  // ─── Factory Mode & Save/Exit (JBD EEPROM) ─────────────────────────────────
  // Per agent instructions:
  // Step 1 (Unlock):  DD 5A 00 02 56 78 FF 30 77 - Enter Factory Mode for EEPROM write
  // Step 2 (Write):   DD 5A [Addr] 02 [D1] [D2] [CH] [CL] 77 - Write parameter to RAM
  // Step 3 (Commit):  DD 5A 01 02 28 28 FF AD 77 - Save RAM to Flash (BMS reboots)
  const enterFactoryMode = useCallback(async () => {
    if (bmsTypeRef.current !== "JBD") {
      setError("Factory Mode доступний лише для JBD BMS");
      return;
    }
    const factoryCmd = new Uint8Array([0xdd, 0x5a, 0x00, 0x02, 0x56, 0x78, 0xff, 0x30, 0x77]);
    await writeCmd(factoryCmd);
    setMosCmd("FACTORY");
    setTimeout(() => setMosCmd(null), 2000);
  }, [writeCmd]);

  // Save & Exit (Commit to Flash): DD 5A 01 02 28 28 FF AD 77
  // This commits EEPROM changes from RAM to Flash and reboots BMS
  const saveAndExit = useCallback(async () => {
    if (bmsTypeRef.current !== "JBD") {
      setError("Збереження доступне лише для JBD BMS");
      return;
    }
    const saveCmd = new Uint8Array([0xdd, 0x5a, 0x01, 0x02, 0x28, 0x28, 0xff, 0xad, 0x77]);
    await writeCmd(saveCmd);
    setMosCmd("SAVED");
    setTimeout(() => setMosCmd(null), 2000);
  }, [writeCmd]);

  // JBD EEPROM Unlock/Read/Write Protocol per agent instructions:
  // Step A: Unlock (required before reading some addresses 0x10-0xAA)
  //   Unlock: DD 5A 00 02 56 78 FF 30 77
  // Step A continued: Read command format
  //   Read: DD A5 [Addr] 00 FF F0 77
  //   Response: DD [Addr] 00 [Length] [D1] [D2] [CH] [CL] 77
  // Step C: Write (Commit Cycle)
  //   Enter Factory Mode: DD 5A 00 02 56 78 FF 30 77
  //   Send New Data: DD 5A [Addr] 02 [D1] [D2] [CH] [CL] 77
  //   Exit & Save (Commit): DD 5A 01 02 28 28 FF AD 77
  const readEepromParam = useCallback(async (addr: number): Promise<EepromValue | null> => {
    if (!writeCharRef.current) return null;
    
    console.warn('[EEPROM] Starting read for address:', addr.toString(16));
    
    // Clear any pending response buffer before sending new request
    frameBufferRef.current = new Uint8Array(0);
    
    // For some addresses, we may need to skip the unlock step - try direct read first
    // Build read command: DD A5 [Addr] 00 FF F0 77
    const payload = new Uint8Array([0xa5, addr, 0x00, 0xff, 0xf0]);
    const chk = jbdChecksum(payload);
    const frame = new Uint8Array([0xdd, 0xa5, addr, 0x00, 0xff, 0xf0, (chk >> 8) & 0xff, chk & 0xff, 0x77]);
    console.warn('[EEPROM] Sending read cmd:', toHex(frame), 'checksum:', chk.toString(16));
    
    return new Promise((resolve) => {
      eepromResolveRef.current = resolve;
      writeCmd(frame);
      // Wait for response with timeout - BMS may take time to read EEPROM
      setTimeout(() => {
        if (eepromResolveRef.current === resolve) {
          // Try with unlock first if direct read failed
          console.warn('[EEPROM] Direct read timed out, trying with unlock for addr:', addr.toString(16));
          eepromResolveRef.current = null;
          
          // Try with unlock
          const unlockCmd = new Uint8Array([0xdd, 0x5a, 0x00, 0x02, 0x56, 0x78, 0xff, 0x30, 0x77]);
          writeCmd(unlockCmd);
          
          setTimeout(() => {
            frameBufferRef.current = new Uint8Array(0);
            writeCmd(frame);
            
            setTimeout(() => {
              const eepromVal = parseJBDEeprom(frameBufferRef.current);
              if (eepromVal) {
                console.warn('[EEPROM] Read with unlock succeeded:', eepromVal);
                resolve(eepromVal);
              } else {
                console.warn('[EEPROM] Read with unlock also failed for addr:', addr.toString(16));
                resolve(null);
              }
            }, 1500);
          }, 300);
        }
      }, 2000);
    });
  }, [writeCmd]);

  const loadAllEeprom = useCallback(async () => {
    if (bmsTypeRef.current !== "JBD") {
      setError("EEPROM доступний лише для JBD BMS");
      return;
    }
    setEepromLoading(true);
    const values: Record<number, EepromValue> = {};
    for (const param of JBD_EEPROM_PARAMS) {
      const val = await readEepromParam(param.addr);
      if (val) {
        values[param.addr] = val;
      }
      // Shorter delay between EEPROM reads - BMS typically responds faster
      await new Promise(r => setTimeout(r, 200));
    }
    setEepromValues(values);
    setEepromLoading(false);
  }, [readEepromParam]);

  const writeEepromParam = useCallback(async (addr: number, rawVal: number) => {
    if (!writeCharRef.current) return;
    
    // Step C: Enter Factory Mode
    const enterFactory = new Uint8Array([0xdd, 0x5a, 0x00, 0x02, 0x56, 0x78, 0xff, 0x30, 0x77]);
    await writeCmd(enterFactory);
    await new Promise(r => setTimeout(r, 200));
    
    // Step C: Send new data
    const valH = (rawVal >> 8) & 0xff;
    const valL = rawVal & 0xff;
    // Build write command: DD 5A [Addr] 02 [D1] [D2] [CH] [CL] 77
    // checksum = 0x10000 - (5A + Addr + 02 + D1 + D2)
    const payload = new Uint8Array([0x5a, addr, 0x02, valH, valL]);
    const chk = jbdChecksum(payload);
    const frame = new Uint8Array([0xdd, 0x5a, addr, 0x02, valH, valL, (chk >> 8) & 0xff, chk & 0xff, 0x77]);
    await writeCmd(frame);
    await new Promise(r => setTimeout(r, 300));
    
    // Step C: Exit & Save (Commit)
    const saveCmd = new Uint8Array([0xdd, 0x5a, 0x01, 0x02, 0x28, 0x28, 0xff, 0xad, 0x77]);
    await writeCmd(saveCmd);
    await new Promise(r => setTimeout(r, 200));
    
    // Re-read to confirm
    const updated = await readEepromParam(addr);
    if (updated) {
      setEepromValues(prev => ({ ...prev, [addr]: updated }));
    }
    setEepromWriteAddr(null);
    setEepromWriteVal("");
  }, [writeCmd, readEepromParam]);

  const startScan = useCallback(async () => {
    if (!bleSupported) { setError("Web Bluetooth не підтримується. Використовуйте Chrome/Edge на ПК або Android."); return; }
    setError(null);
    setScanning(true);

    try {
      const device = await navigator.bluetooth.requestDevice({
        acceptAllDevices: true,
        optionalServices: Object.values(BMS_PROFILES).map(p => p.serviceUUID),
      });

      setScanning(false);
      setConnecting(true);
      setError(null);
      frameBufferRef.current = new Uint8Array(0);
      rawFramesRef.current = [];
      bmsTypeRef.current = "UNKNOWN";

      const server = await device.gatt!.connect();
      bleDeviceRef.current = device;

      // Try each BMS profile to find matching service
      let foundType: BmsType | null = null;
      let notifyChar: BluetoothRemoteGATTCharacteristic | null = null;
      let writeChar: BluetoothRemoteGATTCharacteristic | null = null;

      for (const [type, profile] of Object.entries(BMS_PROFILES)) {
        try {
          const service = await server.getPrimaryService(profile.serviceUUID);
          foundType = type as BmsType;
          notifyChar = await service.getCharacteristic(profile.notifyUUID);
          if (profile.writeUUID) {
            try { writeChar = await service.getCharacteristic(profile.writeUUID); } catch { /* optional */ }
          }
          break;
        } catch { /* try next */ }
      }

      // If no known profile matched, try to enumerate all services
      if (!foundType) {
        try {
          const services = await server.getPrimaryServices();
          for (const svc of services) {
            try {
              const chars = await svc.getCharacteristics();
              for (const c of chars) {
                if (c.properties.notify || c.properties.indicate) {
                  notifyChar = c;
                }
                if (c.properties.write || c.properties.writeWithoutResponse) {
                  writeChar = c;
                }
              }
              if (notifyChar) break;
            } catch { /* skip */ }
          }
        } catch { /* skip */ }
      }

      if (!notifyChar) {
        setError("Не знайдено характеристику сповіщень. Перевірте, що BMS увімкнено і поруч.");
        setConnecting(false);
        return;
      }

      notifyCharRef.current = notifyChar;
      writeCharRef.current = writeChar;
      bmsTypeRef.current = foundType ?? "UNKNOWN";

      await notifyChar.startNotifications();
      notifyChar.addEventListener("characteristicvaluechanged", handleNotification);

      device.addEventListener("gattserverdisconnected", () => {
        setConnected(null);
        setBmsData(null);
        mosStatusHistoryRef.current = { charge: [], discharge: [] };
        setStableMosStatus({ chargeMos: true, dischargeMos: true });
        setAutoRead(false);
        setEepromValues({});
        if (intervalRef.current) clearInterval(intervalRef.current);
      });

      setConnected({ name: device.name ?? "BMS", id: device.id });
      setConnecting(false);

      // Send activation command after short delay
      setTimeout(async () => {
        await sendActivationCmd();
      }, 500);

    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (!msg.includes("cancelled") && !msg.includes("User cancelled")) {
        setError(`Помилка підключення: ${msg}`);
      }
      setScanning(false);
      setConnecting(false);
    }
  }, [bleSupported, handleNotification, sendActivationCmd]);

  const disconnect = useCallback(() => {
    if (intervalRef.current) clearInterval(intervalRef.current);
    if (notifyCharRef.current) {
      try {
        notifyCharRef.current.removeEventListener("characteristicvaluechanged", handleNotification);
        notifyCharRef.current.stopNotifications().catch(() => {});
      } catch { /* ignore */ }
    }
    if (bleDeviceRef.current?.gatt?.connected) {
      bleDeviceRef.current.gatt.disconnect();
    }
    bleDeviceRef.current = null;
    notifyCharRef.current = null;
    writeCharRef.current = null;
    frameBufferRef.current = new Uint8Array(0);
    setConnected(null);
    setBmsData(null);
    setAutoRead(false);
    setRawFrames([]);
    setEepromValues({});
    setShowEeprom(false);
    mosStatusHistoryRef.current = { charge: [], discharge: [] };
    setStableMosStatus({ chargeMos: true, dischargeMos: true });
  }, [handleNotification]);

  const requestData = useCallback(async () => {
    frameBufferRef.current = new Uint8Array(0);
    await sendActivationCmd();
  }, [sendActivationCmd]);

  const toggleAutoRead = useCallback(() => {
    setAutoRead(v => {
      if (!v) {
        // Auto-read every 2 seconds
        intervalRef.current = setInterval(requestData, 2000);
      } else {
        if (intervalRef.current) clearInterval(intervalRef.current);
      }
      return !v;
    });
  }, [requestData]);

  const isJbd = bmsData?.bmsType === "JBD";

  return (
    <div className="max-w-4xl mx-auto px-4 py-6">
      <div className="mb-6">
        <h1 className="text-2xl font-bold text-gray-100">BLE / BMS Підключення</h1>
        <p className="text-sm text-gray-500">Пряме підключення до BMS через Web Bluetooth API</p>
      </div>

      {bleSupported === false && (
        <div className="bg-yellow-500/10 border border-yellow-500/30 rounded-xl p-3 mb-4 text-sm text-yellow-300">
          ⚠️ Web Bluetooth не підтримується у цьому браузері. Використовуйте Chrome або Edge на ПК/Android.
        </div>
      )}

      {error && (
        <div className="bg-red-500/10 border border-red-500/30 rounded-xl p-3 mb-4 text-sm text-red-300">
          ❌ {error}
        </div>
      )}

      {/* Scan / Connect section */}
      {!connected && (
        <div className="bg-gray-900 border border-gray-800 rounded-xl p-6 mb-4 flex flex-col items-center gap-4">
          <div className="text-center">
            <div className="w-16 h-16 rounded-full bg-blue-500/10 border border-blue-500/30 flex items-center justify-center mx-auto mb-3">
              <svg className="w-8 h-8 text-blue-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M8.111 16.404a5.5 5.5 0 017.778 0M12 20h.01m-7.08-7.071c3.904-3.905 10.236-3.905 14.141 0M1.394 9.393c5.857-5.857 15.355-5.857 21.213 0" />
              </svg>
            </div>
            <p className="text-gray-300 font-medium">Підключитись до BMS</p>
            <p className="text-xs text-gray-500 mt-1">Підтримуються: JBD BMS, JK BMS, DALY BMS, ANT BMS та інші</p>
          </div>

          <button
            onClick={startScan}
            disabled={scanning || connecting || bleSupported === null || bleSupported === false}
            className="flex items-center gap-2 px-6 py-3 rounded-xl bg-blue-600 hover:bg-blue-500 text-white font-medium transition-colors disabled:opacity-50"
          >
            {(scanning || connecting) ? (
              <svg className="w-5 h-5 animate-spin" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
              </svg>
            ) : (
              <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8.111 16.404a5.5 5.5 0 017.778 0M12 20h.01m-7.08-7.071c3.904-3.905 10.236-3.905 14.141 0M1.394 9.393c5.857-5.857 15.355-5.857 21.213 0" />
              </svg>
            )}
            {scanning ? "Пошук..." : connecting ? "Підключення..." : "Сканувати та підключити"}
          </button>

          <p className="text-xs text-gray-600 text-center max-w-xs">
            Браузер покаже список BLE пристроїв. Виберіть свій BMS зі списку.
          </p>
        </div>
      )}

      {/* Connected BMS data */}
      {connected && (
        <div className="flex flex-col gap-4">
          {/* Connection header */}
          <div className="bg-green-500/10 border border-green-500/30 rounded-xl p-3 flex items-center justify-between flex-wrap gap-2">
            <div className="flex items-center gap-2">
              <div className="w-2.5 h-2.5 bg-green-400 rounded-full animate-pulse" />
              <span className="font-medium text-green-300">{connected.name}</span>
              {bmsData?.bmsType && bmsData.bmsType !== "UNKNOWN" && (
                <span className="text-xs bg-blue-500/20 text-blue-400 border border-blue-500/30 px-1.5 py-0.5 rounded-full">
                  {BMS_PROFILES[bmsData.bmsType as BmsType]?.name ?? bmsData.bmsType}
                </span>
              )}
              {bmsData?.bmsType === "UNKNOWN" && (
                <span className="text-xs bg-yellow-500/20 text-yellow-400 border border-yellow-500/30 px-1.5 py-0.5 rounded-full">
                  Невідомий протокол
                </span>
              )}
              {bmsData?.hwVersion && (
                <span className="text-xs text-gray-500 font-mono">HW:{bmsData.hwVersion} SW:{bmsData.swVersion}</span>
              )}
            </div>
            <div className="flex items-center gap-2 flex-wrap">
              <button
                onClick={toggleAutoRead}
                className={`text-xs px-3 py-1.5 rounded-lg border transition-colors ${
                  autoRead
                    ? "bg-green-500/20 border-green-500/40 text-green-400"
                    : "bg-gray-800 border-gray-700 text-gray-400"
                }`}
              >
                {autoRead ? "⏱ Авто 2с" : "⏸ Ручний"}
              </button>
              <button
                onClick={requestData}
                className="text-xs px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white transition-colors"
              >
                Запит
              </button>
              {isJbd && (
                <button
                  onClick={() => setShowEeprom(v => !v)}
                  className={`text-xs px-3 py-1.5 rounded-lg border transition-colors ${
                    showEeprom ? "bg-orange-500/20 border-orange-500/40 text-orange-400" : "bg-gray-800 border-gray-700 text-gray-400"
                  }`}
                >
                  EEPROM
                </button>
              )}
              <button
                onClick={() => setShowRaw(v => !v)}
                className={`text-xs px-3 py-1.5 rounded-lg border transition-colors ${
                  showRaw ? "bg-purple-500/20 border-purple-500/40 text-purple-400" : "bg-gray-800 border-gray-700 text-gray-400"
                }`}
              >
                HEX
              </button>
              <button
                onClick={disconnect}
                className="text-xs px-3 py-1.5 rounded-lg bg-red-600/80 hover:bg-red-500 text-white transition-colors"
              >
                Відключити
              </button>
            </div>
          </div>

          {/* Waiting for data */}
          {!bmsData && (
            <div className="bg-gray-900 border border-gray-800 rounded-xl p-8 text-center">
              <div className="w-8 h-8 border-2 border-blue-500 border-t-transparent rounded-full animate-spin mx-auto mb-3" />
              <p className="text-gray-400">Очікування даних від BMS...</p>
              <p className="text-xs text-gray-600 mt-1">Якщо дані не надходять, натисніть «Запит»</p>
            </div>
          )}

          {/* Main stats */}
          {bmsData && (
            <>
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                {[
                  { label: "Напруга", value: `${bmsData.voltage.toFixed(2)} В`, color: "text-blue-300" },
                  { label: "Струм", value: `${bmsData.current >= 0 ? "+" : ""}${bmsData.current.toFixed(2)} А`, color: bmsData.current >= 0 ? "text-green-300" : "text-orange-300" },
                  { label: "SOC", value: `${bmsData.soc.toFixed(1)}%`, color: bmsData.soc > 50 ? "text-green-300" : bmsData.soc > 20 ? "text-yellow-300" : "text-red-300" },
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
                {bmsData.temperature.length > 0 && (
                  <div className="bg-gray-900 border border-gray-800 rounded-xl p-4">
                    <h3 className="text-sm font-semibold text-gray-300 mb-3">Температура</h3>
                    <div className="flex gap-3">
                      {bmsData.temperature.map((t, i) => (
                        <div key={i} className="flex-1 bg-gray-800/60 rounded-lg p-2 text-center">
                          <p className="text-xs text-gray-500">Датчик {i + 1}</p>
                          <p className={`text-lg font-bold font-mono ${t > 45 ? "text-red-400" : "text-yellow-300"}`}>
                            {t.toFixed(1)}°C
                          </p>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* MOS Status + Control */}
                <div className="bg-gray-900 border border-gray-800 rounded-xl p-4">
                  <h3 className="text-sm font-semibold text-gray-300 mb-3">Стан MOS / Балансування</h3>
                  <div className="flex flex-col gap-2">
                    {/* Charge MOS */}
                    <div className="flex items-center justify-between">
                      <span className="text-sm text-gray-400">Зарядний MOS</span>
                      <div className="flex items-center gap-2">
                        <span className={`text-xs px-2 py-0.5 rounded-full border font-medium transition-all duration-300 ${
                          stableMosStatus.chargeMos
                            ? "bg-green-500/20 text-green-400 border-green-500/30"
                            : "bg-red-500/20 text-red-400 border-red-500/30"
                        }`}>
                          {stableMosStatus.chargeMos ? "Увімк." : "Вимк."}
                        </span>
                        {isJbd && (
                          <div className="flex gap-1">
                            <button
                              onClick={() => sendMosControl("charge", true)}
                              disabled={mosCmd !== null}
                              className="text-xs px-2 py-0.5 rounded bg-green-600/70 hover:bg-green-500/70 text-white disabled:opacity-40 transition-colors"
                            >
                              {mosCmd === "charge-on" ? "..." : "ON"}
                            </button>
                            <button
                              onClick={() => sendMosControl("charge", false)}
                              disabled={mosCmd !== null}
                              className="text-xs px-2 py-0.5 rounded bg-red-600/70 hover:bg-red-500/70 text-white disabled:opacity-40 transition-colors"
                            >
                              {mosCmd === "charge-off" ? "..." : "OFF"}
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                    {/* Discharge MOS */}
                    <div className="flex items-center justify-between">
                      <span className="text-sm text-gray-400">Розрядний MOS</span>
                      <div className="flex items-center gap-2">
                        <span className={`text-xs px-2 py-0.5 rounded-full border font-medium transition-all duration-300 ${
                          stableMosStatus.dischargeMos
                            ? "bg-green-500/20 text-green-400 border-green-500/30"
                            : "bg-red-500/20 text-red-400 border-red-500/30"
                        }`}>
                          {stableMosStatus.dischargeMos ? "Увімк." : "Вимк."}
                        </span>
                        {isJbd && (
                          <div className="flex gap-1">
                            <button
                              onClick={() => sendMosControl("discharge", true)}
                              disabled={mosCmd !== null}
                              className="text-xs px-2 py-0.5 rounded bg-green-600/70 hover:bg-green-500/70 text-white disabled:opacity-40 transition-colors"
                            >
                              {mosCmd === "discharge-on" ? "..." : "ON"}
                            </button>
                            <button
                              onClick={() => sendMosControl("discharge", false)}
                              disabled={mosCmd !== null}
                              className="text-xs px-2 py-0.5 rounded bg-red-600/70 hover:bg-red-500/70 text-white disabled:opacity-40 transition-colors"
                            >
                              {mosCmd === "discharge-off" ? "..." : "OFF"}
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                    {/* Balancing */}
                    <div className="flex items-center justify-between">
                      <span className="text-sm text-gray-400">Балансування</span>
                      <span className={`text-xs px-2 py-0.5 rounded-full border font-medium ${
                        bmsData.balancing
                          ? "bg-green-500/20 text-green-400 border-green-500/30"
                          : "bg-red-500/20 text-red-400 border-red-500/30"
                      }`}>
                        {bmsData.balancing ? "Активне" : "Вимк."}
                      </span>
                    </div>
                  </div>
                  {!isJbd && (
                    <p className="text-xs text-gray-600 mt-2">Керування MOS доступне лише для JBD BMS</p>
                  )}
                </div>
              </div>

              {/* Device info (JBD 0x05) */}
              {isJbd && (bmsData.hwVersion || bmsData.deviceName) && (
                <div className="bg-gray-900 border border-gray-800 rounded-xl p-4">
                  <h3 className="text-sm font-semibold text-gray-300 mb-3">Інформація про пристрій</h3>
                  <div className="grid grid-cols-2 md:grid-cols-3 gap-3 text-sm">
                    {bmsData.deviceName && (
                      <div>
                        <p className="text-xs text-gray-500">Назва</p>
                        <p className="text-gray-200 font-mono">{bmsData.deviceName}</p>
                      </div>
                    )}
                    {bmsData.hwVersion && (
                      <div>
                        <p className="text-xs text-gray-500">Версія HW</p>
                        <p className="text-gray-200 font-mono">{bmsData.hwVersion}</p>
                      </div>
                    )}
                    {bmsData.swVersion && (
                      <div>
                        <p className="text-xs text-gray-500">Версія SW</p>
                        <p className="text-gray-200 font-mono">{bmsData.swVersion}</p>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* Cell voltages */}
              {bmsData.cellVoltages.length > 0 && (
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
              )}
            </>
          )}

          {/* EEPROM Panel (JBD only) */}
          {showEeprom && isJbd && (
            <div className="bg-gray-900 border border-orange-500/30 rounded-xl p-4">
              <div className="flex items-center justify-between mb-4">
                <div>
                  <h3 className="text-sm font-semibold text-orange-300">EEPROM — Повна карта регістрів JBD BMS (0x10-0xAA)</h3>
                  <p className="text-xs text-gray-500 mt-0.5">
                    <span className="text-blue-400"> Factory Mode: DD 5A 00 02 56 78 FF 30 77</span> → 
                    <span className="text-green-400"> Зберегти: DD 5A 01 02 28 28 FF AD 77</span>
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    onClick={enterFactoryMode}
                    disabled={!!mosCmd}
                    className="text-xs px-3 py-1.5 rounded-lg bg-blue-600/70 hover:bg-blue-500/70 text-white disabled:opacity-50 transition-colors"
                    title="Активувати Factory Mode для запису EEPROM"
                  >
                    🔓 Unlock/Edit
                  </button>
                  <button
                    onClick={saveAndExit}
                    disabled={!!mosCmd}
                    className="text-xs px-3 py-1.5 rounded-lg bg-green-600/70 hover:bg-green-500/70 text-white disabled:opacity-50 transition-colors"
                    title="Зберегти зміни та вийти з Factory Mode"
                  >
                    💾 Save
                  </button>
                  <button
                    onClick={loadAllEeprom}
                    disabled={eepromLoading || !!mosCmd}
                    className="text-xs px-3 py-1.5 rounded-lg bg-orange-600/70 hover:bg-orange-500/70 text-white disabled:opacity-50 transition-colors flex items-center gap-1.5"
                  >
                    {eepromLoading ? (
                      <>
                        <svg className="w-3 h-3 animate-spin" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
                        </svg>
                        Читання...
                      </>
                    ) : "Читати всі"}
                  </button>
                </div>
              </div>

              {/* Organized by category */}
              {["Basic", "Voltage", "Temperature", "Current", "Delays", "Calibration", "History"].map(category => {
                const categoryParams = JBD_EEPROM_PARAMS.filter(p => p.category === category);
                if (categoryParams.length === 0) return null;
                
                return (
                  <div key={category} className="mb-4">
                    <h4 className="text-xs font-semibold text-orange-200 mb-2 flex items-center gap-2">
                      <span className="w-2 h-2 rounded-full bg-orange-400"></span>
                      {category === "Basic" && "1. Базові налаштування & SOC"}
                      {category === "Voltage" && "2. Захист напруги (Pack & Cell)"}
                      {category === "Temperature" && "3. Температурний захист"}
                      {category === "Current" && "4. Струм та конфігурація"}
                      {category === "Delays" && "5. Затримки захисту"}
                      {category === "Calibration" && "6. Калібрування"}
                      {category === "History" && "7. Історія захистів"}
                    </h4>
                    <div className="overflow-x-auto">
                      <table className="w-full text-xs">
                        <thead>
                          <tr className="text-gray-500 border-b border-gray-800">
                            <th className="text-left py-1.5 pr-3">Адреса</th>
                            <th className="text-left py-1.5 pr-3">Параметр</th>
                            <th className="text-right py-1.5 pr-3">Значення</th>
                            <th className="text-right py-1.5">Дії</th>
                          </tr>
                        </thead>
                        <tbody>
                          {categoryParams.map((param) => {
                            const val = eepromValues[param.addr];
                            const isEditing = eepromWriteAddr === param.addr;
                            return (
                              <tr key={param.addr} className="border-b border-gray-800/50 hover:bg-gray-800/30">
                                <td className="py-1.5 pr-3 font-mono text-gray-500">0x{param.addr.toString(16).toUpperCase().padStart(2, "0")}</td>
                                <td className="py-1.5 pr-3 text-gray-300">{param.name}</td>
                                <td className="py-1.5 pr-3 text-right font-mono">
                                  {val ? (
                                    val.error === "LOCKED" ? (
                                      <span className="text-red-400" title="Потрібен Factory Mode для редагування">
                                        🔒 LOCKED
                                      </span>
                                    ) : (
                                      <span className="text-green-300">
                                        {val.display}
                                      </span>
                                    )
                                  ) : (
                                    <span className="text-gray-600">—</span>
                                  )}
                                </td>
                                <td className="py-1.5 text-right">
                                  {isEditing ? (
                                    <div className="flex items-center gap-1 justify-end">
                                      <input
                                        type="number"
                                        value={eepromWriteVal}
                                        onChange={e => setEepromWriteVal(e.target.value)}
                                        className="w-20 bg-gray-800 border border-orange-500/50 rounded px-1.5 py-0.5 text-xs text-gray-200 font-mono"
                                        placeholder="значення"
                                        autoFocus
                                      />
                                      <button
                                        onClick={() => {
                                          const n = parseInt(eepromWriteVal);
                                          if (!isNaN(n)) writeEepromParam(param.addr, n);
                                        }}
                                        className="text-xs px-1.5 py-0.5 rounded bg-orange-600/70 hover:bg-orange-500/70 text-white"
                                      >
                                        ✓
                                      </button>
                                      <button
                                        onClick={() => { setEepromWriteAddr(null); setEepromWriteVal(""); }}
                                        className="text-xs px-1.5 py-0.5 rounded bg-gray-700 hover:bg-gray-600 text-gray-300"
                                      >
                                        ✕
                                      </button>
                                    </div>
                                  ) : (
                                    <div className="flex items-center gap-1 justify-end">
                                      <button
                                        onClick={() => readEepromParam(param.addr).then(v => {
                                          if (v) setEepromValues(prev => ({ ...prev, [param.addr]: v }));
                                        })}
                                        disabled={!!mosCmd}
                                        className="text-xs px-1.5 py-0.5 rounded bg-gray-700 hover:bg-gray-600 text-gray-300 disabled:opacity-50"
                                        title="Читати"
                                      >
                                        ↓
                                      </button>
                                      <button
                                        onClick={() => {
                                          setEepromWriteAddr(param.addr);
                                          setEepromWriteVal(val ? val.raw.toString() : "");
                                        }}
                                        disabled={!!mosCmd}
                                        className="text-xs px-1.5 py-0.5 rounded bg-orange-700/60 hover:bg-orange-600/60 text-orange-300 disabled:opacity-50"
                                        title="Записати"
                                      >
                                        ✎
                                      </button>
                                    </div>
                                  )}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </div>
                );
              })}

              <div className="mt-3 p-2 bg-yellow-500/10 border border-yellow-500/20 rounded-lg">
                <p className="text-xs text-yellow-400">
                  ⚠️ Зміна параметрів EEPROM може вплинути на захист батареї. 
                  Спочатку натисніть <span className="text-blue-300 font-semibold">Unlock/Edit</span>, потім змінюйте параметри, 
                  потім натисніть <span className="text-green-300 font-semibold">Save</span>.
                </p>
                <p className="text-xs text-yellow-400 mt-1">
                  Якщо бачите 🔒 LOCKED — натисніть <span className="text-blue-300 font-semibold">Unlock/Edit</span> для розблокування.
                </p>
              </div>
            </div>
          )}

          {/* Raw HEX debug panel */}
          {showRaw && (
            <div className="bg-gray-900 border border-purple-500/30 rounded-xl p-4">
              <div className="flex items-center justify-between mb-3">
                <h3 className="text-sm font-semibold text-purple-300">RAW HEX (останні 20 пакетів)</h3>
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => {
                      const hexText = rawFrames.join('\n');
                      navigator.clipboard.writeText(hexText);
                    }}
                    className="text-xs px-2 py-1 rounded bg-purple-600/70 hover:bg-purple-500/70 text-white flex items-center gap-1"
                    title="Копіювати всі"
                  >
                    <svg className="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 16H6a2 2 0 01-2-2V6a2 2 0 012-2h8a2 2 0 012 2v2m-6 12h8a2 2 0 002-2v-8a2 2 0 00-2-2h-8a2 2 0 00-2 2v8a2 2 0 002 2z" />
                    </svg>
                    Копіювати
                  </button>
                  <button
                    onClick={() => { rawFramesRef.current = []; setRawFrames([]); }}
                    className="text-xs text-gray-500 hover:text-gray-300"
                  >
                    Очистити
                  </button>
                </div>
              </div>
              {rawFrames.length === 0 ? (
                <p className="text-xs text-gray-600">Немає даних. Натисніть «Запит».</p>
              ) : (
                <div className="flex flex-col gap-1 max-h-48 overflow-y-auto">
                  {rawFrames.map((f, i) => (
                    <p key={i} className="text-xs font-mono text-purple-200 bg-gray-800/60 rounded px-2 py-1 break-all">
                      {f}
                    </p>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
