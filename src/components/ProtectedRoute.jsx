import { Navigate } from 'react-router-dom';
import { useAuth } from '../context/useAuth';

export default function ProtectedRoute({ children }) {
  const { currentUser } = useAuth();
  return currentUser?.emailVerified ? children : <Navigate to="/login" replace />;
}
