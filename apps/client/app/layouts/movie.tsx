import { Outlet, redirect } from 'react-router';

import { features } from '@/utils/features';

/** Above every Movie Maker page. While it is hidden, their addresses open the chats instead. */
export const clientLoader = () => {
  if (!features.movieMaker) throw redirect('/');
  return null;
};

const MovieLayout = () => <Outlet />;

export default MovieLayout;
