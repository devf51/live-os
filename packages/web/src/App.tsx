import { useEffect, useState } from 'react'
import { Settings as SettingsIcon } from 'lucide-react'
import { OUTAGE_EVENT, RECOVERED_EVENT, type Outage as OutageInfo } from './api'
import { Outage } from './pages/Outage'
import { Settings } from './pages/Settings'
import { Chat } from './pages/Chat'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogTitle, DialogTrigger } from '@/components/ui/dialog'

export function App() {
  const [outage, setOutage] = useState<OutageInfo | null>(null)

  useEffect(() => {
    // keep the first outage: later failing calls must not restart the overlay's backoff
    const down = (e: Event) => setOutage((cur) => cur ?? (e as CustomEvent<OutageInfo>).detail)
    window.addEventListener(OUTAGE_EVENT, down)
    return () => window.removeEventListener(OUTAGE_EVENT, down)
  }, [])

  const overlay = outage && <Outage outage={outage} onDismiss={() => setOutage(null)} onRecovered={() => { setOutage(null); window.dispatchEvent(new Event(RECOVERED_EVENT)) }} />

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
            <Settings />
          </DialogContent>
        </Dialog>
      </header>
      <Chat />
    </div>
    {overlay}
    </>
  )
}
