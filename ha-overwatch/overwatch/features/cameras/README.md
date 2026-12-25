# Camera wall (`features/cameras/`)

The camera grid beside the floor plan and on `cameras.html`: which cameras show (driven by triggered zones and each camera's switch), live video or snapshots on tiles, the pop-up and full screen. Live video itself is played through `OWLive` (`modules/ow-camera-live.js`).

The four files are one feature split for size. They are classic scripts, each wrapped in its own function, and share private state and helpers through `window.OW_CamInternal` (written `CW` in the code). A function used only inside its own file stays a plain function; one used by another file is exported at the top of its file as `CW.name = name`. Load them in this order, after `modules/ow-camera-live.js` and the dashboard runtime:

| File | Contents |
| --- | --- |
| `ow-cam-core.js` | Constants and state, server-stored camera on/off state, snapshot URLs, which cameras are active (a zone's `cameras_off` leaves a camera out of that zone only, #20) and their order (`orderCameras`, D-052: pinned first, then by the device's Camera order setting using the zone, group and camera order numbers), mosaic layout: `computeGrid` (equal grid) and `computeFitLayout` (tiles shaped to each camera, D-036), learned camera shapes, HD or SD (`camQuality`), and one entry per camera when Home Assistant has each channel as a camera (`channelsByCamera`) |
| `ow-cam-grid.js` | The grid (each tile's place is its `data-order` and CSS `order`, never a DOM move, which would pause its video), live video on tiles (`syncTileLive`: one start at a time, because a browser allows only six connections to the add-on port), `layoutCameraGrid` (places tiles, relays out on resize and when a shape is learned), snapshot refresh, failure handling, the pop-up |
| `ow-cam-status-bar.js` | The camera count in the status bar, the camera rows and buttons in the status overlay, the Retry button |
| `ow-cam-wall.js` | The update loop, pop-up buttons, full screen, the camera-page sidebar, start-up. Load last |
