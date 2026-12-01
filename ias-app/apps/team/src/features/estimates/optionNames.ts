/**
 * Name for an option added in the builder. Estimates started with the
 * Good / Better / Best presets keep using the preset names; any other estimate
 * (e.g. one that began with a single "Option 1") continues "Option 2", "Option 3"…
 * so an estimate never mixes the two styles.
 */
export function nextOptionName(existing: readonly string[], presets: readonly string[], numbered: (n: number) => string): string {
  const used = new Set(existing.map((name) => name.trim()));
  const presetStyle = existing.length > 0 && existing.every((name) => presets.includes(name.trim()));
  if (presetStyle) {
    const preset = presets.find((name) => !used.has(name));
    if (preset) return preset;
  }
  for (let n = existing.length + 1; ; n++) {
    const name = numbered(n);
    if (!used.has(name)) return name;
  }
}
