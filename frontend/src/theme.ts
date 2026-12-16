// Palette tuned against reference/reel-frame-main.jpg (a phone photo, so tune by eye).
export type RGB = readonly [number, number, number]

export const BULL: RGB = [25, 230, 160]
export const BEAR: RGB = [255, 61, 110]
export const ACCENT: RGB = [47, 123, 255]
export const TEXT = '#e6edf3'
export const MUTED = '#7d8590'
export const GRID = 'rgba(120, 140, 170, 0.10)'

export const rgba = (c: RGB, a: number) => `rgba(${c[0]},${c[1]},${c[2]},${a})`

export const FONT_LABEL = '"Rajdhani", "Segoe UI", sans-serif'
export const FONT_MONO = '"JetBrains Mono", Consolas, monospace'
