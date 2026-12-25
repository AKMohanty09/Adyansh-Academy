import {
  Atom,
  Award,
  BookOpen,
  Brain,
  Calculator,
  Compass,
  Cpu,
  FlaskConical,
  Globe,
  History,
  Landmark,
  Languages,
  Scale,
  Shield,
  Sigma,
  Sparkles,
  type LucideIcon,
} from 'lucide-react';

export const SUBJECT_ICON_MAP: Record<string, LucideIcon> = {
  BookOpen,
  Calculator,
  Sigma,
  Atom,
  FlaskConical,
  Globe,
  Compass,
  Scale,
  Landmark,
  History,
  Brain,
  Cpu,
  Languages,
  Shield,
  Sparkles,
  Award,
};

export const SUBJECT_ICONS: Array<{ name: string; label: string }> = [
  { name: 'BookOpen', label: 'Book' },
  { name: 'Calculator', label: 'Math' },
  { name: 'Sigma', label: 'Algebra' },
  { name: 'Atom', label: 'Physics' },
  { name: 'FlaskConical', label: 'Chemistry' },
  { name: 'Globe', label: 'Geography' },
  { name: 'Compass', label: 'Navigation' },
  { name: 'Scale', label: 'Polity / Law' },
  { name: 'Landmark', label: 'Governance' },
  { name: 'History', label: 'History' },
  { name: 'Brain', label: 'Reasoning' },
  { name: 'Cpu', label: 'Computer' },
  { name: 'Languages', label: 'English' },
  { name: 'Shield', label: 'Defence' },
  { name: 'Sparkles', label: 'Current Affairs' },
  { name: 'Award', label: 'Mock Tests' },
];

export function SubjectIcon({ name, className = 'w-5 h-5' }: { name?: string; className?: string }) {
  const Icon = (name && SUBJECT_ICON_MAP[name]) || BookOpen;
  return <Icon className={className} />;
}
