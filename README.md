# live os

แชทเว็บ PWA ส่วนตัว (ใช้คนเดียว) จดรายรับรายจ่าย นัดหมาย และนิสัย พร้อมแจ้งเตือนผ่าน Web Push
เว็บ: React + Vite + Tailwind · เซิร์ฟเวอร์: Fastify · ฐานข้อมูล: MySQL 8.4 (ห้ามใช้ MariaDB)

## สิ่งที่ต้องมี
- Node.js และ npm
- Docker (MySQL รันในคอนเทนเนอร์ `liveos-mysql`)

## รันบนเครื่อง

```sh
# 1. ติดตั้ง dependency (ครั้งแรก)
npm install

# 2. เปิด MySQL (พอร์ต 3307) และสร้างฐานข้อมูลรันแอป
docker start liveos-mysql
docker exec liveos-mysql mysql -uroot -e "create database if not exists liveos"

# 3. เซิร์ฟเวอร์ (พอร์ต 3000) อ่านค่าจาก .env
node --env-file=.env --import tsx packages/server/src/main.ts

# 4. เว็บ (อีกเทอร์มินัล) http://localhost:5173 proxy ไป 3000
npm run dev -w packages/web
```

ตรวจว่าเซิร์ฟเวอร์ขึ้น: `curl localhost:3000/health` → `{"ok":true}`

ถ้ายังไม่มีคอนเทนเนอร์ ให้สร้าง MySQL 8.4 เอง: `docker run -d --name liveos-mysql -p 127.0.0.1:3307:3306 -e MYSQL_ALLOW_EMPTY_PASSWORD=yes mysql:8.4`
ตารางสร้างให้เองตอนเซิร์ฟเวอร์เริ่ม (migration)

## ตั้งค่า `.env` (ไว้ที่รากโปรเจกต์ ไม่อยู่ใน git)

| ตัวแปร | ความหมาย |
|---|---|
| `DATABASE_URL` | เช่น `mysql://root@127.0.0.1:3307/liveos` |
| `OWNER_PASSWORD_HASH` | hash ของรหัสผ่านล็อกอิน (รูปแบบ `salt:key` แบบ scrypt) |
| `SESSION_SECRET` | สุ่มยาว ≥ 32 ไบต์ |
| `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` | คีย์ Web Push |
| `VAPID_SUBJECT` | `mailto:อีเมลจริง` |
| `ANTHROPIC_API_KEY` | ถ้าไม่ตั้ง `/chat` จะตอบ 503 |
| `ANTHROPIC_MODEL` | (ไม่บังคับ) รหัสรุ่นที่ใช้ |
| `PORT` | (ไม่บังคับ) ค่าเริ่มต้น 3000 |

สร้าง hash รหัสผ่านใหม่:

```sh
node --import tsx -e "import('./packages/server/src/auth/auth.ts').then(async m => console.log(await m.hashPassword(process.argv[1])))" 'รหัสผ่านของคุณ'
```

## เทสต์

```sh
TEST_DATABASE_URL=mysql://root@127.0.0.1:3307/liveos_test npx vitest run
```

เทสต์ใช้ฐาน `liveos_test` (สร้างเองถ้ายังไม่มี) และรันทีละไฟล์เพราะแชร์ฐานเดียว

## eval ภาษาไทย (ต้องมี `ANTHROPIC_API_KEY`)

```sh
npm run eval -w packages/server
```
