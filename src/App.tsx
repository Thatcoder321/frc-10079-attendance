import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AuthProvider } from './context/AuthContext';
import { ScheduleProvider } from './context/ScheduleContext';
import { ThemeProvider } from './context/ThemeContext';
import { AdminDashboardPage } from './pages/AdminDashboardPage';
import { AdminSignInPage } from './pages/AdminSignInPage';
import { CheckInPage } from './pages/CheckInPage';
import { MemberStatsPage } from './pages/MemberStatsPage';
import { ReportAbsencePage } from './pages/ReportAbsencePage';

export function App() {
  return (
    <ThemeProvider>
      <AuthProvider>
        <ScheduleProvider>
          <BrowserRouter>
            <Routes>
              <Route path="/" element={<CheckInPage />} />
              <Route path="/absence" element={<ReportAbsencePage />} />
              <Route path="/stats" element={<MemberStatsPage />} />
              <Route path="/admin/signin" element={<AdminSignInPage />} />
              <Route path="/admin" element={<AdminDashboardPage />} />
              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
          </BrowserRouter>
        </ScheduleProvider>
      </AuthProvider>
    </ThemeProvider>
  );
}

export default App;
