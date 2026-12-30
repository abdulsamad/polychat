import { useId } from 'react';
import { useSetAtom } from 'jotai';
import { toast } from 'sonner';

import { Checkbox } from '@/components/ui/checkbox';
import { useHasProviderKey } from '@/hooks/useProviderKeyStatus';
import { ProjectGoneError, setProjectSearchAtom } from '@/store/projects';
import { isProjectSearchOn, type Project } from '@/utils/projects';
import { describeSaveProblem } from '@/utils/save-status';

const ProjectSearchSwitch = ({ project }: { project: Project }) => {
  const id = useId();
  const setProjectSearch = useSetAtom(setProjectSearchAtom);
  const hasKey = useHasProviderKey();

  const change = async (isOn: boolean) => {
    try {
      await setProjectSearch({ id: project.id, isOn });
    } catch (error) {
      const problem = "Couldn't change the search.";
      console.error(problem, error);
      toast.error(
        error instanceof ProjectGoneError ? error.message : describeSaveProblem(problem, error)
      );
    }
  };

  return (
    <label
      htmlFor={id}
      className="flex min-h-11 cursor-pointer items-center justify-between gap-4 rounded-xl border border-(--glass-line) bg-(--glass-tint) px-4 py-3">
      <span className="grid gap-1.5">
        <span id={`${id}-title`} className="text-sm font-medium">
          Let models search this project
        </span>
        <span id={`${id}-description`} className="text-xs text-pretty text-muted-foreground">
          On your own key, models can look things up in this project&apos;s files and other chats.
          What they find goes to that model&apos;s provider, even from chats with another provider.
          {hasKey === false && " Free models can't do this."}
        </span>
      </span>
      <Checkbox
        id={id}
        aria-labelledby={`${id}-title`}
        aria-describedby={`${id}-description`}
        checked={isProjectSearchOn(project)}
        onCheckedChange={(value) => void change(value === true)}
      />
    </label>
  );
};

export default ProjectSearchSwitch;
