import { Outlet } from 'react-router';

import CommandPalette from '@/components/CommandPalette';
import FileViewer from '@/components/FileViewer';
import LogOutAlert from '@/components/LogOutAlert';
import Nav from '@/components/Nav';
import ProjectForm from '@/components/Projects/ProjectForm';
import { SidebarProvider } from '@/components/ui/sidebar';
import AppSidebar from '@/components/AppSidebar';
import SavedReports from '@/components/SavedReports';
import SaveNotice from '@/components/SaveNotice';
import ConnectionNotice from '@/components/ConnectionNotice';
import useGlassLight from '@/hooks/useGlassLight';
import { features } from '@/utils/features';

const Home = () => {
  useGlassLight();

  return (
    <SidebarProvider className="page-glow">
      <AppSidebar />
      {features.savedReports && <SavedReports />}
      <main className="flex h-dvh min-h-0 min-w-0 flex-1 flex-col overflow-hidden pr-[env(safe-area-inset-right,0px)] pl-[env(safe-area-inset-left,0px)]">
        <Nav />
        <ConnectionNotice />
        <SaveNotice />
        <div className="min-h-0 min-w-0 flex-1">
          <Outlet />
        </div>
      </main>
      <FileViewer />
      <ProjectForm />
      <LogOutAlert />
      <CommandPalette />
    </SidebarProvider>
  );
};

export default Home;
