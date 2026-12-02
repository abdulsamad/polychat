import type { modelProviderType } from 'utils';

import { cn } from '@/utils';
// Each brand's own files from its brand page, or Lobe Icons (MIT, github.com/lobehub/lobe-icons)
// where none is published. Brand rules: never recolor, frame, crowd, or overlap a mark.
import aionlabsLogo from '@/assets/brands/aionlabs.svg';
import aionlabsDarkLogo from '@/assets/brands/aionlabs-dark.svg';
import alibabaLogo from '@/assets/brands/alibaba.svg';
import amazonLogo from '@/assets/brands/amazon.svg';
import anthropicLogo from '@/assets/brands/anthropic.svg';
import anthropicDarkLogo from '@/assets/brands/anthropic-dark.svg';
import baiduLogo from '@/assets/brands/baidu.svg';
import blackforestlabsLogo from '@/assets/brands/blackforestlabs.svg';
import blackforestlabsDarkLogo from '@/assets/brands/blackforestlabs-dark.svg';
import bytedanceLogo from '@/assets/brands/bytedance.svg';
import cohereLogo from '@/assets/brands/cohere.svg';
import cohereDarkLogo from '@/assets/brands/cohere-dark.svg';
import deepseekLogo from '@/assets/brands/deepseek.svg';
import elorianLogo from '@/assets/brands/elorian.svg';
import elorianDarkLogo from '@/assets/brands/elorian-dark.svg';
import fireworksLogo from '@/assets/brands/fireworks.svg';
import fireworksDarkLogo from '@/assets/brands/fireworks-dark.svg';
import googleLogo from '@/assets/brands/google.svg';
import heygenLogo from '@/assets/brands/heygen.svg';
import heygenDarkLogo from '@/assets/brands/heygen-dark.svg';
import ibmLogo from '@/assets/brands/ibm.svg';
import ibmDarkLogo from '@/assets/brands/ibm-dark.svg';
import inclusionaiLogo from '@/assets/brands/inclusionai.svg';
import inferenceLogo from '@/assets/brands/inference.svg';
import inferenceDarkLogo from '@/assets/brands/inference-dark.svg';
import kreaLogo from '@/assets/brands/krea.svg';
import kreaDarkLogo from '@/assets/brands/krea-dark.svg';
import ktLogo from '@/assets/brands/kt.svg';
import ktDarkLogo from '@/assets/brands/kt-dark.svg';
import liquidLogo from '@/assets/brands/liquid.svg';
import liquidDarkLogo from '@/assets/brands/liquid-dark.svg';
import mancerLogo from '@/assets/brands/mancer.svg';
import metaLogo from '@/assets/brands/meta.svg';
import microsoftLogo from '@/assets/brands/microsoft.svg';
import minimaxLogo from '@/assets/brands/minimax.svg';
import mistralLogo from '@/assets/brands/mistral.svg';
import moonshotLogo from '@/assets/brands/moonshot.svg';
import moonshotDarkLogo from '@/assets/brands/moonshot-dark.svg';
import morphLogo from '@/assets/brands/morph.svg';
import motifLogo from '@/assets/brands/motif.svg';
import motifDarkLogo from '@/assets/brands/motif-dark.svg';
import nousLogo from '@/assets/brands/nous.svg';
import nousDarkLogo from '@/assets/brands/nous-dark.svg';
import nvidiaLogo from '@/assets/brands/nvidia.svg';
import ollamaLogo from '@/assets/brands/ollama.svg';
import ollamaDarkLogo from '@/assets/brands/ollama-dark.svg';
import openaiLogo from '@/assets/brands/openai.svg';
import openaiDarkLogo from '@/assets/brands/openai-dark.svg';
import openrouterLogo from '@/assets/brands/openrouter.svg';
import openrouterDarkLogo from '@/assets/brands/openrouter-dark.svg';
import particleLogo from '@/assets/brands/particle.svg';
import particleDarkLogo from '@/assets/brands/particle-dark.svg';
import perceptronLogo from '@/assets/brands/perceptron.svg';
import perceptronDarkLogo from '@/assets/brands/perceptron-dark.svg';
import perplexityLogo from '@/assets/brands/perplexity.svg';
import perplexityDarkLogo from '@/assets/brands/perplexity-dark.svg';
import prismmlLogo from '@/assets/brands/prismml.svg';
import prismmlDarkLogo from '@/assets/brands/prismml-dark.svg';
import qwenLogo from '@/assets/brands/qwen.svg';
import qwenDarkLogo from '@/assets/brands/qwen-dark.svg';
import radixarkLogo from '@/assets/brands/radixark.svg';
import recraftLogo from '@/assets/brands/recraft.svg';
import recraftDarkLogo from '@/assets/brands/recraft-dark.svg';
import recursiveLogo from '@/assets/brands/recursive.svg';
import recursiveDarkLogo from '@/assets/brands/recursive-dark.svg';
import reflectionLogo from '@/assets/brands/reflection.svg';
import reflectionDarkLogo from '@/assets/brands/reflection-dark.svg';
import relaceLogo from '@/assets/brands/relace.svg';
import relaceDarkLogo from '@/assets/brands/relace-dark.svg';
import ricursiveLogo from '@/assets/brands/ricursive.svg';
import ricursiveDarkLogo from '@/assets/brands/ricursive-dark.svg';
import runwayLogo from '@/assets/brands/runway.svg';
import runwayDarkLogo from '@/assets/brands/runway-dark.svg';
import sakanaLogo from '@/assets/brands/sakana.svg';
import scaledownLogo from '@/assets/brands/scaledown.svg';
import scaledownDarkLogo from '@/assets/brands/scaledown-dark.svg';
import sourcefulLogo from '@/assets/brands/sourceful.svg';
import sourcefulDarkLogo from '@/assets/brands/sourceful-dark.svg';
import spacexsiLogo from '@/assets/brands/spacexsi.svg';
import spacexsiDarkLogo from '@/assets/brands/spacexsi-dark.svg';
import stepfunLogo from '@/assets/brands/stepfun.svg';
import stepfunDarkLogo from '@/assets/brands/stepfun-dark.svg';
import tbcLogo from '@/assets/brands/tbc.svg';
import tbcDarkLogo from '@/assets/brands/tbc-dark.svg';
import tencentLogo from '@/assets/brands/tencent.svg';
import tngLogo from '@/assets/brands/tng.svg';
import typesafeLogo from '@/assets/brands/typesafe.svg';
import typesafeDarkLogo from '@/assets/brands/typesafe-dark.svg';
import upstageLogo from '@/assets/brands/upstage.svg';
import upstageDarkLogo from '@/assets/brands/upstage-dark.svg';
import veniceLogo from '@/assets/brands/venice.svg';
import veniceDarkLogo from '@/assets/brands/venice-dark.svg';
import writerLogo from '@/assets/brands/writer.svg';
import writerDarkLogo from '@/assets/brands/writer-dark.svg';
import xiaomiLogo from '@/assets/brands/xiaomi.svg';
import xiaomiDarkLogo from '@/assets/brands/xiaomi-dark.svg';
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
 * Makers whose models OpenRouter serves, beyond the providers above. Each mark is the maker's own
 * file where it publishes one, otherwise its Lobe Icons copy. Makers with no mark at all, such as
 * individual fine-tuners, keep the written name and an initial.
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
  aionlabs: { light: aionlabsLogo, dark: aionlabsDarkLogo, names: ['aionlabs'] },
  alibaba: { light: alibabaLogo, names: ['alibaba'] },
  // Amazon's models are Nova, so the mark is Nova's (Lobe Icons).
  amazon: { light: amazonLogo, names: ['amazon'] },
  baidu: { light: baiduLogo, names: ['baidu'] },
  blackforestlabs: {
    light: blackforestlabsLogo,
    dark: blackforestlabsDarkLogo,
    names: ['blackforestlabs'],
  },
  // ByteDance Seed shows ByteDance's mark, as its own site does.
  bytedance: { light: bytedanceLogo, names: ['bytedance', 'bytedanceseed'] },
  fireworks: { light: fireworksLogo, dark: fireworksDarkLogo, names: ['fireworks'] },
  // HeyGen's symbol files are pictures, so the vector symbol comes from its own logo files.
  heygen: { light: heygenLogo, dark: heygenDarkLogo, names: ['heygen'] },
  ibm: { light: ibmLogo, dark: ibmDarkLogo, names: ['ibm'] },
  // inclusionAI's models are Ling and Ring; the mark is Ling's (Lobe Icons).
  inclusionai: { light: inclusionaiLogo, names: ['inclusionai'] },
  krea: { light: kreaLogo, dark: kreaDarkLogo, names: ['krea'] },
  kt: { light: ktLogo, dark: ktDarkLogo, names: ['kt'] },
  liquid: { light: liquidLogo, dark: liquidDarkLogo, names: ['liquidai'] },
  mancer: { light: mancerLogo, names: ['mancer'] },
  meta: { light: metaLogo, names: ['meta'] },
  microsoft: { light: microsoftLogo, names: ['microsoft', 'microsoftai'] },
  minimax: { light: minimaxLogo, names: ['minimax'] },
  moonshot: { light: moonshotLogo, dark: moonshotDarkLogo, names: ['moonshotai'] },
  nous: { light: nousLogo, dark: nousDarkLogo, names: ['nous'] },
  nvidia: { light: nvidiaLogo, names: ['nvidia'] },
  particle: { light: particleLogo, dark: particleDarkLogo, names: ['particleai'] },
  prismml: { light: prismmlLogo, dark: prismmlDarkLogo, names: ['prismml'] },
  radixark: { light: radixarkLogo, names: ['radixark'] },
  recraft: { light: recraftLogo, dark: recraftDarkLogo, names: ['recraft'] },
  recursive: { light: recursiveLogo, dark: recursiveDarkLogo, names: ['recursive'] },
  ricursive: { light: ricursiveLogo, dark: ricursiveDarkLogo, names: ['ricursive'] },
  runway: { light: runwayLogo, dark: runwayDarkLogo, names: ['runway'] },
  scaledown: { light: scaledownLogo, dark: scaledownDarkLogo, names: ['scaledown'] },
  sourceful: { light: sourcefulLogo, dark: sourcefulDarkLogo, names: ['sourceful'] },
  // xAI is now SpaceXSI; the mark is the one its own site's header draws.
  spacexsi: { light: spacexsiLogo, dark: spacexsiDarkLogo, names: ['spacexsi', 'xai'], wide: true },
  tencent: { light: tencentLogo, names: ['tencent'] },
  // TNG's mark is its letters, from its own logo, without the company name beside them.
  tng: { light: tngLogo, names: ['tng'], wide: true },
  typesafe: { light: typesafeLogo, dark: typesafeDarkLogo, names: ['typesafe'] },
  writer: { light: writerLogo, dark: writerDarkLogo, names: ['writer'] },
  // Xiaomi's models are MiMo, so the mark is MiMo's lettering (Lobe Icons).
  xiaomi: { light: xiaomiLogo, dark: xiaomiDarkLogo, names: ['xiaomi'] },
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
