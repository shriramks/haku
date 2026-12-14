'use client'
import { showAlert, asSentence, OFFLINE } from '@/lib/error-alert'
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { getSupabaseBrowser } from '@/lib/supabase-browser'

export default function LoginPage() {
  const router = useRouter()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [loading, setLoading] = useState(false)

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    setLoading(true)
    const supabase = getSupabaseBrowser()

    const { error } = await supabase.auth.signInWithPassword({ email, password })

    if (error) {
      // supabase-js reports a request that got no answer as this error class, with the browser's own wording.
      const message = error.name === 'AuthRetryableFetchError' ? OFFLINE : asSentence(error.message)
      showAlert({ title: "Couldn't Sign In", message })
      setLoading(false)
      return
    }
    router.push('/allocation')
    router.refresh()
  }

  return (
    <div className="min-h-screen flex flex-col items-center justify-center px-6 bg-[var(--bg-grouped)] [padding-bottom:0!important]">
      {/* Logo */}
      <div className="text-center mb-12">
        <div className="text-6xl mb-4">📈</div>
        <h1 className="text-3xl font-bold tracking-tight text-black dark:text-white">Haku</h1>
        <p className="text-sm mt-1 text-black/40 dark:text-white/50">Your Indian stock playbook</p>
      </div>

      {/* Form */}
      <form onSubmit={submit} className="w-full max-w-sm space-y-3">
        <input
          type="email"
          placeholder="Email"
          value={email}
          onChange={e => setEmail(e.target.value)}
          required
          autoComplete="email"
          className="w-full px-4 py-3.5 rounded-xl outline-none text-base
                     bg-[var(--bg-field)]
                     text-black dark:text-white
                     placeholder:text-black/30 dark:placeholder:text-white/30
                     border border-black/10 dark:border-white/10"
        />
        <input
          type="password"
          placeholder="Password"
          value={password}
          onChange={e => setPassword(e.target.value)}
          required
          minLength={6}
          autoComplete="current-password"
          className="w-full px-4 py-3.5 rounded-xl outline-none text-base
                     bg-[var(--bg-field)]
                     text-black dark:text-white
                     placeholder:text-black/30 dark:placeholder:text-white/30
                     border border-black/10 dark:border-white/10"
        />

        <button
          type="submit"
          disabled={loading}
          className="w-full py-3.5 rounded-xl font-bold text-base disabled:opacity-40 active:scale-95 transition-transform
                     bg-black text-white dark:bg-white dark:text-black"
        >
          {loading ? '…' : 'Sign in'}
        </button>
      </form>
    </div>
  )
}
