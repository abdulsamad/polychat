import { useMatch } from 'react-router';

/** Whether the privacy or terms page is open. */
export const useIsLegalPage = () => {
  const privacy = useMatch('/privacy');
  const terms = useMatch('/terms');
  return Boolean(privacy ?? terms);
};
