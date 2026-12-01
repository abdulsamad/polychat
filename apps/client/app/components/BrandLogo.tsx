import type { modelProviderType } from 'utils';

import { cn } from '@/utils';
// Each brand's own files from its brand page, or Lobe Icons (MIT, github.com/lobehub/lobe-icons)
// where none is published. Brand rules: never recolor, frame, crowd, or overlap a mark.
import anthropicLogo from '@/assets/brands/anthropic.svg';
import anthropicDarkLogo from '@/assets/brands/anthropic-dark.svg';
import cohereLogo from '@/assets/brands/cohere.svg';
import cohereDarkLogo from '@/assets/brands/cohere-dark.svg';
import deepseekLogo from '@/assets/brands/deepseek.svg';
import elorianLogo from '@/assets/brands/elorian.svg';
import elorianDarkLogo from '@/assets/brands/elorian-dark.svg';
import googleLogo from '@/assets/brands/google.svg';
import inferenceLogo from '@/assets/brands/inference.svg';
import inferenceDarkLogo from '@/assets/brands/inference-dark.svg';
import mistralLogo from '@/assets/brands/mistral.svg';
import morphLogo from '@/assets/brands/morph.svg';
import motifLogo from '@/assets/brands/motif.svg';
import motifDarkLogo from '@/assets/brands/motif-dark.svg';
import ollamaLogo from '@/assets/brands/ollama.svg';
import ollamaDarkLogo from '@/assets/brands/ollama-dark.svg';
import openaiLogo from '@/assets/brands/openai.svg';
import openaiDarkLogo from '@/assets/brands/openai-dark.svg';
import openrouterLogo from '@/assets/brands/openrouter.svg';
import openrouterDarkLogo from '@/assets/brands/openrouter-dark.svg';
import perceptronLogo from '@/assets/brands/perceptron.svg';
import perceptronDarkLogo from '@/assets/brands/perceptron-dark.svg';
import perplexityLogo from '@/assets/brands/perplexity.svg';
import perplexityDarkLogo from '@/assets/brands/perplexity-dark.svg';
import qwenLogo from '@/assets/brands/qwen.svg';
import qwenDarkLogo from '@/assets/brands/qwen-dark.svg';
import reflectionLogo from '@/assets/brands/reflection.svg';
import reflectionDarkLogo from '@/assets/brands/reflection-dark.svg';
import relaceLogo from '@/assets/brands/relace.svg';
import relaceDarkLogo from '@/assets/brands/relace-dark.svg';
import sakanaLogo from '@/assets/brands/sakana.svg';
import stepfunLogo from '@/assets/brands/stepfun.svg';
import stepfunDarkLogo from '@/assets/brands/stepfun-dark.svg';
import tbcLogo from '@/assets/brands/tbc.svg';
import tbcDarkLogo from '@/assets/brands/tbc-dark.svg';
import upstageLogo from '@/assets/brands/upstage.svg';
import upstageDarkLogo from '@/assets/brands/upstage-dark.svg';
import veniceLogo from '@/assets/brands/venice.svg';
import veniceDarkLogo from '@/assets/brands/venice-dark.svg';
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
  /** Wider than tall: sized by height, as the others are, so it is not shrunk into a square. */
  wide?: boolean;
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
 * allow a standalone mark beside the name, from official files. Others rule this out or ask for
 * written approval first (Meta, NVIDIA, Microsoft and IBM among them), or publish no usable mark,
 * so their models keep the written name and an initial.
 */
const makerMarks = {
  // Qwen's mark from its own lockup, without the wordmark.
  qwen: { light: qwenLogo, dark: qwenDarkLogo, names: ['qwen'] },
  // Z.ai's official mark includes its dark tile, so one file suits both themes.
  zai: { light: zaiLogo, names: ['zai'] },
  perplexity: { light: perplexityLogo, dark: perplexityDarkLogo, names: ['perplexity'] },
  cohere: { light: cohereLogo, dark: cohereDarkLogo, names: ['cohere'] },
  elorian: { light: elorianLogo, dark: elorianDarkLogo, names: ['elorian'] },
  inference: { light: inferenceLogo, dark: inferenceDarkLogo, names: ['inferencenet'] },
  // Morph's green and Sakana's red are the same on both themes.
  morph: { light: morphLogo, names: ['morph'] },
  // Motif's own file switches black and white with the system theme; split so the app's decides.
  motif: { light: motifLogo, dark: motifDarkLogo, names: ['motiftechnologies'] },
  perceptron: {
    light: perceptronLogo,
    dark: perceptronDarkLogo,
    names: ['perceptron'],
    wide: true,
  },
  reflection: {
    light: reflectionLogo,
    dark: reflectionDarkLogo,
    names: ['reflection'],
    wide: true,
  },
  relace: { light: relaceLogo, dark: relaceDarkLogo, names: ['relace'] },
  sakana: { light: sakanaLogo, names: ['sakana'] },
  stepfun: { light: stepfunLogo, dark: stepfunDarkLogo, names: ['stepfun'] },
  // The Biological Computing Company's mark takes the text color on its site.
  tbc: { light: tbcLogo, dark: tbcDarkLogo, names: ['tbc'], wide: true },
  upstage: { light: upstageLogo, dark: upstageDarkLogo, names: ['upstage'] },
  // OpenRouter's "Venice" model is Venice.ai's, so the mark is its keys.
  venice: { light: veniceLogo, dark: veniceDarkLogo, names: ['venice'] },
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
  const { light, dark, wide } = marks[brand];
  // After className, so a wide mark keeps the given height and takes its own width.
  const imageClassName = cn('size-4 shrink-0 select-none', className, wide && 'w-auto');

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
