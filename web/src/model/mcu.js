// ATmega1284P (DIP-40)
export const DIP40 = [
  'PB0', 'PB1', 'PB2', 'PB3', 'PB4', 'PB5', 'PB6', 'PB7', 'RESET', 'VCC',
  'GND', 'XTAL2', 'XTAL1', 'PD0', 'PD1', 'PD2', 'PD3', 'PD4', 'PD5', 'PD6',
  'PD7', 'PC0', 'PC1', 'PC2', 'PC3', 'PC4', 'PC5', 'PC6', 'PC7', 'AVCC',
  'GND2', 'AREF', 'PA7', 'PA6', 'PA5', 'PA4', 'PA3', 'PA2', 'PA1', 'PA0',
];
export const FUNCS = {
  PB0: 'XCK0/T0', PB1: 'T1/CLKO', PB2: 'AIN0/INT2', PB3: 'AIN1/OC0A', PB4: 'OC0B/SS', PB5: 'MOSI', PB6: 'MISO', PB7: 'SCK',
  PD0: 'RXD0', PD1: 'TXD0', PD2: 'INT0/RXD1', PD3: 'INT1/TXD1', PD4: 'OC1B/XCK1', PD5: 'OC1A', PD6: 'OC2B/ICP1', PD7: 'OC2A',
  PC0: 'SCL', PC1: 'SDA', PC2: 'TCK', PC3: 'TMS', PC4: 'TDO', PC5: 'TDI', PC6: 'TOSC1', PC7: 'TOSC2',
};
export const isIO = (n) => /^P[A-D][0-7]$/.test(n);
// "PD3" -> 27 (A=0..D=3, *8 + bit); "PD3" -> host name "D3"
export const pinIndex = (n) => (n.charCodeAt(1) - 65) * 8 + +n[2];
export const pinName = (i) => 'P' + String.fromCharCode(65 + (i >> 3)) + (i & 7);
export const hostName = (i) => String.fromCharCode(65 + (i >> 3)) + (i & 7);
export const JTAG = ['PC2', 'PC3', 'PC4', 'PC5'];
