import type { modelProviderType } from 'utils';

import { cn } from '@/utils';
// Each brand's own files from its brand page, or Lobe Icons (MIT, github.com/lobehub/lobe-icons)
// where none is published. Brand rules: never recolor, frame, crowd, or overlap a mark.
import anthropicLogo from '@/assets/brands/anthropic.svg';
import anthropicDarkLogo from '@/assets/brands/anthropic-dark.svg';
import cohereLogo from '@/assets/brands/cohere.svg';
import cohereDarkLogo from '@/assets/brands/cohere-dark.svg';
import deepseekLogo from '@/assets/brands/deepseek.svg';
import googleLogo from '@/assets/brands/google.svg';
import mistralLogo from '@/assets/brands/mistral.svg';
import ollamaLogo from '@/assets/brands/ollama.svg';
import ollamaDarkLogo from '@/assets/brands/ollama-dark.svg';
import openaiLogo from '@/assets/brands/openai.svg';
import openaiDarkLogo from '@/assets/brands/openai-dark.svg';
import openrouterLogo from '@/assets/brands/openrouter.svg';
import openrouterDarkLogo from '@/assets/brands/openrouter-dark.svg';
import perplexityLogo from '@/assets/brands/perplexity.svg';
import perplexityDarkLogo from '@/assets/brands/perplexity-dark.svg';
import qwenLogo from '@/assets/brands/qwen.svg';
import qwenDarkLogo from '@/assets/brands/qwen-dark.svg';
import zaiLogo from '@/assets/brands/zai.svg';

interface BrandMark {
  light: string;
  /** A version for dark backgrounds, where the brand publishes one; the theme picks. */
  dark?: string;
  /**
   * The names that stand for the brand, as OpenRouter writes a maker before a model's colon,
   * lowercased with only letters and digits kept.
   */
  names: readonly string[];
}

const providerMarks: Record<modelProviderType, BrandMark> = {
  google: { light: googleLogo, names: ['google', 'googlegemini'] },
  openai: { light: openaiLogo, dark: openaiDarkLogo, names: ['openai'] },
  anthropic: { light: anthropicLogo, dark: anthropicDarkLogo, names: ['anthropic'] },
  mistral: { light: mistralLogo, names: ['mistral', 'mistralai'] },
  deepseek: { light: deepseekLogo, names: ['deepseek'] },
  openrouter: { light: openrouterLogo, dark: openrouterDarkLogo, names: ['openrouter'] },
  ollama: { light: ollamaLogo, dark: ollamaDarkLogo, names: ['ollama'] },
};

/**
 * Makers whose models OpenRouter serves, beyond the providers above: only those whose brand rules
 * allow a standalone mark beside the name, from official files. Others (Meta, NVIDIA, Amazon and
 * MiniMax among them) rule this out, so their models keep the written name and an initial.
 */
const makerMarks = {
  // Qwen's mark from its own lockup, without the wordmark.
  qwen: { light: qwenLogo, dark: qwenDarkLogo, names: ['qwen'] },
  // Z.ai's official mark includes its dark tile, so one file suits both themes.
  zai: { light: zaiLogo, names: ['zai'] },
  perplexity: { light: perplexityLogo, dark: perplexityDarkLogo, names: ['perplexity'] },
  cohere: { light: cohereLogo, dark: cohereDarkLogo, names: ['cohere'] },
} satisfies Record<string, BrandMark>;

/** A brand with a mark here: a provider, or a maker served through OpenRouter. */
export type Brand = modelProviderType | keyof typeof makerMarks;

const marks: Record<Brand, BrandMark> = { ...providerMarks, ...makerMarks };
const brands = Object.keys(marks) as Brand[];

/**
 * The brand a maker's name stands for, such as "Mistral AI" for Mistral, so a model served through
 * OpenRouter can show its maker's mark. Undefined for makers without one here.
 */
export const findBrandByName = (name: string) => {
  const key = name.toLowerCase().replace(/[^a-z0-9]/g, '');
  return brands.find((brand) => marks[brand].names.includes(key));
};

/** A brand's mark. Decorative: the name it stands for is always written or labelled nearby. */
export const BrandLogo = ({ brand, className }: { brand: Brand; className?: string }) => {
  const { light, dark } = marks[brand];
  const imageClassName = cn('size-4 shrink-0 select-none', className);

  if (!dark) return <img src={light} alt="" draggable={false} className={imageClassName} />;
  return (
    <>
      <img src={light} alt="" draggable={false} className={cn(imageClassName, 'dark:hidden')} />
      <img
        src={dark}
        alt=""
        draggable={false}
        className={cn(imageClassName, 'hidden dark:block')}
      />
    </>
  );
};
