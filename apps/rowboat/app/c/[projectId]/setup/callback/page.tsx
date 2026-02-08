'use client';

import { useEffect } from 'react';
import { useSearchParams } from 'next/navigation';
import { CheckCircle2, Loader2 } from 'lucide-react';

export default function OAuthCallbackPage() {
  const searchParams = useSearchParams();
  
  useEffect(() => {
    // This page is loaded in a popup after OAuth completes
    // The main page is polling for the connection status, so we just need to show a success message
    // and let the user know they can close the window
    
    // Try to close the window after a short delay
    const timer = setTimeout(() => {
      window.close();
    }, 3000);

    return () => clearTimeout(timer);
  }, []);

  const error = searchParams.get('error');

  if (error) {
    return (
      <div className="min-h-screen bg-slate-900 flex items-center justify-center">
        <div className="text-center p-8">
          <div className="w-16 h-16 rounded-full bg-red-500/20 flex items-center justify-center mx-auto mb-4">
            <span className="text-red-400 text-2xl">✕</span>
          </div>
          <h1 className="text-xl font-semibold text-white mb-2">Connection Failed</h1>
          <p className="text-slate-400 mb-4">{error}</p>
          <p className="text-sm text-slate-500">You can close this window and try again.</p>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-900 flex items-center justify-center">
      <div className="text-center p-8">
        <div className="w-16 h-16 rounded-full bg-emerald-500/20 flex items-center justify-center mx-auto mb-4">
          <CheckCircle2 className="w-8 h-8 text-emerald-400" />
        </div>
        <h1 className="text-xl font-semibold text-white mb-2">Connected Successfully!</h1>
        <p className="text-slate-400 mb-4">Your integration has been connected.</p>
        <div className="flex items-center justify-center gap-2 text-sm text-slate-500">
          <Loader2 className="w-4 h-4 animate-spin" />
          <span>This window will close automatically...</span>
        </div>
      </div>
    </div>
  );
}
