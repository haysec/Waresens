import { BrainCircuit, Bug, Fingerprint, Lock, Mail, Network, ShieldCheck, UsersRound, type LucideIcon } from 'lucide-react';
import type { Tone } from '../ui';

/** Icon and accent tone for a course/module category. The tone is only an accent (icon tile, top
 * edge), never the card background. Red is deliberately absent: it is reserved for errors. */
const THEMES: Record<string, { icon: LucideIcon; tone: Tone }> = {
  phishing: { icon: Mail, tone: 'primary' },
  passwords: { icon: Fingerprint, tone: 'indigo' },
  social_engineering: { icon: UsersRound, tone: 'cyan' },
  'social-engineering': { icon: UsersRound, tone: 'cyan' },
  ransomware: { icon: Lock, tone: 'violet' },
  malware: { icon: Bug, tone: 'violet' },
  rgpd: { icon: ShieldCheck, tone: 'slate' },
  network: { icon: Network, tone: 'cyan' },
  ai_security: { icon: BrainCircuit, tone: 'indigo' },
};
export function courseTheme(category: string) {
  return THEMES[category] || (category.includes('social') ? THEMES.social_engineering : { icon: ShieldCheck, tone: 'primary' as Tone });
}
