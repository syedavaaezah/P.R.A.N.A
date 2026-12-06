import React from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AuthProvider, useAuth } from './lib/authContext';
import { ThemeProvider } from './lib/themeContext';
import { ToastProvider } from './components/ui/ToastContext';
import { SidebarLayout } from './layout/SidebarLayout';
import { LoginPage } from './pages/auth/LoginPage';
import { RegisterPage } from './pages/auth/RegisterPage';
import { HomePage } from './pages/home/HomePage';
import { RecordsPage } from './pages/records/RecordsPage';
import { ReviewPage } from './pages/review/ReviewPage';
import { LabsPage } from './pages/labs/LabsPage';
import { SharingPage } from './pages/sharing/SharingPage';
import { EmergencyPage } from './pages/emergency/EmergencyPage';
import { AboutPage } from './pages/about/AboutPage';
import { PublicEmergencyPage } from './pages/public/PublicEmergencyPage';
import { PublicSharePage } from './pages/public/PublicSharePage';
import { WelcomePage } from './pages/public/WelcomePage';
import { Skeleton } from './components/ui';

function AuthLoadingScreen() {
  return (
    <div className="min-h-screen flex items-center justify-center bg-bg p-6">
      <div className="w-full max-w-md space-y-3">
        <Skeleton className="h-10 w-40 mx-auto" />
        <Skeleton className="h-48" />
      </div>
    </div>
  );
}

function ProtectedRoute({ children }: { children: React.ReactNode }) {
  const { user, loading } = useAuth();
  if (loading) return <AuthLoadingScreen />;
  if (!user) return <Navigate to="/login" replace />;
  return <>{children}</>;
}

function RootEntry() {
  const { user, loading } = useAuth();
  if (loading) return <AuthLoadingScreen />;
  if (!user) return <WelcomePage />;
  return <SidebarLayout />;
}

export function App() {
  return (
    <ThemeProvider>
      <AuthProvider>
        <ToastProvider>
          <BrowserRouter>
            <Routes>
              {/* Public welcome, auth, emergency & doctor share */}
              <Route path="/welcome" element={<WelcomePage />} />
              <Route path="/login" element={<LoginPage />} />
              <Route path="/register" element={<RegisterPage />} />
              <Route path="/e/:token" element={<PublicEmergencyPage />} />
              <Route path="/s/:token" element={<PublicSharePage />} />

              {/* Root shows WelcomePage when logged out, HomePage in SidebarLayout when logged in */}
              <Route path="/" element={<RootEntry />}>
                <Route index element={<HomePage />} />
                <Route
                  path="records"
                  element={
                    <ProtectedRoute>
                      <RecordsPage />
                    </ProtectedRoute>
                  }
                />
                <Route
                  path="records/:id/review"
                  element={
                    <ProtectedRoute>
                      <ReviewPage />
                    </ProtectedRoute>
                  }
                />
                <Route
                  path="labs"
                  element={
                    <ProtectedRoute>
                      <LabsPage />
                    </ProtectedRoute>
                  }
                />
                <Route
                  path="sharing"
                  element={
                    <ProtectedRoute>
                      <SharingPage />
                    </ProtectedRoute>
                  }
                />
                <Route
                  path="emergency"
                  element={
                    <ProtectedRoute>
                      <EmergencyPage />
                    </ProtectedRoute>
                  }
                />
                <Route
                  path="about"
                  element={
                    <ProtectedRoute>
                      <AboutPage />
                    </ProtectedRoute>
                  }
                />
              </Route>

              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
          </BrowserRouter>
        </ToastProvider>
      </AuthProvider>
    </ThemeProvider>
  );
}

export default App;
