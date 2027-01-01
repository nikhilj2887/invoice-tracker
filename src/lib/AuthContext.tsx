import React, { useEffect, useState } from 'react';
import type { User } from '@supabase/supabase-js';
import { supabase } from './supabase';
import { AuthContext } from './authState';

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let alive = true;
    let authEventReceived = false;
    // Keep callbacks synchronous: authenticated database queries are run in the
    // separate effect below, not while the auth client's lock is held.
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      authEventReceived = true;
      if (alive) { setUser(session?.user ?? null); setLoading(false); }
    });
    supabase.auth.getSession().then(({ data: { session }, error }) => {
      if (alive && !authEventReceived) { setUser(error ? null : session?.user ?? null); setLoading(false); }
    }).catch(() => { if (alive && !authEventReceived) setLoading(false); });
    return () => { alive = false; subscription.unsubscribe(); };
  }, []);

  return <AuthContext.Provider value={{ user, loading }}>{children}</AuthContext.Provider>;
}
