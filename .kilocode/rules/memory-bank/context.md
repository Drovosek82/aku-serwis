# Active Context: Next.js Starter Template

## Current State

**Template Status**: ✅ Ready for development

The template is a clean Next.js 16 starter with TypeScript and Tailwind CSS 4. It's ready for AI-assisted expansion to build any type of application.

## Session: 2026-03-03

- [x] Added JBD BMS preset to Settings firmware generator (service 0xFF00, char 0xFF01)
- [x] Added MOSFET control buttons to BLE page (JBD only) - turn charge/discharge ON/OFF
- [x] Fixed ESLint warnings with useCallback dependencies

## Recently Completed

- [x] Base Next.js 16 setup with App Router
- [x] TypeScript configuration with strict mode
- [x] Tailwind CSS 4 integration
- [x] ESLint configuration
- [x] Memory bank documentation
- [x] Recipe system for common features
- [x] BMS Monitor app with Dashboard, BLE Scanner, Settings pages
- [x] ESP32-C3 Super Mini board preset in Settings (LED=GPIO8 active-LOW, RX=20, TX=21)
- [x] Firmware generator updated to use NimBLE-Arduino (lower RAM usage, C3-compatible)
- [x] Arduino IDE instructions updated for ESP32C3 Dev Module + USB CDC On Boot
- [x] BLE page rewritten with real Web Bluetooth GATT connection (no more mock data)
- [x] JK BMS, DALY BMS, ANT BMS protocol parsers implemented
- [x] Raw HEX debug panel added (toggle with HEX button) for unknown BMS debugging
- [x] Added @types/web-bluetooth dev dependency for TypeScript support
- [x] Added JBD BMS (Jiabaida/Smart BMS) protocol support — service 0xFF00, commands DD A5 03 (basic info) + DD A5 04 (cell voltages), full parser for voltage/current/SOC/cells/temps/MOS/cycles
- [x] JBD 0x05 command support — hardware/software version and device name parsing
- [x] JBD MOS control — ON/OFF buttons for charge and discharge MOSFET (commands 0xE1/0xE2)
- [x] JBD EEPROM read/write panel — 17 protection parameters, read via 0xE1, write via 0xE2
- [x] Auto-read interval changed from 3s to 2s for more responsive data display
- [x] Fixed JBD MOSFET control command format (using DD A5 E1 04 instead of DD 5A E1)
- [x] Fixed EEPROM reading to handle fragmented responses from BMS
- [x] Added copy HEX button to RAW debug panel
- [x] Fixed JBD MOSFET control to use EEPROM write format (DD 5A E2) instead of read format
- [x] Fixed RAW HEX panel to show accumulated BLE buffer instead of individual chunks (fixes truncated/offset indices issue)
- [x] Added diagnostic console logging for BLE chunk debugging
- [x] Fixed JBD MOSFET control to use direct register 0xE1 (not EEPROM 0xE2)
- [x] Corrected MOSFET bit masks: bit0=discharge, bit1=charge (1=disable)
- [x] Fixed MOSFET status reading - corrected bit assignments for JBD and DALY parsers
- [x] Fixed MOSFET control command: now uses EEPROM write format (0xE2) with addresses 0x0001 (charge) and 0x0002 (discharge)
- [x] Fixed MOSFET status display: bit=1 means MOSFET enabled, bit=0 means disabled (inverted logic)
- [x] Added debug logging for EEPROM read commands to diagnose reading issues
- [x] Fixed JBD MOSFET control using register 0xE1 Disable Mask with Factory Mode entry/exit
- [x] Added MOSFET status debug logging in parseJBD (logs byte value and decoded status)
- [x] Added useEffect to track MOSFET state changes in UI with change indicators
- [x] Increased delays in sendMosControl for better BMS response handling (800ms + 300ms before refresh)
- [x] Added detailed MOSFET state logging in handleNotification with bmsDataRef to track state updates
- [x] Added diagnostic log at the start of CMD 3 parsing block in parseJBD to trace why MOSFET logging isn't appearing
- [x] Added diagnostic log before CMD 3 condition check to see cmd/len values
- [x] Changed JBD diagnostic logs from console.log to console.warn for better visibility in browser console
- [x] Added detailed JBD MOSFET frame logging with multiple interpretations to debug status display issues
- [x] Fixed MOSFET status flickering by adding hysteresis stabilization (3-reading history, status changes only when stable)
- [x] Removed all console.log/console.warn debug statements from ble/page.tsx
- [x] Cleaned up unused variables and commented code from ble/page.tsx
- [x] Added EEPROM locked state detection (status 0x80 returns error "LOCKED")
- [x] Renamed Factory button to "Unlock/Edit", added Save button for EEPROM changes
- [x] Fixed MOSFET status byte position from index 20 to index 25
- [x] Fixed JBD 0x03 parser byte positions per protocol spec (corrected all DATA indices) per JBD protocol
- [x] Fixed JBD temperature detection - handles missing NTC count field by auto-detecting temp data
- [x] Fixed MOSFET status flickering by adding hysteresis stabilization (3-reading history, status changes only when stable)
- [x] Removed all console.log/console.warn debug statements from ble/page.tsx
- [x] Cleaned up unused variables and commented code from ble/page.tsx
- [x] Fix JBD BMS: MOSFET status, EEPROM reading, and balancing display
- [x] Parse MOSFET status from E1 command (more reliable than from 0x03 data)
- [x] Add E1 command to periodic data refresh for accurate MOSFET status
- [x] Fix temperature parsing: NTC count at byte 22, temps start at byte 24
- [x] Handle JBD models with bit4=charge, bit5=discharge in MOSFET byte

| File/Directory | Purpose | Status |
|----------------|---------|--------|
| `src/app/page.tsx` | Home page | ✅ Ready |
| `src/app/layout.tsx` | Root layout | ✅ Ready |
| `src/app/globals.css` | Global styles | ✅ Ready |
| `.kilocode/` | AI context & recipes | ✅ Ready |

## Current Focus

BMS Monitor app is built and deployed. The app has 3 pages:
1. Dashboard - aggregated ESP32 bridge data with auto-refresh
2. BLE Scanner - direct BMS connection via Web Bluetooth API
3. Settings - ESP32 firmware code generator for Arduino IDE

## Quick Start Guide

### To add a new page:

Create a file at `src/app/[route]/page.tsx`:
```tsx
export default function NewPage() {
  return <div>New page content</div>;
}
```

### To add components:

Create `src/components/` directory and add components:
```tsx
// src/components/ui/Button.tsx
export function Button({ children }: { children: React.ReactNode }) {
  return <button className="px-4 py-2 bg-blue-600 text-white rounded">{children}</button>;
}
```

### To add a database:

Follow `.kilocode/recipes/add-database.md`

### To add API routes:

Create `src/app/api/[route]/route.ts`:
```tsx
import { NextResponse } from "next/server";

export async function GET() {
  return NextResponse.json({ message: "Hello" });
}
```

## Available Recipes

| Recipe | File | Use Case |
|--------|------|----------|
| Add Database | `.kilocode/recipes/add-database.md` | Data persistence with Drizzle + SQLite |

## Pending Improvements

- [ ] Add more recipes (auth, email, etc.)
- [ ] Add example components
- [ ] Add testing setup recipe

## Session History

| Date | Changes |
|------|---------|
| Initial | Template created with base setup |
