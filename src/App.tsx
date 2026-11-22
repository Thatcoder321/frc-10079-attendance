import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AuthProvider } from './context/AuthContext';
import { AdminDashboardPage } from './pages/AdminDashboardPage';
import { AdminSignInPage } from './pages/AdminSignInPage';
import { CheckInPage } from './pages/CheckInPage';
import { ReportAbsencePage } from './pages/ReportAbsencePage';

export function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
        <Routes>
          <Route path="/" element={<CheckInPage />} />
          <Route path="/absence" element={<ReportAbsencePage />} />
          <Route path="/admin/signin" element={<AdminSignInPage />} />
          <Route path="/admin" element={<AdminDashboardPage />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </BrowserRouter>
    </AuthProvider>
  );
}

export default App;
