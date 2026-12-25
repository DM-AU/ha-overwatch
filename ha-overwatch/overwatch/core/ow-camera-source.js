/* HA Overwatch: where a camera comes from, and what its hardware says it is (D-087). Used by the dashboard and the server. */
const OW_CAMERA_SOURCES = { unifiprotect: 'UniFi Protect', onvif: 'ONVIF', mqtt: 'MQTT', ffmpeg: 'FFmpeg', generic: 'Generic camera', tplink: 'TP-Link', synology_dsm: 'Synology', motioneye: 'motionEye', hikvisioncam: 'Hikvision', dlink: 'D-Link' };
const cameraSource = platform => OW_CAMERA_SOURCES[platform] || String(platform || '').split('_').filter(Boolean).map(w => w[0].toUpperCase() + w.slice(1)).join(' ');
// Its serial number and network addresses. Fillers such as 0000 and unknown say nothing.
const cameraHardware = device => [device?.serial_number, ...(device?.connections || []).filter(c => c[0] === 'mac').map(c => c[1])]
  .map(v => String(v || '').toLowerCase().replace(/[^a-z0-9]/g, '')).filter(v => v.length >= 6 && /\d/.test(v) && new Set(v).size > 2);
if (typeof module !== "undefined") module.exports = { cameraSource, cameraHardware };
