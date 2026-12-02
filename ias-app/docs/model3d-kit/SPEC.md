# IAS 3D model: specification

The owner's chosen design (Dec 2, 2026). Rebuild it exactly as written here. Don't replace it with a library or a different look.
Source of truth: `portal/static/portal/model3d.js` (119 lines). If this page and the code disagree, the code wins.

## What it is
A small drawn 3D picture of a customer's home or building, with each AC unit shown as a colored box. The customer turns it by dragging
and taps a unit to open its page. It is built from a few facts: the type of place, the number of floors, and where each unit sits.
It is **not** a scan or a copy of the real house: no photos, no floor plans, no address on the drawing.

## Technology
- Plain JavaScript and one HTML `<canvas>` with its 2D context. **No library** (no Three.js, no WebGL), no network calls, no images.
- Draws flat polygons in 3D, projects them to the screen, and sorts them back to front (painter's method).
- Works on phones, tablets and computers, and inside the iPhone apps (they show the web page).
- About 120 lines. Runs at 60 frames a second on a phone.

## Page contract
The page provides two elements, then loads the script with `defer`:
```html
<canvas id="model" role="img" aria-label="3D"></canvas>
<script type="application/json" id="model-data">{ ...data... }</script>
```
The script reads both once on load. If either is missing it does nothing.

Canvas style (from `portal/static/portal/app.css`):
```css
.stage canvas{width:100%;height:340px;display:block;touch-action:pan-y;cursor:grab;border-radius:18px;
  background:radial-gradient(ellipse at 50% 35%,rgba(56,189,248,.2),transparent 65%),linear-gradient(180deg,#071a30,#050b14)}
.stage canvas:active{cursor:grabbing}
```
Under the canvas there's a hint, "Drag to turn it. Tap a unit." / "Arrastre para girar. Toque un equipo." On the home page, there's also a list
of units (legend) with a colored dot and the same links, so it works without the drawing (accessibility).

## Data (JSON)
```json
{ "shape": "house", "floors": 1,
  "units": [ { "id": 2, "name": "Condenser", "where": "Side yard", "spot": "outside", "floor": 1,
               "condition": "repair", "label": "Needs repair", "url": "/app/unit/2/" } ] }
```
| Field | Values | Notes |
|---|---|---|
| shape | `house`, `townhouse`, `condo`, `office`, `tower`, `store`, `warehouse` | Unknown shapes draw as a house |
| floors | 1 to 60 | At least 1 |
| units[].spot | `inside`, `attic`, `outside`, `roof` | Where the unit sits |
| units[].floor | 1 to floors | Used only for `inside` |
| units[].condition | `good`, `watch`, `repair`, or `""` (not checked) | From the newest finding the technician shared |
| units[].label | Condition in the customer's language | Shown on hover: "name: label" |
| units[].url | Link to that unit's page | Opened on tap |
Only these fields are sent. Never put costs, notes, serial numbers, addresses or anything private in this data.

## Building sizes (width, depth, floor height, in drawing units)
| shape | W | D | H per floor | Roof |
|---|---|---|---|---|
| house | 7 | 5.4 | 2.3 | Peaked (gable), 1.9 high |
| townhouse | 4 | 6 | 2.3 | Peaked (gable), 1.9 high |
| condo | 5.4 | 4.6 | 1.9 | None (open top) |
| office | 8 | 6 | 1.9 | Flat slab |
| tower | 5 | 5 | 1 | Flat slab |
| store | 8.5 | 5.5 | 2.8 | Flat slab |
| warehouse | 10 | 6.5 | 3.2 | Flat slab |
- At most **14 floor slabs** are drawn. More floors are squeezed into 14 (a 40-floor tower shows 14).
- With more than 4 slabs, the floor height becomes `max(0.8, 9 / slabs)` so tall buildings fit.
- The building is centered on (0, 0). Up is z.

## What is drawn
1. **Ground:** a square, `#0f3a2e` at 55% opacity, size 0.85 x the longer side in every direction. Always behind everything.
2. **Floors:** one see-through box per floor, 26% opacity. Office and tower `#2b6cb0` (blue glass); all others `#e2e8f0` (light).
3. **Windows:** on the front and back of every floor, `max(2, round(W / 1.7))` windows, `#7dd3fc`, from 34% to 76% of the floor height.
   The middle window of the ground floor's front is a **door**, `#fb923c` (orange), 72% of the floor height tall.
4. **Roof:** house and townhouse get a peaked roof, `#c2410c` (burnt orange), 50% opacity, 0.3 overhang. Office, tower, store and
   warehouse get a flat slab `#475569`, 0.16 thick. Condo gets none.
5. **Units:** solid boxes (97% opacity, white edge 1.4 px), colored by condition:
   | condition | color |
   |---|---|
   | good | `#10b981` green |
   | watch | `#f59e0b` amber |
   | repair | `#f43f5e` red, with a **pulsing red glow** |
   | not checked | `#94a3b8` grey |
   Placement:
   - `inside`: on its floor, spread in a grid across the footprint (units on the same floor share the grid).
   - `attic`: just above the top floor under a peaked roof; otherwise in the top floor's upper part.
   - `roof`: on top of the roof (house roofs: at the peak height).
   - `outside`: on the ground to the right of the building, in columns of 4, 1.25 apart.
   Size: at most 0.95, less when many units share a level; height at most 75% of a floor.
6. Thin edges on every face (`rgba(186,230,253,.35)`; windows `.7`).

## Camera and light
- Starts turned at yaw -0.65 rad, tilted at pitch 0.5 rad. Tilt is limited to 0.15 to 1.2.
- **Turns slowly by itself** (0.00013 rad per ms) until the person first touches it.
- Fits itself to the canvas: scale is the smaller of width / (diagonal + 1.2 (+2 if any outside units)) and
  height / (height + diagonal x 0.62 + 3). Sharp on Retina (device pixel ratio up to 2).
- Simple light: faces turned toward the viewer are brighter (62% to 100%), tops get +12%.
- Faces of units, windows and doors that face away are hidden. Building walls stay visible (see-through look).

## Touch and mouse
- **Drag:** left/right turns (130 px per radian), up/down tilts (220 px per radian).
- **Tap** (moved less than 7 px): opens the tapped unit's page. If nothing is directly under the finger, the nearest unit within 26 px counts.
- **Hover** (mouse): a dark label at the top, "Condenser: Needs repair".
- `touch-action: pan-y` so the page still scrolls up and down on phones.

## Reduced motion
If the device asks for less motion: no turning by itself, no pulsing glow. It draws once, and again on mouse move and resize.

## Where it shows
- Customer app home page, the customer's first place (`portal/templates/portal/home.html`), with the legend list.
- A place's page (`portal/templates/portal/place.html`).
- Data comes from `model3d()` in `portal/views.py`. Shape and floors are set by the office on the property (or chosen at sign-up);
  each unit's spot and floor are set on the equipment.

## How to check it is right
Open `exports/3d-model-kit/demo.html` (made with the kit) and compare it with your version, shape by shape: house, townhouse, condo,
office, tower, store, warehouse. Check: a red unit pulses, tapping a unit opens its link, dragging turns it, the page still scrolls on a
phone, and Reduced Motion stops the movement.
