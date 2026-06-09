import { useEffect, useState } from 'react';
import {
  BrowserRouter,
  Navigate,
  Route,
  Routes,
} from 'react-router-dom';
import { useAuth } from './context/useAuth';
import Navbar from './components/Navbar';
import ProtectedRoute from './components/ProtectedRoute';
import QuickLogModal from './components/QuickLogModal';
import DashboardPage from './pages/DashboardPage';
import DiaryPage from './pages/DiaryPage';
import DiscoverPage from './pages/DiscoverPage';
import SearchPage from './pages/SearchPage';
import ListsPage from './pages/ListsPage';
import JournalsPage from './pages/JournalsPage';
import LoginPage from './pages/LoginPage';
import RegisterPage from './pages/RegisterPage';
import UserProfilePage from './pages/UserProfilePage';
import VerificationPendingPage from './pages/VerificationPendingPage';
import ForgotPasswordPage from './pages/ForgotPasswordPage';
import { backfillUserLogsToActivityFeed } from './firebase/services';
import { useTheme } from './context/useTheme';
import StatsPage from './pages/StatsPage';
import ComicDetailPage from './pages/ComicDetailPage';

function RootRedirect() {
  const { currentUser } = useAuth();
  return <Navigate to={currentUser?.emailVerified ? '/dashboard' : '/login'} replace />;
}

export default function App() {
  const { currentUser } = useAuth();
  const isVerifiedUser = Boolean(currentUser?.emailVerified);
  const { theme, toggleTheme } = useTheme();
  const [quickLogOpen, setQuickLogOpen] = useState(false);
  const [quickLogPrefill, setQuickLogPrefill] = useState(null);
  const [quickLogEditMode, setQuickLogEditMode] = useState(false);
  const [editingLogId, setEditingLogId] = useState(null);
  const [showJournalEditor, setShowJournalEditor] = useState(false);
  const [showReadListForm, setShowReadListForm] = useState(false);

  const openQuickLog = (draft = null) => {
    setQuickLogEditMode(false);
    setEditingLogId(null);
    setQuickLogPrefill(draft);
    setQuickLogOpen(true);
  };

  const openEditLog = (entry) => {
    if (!entry) return;
    setQuickLogEditMode(true);
    setEditingLogId(entry.id || null);
    setQuickLogPrefill({
      comicTitle: entry.comicTitle || '',
      issueNumber: entry.issueNumber || '',
      rating: Number(entry.rating) || 0,
      synopsis: entry.synopsis || '',
      reflection: entry.reflection || '',
      coverUrl: entry.coverUrl || '',
    });
    setQuickLogOpen(true);
  };

  const closeQuickLog = () => {
    setQuickLogOpen(false);
    setQuickLogPrefill(null);
    setQuickLogEditMode(false);
    setEditingLogId(null);
  };

  const openJournalEditor = () => {
    setShowJournalEditor(true);
  };

  const closeJournalEditor = () => {
    setShowJournalEditor(false);
  };

  const openReadListForm = () => {
    setShowReadListForm(true);
  };

  useEffect(() => {
    if (!currentUser?.uid) return;
    backfillUserLogsToActivityFeed(currentUser.uid, { limitCount: 50 }).catch(() => {});
  }, [currentUser?.uid]);

  return (
    <BrowserRouter future={{ v7_relativeSplatPath: true }}>
      <Navbar onQuickLog={() => openQuickLog()} onShareThoughts={openJournalEditor} onCreateReadList={openReadListForm} theme={theme} onToggleTheme={toggleTheme} />

      <Routes>
        <Route path="/" element={<RootRedirect />} />
        <Route path="/login" element={isVerifiedUser ? <Navigate to="/dashboard" replace /> : <LoginPage />} />
        <Route path="/register" element={isVerifiedUser ? <Navigate to="/dashboard" replace /> : <RegisterPage />} />
        <Route path="/verify-email" element={<VerificationPendingPage />} />
        <Route path="/forgot-password" element={<ForgotPasswordPage />} />

        <Route
          path="/dashboard"
          element={(
            <ProtectedRoute>
              <DashboardPage onQuickLog={() => openQuickLog()} onEditLog={openEditLog} />
            </ProtectedRoute>
          )}
        />

        <Route
          path="/diary"
          element={(
            <ProtectedRoute>
              <DiaryPage onQuickLog={() => openQuickLog()} onEditLog={openEditLog} />
            </ProtectedRoute>
          )}
        />
        <Route
          path="/discover"
          element={(
            <ProtectedRoute>
              <DiscoverPage onQuickLog={() => openQuickLog()} />
            </ProtectedRoute>
          )}
        />
        <Route
          path="/search"
          element={(
            <ProtectedRoute>
              <SearchPage onQuickLog={(draft) => openQuickLog(draft)} />
            </ProtectedRoute>
          )}
        />
        <Route
          path="/lists"
          element={(
            <ProtectedRoute>
              <ListsPage showForm={showReadListForm} onShowForm={setShowReadListForm} />
            </ProtectedRoute>
          )}
        />
        <Route
          path="/journals"
          element={(
            <ProtectedRoute>
              <JournalsPage showEditor={showJournalEditor} onShowEditor={setShowJournalEditor} />
            </ProtectedRoute>
          )}
        />
        <Route
          path="/profile/:uid"
          element={(
            <ProtectedRoute>
              <UserProfilePage />
            </ProtectedRoute>
          )}
        />

        <Route
          path="/stats"
          element={(
            <ProtectedRoute>
              <StatsPage />
            </ProtectedRoute>
          )}
        />

        <Route
          path="/comic/:title"
          element={(
            <ProtectedRoute>
              <ComicDetailPage onQuickLog={(draft) => openQuickLog(draft)} />
            </ProtectedRoute>
          )}
        />

        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>

      <QuickLogModal
        isOpen={quickLogOpen}
        initialDraft={quickLogPrefill}
        editMode={quickLogEditMode}
        logId={editingLogId}
        onClose={closeQuickLog}
        onSuccess={closeQuickLog}
      />
    </BrowserRouter>
  );
}