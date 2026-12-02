import { useEffect, useState } from 'react'
import { Settings as SettingsIcon } from 'lucide-react'
import { api, ApiError, OUTAGE_EVENT, RECOVERED_EVENT, UNAUTHORIZED_EVENT, type Outage as OutageInfo } from './api'
import { Outage } from './pages/Outage'
import { Login } from './pages/Login'
import { Settings } from './pages/Settings'
import { Chat } from './pages/Chat'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogTitle, DialogTrigger } from '@/components/ui/dialog'

export function App() {
  const [authed, setAuthed] = useState<boolean | null>(null)
  const [outage, setOutage] = useState<OutageInfo | null>(null)
  const [n, setN] = useState(0)

  useEffect(() => {
    const out = () => setAuthed(false)
    // keep the first outage: later failing calls must not restart the overlay's backoff
    const down = (e: Event) => setOutage((cur) => cur ?? (e as CustomEvent<OutageInfo>).detail)
    window.addEventListener(UNAUTHORIZED_EVENT, out)
    window.addEventListener(OUTAGE_EVENT, down)
    // 401 flips to login via the event; an outage raises its own overlay; anything else falls through to the login screen
    api('/auth/me').then(() => setAuthed(true), (e) => { if (!(e instanceof ApiError && e.status === 401)) setAuthed((a) => a ?? false) })
    return () => {
      window.removeEventListener(UNAUTHORIZED_EVENT, out)
      window.removeEventListener(OUTAGE_EVENT, down)
    }
  }, [n])

  const overlay = outage && <Outage outage={outage} onDismiss={() => setOutage(null)} onRecovered={() => { setOutage(null); setN((x) => x + 1); window.dispatchEvent(new Event(RECOVERED_EVENT)) }} />
  if (authed === null) return <><p className="p-6" role="status">กำลังโหลด…</p>{overlay}</>
  if (!authed) return <><Login onDone={() => setAuthed(true)} />{overlay}</>

  return (
    <>
    <div className="mx-auto flex h-dvh max-w-lg flex-col">
      <header className="flex items-center justify-between px-4 pt-[max(0.5rem,env(safe-area-inset-top))]">
        <h1 className="text-lg font-semibold">แชท</h1>
        <Dialog>
          <DialogTrigger asChild>
            <Button variant="ghost" size="icon" aria-label="ตั้งค่า"><SettingsIcon /></Button>
          </DialogTrigger>
          <DialogContent>
            <DialogTitle className="text-lg font-semibold">ตั้งค่า</DialogTitle>
            <Settings onLogout={() => setAuthed(false)} />
          </DialogContent>
        </Dialog>
      </header>
      <Chat />
    </div>
    {overlay}
    </>
  )
}
