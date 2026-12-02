# Task: use the IAS 3D model design

The owner of IAS Florida prefers this 3D model over the one you made. Please replace yours with this one.

## What's in this folder
- `model3d.js`: the finished code. Use it as is.
- `SPEC.md`: exactly how it looks and behaves.
- `demo.html`: open it in a browser to see the target. It shows 7 made-up sample buildings.

## Do this
1. Open `demo.html` and look at all 7 shapes. This is the design to match.
2. Copy `model3d.js` into your project unchanged. Don't rewrite it, add a library (Three.js, WebGL) or change the colors, sizes or motion.
3. On the page that shows the model, add the canvas and its data, exactly as in SPEC.md "Page contract", and the canvas CSS from SPEC.md.
4. Build the data from your records: shape, floors, and for each unit: id, name, where, spot, floor, condition, label (in the
   customer's language), url. Send nothing else: no costs, notes, serial numbers or addresses.
5. Under it, show the hint "Drag to turn it. Tap a unit." / "Arrastre para girar. Toque un equipo." and a plain list of units with a
   colored dot, each linking to the same page (for people who can't use the drawing).
6. Remove your old 3D model code.

## Check before you finish
- All 7 shapes look like demo.html.
- A unit that needs repair is red and pulses. Good is green, watch is amber, not checked is grey.
- Dragging turns it; tapping a unit opens its page; the page still scrolls on a phone.
- With Reduce Motion turned on, nothing moves by itself.
- Works in English and Spanish.

## If something doesn't fit
If your project's data is different (for example, a unit's location is free text), map it to `inside`, `attic`, `outside` or `roof`
and say what you assumed. Ask the owner before changing the look. Explain in plain words: the owner is not a developer.
