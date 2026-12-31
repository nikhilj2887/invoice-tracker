import React, { useEffect, useState } from 'react';
import type { User } from '@supabase/supabase-js';
import { supabase } from './supabase';
import { AuthContext } from './authState';

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const userId = user?.id;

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

  useEffect(() => {
    if (!userId) return;
    let alive = true;
    async function ensureCompanySettings() {
      try {
        const { data, error } = await supabase.from('company_settings').select('id').eq('user_id', userId).maybeSingle();
        if (error) throw error;
        if (alive && !data) {
          const { error: insertError } = await supabase.from('company_settings').insert([{ user_id: userId }]);
          // An overlapping settings fetch may have created the same unique row.
          if (insertError && insertError.code !== '23505') throw insertError;
        }
      } catch { console.error('Unable to initialize company settings.'); }
    }
    void ensureCompanySettings();
    return () => { alive = false; };
  }, [userId]);
  return <AuthContext.Provider value={{ user, loading }}>{children}</AuthContext.Provider>;
}
