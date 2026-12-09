import { Route, Routes, useParams } from 'react-router-dom';
import { AppShell } from './components/AppShell';
import { CostsPage } from './pages/CostsPage';
import { LabsPage } from './pages/LabsPage';
import { NewLabPage } from './pages/NewLabPage';
import { NotFoundPage } from './pages/NotFoundPage';
import { SettingsPage } from './pages/SettingsPage';
import { TemplatesPage } from './pages/TemplatesPage';
import { LabDetailPage } from './pages/lab/LabDetailPage';
import { TemplateEditorPage } from './pages/template/TemplateEditorPage';

// Keyed by the route parameter so moving between two labs (or templates) starts with fresh state.
function LabDetailRoute() {
  const { id = '' } = useParams();
  return <LabDetailPage key={id} labId={id} />;
}

function TemplateEditorRoute() {
  const { templateId } = useParams();
  return <TemplateEditorPage key={templateId ?? 'new'} templateId={templateId} />;
}

export function App() {
  return (
    <Routes>
      <Route element={<AppShell />}>
        <Route index element={<LabsPage />} />
        <Route path="labs/new" element={<NewLabPage />} />
        <Route path="labs/:id" element={<LabDetailRoute />} />
        <Route path="templates" element={<TemplatesPage />} />
        <Route path="templates/new" element={<TemplateEditorRoute />} />
        <Route path="templates/:templateId" element={<TemplateEditorRoute />} />
        <Route path="costs" element={<CostsPage />} />
        <Route path="settings" element={<SettingsPage />} />
        <Route path="*" element={<NotFoundPage />} />
      </Route>
    </Routes>
  );
}
