import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import Layout from './components/Layout';
import DashboardPage from './pages/DashboardPage';
import JobListPage from './pages/JobListPage';
import JobDetailPage from './pages/JobDetailPage';
import WorkflowListPage from './pages/WorkflowListPage';
import WorkflowEditorPage from './pages/WorkflowEditorPage';
import ExecutionListPage from './pages/ExecutionListPage';
import PluginsPage from './pages/PluginsPage';
import ResultsPage from './pages/ResultsPage';
import EnvVariablesPage from './pages/EnvVariablesPage';
import ErrorBoundary from './components/ErrorBoundary';

export default function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/" element={<Layout />}>
          <Route index element={<Navigate to="/dashboard" replace />} />
          <Route path="dashboard" element={<ErrorBoundary><DashboardPage /></ErrorBoundary>} />
          <Route path="jobs" element={<ErrorBoundary><JobListPage /></ErrorBoundary>} />
          <Route path="jobs/:jobId" element={<ErrorBoundary><JobDetailPage /></ErrorBoundary>} />
          <Route path="workflows" element={<ErrorBoundary><WorkflowListPage /></ErrorBoundary>} />
          <Route path="workflows/new" element={<ErrorBoundary><WorkflowEditorPage /></ErrorBoundary>} />
          <Route path="workflows/:workflowId" element={<ErrorBoundary><WorkflowEditorPage /></ErrorBoundary>} />
          <Route path="executions" element={<ErrorBoundary><ExecutionListPage /></ErrorBoundary>} />
          <Route path="plugins" element={<ErrorBoundary><PluginsPage /></ErrorBoundary>} />
          <Route path="results/:executionId" element={<ErrorBoundary><ResultsPage /></ErrorBoundary>} />
          <Route path="settings/env" element={<ErrorBoundary><EnvVariablesPage /></ErrorBoundary>} />
        </Route>
      </Routes>
    </BrowserRouter>
  );
}
