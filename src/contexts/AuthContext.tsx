import { initializeDraftOwner } from '../accountStorage';
import React, { createContext, useContext, useEffect, useState } from 'react';
import { User, onAuthStateChanged } from 'firebase/auth';
import { collection, onSnapshot, query, where } from 'firebase/firestore';
import { auth, db } from '../firebase';

interface AuthContextType {
  user: User | null;
  isAdmin: boolean;
  isApproved: boolean;
  approvalError: string | null;
  loading: boolean;
}

const AuthContext = createContext<AuthContextType>({ user: null, isAdmin: false, isApproved: false, approvalError: null, loading: true });

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<User | null>(null);
  const [isApproved, setIsApproved] = useState(false);
  const [approvalError, setApprovalError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let generation = 0;
    let stopApproval = () => {};
    const unsubscribe = onAuthStateChanged(auth, (currentUser) => {
      const currentGeneration = ++generation;
      stopApproval();
      stopApproval = () => {};
      setIsApproved(false);
      setApprovalError(null);
      setLoading(true);
      try { initializeDraftOwner(localStorage, currentUser?.uid || null); } catch { /* Storage may be disabled. */ }
      setUser(currentUser);
      if (!currentUser?.email || currentUser.emailVerified !== true) {
        setLoading(false);
        return;
      }
      if (currentUser.email === 'kanata840@gmail.com') {
        setIsApproved(true);
        setLoading(false);
        return;
      }
      const approvals = query(collection(db, 'approved_users'), where('email', '==', currentUser.email));
      stopApproval = onSnapshot(approvals, { includeMetadataChanges: true }, (snapshot) => {
        if (currentGeneration !== generation) return;
        // Cached approval cannot restore access after revocation while offline.
        const fromServer = !snapshot.metadata.fromCache;
        setIsApproved(fromServer && !snapshot.empty);
        setApprovalError(fromServer ? null : '사용 권한을 확인하고 있습니다. 연결 상태를 확인해주세요.');
        setLoading(false);
      }, () => {
        if (currentGeneration !== generation) return;
        setIsApproved(false);
        setApprovalError('사용 권한을 확인하지 못했습니다. 잠시 후 다시 확인해주세요.');
        setLoading(false);
      });
    });
    return () => { generation++; stopApproval(); unsubscribe(); };
  }, []);

  const isAdmin = user?.emailVerified === true && user.email === 'kanata840@gmail.com';

  return (
    <AuthContext.Provider value={{ user, isAdmin, isApproved, approvalError, loading }}>
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => useContext(AuthContext);
