/** Joins class names, skipping falsy values. */
export const cx = (...parts: (string | false | null | undefined)[]) => parts.filter(Boolean).join(' ');

/** Semantic tones shared by badges, icon tiles, signals, KPI cards and progress bars. */
export type Tone = 'primary' | 'success' | 'warning' | 'danger' | 'neutral' | 'indigo' | 'violet' | 'slate' | 'cyan';
