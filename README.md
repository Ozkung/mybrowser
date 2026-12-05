# MyBrowser

Browser สำหรับทดสอบเว็บและโปรแกรม เขียนด้วย **Rust** และใช้งานผ่านเบราว์เซอร์ที่มีอยู่แล้ว (Chrome, Edge, Firefox)

ตัวโปรแกรมเป็นไฟล์เดียว รันแล้วเปิด `http://localhost:8080` ก็ใช้งานได้เลย

## ความสามารถ

- **จำลองอุปกรณ์**: iPhone, Pixel, Galaxy, iPad, Laptop, Desktop หรือกำหนดขนาดเอง หมุนจอได้ ซูมได้
- **หลายจอพร้อมกัน**: ดูมือถือ แท็บเล็ต และ Laptop ข้างกันในหน้าเดียว
- **DevTools ในตัว** (F12)
  - Console: ดู `console.log/info/warn/error`, error ที่ไม่ได้ดักจับ และ Promise rejection
  - Network: ทุก request (HTML, JS, CSS, รูป, API) พร้อม status, ประเภท, ขนาด และเวลา
  - รันคำสั่ง JavaScript ในหน้าเว็บที่ทดสอบได้ทันที
- **Proxy**: เปิดเว็บที่ปกติห้ามฝังใน iframe ได้ (ลบ `X-Frame-Options` / CSP ให้) และดักจับ console/network ให้อัตโนมัติ โดยไม่ต้องแก้โค้ดเว็บ
- รองรับ https ที่ใช้ certificate แบบ self-signed (สำหรับเซิร์ฟเวอร์ทดสอบในเครื่อง)
- จำประวัติ URL และการตั้งค่าไว้

## ติดตั้งและรัน

ต้องมี Rust (ติดตั้งจาก <https://rustup.rs>)

```bash
cargo run --release
```

จากนั้นเปิด **http://localhost:8080** ใน Chrome

เปลี่ยนพอร์ตได้:

```bash
cargo run --release -- 9000
```

ไฟล์โปรแกรมที่ build แล้วอยู่ที่ `target/release/mybrowser` (บน Windows คือ `mybrowser.exe`) คัดลอกไปใช้ที่ไหนก็ได้ เพราะหน้าเว็บฝังอยู่ในไฟล์แล้ว

## ลองใช้กับเว็บตัวอย่าง

```bash
python3 examples/demo-server.py
```

แล้วพิมพ์ `localhost:3000` ในช่อง URL ของ MyBrowser

เว็บตัวอย่างนี้ตั้งใจส่ง `X-Frame-Options: DENY` มาด้วย ซึ่งปกติจะฝังใน iframe ไม่ได้ แต่เปิดผ่าน MyBrowser ได้

## คีย์ลัด

| คีย์ | ทำอะไร |
|---|---|
| `Ctrl+L` | ไปที่ช่อง URL |
| `Ctrl+R` | โหลดหน้าที่ทดสอบใหม่ |
| `F12` หรือ ``Ctrl+` `` | เปิด/ปิด DevTools |
| `Alt+←` / `Alt+→` | ย้อนกลับ / ไปข้างหน้า |
| `↑` / `↓` ในช่องรัน JS | เรียกคำสั่งเก่า |

เปิด URL ได้ทันทีด้วย `http://localhost:8080/?url=localhost:3000`

## หลักการทำงาน

```
Chrome ──► http://localhost:8080        หน้า UI ของ MyBrowser
   │
   └─ iframe ► http://t0.localhost:8080  ──(Rust proxy)──►  เว็บที่ทดสอบ เช่น http://localhost:3000
```

- ทุกเว็บที่เปิดจะได้ที่อยู่ย่อย `tN.localhost` แยกกันตาม origin ทำให้ path แบบ `/api/...` ยังใช้ได้ตามปกติ
- proxy ลบ header ที่ห้ามฝัง iframe และฉีด `bridge.js` เข้าไปในหน้า HTML เพื่อส่ง console/error กลับมาที่ UI
- ทุก request ที่ผ่าน proxy จะถูกส่งไปแสดงในแท็บ Network แบบ real-time (Server-Sent Events)
- redirect และลิงก์ที่ไปเว็บอื่นจะถูกเปิดผ่าน proxy ต่อให้อัตโนมัติ
- เซิร์ฟเวอร์ฟังเฉพาะ `127.0.0.1` เท่านั้น เครื่องอื่นในเครือข่ายเข้าไม่ได้

### โหมดเปิดตรง (ปิด Proxy)

ถ้าปิดช่อง **Proxy** เว็บจะถูกเปิดตรงใน iframe จะดู console ได้ก็ต่อเมื่อใส่สคริปต์นี้ในเว็บที่ทดสอบ (ใส่เฉพาะตอนพัฒนาเท่านั้น):

```html
<script src="http://localhost:8080/bridge.js"></script>
```

## ข้อจำกัด

- การจำลองอุปกรณ์เปลี่ยนแค่ขนาดหน้าจอ ยังไม่เปลี่ยน User-Agent และยังไม่จำลอง touch
- ยังไม่รองรับ WebSocket ผ่าน proxy ฟีเจอร์ hot-reload ของ dev server (เช่น Vite, webpack) จึงอาจไม่ทำงาน ให้กดโหลดใหม่เอง
- เว็บที่ตรวจสอบว่าตัวเองถูกฝังใน iframe (frame-busting ด้วย JavaScript) หรือใช้ระบบ login ที่ผูกกับโดเมน อาจทำงานไม่ครบ
- Cookie ของเว็บที่เปิดผ่าน proxy จะผูกกับ `tN.localhost` และเลข `N` จะเริ่มใหม่ทุกครั้งที่เปิดโปรแกรมใหม่

## โครงสร้างไฟล์

```
src/main.rs              เซิร์ฟเวอร์และ proxy (Rust: axum + reqwest)
web/index.html           หน้า UI
web/style.css
web/app.js               ตรรกะของ UI: อุปกรณ์, DevTools, Network
web/devices.js           รายการอุปกรณ์ (เพิ่มเองได้)
web/bridge.js            สคริปต์ที่ฉีดเข้าเว็บที่ทดสอบ
examples/demo-server.py  เว็บตัวอย่างสำหรับลองใช้
```

แก้ไฟล์ใน `web/` แล้วต้อง `cargo build` ใหม่ เพราะไฟล์ถูกฝังในตัวโปรแกรม
