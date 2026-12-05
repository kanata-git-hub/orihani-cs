import React from 'react';
import { LogIn } from 'lucide-react';
import { Navigate } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext';
import { loginWithGoogle } from '../firebase';

export function HomePage() {
  const { user, isApproved, approvalError, loading } = useAuth();
  if (loading) return <div className="mt-20 text-center" role="status">사용 권한을 확인하고 있습니다.</div>;
  if (user && isApproved) return <Navigate to="/tool" replace />;
  if (user) return (
    <div className="max-w-3xl mx-auto mt-20 text-center">
      <h2 className="text-3xl font-extrabold text-[#552c24] mb-6">관리자 승인 후 이용할 수 있습니다</h2>
      <p className="text-lg text-[#552c24]/80 mb-4">{user.email}</p>
      <p className="text-lg text-[#552c24]/80" role="status">
        {approvalError || (user.emailVerified ? '관리자에게 이 계정의 사용 승인을 요청해주세요. 승인되면 자동으로 연결됩니다.' : '이메일 인증이 완료된 Google 계정으로 로그인해주세요.')}
      </p>
      {approvalError && <button onClick={() => window.location.reload()} className="mt-6 px-6 py-3 bg-[#ffcd4a] rounded-full font-bold">다시 확인</button>}
    </div>
  );

  return (
    <div className="max-w-3xl mx-auto mt-20 text-center">
      <h2 className="text-5xl font-extrabold text-[#552c24] mb-6 leading-tight">오리 실장 업무를 AI와 함께</h2>
      <p className="text-2xl text-[#552c24]/80 mb-12 font-medium">관리자가 승인한 Google 계정으로 로그인해주세요.</p>
      <button 
        onClick={loginWithGoogle}
        className="px-10 py-5 bg-[#ffcd4a] text-[#552c24] rounded-full font-bold text-2xl hover:bg-[#ffcd4a]/90 transition-all shadow-lg inline-flex items-center gap-3 active:scale-95"
      >
        <LogIn size={24} />
        Google로 계속하기
      </button>
    </div>
  );
}
