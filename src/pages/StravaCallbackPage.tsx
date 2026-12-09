import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { completeStravaOAuthCallback } from '../services/wearableSyncService';

export default function StravaCallbackPage() {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const [status, setStatus] = useState<'loading' | 'success' | 'error'>('loading');
  const [message, setMessage] = useState('Strava 계정을 RunQuest PH와 연결하고 있습니다...');

  useEffect(() => {
    const code = searchParams.get('code');
    const errorParam = searchParams.get('error');

    if (errorParam || !code) {
      setStatus('error');
      setMessage('Strava 연동이 취소되었거나 인증 코드가 없습니다.');
      return;
    }

    void completeStravaOAuthCallback(code)
      .then((res) => {
        setStatus('success');
        setMessage(
          `🎉 ${res.athleteName} 님의 Strava 계정이 실제 연동되었습니다! 이제 워치 운동 종료 시 자동으로 XP가 반영됩니다.`
        );
        window.setTimeout(() => {
          navigate('/character-dashboard', { replace: true });
        }, 1800);
      })
      .catch((err) => {
        setStatus('error');
        setMessage(
          err instanceof Error
            ? err.message
            : 'Strava 실연동 처리 중 오류가 발생했습니다.'
        );
      });
  }, [navigate, searchParams]);

  return (
    <section className="min-h-screen bg-slate-50 flex items-center justify-center p-5 text-slate-900 font-sans">
      <div className="max-w-sm w-full rounded-3xl bg-white border border-slate-200 p-6 shadow-xl text-center space-y-4">
        <div className="w-14 h-14 mx-auto rounded-2xl bg-orange-100 border border-orange-200 flex items-center justify-center text-3xl">
          {status === 'loading' ? '⏳' : status === 'success' ? '🟧' : '⚠️'}
        </div>
        <h1 className="text-lg font-black text-slate-900">
          {status === 'loading'
            ? 'Strava 실연동 중...'
            : status === 'success'
              ? 'Strava 클라우드 연동 완료!'
              : '연동 확인 필요'}
        </h1>
        <p className="text-xs text-slate-600 leading-relaxed">{message}</p>
        <Link
          to="/character-dashboard"
          className="block w-full py-3 rounded-2xl bg-slate-900 text-white text-xs font-black"
        >
          대시보드로 돌아가기
        </Link>
      </div>
    </section>
  );
}
