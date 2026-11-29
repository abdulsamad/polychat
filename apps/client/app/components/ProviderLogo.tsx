import { modelProviders, type modelProviderType } from 'utils';

import { cn } from '@/utils';
// Each maker's own files from its brand page, or Lobe Icons (MIT, github.com/lobehub/lobe-icons)
// where none is published. Brand rules: never recolor, frame, crowd, or overlap a mark.
import anthropicLogo from '@/assets/providers/anthropic.svg';
import anthropicDarkLogo from '@/assets/providers/anthropic-dark.svg';
import deepseekLogo from '@/assets/providers/deepseek.svg';
import googleLogo from '@/assets/providers/google.svg';
import mistralLogo from '@/assets/providers/mistral.svg';
import ollamaLogo from '@/assets/providers/ollama.svg';
import ollamaDarkLogo from '@/assets/providers/ollama-dark.svg';
import openaiLogo from '@/assets/providers/openai.svg';
import openaiDarkLogo from '@/assets/providers/openai-dark.svg';
import openrouterLogo from '@/assets/providers/openrouter.svg';
import openrouterDarkLogo from '@/assets/providers/openrouter-dark.svg';

// Marks with a version for dark backgrounds, as their makers publish them; the theme picks.
const logos: Record<modelProviderType, { light: string; dark?: string }> = {
  google: { light: googleLogo },
  openai: { light: openaiLogo, dark: openaiDarkLogo },
  anthropic: { light: anthropicLogo, dark: anthropicDarkLogo },
  mistral: { light: mistralLogo },
  deepseek: { light: deepseekLogo },
  openrouter: { light: openrouterLogo, dark: openrouterDarkLogo },
  ollama: { light: ollamaLogo, dark: ollamaDarkLogo },
};

/**
 * The provider a maker's name stands for, such as "Mistral AI" for Mistral, so a model served
 * through OpenRouter can show its maker's mark. Undefined for makers without one here.
 */
export const findProviderByName = (name: string) => {
  const key = name.toLowerCase().replace(/[^a-z0-9]/g, '');
  return modelProviders.find((provider) => key.startsWith(provider));
};

/** A provider's mark. Decorative: the name it stands for is always written or labelled nearby. */
export const ProviderLogo = ({
  provider,
  className,
}: {
  provider: modelProviderType;
  className?: string;
}) => {
  const { light, dark } = logos[provider];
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
