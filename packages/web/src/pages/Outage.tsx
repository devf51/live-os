import { useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import type { Outage as OutageInfo, OutageLayer } from '../api'

const TEXT: Record<OutageLayer, { title: string; hint: string }> = {
  network: { title: 'ต่อเซิร์ฟเวอร์ไม่ได้', hint: 'เช็กว่าเซิร์ฟเวอร์รันอยู่และเน็ตของเครื่องนี้ปกติ' },
  db: { title: 'เซิร์ฟเวอร์ปกติ แต่ฐานข้อมูลต่อไม่ได้', hint: 'เช็กว่า MySQL รันอยู่และ DATABASE_URL ถูกต้อง' },
  migration: { title: 'เซิร์ฟเวอร์ต่อ MySQL ได้ แต่ migration ล้มเหลว', hint: 'ดูข้อความ error ใน log ของเซิร์ฟเวอร์ (บรรทัด "db not ready (migration_failed)") แล้วแก้ที่ migration หรือข้อมูลในฐานข้อมูล' },
  server: { title: 'เซิร์ฟเวอร์ผิดพลาด', hint: 'ดู log ของเซิร์ฟเวอร์ด้วยรหัส ref ที่แสดง' },
}
const DELAYS = [5, 10, 20, 30] // seconds between /health polls, capped at the last

export function Outage({ outage, onRecovered, onDismiss }: { outage: OutageInfo; onRecovered: () => void; onDismiss: () => void }) {
  const [layer, setLayer] = useState(outage.layer)
  const [tries, setTries] = useState(0)
  const [left, setLeft] = useState(DELAYS[0])
  const checking = useRef(false)
  const polls = layer !== 'server' // /health is fine on a 500, polling would dismiss it at once

  async function check() {
    if (checking.current) return
    checking.current = true
    const ctl = new AbortController()
    const timer = setTimeout(() => ctl.abort(), 5000) // a black-holed network must not freeze the countdown
    try {
      const res = await fetch('/health', { signal: ctl.signal })
      // 200 alone is not enough: a SPA fallback page or a proxy can answer 200 for /health
      const body = await res.json().catch(() => null)
      if (res.ok && body?.ok === true) return onRecovered()
      setLayer(res.status === 503 && body?.code === 'migration_failed' ? 'migration' : res.status === 503 && body?.code === 'db_unavailable' ? 'db' : 'network')
    } catch {
      setLayer('network')
    } finally {
      clearTimeout(timer)
      checking.current = false
    }
    setTries((t) => t + 1)
  }

  useEffect(() => {
    if (!polls) return
    setLeft(DELAYS[Math.min(tries, DELAYS.length - 1)])
    const id = setInterval(() => setLeft((l) => Math.max(l - 1, 0)), 1000)
    return () => clearInterval(id)
  }, [tries, polls])
  useEffect(() => { if (polls && left <= 0) void check() }, [left]) // eslint-disable-line react-hooks/exhaustive-deps

  const t = TEXT[layer]
  const tech = [layer, outage.status && `HTTP ${outage.status}`, new Date(outage.at).toLocaleTimeString('th-TH'), outage.ref && `ref ${outage.ref}`].filter(Boolean).join(' · ')
  return (
    <div className="fixed inset-0 z-[100] grid place-content-center justify-items-start gap-3 bg-background p-6">
      <h2 role="alert" className="text-lg font-semibold text-destructive">{t.title}</h2>
      <p>{t.hint}</p>
      <p className="font-mono text-sm text-muted-foreground">{tech}</p>
      {polls ? (
        <>
          <p aria-live="polite" className="text-sm text-muted-foreground">ลองต่อใหม่ใน {Math.max(left, 0)} วินาที</p>
          <Button onClick={() => void check()}>ลองใหม่เดี๋ยวนี้</Button>
        </>
      ) : (
        <Button onClick={onDismiss}>กลับไปใช้ต่อ</Button>
      )}
    </div>
  )
}
