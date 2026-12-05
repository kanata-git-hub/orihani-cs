import React from 'react';
import { Navigate } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext';

interface ProtectedRouteProps {
  children: React.ReactNode;
  requireAdmin?: boolean;
}

export const ProtectedRoute: React.FC<ProtectedRouteProps> = ({ children, requireAdmin = false }) => {
  const { user, isAdmin, isApproved, loading } = useAuth();

  if (loading) {
    return <div className="min-h-screen flex items-center justify-center">사용 권한을 확인하고 있습니다.</div>;
  }

  if (!user || !isApproved) {
    return <Navigate to="/" replace />;
  }

  if (requireAdmin && !isAdmin) {
    return <Navigate to="/" replace />;
  }

  return <React.Fragment key={user.uid}>{children}</React.Fragment>;
};
