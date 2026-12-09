import { Navigate, Route, Routes } from 'react-router-dom';
import ActivityTrackingPage from '../pages/ActivityTrackingPage';
import AdminCourseBuilderPage from '../pages/AdminCourseBuilderPage';
import CharacterCreation from '../pages/CharacterCreation';
import CharacterDashboardPage from '../pages/CharacterDashboardPage';
import CommunityPage from '../pages/CommunityPage';
import CourseBuilder from '../pages/CourseBuilder';
import CourseDetailPage from '../pages/CourseDetailPage';
import DeployStatusPage from '../pages/DeployStatusPage';
import ExplorationMapPage from '../pages/ExplorationMapPage';
import GameGuidePage from '../pages/GameGuidePage';
import LandingPage from '../pages/LandingPage';
import LeaderboardPage from '../pages/LeaderboardPage';
import LoginPage from '../pages/LoginPage';
import ForgotPasswordPage from '../pages/ForgotPasswordPage';
import UpdatePasswordPage from '../pages/UpdatePasswordPage';
import ActivityHistoryPage from '../pages/ActivityHistoryPage';
import ProfilePage from '../pages/ProfilePage';
import QuestCompletedPage from '../pages/QuestCompletedPage';
import BountyBoardPage from '../pages/BountyBoardPage';
import CrewRaidPage from '../pages/CrewRaidPage';
import RegisterPage from '../pages/RegisterPage';
import RewardsPage from '../pages/RewardsPage';
import StravaCallbackPage from '../pages/StravaCallbackPage';
import BgcTestModePage from '../pages/BgcTestModePage';
import AdminLayout from '../admin/AdminLayout';
import AdminLogin from '../admin/AdminLogin';
import AdminDashboard from '../admin/AdminDashboard';
import AdminRevenue from '../admin/AdminRevenue';
import AdminInvestor from '../admin/AdminInvestor';
import AdminBoard from '../admin/AdminBoard';
import AdminTestAgent from '../admin/AdminTestAgent';
import { AdminGuard } from '../admin/AdminGuard';

export const appRoutes = (
  <Routes>
    <Route path="/" element={<LandingPage />} />
    <Route path="/login" element={<LoginPage />} />
    <Route path="/forgot-password" element={<ForgotPasswordPage />} />
    <Route path="/update-password" element={<UpdatePasswordPage />} />
    <Route path="/register" element={<RegisterPage />} />
    <Route path="/character" element={<Navigate to="/character/create" replace />} />
    <Route path="/character/create" element={<CharacterCreation />} />
    <Route path="/character-dashboard" element={<CharacterDashboardPage />} />
    <Route path="/areas" element={<Navigate to="/map" replace />} />
    <Route path="/map" element={<ExplorationMapPage />} />
    <Route path="/coach" element={<Navigate to="/map" replace />} />
    <Route path="/crew" element={<CommunityPage />} />
    <Route path="/community" element={<CommunityPage />} />
    <Route path="/leaderboard" element={<LeaderboardPage />} />
    <Route path="/launch" element={<Navigate to="/" replace />} />
    <Route path="/course-builder" element={<CourseBuilder />} />
    <Route path="/course-builder/:courseId" element={<CourseBuilder />} />
    <Route path="/advanced-courses" element={<Navigate to="/map" replace />} />
    <Route path="/test-mode/bgc" element={<BgcTestModePage />} />
    <Route path="/course-viral" element={<Navigate to="/history" replace />} />
    <Route path="/courses/:courseId" element={<CourseDetailPage />} />
    <Route path="/run" element={<ActivityTrackingPage />} />
    <Route path="/activity/:courseId" element={<ActivityTrackingPage />} />
    <Route path="/completed/:courseId" element={<QuestCompletedPage />} />
    <Route path="/bounties" element={<BountyBoardPage />} />
    <Route path="/raid" element={<CrewRaidPage />} />
    <Route path="/crew-raid" element={<CrewRaidPage />} />
    <Route path="/history" element={<ActivityHistoryPage />} />
    <Route path="/profile" element={<ProfilePage />} />
    <Route path="/rewards" element={<RewardsPage />} />
    <Route path="/guide" element={<GameGuidePage />} />
    <Route path="/wearable/strava-callback" element={<StravaCallbackPage />} />
    <Route path="/admin/login" element={<AdminLogin />} />
    <Route
      path="/deploy/status"
      element={
        <AdminGuard>
          <DeployStatusPage />
        </AdminGuard>
      }
    />
    <Route
      path="/admin"
      element={
        <AdminGuard>
          <AdminLayout />
        </AdminGuard>
      }
    >
      <Route index element={<AdminDashboard />} />
      <Route path="dashboard" element={<AdminDashboard />} />
      <Route path="revenue" element={<AdminRevenue />} />
      <Route path="investor" element={<AdminInvestor />} />
      <Route path="board" element={<AdminBoard />} />
      <Route path="test-agent" element={<AdminTestAgent />} />
      <Route path="course-builder" element={<AdminCourseBuilderPage />} />
      <Route path="course-builder/:courseId" element={<AdminCourseBuilderPage />} />
    </Route>
  </Routes>
);
