import {
  ChartScatterIcon,
  ChefHatIcon,
  CodeXmlIcon,
  DramaIcon,
  GraduationCapIcon,
  LandmarkIcon,
  ScaleIcon,
  SlidersHorizontalIcon,
  SparklesIcon,
  SpellCheckIcon,
  StethoscopeIcon,
  type LucideIcon,
} from 'lucide-react';
import type { profilesType } from 'utils';

import { cn } from '@/utils';

// Typed against the catalog, so a new profile without a glyph fails the typecheck.
const profileIcons: Record<profilesType, LucideIcon> = {
  normal: SparklesIcon,
  custom: SlidersHorizontalIcon,
  developer: CodeXmlIcon,
  snarky: DramaIcon,
  'grammar-corrector': SpellCheckIcon,
  doctor: StethoscopeIcon,
  teacher: GraduationCapIcon,
  historian: LandmarkIcon,
  chef: ChefHatIcon,
  'data-scientist': ChartScatterIcon,
  'legal-advisor': ScaleIcon,
};

/** A profile's glyph on the accent tile. Decorative: the profile's name is written beside it. */
const ProfileAvatar = ({ profile, className }: { profile: profilesType; className?: string }) => {
  const Icon = profileIcons[profile];
  return (
    <span
      aria-hidden="true"
      className={cn(
        'flex size-10 shrink-0 items-center justify-center rounded-xl bg-accent text-accent-foreground',
        className
      )}>
      <Icon className="size-5" />
    </span>
  );
};

export default ProfileAvatar;
